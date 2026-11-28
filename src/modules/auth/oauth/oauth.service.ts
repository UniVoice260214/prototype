import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import type Redis from 'ioredis';
import { Repository } from 'typeorm';
import { AuthUser } from '../../../common/decorators/current-user.decorator';
import { RedisKeys } from '../../../common/redis-keys';
import {
  isUniqueViolation,
  normalizeEmail,
} from '../../../common/util/credentials';
import { assertRecentLogin } from '../../../common/util/recent-login';
import { REDIS_CLIENT } from '../../../infra/redis/redis.module';
import { Student } from '../../student/entities/student.entity';
import { User } from '../../user/entities/user.entity';
import { AuthService } from '../auth.service';
import { TokenResponseDto } from '../dto/login.dto';
import {
  OAuthProviderName,
  SocialAccount,
} from '../entities/social-account.entity';
import { OAuthProfile, OAuthProviderRegistry } from './oauth-providers';

/** student = Student 테이블, user = User 테이블(admin/professor). */
export type OAuthAudience = 'student' | 'user';
export type OAuthIntent = 'login' | 'link';

/**
 * 콜백 실패 사유. 프런트(/login, /account)가 이 코드로 안내 문구를 고른다.
 */
export type OAuthErrorCode =
  | 'provider_disabled'
  | 'invalid_state'
  | 'access_denied'
  | 'provider_error'
  | 'email_required'
  | 'email_unverified'
  | 'email_exists'
  | 'not_linked'
  | 'already_linked'
  | 'provider_already_linked'
  | 'account_not_found';

export class OAuthFlowError extends Error {
  constructor(
    readonly code: OAuthErrorCode,
    /** 상태를 해독한 뒤 실패했다면 어느 화면으로 돌려보낼지 알 수 있다. */
    readonly context?: { intent: OAuthIntent; audience: OAuthAudience },
  ) {
    super(code);
  }
}

interface OAuthStatePayload {
  type: 'oauth-state';
  provider: OAuthProviderName;
  intent: OAuthIntent;
  audience: OAuthAudience;
  /** link 일 때 연결할 계정 id. */
  ownerId?: string;
  nonce: string;
}

export type OAuthCallbackResult =
  | {
      intent: 'login';
      audience: OAuthAudience;
      loginCode: string;
      /** 콜백 응답이 쿠키로 심는 값. exchange 때 같은 브라우저인지 확인한다. */
      loginBinder: string;
    }
  | { intent: 'link'; audience: OAuthAudience; provider: OAuthProviderName };

const STATE_TTL = '10m';
export const OAUTH_NONCE_TTL_MS = 10 * 60 * 1000;
export const OAUTH_LOGIN_CODE_TTL_MS = 60 * 1000;
/** 콜백 → /login → exchange 까지 걸리는 시간. 짧을수록 코드 유출 시 피해가 적다. */
const LOGIN_CODE_TTL_SEC = 60;

interface StoredLoginCode {
  token: TokenResponseDto;
  /** sha256(binder) — 원문 binder 는 브라우저 쿠키에만 있다. */
  binderHash: string;
}

@Injectable()
export class OAuthService {
  private readonly logger = new Logger(OAuthService.name);

  constructor(
    private readonly providers: OAuthProviderRegistry,
    private readonly auth: AuthService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    @InjectRepository(SocialAccount)
    private readonly socialAccounts: Repository<SocialAccount>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Student) private readonly students: Repository<Student>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  providerStatus() {
    return this.providers.status();
  }

  /** 소셜 로그인(학생은 첫 로그인 시 자동 가입) 시작 URL. nonce 는 쿠키로 브라우저에 묶는다. */
  async createLoginRedirect(
    provider: string,
    audience: OAuthAudience,
    redirectBase: string,
  ): Promise<{ url: string; nonce: string }> {
    return this.createRedirect(
      provider,
      { intent: 'login', audience },
      redirectBase,
    );
  }

