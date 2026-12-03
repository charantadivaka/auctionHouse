import { Module, Inject, OnModuleDestroy } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule, ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtStrategy } from './strategies/jwt.strategy';
import { GoogleStrategy } from './strategies/google.strategy';
import { User } from '../users/user.entity';
import { MailModule } from '../mail/mail.module';

const RedisClientProvider = {
  provide: 'REDIS_CLIENT',
  inject: [ConfigService],
  useFactory: (config: ConfigService) => {
    const password = config.get<string>('REDIS_PASSWORD');
    return new Redis({
      host: config.get<string>('REDIS_HOST', 'localhost'),
      port: config.get<number>('REDIS_PORT', 6379),
      ...(password ? { password } : {}),
      retryStrategy: (times: number) => Math.min(times * 100, 3000),
    });
  },
};

@Module({
  imports: [
    TypeOrmModule.forFeature([User]),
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
          signOptions: { expiresIn: configService.get<string>('JWT_EXPIRES_IN', '7d') } as any,
        };
      },
    }),
  ],
  providers: [AuthService, JwtStrategy, GoogleStrategy, RedisClientProvider],
  controllers: [AuthController],
  exports: [JwtModule, PassportModule],
})
export class AuthModule implements OnModuleDestroy {
  constructor(@Inject('REDIS_CLIENT') private readonly redis: Redis) {}

  async onModuleDestroy() {
    await this.redis.quit().catch(() => null);
  }
}
