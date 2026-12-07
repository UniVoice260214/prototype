import 'reflect-metadata';
import { NodeEnv, validateEnv } from './env.validation';

const baseEnv = {
  PORT: 3000,
  NODE_ENV: NodeEnv.Production,
  DATABASE_URL: 'postgresql://user:password@postgres:5432/univoice',
  REDIS_URL: 'redis://redis:6379',
  JWT_SECRET: 'abcdefghijklmnopqrstuvwxyz123456',
  QR_BASE_URL: 'https://staging.test.dev/join',
};

describe('validateEnv production safety', () => {
  it('accepts a production-safe configuration', () => {
    expect(validateEnv(baseEnv)).toEqual(
      expect.objectContaining({
        NODE_ENV: NodeEnv.Production,
        JWT_SECRET: baseEnv.JWT_SECRET,
      }),
    );
  });

  it('rejects a short production JWT secret', () => {
    expect(() =>
      validateEnv({
        ...baseEnv,
        JWT_SECRET: 'too-short',
      }),
    ).toThrow('JWT_SECRET must be at least 32 characters in production');
  });

  it('rejects an insecure production QR URL', () => {
    expect(() =>
      validateEnv({
        ...baseEnv,
        QR_BASE_URL: 'http://staging.test.dev/join',
      }),
    ).toThrow('QR_BASE_URL must use https:// in production');
  });

  it('rejects the development auth bypass in production', () => {
    expect(() =>
      validateEnv({
        ...baseEnv,
        AUTH_DISABLED: 'true',
      }),
    ).toThrow('AUTH_DISABLED=true is not allowed in production');
  });

  it('rejects an insecure production public blob URL', () => {
    expect(() =>
      validateEnv({
        ...baseEnv,
        AZURE_BLOB_PUBLIC_BASE_URL:
          'http://demo.example.ts.net:8443/devstoreaccount1/univoice-materials',
      }),
    ).toThrow('AZURE_BLOB_PUBLIC_BASE_URL must use https:// in production');
  });

  it('requires a public blob URL when anonymous reads are enabled', () => {
    expect(() =>
      validateEnv({
        ...baseEnv,
        AZURE_BLOB_PUBLIC_ACCESS: 'true',
      }),
    ).toThrow(
      'AZURE_BLOB_PUBLIC_BASE_URL is required when AZURE_BLOB_PUBLIC_ACCESS=true',
    );
  });
});

describe('validateEnv social login', () => {
  const google = {
    GOOGLE_CLIENT_ID: 'id.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'secret',
  };

  it('requires a fixed https redirect origin in production once a provider is on', () => {
    expect(() => validateEnv({ ...baseEnv, ...google })).toThrow(
      'OAUTH_REDIRECT_BASE_URL is required in production',
    );
    expect(() =>
      validateEnv({
        ...baseEnv,
        ...google,
        OAUTH_REDIRECT_BASE_URL: 'http://staging.test.dev',
      }),
    ).toThrow('OAUTH_REDIRECT_BASE_URL must use https:// in production');
    expect(
      validateEnv({
        ...baseEnv,
        ...google,
        OAUTH_REDIRECT_BASE_URL: 'https://staging.test.dev',
      }).OAUTH_REDIRECT_BASE_URL,
    ).toBe('https://staging.test.dev');
  });

  it('rejects a redirect origin with a path', () => {
    expect(() =>
      validateEnv({
        ...baseEnv,
        OAUTH_REDIRECT_BASE_URL: 'https://staging.test.dev/auth',
      }),
    ).toThrow('OAUTH_REDIRECT_BASE_URL must be an origin only');
  });

  it('rejects a client id without its secret', () => {
    expect(() =>
      validateEnv({ ...baseEnv, NAVER_CLIENT_ID: 'naver-id' }),
    ).toThrow('NAVER_CLIENT_ID and NAVER_CLIENT_SECRET must be set together');
  });

  it('treats empty compose defaults as "provider off"', () => {
    expect(() =>
      validateEnv({
        ...baseEnv,
        GOOGLE_CLIENT_ID: '',
        GOOGLE_CLIENT_SECRET: '',
        NAVER_CLIENT_ID: '',
        NAVER_CLIENT_SECRET: '',
        OAUTH_REDIRECT_BASE_URL: '',
      }),
    ).not.toThrow();
  });
});