  /** 로그인된 계정에 소셜 계정을 연결하는 URL. */
  async createLinkRedirect(
    provider: string,
    authUser: AuthUser,
    redirectBase: string,
  ): Promise<{ url: string; nonce: string }> {
    const audience = this.audienceOf(authUser);
    // 관리자 계정은 비밀번호로만 로그인한다 (관리자 권한이 외부 계정 보안에 묶이지 않게).
    if (authUser.role === 'admin') {
      throw new ForbiddenException(
        'Social login is disabled for admin accounts',
      );
    }
    // 탈취된 access token 으로 공격자 소셜 계정을 붙여 접근을 영구화하지 못하게 최근 로그인만 허용.
    assertRecentLogin(authUser);
    return this.createRedirect(
      provider,
      { intent: 'link', audience, ownerId: authUser.sub },
      redirectBase,
    );
  }

  async handleCallback(params: {
    provider: string;
    code?: string;
    state?: string;
    error?: string;
    cookieNonce?: string;
    redirectBase: string;
  }): Promise<OAuthCallbackResult> {
    const state = await this.verifyState(
      params.state,
      params.provider,
      params.cookieNonce,
    );
    const context = { intent: state.intent, audience: state.audience };

    if (params.error || !params.code) {
      throw new OAuthFlowError('access_denied', context);
    }
    const client = this.providers.get(state.provider);
    if (!client) throw new OAuthFlowError('provider_disabled', context);

    let profile: OAuthProfile;
    try {
      profile = await client.fetchProfile({
        code: params.code,
        state: params.state!,
        redirectUri: this.redirectUri(params.redirectBase, state.provider),
      });
    } catch (err) {
      this.logger.warn(
        `OAuth ${state.provider} profile fetch failed: ${(err as Error).message}`,
      );
      throw new OAuthFlowError('provider_error', context);
    }

    try {
      if (state.intent === 'link') {
        await this.link(state, profile);
        return {
          intent: 'link',
          audience: state.audience,
          provider: state.provider,
        };
      }
      const token = await this.login(state, profile);
      const { code, binder } = await this.storeLoginCode(token);
      return {
        intent: 'login',
        audience: state.audience,
        loginCode: code,
        loginBinder: binder,
      };
    } catch (err) {
      if (err instanceof OAuthFlowError) {
        throw new OAuthFlowError(err.code, context);
      }
      throw err;
    }
  }

  /**
   * /login 화면이 콜백에서 받은 1회용 코드를 access token 으로 바꾼다.
   * 코드만으로는 안 되고, 콜백이 같은 브라우저에 심은 binder 쿠키가 있어야 한다.
   * (공격자가 자기 계정의 코드를 피해자에게 보내 공격자 계정으로 로그인시키는 것 방지)
   */
  async exchangeLoginCode(
    code: string,
    binder: string | undefined,
  ): Promise<TokenResponseDto> {
    const raw = await this.redis.getdel(RedisKeys.oauthLoginCode(code));
    if (!raw) throw new UnauthorizedException('Invalid or expired login code');
    const stored = JSON.parse(raw) as StoredLoginCode;
    if (!binder || !safeEqual(sha256(binder), stored.binderHash)) {
      throw new UnauthorizedException('Invalid or expired login code');
    }
    return stored.token;
  }

