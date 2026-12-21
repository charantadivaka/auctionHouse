import { Inject, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import type { Redis } from 'ioredis';
import { Repository } from 'typeorm';
import { User } from '../../users/user.entity';
import { ACCESS_REVOKED_BEFORE_PREFIX } from '../auth.service';

export interface JwtPayload {
  sub: string;
  email: string;
  role: string;
  type?: string;
  iat?: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    @InjectRepository(User)
    private usersRepository: Repository<User>,
    @Optional() @Inject('REDIS_CLIENT') private readonly redis?: Redis,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey:
        configService.get<string>('JWT_SECRET') ||
        (() => {
          throw new Error('JWT_SECRET not set');
        })(),
    });
  }

  async validate(payload: JwtPayload): Promise<User> {
    if (payload?.type !== 'access' || !payload?.sub) {
      throw new UnauthorizedException('Invalid access token');
    }

    if (this.redis && typeof this.redis.get === 'function' && typeof payload.iat === 'number') {
      const revokedBeforeRaw = await this.redis
        .get(`${ACCESS_REVOKED_BEFORE_PREFIX}${payload.sub}`)
        .catch(() => null);
      if (revokedBeforeRaw !== null && /^\d+$/.test(revokedBeforeRaw)) {
        if (payload.iat <= Number(revokedBeforeRaw)) {
          throw new UnauthorizedException('Session has been revoked');
        }
      }
    }

    const user = await this.usersRepository.findOneBy({ id: payload.sub });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Account is inactive or suspended');
    }
    if (!user.isEmailVerified) {
      throw new UnauthorizedException('Please verify your email address');
    }
    return user;
  }
}
