import { PassportStrategy } from '@nestjs/passport';
import { Strategy, VerifyCallback } from 'passport-google-oauth20';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, 'google') {
  constructor(configService: ConfigService) {
    super({
      clientID: configService.get<string>('GOOGLE_CLIENT_ID', 'placeholder-client-id'),
      clientSecret: configService.get<string>('GOOGLE_CLIENT_SECRET', 'placeholder-client-secret'),
      callbackURL: configService.get<string>(
        'GOOGLE_CALLBACK_URL',
        'http://localhost:3001/auth/google/callback',
      ),
      scope: ['email', 'profile'],
    });
  }

  async validate(
    accessToken: string,
    _refreshToken: string,
    profile: any,
    done: VerifyCallback,
  ): Promise<any> {
    const { name, emails, photos } = profile || {};
    const primaryEmail = Array.isArray(emails) ? emails[0] : undefined;
    if (!primaryEmail?.value || primaryEmail.verified === false) {
      return done(
        new UnauthorizedException('Google account must provide a verified email address'),
        false,
      );
    }

    const user = {
      email: primaryEmail.value,
      emailVerified: primaryEmail.verified !== false,
      firstName: name?.givenName || profile?.displayName || 'Google',
      lastName: name?.familyName || 'User',
      picture: photos?.[0]?.value || null,
      accessToken,
    };
    done(null, user);
  }
}