  async unlink(authUser: AuthUser, provider: string): Promise<void> {
    const isStudent = this.audienceOf(authUser) === 'student';
    const ownerWhere = isStudent
      ? { studentId: authUser.sub }
      : { userId: authUser.sub };
    // 계정 행을 잠가 동시 해제 요청이 "남은 로그인 수단" 검사를 함께 통과하지 못하게 한다.
    await this.socialAccounts.manager.transaction(async (manager) => {
      const lock = { mode: 'pessimistic_write' as const };
      const owner = isStudent
        ? await manager.findOne(Student, { where: { id: authUser.sub }, lock })
        : await manager.findOne(User, { where: { id: authUser.sub }, lock });
      if (!owner) throw new NotFoundException('Account not found');

      const linked = await manager.find(SocialAccount, { where: ownerWhere });
      const target = linked.find((row) => row.provider === provider);
      if (!target) throw new NotFoundException(`${provider} is not linked`);
      if (!owner.passwordHash && linked.length === 1) {
        throw new BadRequestException(
          'Set a password before unlinking your only login method',
        );
      }
      await manager.delete(SocialAccount, target.id);
    });
  }

  redirectUri(base: string, provider: OAuthProviderName): string {
    return `${base}/auth/oauth/${provider}/callback`;
  }

  // ---------------------------------------------------------------------------

  private async createRedirect(
    provider: string,
    flow: Pick<OAuthStatePayload, 'intent' | 'audience' | 'ownerId'>,
    redirectBase: string,
  ) {
    const client = this.providers.get(provider);
    if (!client) throw new OAuthFlowError('provider_disabled', flow);
    const nonce = randomBytes(24).toString('base64url');
    const payload: OAuthStatePayload = {
      type: 'oauth-state',
      provider: client.name,
      nonce,
      ...flow,
    };
    const state = await this.jwt.signAsync(payload, {
      secret: this.stateSecret(),
      expiresIn: STATE_TTL,
    });
    const url = client.buildAuthorizeUrl({
      redirectUri: this.redirectUri(redirectBase, client.name),
      state,
    });
    return { url, nonce };
  }

  private async verifyState(
    state: string | undefined,
    provider: string,
    cookieNonce: string | undefined,
  ): Promise<OAuthStatePayload> {
    if (!state) throw new OAuthFlowError('invalid_state');
    let payload: OAuthStatePayload;
    try {
      payload = await this.jwt.verifyAsync<OAuthStatePayload>(state, {
        secret: this.stateSecret(),
      });
    } catch {
      throw new OAuthFlowError('invalid_state');
    }
    if (payload.type !== 'oauth-state' || payload.provider !== provider) {
      throw new OAuthFlowError('invalid_state');
    }
    // state 를 시작한 바로 그 브라우저인지 확인한다 (로그인 CSRF 방지).
    if (!cookieNonce || !safeEqual(cookieNonce, payload.nonce)) {
      throw new OAuthFlowError('invalid_state', {
        intent: payload.intent,
        audience: payload.audience,
      });
    }
    return payload;
  }

  private async login(
    state: OAuthStatePayload,
    profile: OAuthProfile,
  ): Promise<TokenResponseDto> {
    const existing = await this.socialAccounts.findOne({
      where: {
        provider: state.provider,
        providerUserId: profile.providerUserId,
      },
    });

    if (state.audience === 'user') {
      // 교수자/관리자 계정은 관리자만 만든다. 소셜 로그인은 미리 연결해 둔 경우에만 된다.
      if (!existing?.userId) throw new OAuthFlowError('not_linked');
      const user = await this.users.findOne({ where: { id: existing.userId } });
      if (!user) throw new OAuthFlowError('account_not_found');
      // 관리자는 연결 자체를 막지만, 혹시 남아 있는 연결로도 로그인되지 않게 한다.
      if (user.role === 'admin') throw new OAuthFlowError('not_linked');
      return this.auth.issueUserToken(user);
    }

    if (existing?.studentId) {
      return this.auth.issueStudentToken(existing.studentId);
    }
    if (existing) {
      // 교수자 계정에 연결된 소셜 계정으로 학생 로그인을 시도한 경우.
      throw new OAuthFlowError('already_linked');
    }
    const student = await this.signupStudent(state.provider, profile);
    return this.auth.issueStudentToken(student.id);
  }

