import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Socket } from 'socket.io';
import { extractWsToken, verifyWsAccessToken } from './ws-auth.util';
import { checkWsRateLimit, LocalRateEntry } from './ws-rate-limit.util';

describe('ws-auth.util & ws-rate-limit.util', () => {
  it('extractWsToken prefers handshake auth.token over Authorization header and strips Bearer', () => {
    const sockAuth = {
      handshake: { auth: { token: 'Bearer tok-1' }, headers: { authorization: 'Bearer tok-2' } },
    } as unknown as Socket;
    expect(extractWsToken(sockAuth)).toBe('tok-1');

    const sockHeader = {
      handshake: { auth: { token: '   ' }, headers: { authorization: 'Bearer tok-2' } },
    } as unknown as Socket;
    expect(extractWsToken(sockHeader)).toBe('tok-2');

    const sockEmpty = { handshake: { auth: {}, headers: {} } } as unknown as Socket;
    expect(extractWsToken(sockEmpty)).toBeNull();
  });

  it('verifyWsAccessToken validates JWT_SECRET and enforces access token type', () => {
    const jwtService = { verify: jest.fn() } as unknown as JwtService;
    const missingSecret = { get: jest.fn(() => undefined) } as unknown as ConfigService;
    expect(() => verifyWsAccessToken(jwtService, missingSecret, 'tok')).toThrow(
      'JWT_SECRET not set',
    );

    const configService = { get: jest.fn(() => 'secret') } as unknown as ConfigService;
    (jwtService.verify as jest.Mock).mockReturnValueOnce({ sub: 'u1', type: 'otp_challenge' });
    expect(() => verifyWsAccessToken(jwtService, configService, 'tok')).toThrow(
      'Invalid access token',
    );

    (jwtService.verify as jest.Mock).mockReturnValueOnce({ sub: 'u1', type: 'access' });
    expect(verifyWsAccessToken(jwtService, configService, 'tok')).toEqual({
      sub: 'u1',
      type: 'access',
    });
  });

  it('checkWsRateLimit falls back to in-memory map if Redis fails or is absent', async () => {
    const map = new Map<string, LocalRateEntry>();
    const brokenRedis = {
      incr: jest.fn().mockRejectedValue(new Error('Redis down')),
    } as any;

    expect(await checkWsRateLimit(brokenRedis, map, 'k1', 2, 10)).toBe(true);
    expect(await checkWsRateLimit(brokenRedis, map, 'k1', 2, 10)).toBe(true);
    expect(await checkWsRateLimit(brokenRedis, map, 'k1', 2, 10)).toBe(false);
  });
});
