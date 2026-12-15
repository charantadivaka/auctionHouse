import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleStrategy } from './google.strategy';

describe('GoogleStrategy', () => {
  const configService = {
    get: jest.fn((_key: string, fallback?: string) => fallback),
  } as unknown as ConfigService;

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
