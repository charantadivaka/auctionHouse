import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { AuthProcessor } from './auth.processor';
import { JwtStrategy } from './strategies/jwt.strategy';
import { GoogleOAuthConfiguredGuard, GoogleStrategy } from './strategies/google.strategy';
import { User } from '../users/user.entity';
import { RefreshToken } from './refresh-token.entity';
import { MailModule } from '../mail/mail.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, RefreshToken]),
    BullModule.registerQueue({ name: 'auth' }),
    MailModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const secret = configService.get<string>('JWT_SECRET');
        if (!secret) {
          throw new Error('JWT_SECRET environment variable is not set. App cannot start.');
        }
        return {
          secret,
          signOptions: { expiresIn: configService.get<string>('JWT_EXPIRES_IN', '15m') } as any,
        };
      },
    }),
  ],
  providers: [AuthService, AuthProcessor, JwtStrategy, GoogleStrategy, GoogleOAuthConfiguredGuard],
  controllers: [AuthController],
  exports: [JwtModule, PassportModule],
})
export class AuthModule {}
