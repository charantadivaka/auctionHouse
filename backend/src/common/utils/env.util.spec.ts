import { validateEnv } from './env.util';

const VALID_JWT_SECRET = 'a'.repeat(32);
const VALID_REFRESH_SECRET = 'b'.repeat(32);

describe('validateEnv', () => {
  it('accepts a valid minimal configuration and preserves unrelated environment variables', () => {
    const result = validateEnv({
      JWT_SECRET: VALID_JWT_SECRET,
      JWT_REFRESH_SECRET: VALID_REFRESH_SECRET,
      PATH: '/usr/bin:/bin',
    });

    expect(result.JWT_SECRET).toBe(VALID_JWT_SECRET);
    expect(result.JWT_REFRESH_SECRET).toBe(VALID_REFRESH_SECRET);
    expect(result.PATH).toBe('/usr/bin:/bin');
  });

  it('coerces port strings to numbers and normalizes enum casing', () => {
    const result = validateEnv({
      NODE_ENV: 'PRODUCTION',
      APP_PORT: '4000',
      DB_PORT: '5433',
      REDIS_PORT: '6380',
      SMTP_PORT: '465',
      COOKIE_SAME_SITE: 'None',
      DB_SYNCHRONIZE: 'FALSE',
      DB_MIGRATIONS_RUN: 'TRUE',
      JWT_SECRET: VALID_JWT_SECRET,
      JWT_REFRESH_SECRET: VALID_REFRESH_SECRET,
      JWT_EXPIRES_IN: '15m',
      FRONTEND_URL: 'http://localhost:3000',
      BACKEND_URL: 'http://localhost:3001',
      CORS_ORIGINS: 'http://localhost:3000, https://app.example.com',
    });

    expect(result.NODE_ENV).toBe('production');
    expect(result.APP_PORT).toBe(4000);
    expect(result.DB_PORT).toBe(5433);
    expect(result.REDIS_PORT).toBe(6380);
    expect(result.SMTP_PORT).toBe(465);
    expect(result.COOKIE_SAME_SITE).toBe('none');
    expect(result.DB_SYNCHRONIZE).toBe('false');
    expect(result.DB_MIGRATIONS_RUN).toBe('true');
  });

  it('treats empty strings for optional variables as unset', () => {
    const result = validateEnv({
      JWT_SECRET: VALID_JWT_SECRET,
      JWT_REFRESH_SECRET: VALID_REFRESH_SECRET,
      JWT_OTP_SECRET: '   ',
      REDIS_PASSWORD: '',
      SMTP_PORT: '',
      FRONTEND_URL: '',
      CORS_ORIGINS: '',
      COOKIE_SAME_SITE: '',
    });

    expect(result.JWT_SECRET).toBe(VALID_JWT_SECRET);
  });

  it('rejects missing, short, or identical JWT secrets without leaking secret values', () => {
    expect(() => validateEnv({})).toThrow(/JWT_SECRET/);

    expect(() =>
      validateEnv({
        JWT_SECRET: 'too-short-secret-value',
        JWT_REFRESH_SECRET: 'another-short-secret',
      }),
    ).toThrow(/at least 32 characters/);

    try {
      validateEnv({
        JWT_SECRET: VALID_JWT_SECRET,
        JWT_REFRESH_SECRET: VALID_JWT_SECRET,
      });
      fail('Expected validateEnv to throw');
    } catch (err: any) {
      expect(err.message).toContain('JWT_REFRESH_SECRET must be different from JWT_SECRET');
      expect(err.message).not.toContain(VALID_JWT_SECRET);
    }

    expect(() =>
      validateEnv({
        JWT_SECRET: VALID_JWT_SECRET,
        JWT_REFRESH_SECRET: VALID_REFRESH_SECRET,
        JWT_OTP_SECRET: 'short',
      }),
    ).toThrow(/JWT_OTP_SECRET/);
  });

  it('rejects invalid ports, enums, durations, and URLs', () => {
    expect(() =>
      validateEnv({
        JWT_SECRET: VALID_JWT_SECRET,
        JWT_REFRESH_SECRET: VALID_REFRESH_SECRET,
        NODE_ENV: 'staging',
        APP_PORT: '70000',
        DB_PORT: 'not-a-port',
        JWT_EXPIRES_IN: '15minutes',
        FRONTEND_URL: 'ftp://example.com',
        CORS_ORIGINS: 'http://localhost:3000, invalid-origin',
      }),
    ).toThrow(/Environment validation failed:/);
  });
});
