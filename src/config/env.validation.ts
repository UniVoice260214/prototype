import { plainToInstance } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  validateSync,
} from 'class-validator';

export enum NodeEnv {
  Development = 'development',
  Test = 'test',
  Production = 'production',
}

export class EnvVars {
  @IsInt()
  PORT: number = 3000;

  @IsString()
  @IsOptional()
  HOST: string = '0.0.0.0';

  @IsEnum(NodeEnv)
  NODE_ENV: NodeEnv = NodeEnv.Development;

  @IsString()
  DATABASE_URL!: string;

  @IsString()
  REDIS_URL!: string;

  @IsString()
  JWT_SECRET!: string;

  @IsString()
  @IsOptional()
  JWT_EXPIRES_IN: string = '1d';

  @IsString()
  @IsOptional()
  JWT_JOIN_TOKEN_EXPIRES_IN: string = '24h';

  @IsString()
  @IsOptional()
  LIVEKIT_URL?: string;

  @IsString()
  @IsOptional()
  LIVEKIT_API_KEY?: string;

  @IsString()
  @IsOptional()
  LIVEKIT_API_SECRET?: string;

  @IsInt()
  @IsOptional()
  LIVEKIT_TOKEN_TTL_SEC: number = 4 * 60 * 60;

  @IsString()
  @IsOptional()
  AZURE_BLOB_CONNECTION_STRING?: string;

  @IsString()
  @IsOptional()
  AZURE_BLOB_CONTAINER: string = 'univoice-materials';

  /** Optional browser-facing base URL used instead of the SDK's internal blob endpoint. */
  @IsString()
  @IsOptional()
  AZURE_BLOB_PUBLIC_BASE_URL?: string;

  /** Demo-only switch for anonymous blob reads inside a private Tailscale network. */
  @IsString()
  @IsIn(['true', 'false'])
  @IsOptional()
  AZURE_BLOB_PUBLIC_ACCESS?: string;

  @IsString()
  @IsOptional()
  QR_BASE_URL: string = 'https://app.univoice.example.com/join';

  /** Redis list name consumed by the RAG worker via BRPOP. */
  @IsString()
  @IsOptional()
  RAG_INDEX_QUEUE: string = 'rag:index:queue';

  @IsInt()
  @IsOptional()
  WORKER_STOP_TIMEOUT_SEC: number = 8;

  @IsInt()
  @IsOptional()
  WORKER_STOP_POLL_INTERVAL_MS: number = 200;

  /**
   * Development-only auth bypass.
   * Enabled only when the literal string value is 'true'.
   */
  @IsOptional()
  @IsString()
  AUTH_DISABLED?: string;

  /** Comma-separated browser origins allowed to call the API. */
  @IsOptional()
  @IsString()
  CORS_ORIGINS?: string;

  /** Enable Express proxy awareness when TLS is terminated by Caddy. */
  @IsOptional()
  @IsString()
  TRUST_PROXY?: string;

  /** Swagger is enabled by default outside production. */
  @IsOptional()
  @IsString()
  SWAGGER_ENABLED?: string;

  /**
   * 소셜 로그인. 제공자별로 client id/secret 이 둘 다 있을 때만 켜진다.
   * 제공자 콘솔에 `{OAUTH_REDIRECT_BASE_URL}/auth/oauth/{google|naver}/callback` 을 등록한다.
   */
  @IsOptional()
  @IsString()
  GOOGLE_CLIENT_ID?: string;

  @IsOptional()
  @IsString()
  GOOGLE_CLIENT_SECRET?: string;

  @IsOptional()
  @IsString()
  NAVER_CLIENT_ID?: string;

  @IsOptional()
  @IsString()
  NAVER_CLIENT_SECRET?: string;

  /** redirect URI 의 origin (예: https://staging.univoice.example.com). 미설정 시 요청 Host 로 만든다. */
  @IsOptional()
  @IsString()
  OAUTH_REDIRECT_BASE_URL?: string;
}

const OAUTH_ENV_PREFIXES = ['GOOGLE', 'NAVER'] as const;

function validateOAuthEnv(validated: EnvVars): void {
  const env = validated as unknown as Record<string, string | undefined>;
  let anyEnabled = false;
  for (const prefix of OAUTH_ENV_PREFIXES) {
    const id = env[`${prefix}_CLIENT_ID`]?.trim();
    const secret = env[`${prefix}_CLIENT_SECRET`]?.trim();
    if (Boolean(id) !== Boolean(secret)) {
      throw new Error(
        `${prefix}_CLIENT_ID and ${prefix}_CLIENT_SECRET must be set together`,
      );
    }
    if (id) anyEnabled = true;
  }

  const base = validated.OAUTH_REDIRECT_BASE_URL?.trim();
  if (base) {
    let url: URL;
    try {
      url = new URL(base);
    } catch {
      throw new Error('OAUTH_REDIRECT_BASE_URL must be an absolute URL');
    }
    if (url.pathname !== '/' || url.search || url.hash) {
      throw new Error(
        'OAUTH_REDIRECT_BASE_URL must be an origin only (no path), e.g. https://example.com',
      );
    }
    if (
      validated.NODE_ENV === NodeEnv.Production &&
      url.protocol !== 'https:'
    ) {
      throw new Error(
        'OAUTH_REDIRECT_BASE_URL must use https:// in production',
      );
    }
  } else if (anyEnabled && validated.NODE_ENV === NodeEnv.Production) {
    throw new Error(
      'OAUTH_REDIRECT_BASE_URL is required in production when a social login provider is configured',
    );
  }
}

export function validateEnv(config: Record<string, unknown>): EnvVars {
  const validated = plainToInstance(EnvVars, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validated, { skipMissingProperties: false });
  if (errors.length > 0) {
    throw new Error(
      `Invalid environment variables:\n${errors
        .map(
          (e) =>
            `  - ${e.property}: ${Object.values(e.constraints ?? {}).join(', ')}`,
        )
        .join('\n')}`,
    );
  }
  if (
    validated.NODE_ENV === NodeEnv.Production &&
    validated.AUTH_DISABLED === 'true'
  ) {
    throw new Error('AUTH_DISABLED=true is not allowed in production');
  }
  if (
    validated.NODE_ENV === NodeEnv.Production &&
    validated.JWT_SECRET.length < 32
  ) {
    throw new Error('JWT_SECRET must be at least 32 characters in production');
  }
  if (
    validated.NODE_ENV === NodeEnv.Production &&
    !validated.QR_BASE_URL.startsWith('https://')
  ) {
    throw new Error('QR_BASE_URL must use https:// in production');
  }
  if (validated.AZURE_BLOB_PUBLIC_BASE_URL) {
    let publicBlobUrl: URL;
    try {
      publicBlobUrl = new URL(validated.AZURE_BLOB_PUBLIC_BASE_URL);
    } catch {
      throw new Error('AZURE_BLOB_PUBLIC_BASE_URL must be an absolute URL');
    }
    if (
      validated.NODE_ENV === NodeEnv.Production &&
      publicBlobUrl.protocol !== 'https:'
    ) {
      throw new Error(
        'AZURE_BLOB_PUBLIC_BASE_URL must use https:// in production',
      );
    }
  }
  if (
    validated.AZURE_BLOB_PUBLIC_ACCESS === 'true' &&
    !validated.AZURE_BLOB_PUBLIC_BASE_URL
  ) {
    throw new Error(
      'AZURE_BLOB_PUBLIC_BASE_URL is required when AZURE_BLOB_PUBLIC_ACCESS=true',
    );
  }
  validateOAuthEnv(validated);
  return validated;
}
