import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  OAUTH_PROVIDERS,
  OAuthProviderName,
} from '../entities/social-account.entity';

/** 제공자에서 받아 온, UniVoice 가 쓰는 최소한의 프로필. */
export interface OAuthProfile {
  providerUserId: string;
  email: string | null;
  /** 제공자가 이메일 소유를 확인했는지. 확인 안 된 이메일로는 새 계정을 만들지 않는다. */
  emailVerified: boolean;
  name: string | null;
}

export interface OAuthProviderClient {
  readonly name: OAuthProviderName;
  buildAuthorizeUrl(params: { redirectUri: string; state: string }): string;
  /** 인가 코드를 access token 으로 바꾸고 프로필을 읽는다. 실패하면 OAuthProviderError. */
  fetchProfile(params: {
    code: string;
    redirectUri: string;
    state: string;
  }): Promise<OAuthProfile>;
}

export class OAuthProviderError extends Error {}

const HTTP_TIMEOUT_MS = 10_000;

interface Credentials {
  clientId: string;
  clientSecret: string;
}

/** 제공자 응답 JSON 의 공통 오류 필드. 실제 값은 런타임에 다시 검사한다. */
interface ProviderErrorBody {
  error?: string;
  error_description?: string;
}

interface TokenBody extends ProviderErrorBody {
  access_token?: string;
}

interface GoogleUserInfo {
  sub?: string;
  email?: unknown;
  email_verified?: unknown;
  name?: unknown;
}

interface NaverMeBody {
  resultcode?: string;
  message?: string;
  response?: {
    id?: string;
    email?: unknown;
    name?: unknown;
    nickname?: unknown;
  };
}

async function readJson<T extends object>(
  response: Response,
  what: string,
): Promise<Partial<T>> {
  let body: (Partial<T> & ProviderErrorBody) | null;
  try {
    body = (await response.json()) as (Partial<T> & ProviderErrorBody) | null;
  } catch {
    throw new OAuthProviderError(
      `${what}: non-JSON response (${response.status})`,
    );
  }
  if (!response.ok) {
    const detail = body?.error_description || body?.error || response.status;
    throw new OAuthProviderError(`${what}: ${detail}`);
  }
  return body ?? {};
}

/**
 * Google OpenID Connect.
 * https://developers.google.com/identity/openid-connect/openid-connect
 */
export class GoogleOAuthClient implements OAuthProviderClient {
  readonly name = 'google' as const;

  constructor(private readonly creds: Credentials) {}

  buildAuthorizeUrl({
    redirectUri,
    state,
  }: {
    redirectUri: string;
    state: string;
  }) {
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id: this.creds.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
    }).toString();
    return url.toString();
  }

  async fetchProfile({
    code,
    redirectUri,
  }: {
    code: string;
    redirectUri: string;
  }) {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: this.creds.clientId,
        client_secret: this.creds.clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    const token = await readJson<TokenBody>(tokenRes, 'google token');
    if (!token.access_token)
      throw new OAuthProviderError('google token: missing access_token');

    const infoRes = await fetch(
      'https://openidconnect.googleapis.com/v1/userinfo',
      {
        headers: { Authorization: `Bearer ${token.access_token}` },
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      },
    );
    const info = await readJson<GoogleUserInfo>(infoRes, 'google userinfo');
    if (!info.sub) throw new OAuthProviderError('google userinfo: missing sub');
    return {
      providerUserId: String(info.sub),
      email: typeof info.email === 'string' ? info.email : null,
      emailVerified:
        info.email_verified === true || info.email_verified === 'true',
      name: typeof info.name === 'string' ? info.name : null,
    };
  }
}

/**
 * 네이버 로그인.
 * https://developers.naver.com/docs/login/api/api.md
 */
export class NaverOAuthClient implements OAuthProviderClient {
  readonly name = 'naver' as const;

  constructor(private readonly creds: Credentials) {}

  buildAuthorizeUrl({
    redirectUri,
    state,
  }: {
    redirectUri: string;
    state: string;
  }) {
    const url = new URL('https://nid.naver.com/oauth2.0/authorize');
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: this.creds.clientId,
      redirect_uri: redirectUri,
      state,
    }).toString();
    return url.toString();
  }

  async fetchProfile({ code, state }: { code: string; state: string }) {
    const tokenRes = await fetch('https://nid.naver.com/oauth2.0/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: this.creds.clientId,
        client_secret: this.creds.clientSecret,
        code,
        state,
      }),
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    const token = await readJson<TokenBody>(tokenRes, 'naver token');
    // 네이버는 실패해도 200 + { error } 로 답하는 경우가 있다.
    if (token.error || !token.access_token) {
      throw new OAuthProviderError(
        `naver token: ${token.error_description || token.error || 'missing access_token'}`,
      );
    }

    const meRes = await fetch('https://openapi.naver.com/v1/nid/me', {
      headers: { Authorization: `Bearer ${token.access_token}` },
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    const me = await readJson<NaverMeBody>(meRes, 'naver profile');
    const profile = me.response;
    if (me.resultcode !== '00' || !profile?.id) {
      throw new OAuthProviderError(
        `naver profile: ${me.message || 'missing id'}`,
      );
    }
    const email = typeof profile.email === 'string' ? profile.email : null;
    return {
      providerUserId: String(profile.id),
      email,
      // 네이버는 별도 검증 플래그를 주지 않는다. 동의를 받아 내려준 계정 이메일을 확인된 것으로 본다.
      emailVerified: Boolean(email),
      name:
        (typeof profile.name === 'string' && profile.name) ||
        (typeof profile.nickname === 'string' && profile.nickname) ||
        null,
    };
  }
}

/**
 * 환경변수에 client id/secret 이 모두 있는 제공자만 활성화한다.
 * 둘 다 없으면 그 제공자 버튼은 화면에 나오지 않는다.
 */
@Injectable()
export class OAuthProviderRegistry {
  private readonly logger = new Logger(OAuthProviderRegistry.name);
  private readonly clients = new Map<OAuthProviderName, OAuthProviderClient>();

  constructor(config: ConfigService) {
    const google = this.creds(config, 'GOOGLE');
    if (google) this.clients.set('google', new GoogleOAuthClient(google));
    const naver = this.creds(config, 'NAVER');
    if (naver) this.clients.set('naver', new NaverOAuthClient(naver));
    this.logger.log(
      `OAuth providers enabled: ${[...this.clients.keys()].join(', ') || '(none)'}`,
    );
  }

  get(name: string): OAuthProviderClient | undefined {
    return this.clients.get(name as OAuthProviderName);
  }

  status(): { provider: OAuthProviderName; enabled: boolean }[] {
    return OAUTH_PROVIDERS.map((provider) => ({
      provider,
      enabled: this.clients.has(provider),
    }));
  }

  private creds(config: ConfigService, prefix: string): Credentials | null {
    const clientId = config.get<string>(`${prefix}_CLIENT_ID`)?.trim();
    const clientSecret = config.get<string>(`${prefix}_CLIENT_SECRET`)?.trim();
    return clientId && clientSecret ? { clientId, clientSecret } : null;
  }
}
