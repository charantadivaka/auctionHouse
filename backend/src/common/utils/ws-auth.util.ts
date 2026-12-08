import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Socket } from 'socket.io';

export interface WsAccessPayload {
  sub: string;
  email?: string;
  role?: string;
  type?: string;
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
