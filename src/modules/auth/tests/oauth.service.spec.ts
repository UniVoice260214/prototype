import 'reflect-metadata';
import {
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Student } from '../../student/entities/student.entity';
import { User } from '../../user/entities/user.entity';
import { SocialAccount } from '../entities/social-account.entity';
import { OAuthProfile, OAuthProviderClient } from '../oauth/oauth-providers';
import { OAuthFlowError, OAuthService } from '../oauth/oauth.service';

const JWT_SECRET = 'test-secret-test-secret-test-secret';
const BASE = 'https://staging.univoice.test';

let idSeq = 0;
const nextId = (prefix: string) => `${prefix}-${++idSeq}`;
const nowSec = () => Math.floor(Date.now() / 1000);

/** where 조건의 모든 키가 일치하는 첫 행 (TypeORM findOne/find 흉내). */
function matches(row: any, where: Record<string, unknown>) {
  return Object.entries(where).every(([key, value]) => row[key] === value);
}

function makeHarness(options: { profile?: Partial<OAuthProfile> } = {}) {
  const profile: OAuthProfile = {
    providerUserId: 'google-sub-1',
    email: 'Nguyen@Gmail.com',
    emailVerified: true,
    name: 'Nguyen Van A',
    ...options.profile,
  };
  const client: OAuthProviderClient = {
    name: 'google',
    buildAuthorizeUrl: ({ redirectUri, state }) =>
      `https://accounts.example/auth?redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`,
    fetchProfile: jest.fn(async () => profile),
  };
  const registry = {
    get: (name: string) => (name === 'google' ? client : undefined),
    status: () => [
      { provider: 'google', enabled: true },
      { provider: 'naver', enabled: false },
    ],
  };

  const db = {
    students: [] as any[],
    users: [] as any[],
    social: [] as any[],
  };
  const repo = (table: any[], prefix: string) => ({
    findOne: jest.fn(
      async ({ where }: any) => table.find((r) => matches(r, where)) ?? null,
    ),
    find: jest.fn(async ({ where }: any) =>
      table.filter((r) => matches(r, where)),
    ),
    create: jest.fn((entity: any) => ({ ...entity })),
    save: jest.fn(async (entity: any) => {
      const row = {
        id: entity.id ?? nextId(prefix),
        createdAt: new Date(),
        ...entity,
      };
      table.push(row);
      return row;
    }),
    delete: jest.fn(async (id: string) => {
      const index = table.findIndex((r) => r.id === id);
      if (index >= 0) table.splice(index, 1);
    }),
  });
  const socialAccounts = repo(db.social, 'social');
  const users = repo(db.users, 'user');
  const students: any = repo(db.students, 'student');
  // EntityManager 흉내: 엔티티 클래스로 어느 테이블인지 고른다.
  const repoFor = (entity: unknown): any =>
    entity === Student ? students : entity === User ? users : socialAccounts;
  const manager = {
    create: (_entity: unknown, data: any) => ({ ...data }),
    save: async (data: any) =>
      'studentId' in data ? socialAccounts.save(data) : students.save(data),
    findOne: (entity: unknown, options: any) =>
      repoFor(entity).findOne(options),
    find: (entity: unknown, options: any) => repoFor(entity).find(options),
    delete: (entity: unknown, id: string) => repoFor(entity).delete(id),
  };
  const transaction = async (work: (m: any) => Promise<unknown>) =>
    work(manager);
  students.manager = { transaction };
  (socialAccounts as any).manager = { transaction };

  const auth = {
    issueUserToken: jest.fn(async (user: any) => ({
      accessToken: `user-token:${user.id}`,
      tokenType: 'Bearer',
      role: user.role,
    })),
    issueStudentToken: jest.fn(async (id: string) => ({
      accessToken: `student-token:${id}`,
      tokenType: 'Bearer',
      role: 'student',
    })),
    findStudentByEmail: jest.fn(
      async (email: string) =>
        db.students.find(
          (s) => s.email.toLowerCase() === email.toLowerCase(),
        ) ?? null,
    ),
  };

  const redisStore = new Map<string, string>();
  const redis = {
    set: jest.fn(async (key: string, value: string) => {
      redisStore.set(key, value);
      return 'OK';
    }),
    getdel: jest.fn(async (key: string) => {
      const value = redisStore.get(key) ?? null;
      redisStore.delete(key);
      return value;
    }),
  };

  const jwt = new JwtService({ secret: JWT_SECRET });
  const config = { getOrThrow: () => JWT_SECRET };
  const service = new OAuthService(
    registry as any,
    auth as any,
    jwt,
    config as any,
    socialAccounts as any,
    users as any,
    students,
    redis as any,
  );
  return { service, client, db, auth, redis, jwt, socialAccounts };
}

