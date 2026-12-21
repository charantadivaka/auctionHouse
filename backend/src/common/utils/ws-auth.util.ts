import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { Redis } from 'ioredis';
import { Socket } from 'socket.io';
import { Repository } from 'typeorm';
import { User } from '../../users/user.entity';

export const WS_USER_BANNED_KEY_PREFIX = 'user:banned:';

export interface WsAccessPayload {
  sub: string;
  email?: string;
  role?: string;
  type?: string;
  exp?: number;
}

export function isWsTokenExpired(user?: { exp?: number }): boolean {
  return typeof user?.exp === 'number' && user.exp * 1000 <= Date.now();
}

export async function isWsUserActive(
  userId: string,
  usersRepository: Repository<User>,
  redis?: Redis,
): Promise<boolean> {
  if (redis && typeof redis.get === 'function') {
    const banned = await redis.get(`${WS_USER_BANNED_KEY_PREFIX}${userId}`).catch(() => null);
    if (banned === '1') {
      return false;
    }
  }

  const user = await usersRepository.findOne({
    where: { id: userId },
    select: ['id', 'isActive', 'isEmailVerified'],
  });
  return Boolean(user && user.isActive && user.isEmailVerified);
}

export function extractWsToken(client: Socket): string | null {
  const authToken = client.handshake?.auth?.token;
  const headerAuth = client.handshake?.headers?.authorization;

  const raw =
    typeof authToken === 'string' && authToken.trim().length > 0
      ? authToken
      : typeof headerAuth === 'string' && headerAuth.trim().length > 0
        ? headerAuth
        : null;

  if (!raw) return null;

  const trimmed = raw.trim();
  const token = trimmed.startsWith('Bearer ') ? trimmed.slice(7).trim() : trimmed;
  return token.length > 0 ? token : null;
}

export function verifyWsAccessToken(
  jwtService: JwtService,
  configService: ConfigService,
  token: string,
): WsAccessPayload {
  const secret = configService.get<string>('JWT_SECRET');
  if (!secret) {
    throw new Error('JWT_SECRET not set');
  }

  const payload = jwtService.verify<WsAccessPayload>(token, { secret });
  if (payload?.type !== 'access' || !payload?.sub) {
    throw new Error('Invalid access token');
  }

  return payload;
}
