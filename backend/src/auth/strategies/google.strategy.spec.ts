import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  GoogleOAuthConfiguredGuard,
  GoogleStrategy,
  isGoogleOAuthConfigured,
} from './google.strategy';

describe('GoogleStrategy', () => {
  const configService = {
    get: jest.fn((_key: string, fallback?: string) => fallback),
  } as unknown as ConfigService;

  it('reports Google OAuth unconfigured for missing or placeholder credentials', () => {
    const missingCfg = { get: jest.fn(() => undefined) } as unknown as ConfigService;
    expect(isGoogleOAuthConfigured(missingCfg)).toBe(false);
    expect(() => new GoogleOAuthConfiguredGuard(missingCfg).canActivate()).toThrow(
      ServiceUnavailableException,
    );

    const placeholderCfg = {
      get: jest.fn((k: string) =>
        k === 'GOOGLE_CLIENT_ID' ? 'placeholder-client-id' : 'placeholder-client-secret',
      ),
    } as unknown as ConfigService;
    expect(isGoogleOAuthConfigured(placeholderCfg)).toBe(false);

    const configuredCfg = {
      get: jest.fn((k: string) => (k === 'GOOGLE_CLIENT_ID' ? 'real-id' : 'real-secret')),
    } as unknown as ConfigService;
    expect(isGoogleOAuthConfigured(configuredCfg)).toBe(true);
    expect(new GoogleOAuthConfiguredGuard(configuredCfg).canActivate()).toBe(true);
  });

  it('rejects Google profiles missing an email address', async () => {
    const strategy = new GoogleStrategy(configService);
    const done = jest.fn();

    await strategy.validate('acc', 'ref', { emails: [], name: {} }, done);

    expect(done).toHaveBeenCalledWith(expect.any(UnauthorizedException), false);
  });

  it('rejects Google profiles whose primary email is explicitly unverified', async () => {
    const strategy = new GoogleStrategy(configService);
    const done = jest.fn();

    await strategy.validate(
      'acc',
      'ref',
      { emails: [{ value: 'user@example.com', verified: false }], name: {} },
      done,
    );

    expect(done).toHaveBeenCalledWith(expect.any(UnauthorizedException), false);
  });

  it('extracts normalized user profile when Google email is present and verified', async () => {
    const strategy = new GoogleStrategy(configService);
    const done = jest.fn();

    await strategy.validate(
      'acc',
      'ref',
      {
        emails: [{ value: 'alice@example.com', verified: true }],
        name: { givenName: 'Alice', familyName: 'Smith' },
        photos: [{ value: 'https://lh3.googleusercontent.com/a.jpg' }],
      },
      done,
    );

    expect(done).toHaveBeenCalledWith(null, {
      email: 'alice@example.com',
      emailVerified: true,
      firstName: 'Alice',
      lastName: 'Smith',
      picture: 'https://lh3.googleusercontent.com/a.jpg',
      accessToken: 'acc',
    });
  });
});