/** 시작 URL 에서 state 를 꺼낸다. */
function stateFrom(url: string): string {
  return new URL(url).searchParams.get('state')!;
}

async function runLogin(
  h: ReturnType<typeof makeHarness>,
  audience: 'student' | 'user',
) {
  const { url, nonce } = await h.service.createLoginRedirect(
    'google',
    audience,
    BASE,
  );
  return h.service.handleCallback({
    provider: 'google',
    code: 'auth-code',
    state: stateFrom(url),
    cookieNonce: nonce,
    redirectBase: BASE,
  });
}

async function expectFlowError(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toBeInstanceOf(OAuthFlowError);
  await promise.catch((err: OAuthFlowError) => expect(err.code).toBe(code));
}

describe('OAuthService', () => {
  it('builds the redirect URI from the configured origin', async () => {
    const h = makeHarness();
    const { url } = await h.service.createLoginRedirect(
      'google',
      'student',
      BASE,
    );
    expect(new URL(url).searchParams.get('redirect_uri')).toBe(
      `${BASE}/auth/oauth/google/callback`,
    );
  });

  it('refuses a provider that is not configured', async () => {
    const h = makeHarness();
    await expectFlowError(
      h.service.createLoginRedirect('naver', 'student', BASE),
      'provider_disabled',
    );
  });

  it('signs a new student up on first social login and hands out a one-time code', async () => {
    const h = makeHarness();

    const result = await runLogin(h, 'student');

    expect(result.intent).toBe('login');
    expect(h.db.students).toHaveLength(1);
    expect(h.db.students[0]).toEqual(
      expect.objectContaining({
        email: 'nguyen@gmail.com',
        name: 'Nguyen Van A',
        passwordHash: null,
      }),
    );
    expect(h.db.social[0]).toEqual(
      expect.objectContaining({
        provider: 'google',
        providerUserId: 'google-sub-1',
        studentId: h.db.students[0].id,
        userId: null,
      }),
    );

    // 코드는 60초 TTL 로 저장되고, 한 번만 교환된다.
    expect(h.redis.set).toHaveBeenCalledWith(
      expect.stringMatching(/^auth:oauth:code:/),
      expect.any(String),
      'EX',
      60,
    );
    const { loginCode, loginBinder } = result as {
      loginCode: string;
      loginBinder: string;
    };
    await expect(
      h.service.exchangeLoginCode(loginCode, loginBinder),
    ).resolves.toEqual(
      expect.objectContaining({
        accessToken: `student-token:${h.db.students[0].id}`,
      }),
    );
    await expect(
      h.service.exchangeLoginCode(loginCode, loginBinder),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('does not exchange a login code in a browser that lacks its binder cookie', async () => {
    const h = makeHarness();
    const result = (await runLogin(h, 'student')) as {
      loginCode: string;
      loginBinder: string;
    };
    // 공격자가 자기 코드를 피해자에게 보낸 상황: 피해자 브라우저엔 binder 가 없거나 다르다.
    await expect(
      h.service.exchangeLoginCode(result.loginCode, undefined),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    const again = (await runLogin(h, 'student')) as {
      loginCode: string;
      loginBinder: string;
    };
    await expect(
      h.service.exchangeLoginCode(again.loginCode, result.loginBinder),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    // 실패한 시도로도 코드는 소모된다.
    await expect(
      h.service.exchangeLoginCode(again.loginCode, again.loginBinder),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('logs the same student in on the second social login without a new account', async () => {
    const h = makeHarness();
    await runLogin(h, 'student');
    await runLogin(h, 'student');
    expect(h.db.students).toHaveLength(1);
    expect(h.auth.issueStudentToken).toHaveBeenLastCalledWith(
      h.db.students[0].id,
    );
  });

  it('rejects a callback from a browser that did not start the flow', async () => {
    const h = makeHarness();
    const { url } = await h.service.createLoginRedirect(
      'google',
      'student',
      BASE,
    );
    await expectFlowError(
      h.service.handleCallback({
        provider: 'google',
        code: 'auth-code',
        state: stateFrom(url),
        cookieNonce: 'attacker-browser-nonce',
        redirectBase: BASE,
      }),
      'invalid_state',
    );
    expect(h.client.fetchProfile).not.toHaveBeenCalled();
  });

  it('rejects a state that was issued for another provider or forged', async () => {
    const h = makeHarness();
    const { url, nonce } = await h.service.createLoginRedirect(
      'google',
      'student',
      BASE,
    );
    await expectFlowError(
      h.service.handleCallback({
        provider: 'naver',
        code: 'c',
        state: stateFrom(url),
        cookieNonce: nonce,
        redirectBase: BASE,
      }),
      'invalid_state',
    );
    // access token 키로 서명한 값은 state 로 통하지 않는다 (키 분리).
    const forged = await h.jwt.signAsync({
      type: 'oauth-state',
      provider: 'google',
      intent: 'login',
      audience: 'user',
      nonce,
    });
    await expectFlowError(
      h.service.handleCallback({
        provider: 'google',
        code: 'c',
        state: forged,
        cookieNonce: nonce,
        redirectBase: BASE,
      }),
      'invalid_state',
    );
  });

  it('reports a cancelled consent screen as access_denied', async () => {
    const h = makeHarness();
    const { url, nonce } = await h.service.createLoginRedirect(
      'google',
      'student',
      BASE,
    );
    const promise = h.service.handleCallback({
      provider: 'google',
      error: 'access_denied',
      state: stateFrom(url),
      cookieNonce: nonce,
      redirectBase: BASE,
    });
    await expectFlowError(promise, 'access_denied');
    await promise.catch((err: OAuthFlowError) =>
      expect(err.context).toEqual({ intent: 'login', audience: 'student' }),
    );
  });

  it('does not attach a social login to an existing student with the same email', async () => {
    const h = makeHarness();
    h.db.students.push({
      id: 'student-existing',
      email: 'nguyen@gmail.com',
      passwordHash: 'x',
    });

    await expectFlowError(runLogin(h, 'student'), 'email_exists');
    expect(h.db.social).toHaveLength(0);
  });

  it('does not create an account from an unverified email', async () => {
    const h = makeHarness({ profile: { emailVerified: false } });
    await expectFlowError(runLogin(h, 'student'), 'email_unverified');
    expect(h.db.students).toHaveLength(0);
  });

  it('does not create an account without an email', async () => {
    const h = makeHarness({ profile: { email: null, emailVerified: false } });
    await expectFlowError(runLogin(h, 'student'), 'email_required');
  });

  it('never creates professor accounts: professor social login needs a prior link', async () => {
    const h = makeHarness();
    h.db.users.push({ id: 'user-prof', role: 'professor', passwordHash: 'x' });

    await expectFlowError(runLogin(h, 'user'), 'not_linked');
    expect(h.db.users).toHaveLength(1);
    expect(h.db.students).toHaveLength(0);

    // 계정 설정에서 연결한 뒤에는 소셜 로그인이 된다.
    const { url, nonce } = await h.service.createLinkRedirect(
      'google',
      { sub: 'user-prof', type: 'user', role: 'professor', iat: nowSec() },
      BASE,
    );
    const linked = await h.service.handleCallback({
      provider: 'google',
      code: 'c',
      state: stateFrom(url),
      cookieNonce: nonce,
      redirectBase: BASE,
    });
    expect(linked).toEqual({
      intent: 'link',
      audience: 'user',
      provider: 'google',
    });
    expect(h.db.social[0]).toEqual(
      expect.objectContaining({ userId: 'user-prof', studentId: null }),
    );

    await runLogin(h, 'user');
    expect(h.auth.issueUserToken).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user-prof' }),
    );
  });

  it('refuses to link a social account that already belongs to someone else', async () => {
    const h = makeHarness();
    await runLogin(h, 'student'); // google-sub-1 → 새 학생
    h.db.students.push({
      id: 'student-other',
      email: 'other@univ.ac.kr',
      passwordHash: 'x',
    });

    const { url, nonce } = await h.service.createLinkRedirect(
      'google',
      { sub: 'student-other', type: 'student', role: 'student', iat: nowSec() },
      BASE,
    );
    const promise = h.service.handleCallback({
      provider: 'google',
      code: 'c',
      state: stateFrom(url),
      cookieNonce: nonce,
      redirectBase: BASE,
    });
    await expectFlowError(promise, 'already_linked');
    await promise.catch((err: OAuthFlowError) =>
      expect(err.context).toEqual({ intent: 'link', audience: 'student' }),
    );
  });

  it('refuses a second account of the same provider on one UniVoice account', async () => {
    const h = makeHarness({ profile: { providerUserId: 'google-sub-2' } });
    h.db.students.push({
      id: 'student-1',
      email: 's@univ.ac.kr',
      passwordHash: 'x',
    });
    h.db.social.push({
      id: 'social-old',
      provider: 'google',
      providerUserId: 'google-sub-1',
      studentId: 'student-1',
      userId: null,
    });

    const { url, nonce } = await h.service.createLinkRedirect(
      'google',
      { sub: 'student-1', type: 'student', role: 'student', iat: nowSec() },
      BASE,
    );
    await expectFlowError(
      h.service.handleCallback({
        provider: 'google',
        code: 'c',
        state: stateFrom(url),
        cookieNonce: nonce,
        redirectBase: BASE,
      }),
      'provider_already_linked',
    );
  });

  it('requires a recent login before linking', async () => {
    const h = makeHarness();
    h.db.users.push({ id: 'user-prof', role: 'professor', passwordHash: 'x' });
    const stale = nowSec() - 11 * 60;
    await expect(
      h.service.createLinkRedirect(
        'google',
        { sub: 'user-prof', type: 'user', role: 'professor', iat: stale },
        BASE,
      ),
    ).rejects.toThrow('reauth_required');
    await expect(
      h.service.createLinkRedirect(
        'google',
        { sub: 'user-prof', type: 'user', role: 'professor' },
        BASE,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('keeps admin accounts password-only', async () => {
    const h = makeHarness();
    h.db.users.push({ id: 'user-admin', role: 'admin', passwordHash: 'x' });
    await expect(
      h.service.createLinkRedirect(
        'google',
        { sub: 'user-admin', type: 'user', role: 'admin', iat: nowSec() },
        BASE,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // 예전에 만들어진 연결이 남아 있어도 관리자로 로그인되지 않는다.
    h.db.social.push({
      id: 'social-admin',
      provider: 'google',
      providerUserId: 'google-sub-1',
      userId: 'user-admin',
      studentId: null,
    });
    await expectFlowError(runLogin(h, 'user'), 'not_linked');
    expect(h.auth.issueUserToken).not.toHaveBeenCalled();
  });

  describe('unlink', () => {
    it('keeps the only login method of a passwordless account', async () => {
      const h = makeHarness();
      await runLogin(h, 'student');
      const studentId = h.db.students[0].id;

      await expect(
        h.service.unlink(
          { sub: studentId, type: 'student', role: 'student' },
          'google',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(h.db.social).toHaveLength(1);

      h.db.students[0].passwordHash = 'now-has-a-password';
      await h.service.unlink(
        { sub: studentId, type: 'student', role: 'student' },
        'google',
      );
      expect(h.db.social).toHaveLength(0);
    });

    it('only unlinks the caller’s own social account', async () => {
      const h = makeHarness();
      await runLogin(h, 'student');
      h.db.students.push({
        id: 'student-other',
        email: 'o@univ.ac.kr',
        passwordHash: 'x',
      });

      await expect(
        h.service.unlink(
          { sub: 'student-other', type: 'student', role: 'student' },
          'google',
        ),
      ).rejects.toThrow('google is not linked');
      expect(h.db.social).toHaveLength(1);
    });
  });
});