  /** 소셜 계정으로 학생을 새로 만든다 (비밀번호 없음). */
  private async signupStudent(
    provider: OAuthProviderName,
    profile: OAuthProfile,
  ): Promise<Student> {
    if (!profile.email) throw new OAuthFlowError('email_required');
    if (!profile.emailVerified) throw new OAuthFlowError('email_unverified');
    const email = normalizeEmail(profile.email);
    // 같은 이메일의 기존 학생 계정에 자동으로 붙이지 않는다: 소유 확인 없이 계정을
    // 넘겨받는 경로가 되기 때문. 이메일로 로그인한 뒤 계정 설정에서 연결하게 안내한다.
    if (await this.auth.findStudentByEmail(email)) {
      throw new OAuthFlowError('email_exists');
    }
    const name = (profile.name?.trim() || email.split('@')[0]).slice(0, 100);
    try {
      return await this.students.manager.transaction(async (manager) => {
        const student = await manager.save(
          manager.create(Student, {
            email,
            passwordHash: null,
            name,
            preferredLocale: null,
          }),
        );
        await manager.save(
          manager.create(SocialAccount, {
            provider,
            providerUserId: profile.providerUserId,
            email,
            studentId: student.id,
            userId: null,
          }),
        );
        return student;
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new OAuthFlowError('email_exists');
      throw err;
    }
  }

  private async link(
    state: OAuthStatePayload,
    profile: OAuthProfile,
  ): Promise<void> {
    if (!state.ownerId) throw new OAuthFlowError('invalid_state');
    const isStudent = state.audience === 'student';
    const owner = isStudent
      ? await this.students.findOne({ where: { id: state.ownerId } })
      : await this.users.findOne({ where: { id: state.ownerId } });
    if (!owner) throw new OAuthFlowError('account_not_found');

    const existing = await this.socialAccounts.findOne({
      where: {
        provider: state.provider,
        providerUserId: profile.providerUserId,
      },
    });
    if (existing) {
      const mine = isStudent
        ? existing.studentId === owner.id
        : existing.userId === owner.id;
      if (mine) return; // 이미 이 계정에 연결돼 있음 — 다시 눌러도 성공으로 본다.
      throw new OAuthFlowError('already_linked');
    }

    const sameProvider = await this.socialAccounts.findOne({
      where: isStudent
        ? { studentId: owner.id, provider: state.provider }
        : { userId: owner.id, provider: state.provider },
    });
    if (sameProvider) throw new OAuthFlowError('provider_already_linked');

    try {
      await this.socialAccounts.save(
        this.socialAccounts.create({
          provider: state.provider,
          providerUserId: profile.providerUserId,
          email: profile.email,
          studentId: isStudent ? owner.id : null,
          userId: isStudent ? null : owner.id,
        }),
      );
    } catch (err) {
      if (isUniqueViolation(err)) throw new OAuthFlowError('already_linked');
      throw err;
    }
  }

  private async storeLoginCode(
    token: TokenResponseDto,
  ): Promise<{ code: string; binder: string }> {
    const code = randomBytes(32).toString('base64url');
    const binder = randomBytes(32).toString('base64url');
    const stored: StoredLoginCode = { token, binderHash: sha256(binder) };
    await this.redis.set(
      RedisKeys.oauthLoginCode(code),
      JSON.stringify(stored),
      'EX',
      LOGIN_CODE_TTL_SEC,
    );
    return { code, binder };
  }

  private audienceOf(authUser: AuthUser): OAuthAudience {
    if (authUser.type === 'student') return 'student';
    if (authUser.type === 'user') return 'user';
    throw new UnauthorizedException('Login token required');
  }

  /**
   * state 는 access token 과 다른 키로 서명한다. 같은 키면 state 가
   * Bearer 토큰으로 통과할 여지가 생긴다.
   */
  private stateSecret(): string {
    return `${this.config.getOrThrow<string>('JWT_SECRET')}:oauth-state`;
  }
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
