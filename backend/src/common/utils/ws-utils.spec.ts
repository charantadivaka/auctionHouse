import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Socket } from 'socket.io';
import {
  extractWsToken,
  isWsTokenExpired,
  isWsUserActive,
  verifyWsAccessToken,
} from './ws-auth.util';
import {
  checkWsRateLimit,
  cleanupWsRateLimit,
  LocalRateEntry,
  WS_RATE_LIMIT_LUA,
} from './ws-rate-limit.util';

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

    expect(isWsTokenExpired({ exp: Math.floor(Date.now() / 1000) - 5 })).toBe(true);
    expect(isWsTokenExpired({ exp: Math.floor(Date.now() / 1000) + 60 })).toBe(false);
    expect(isWsTokenExpired({})).toBe(false);
  });

  it('isWsUserActive blocks users marked banned in Redis or inactive in DB', async () => {
    const usersRepo = { findOne: jest.fn() } as any;
    const redisBanned = { get: jest.fn().mockResolvedValue('1') } as any;

    expect(await isWsUserActive('u1', usersRepo, redisBanned)).toBe(false);
    expect(usersRepo.findOne).not.toHaveBeenCalled();

    const redisClear = { get: jest.fn().mockResolvedValue(null) } as any;
    usersRepo.findOne.mockResolvedValueOnce({ id: 'u1', isActive: false, isEmailVerified: true });
    expect(await isWsUserActive('u1', usersRepo, redisClear)).toBe(false);

    usersRepo.findOne.mockResolvedValueOnce({ id: 'u1', isActive: true, isEmailVerified: true });
    expect(await isWsUserActive('u1', usersRepo, redisClear)).toBe(true);
  });

  it('checkWsRateLimit executes the atomic Lua script with key and window TTL', async () => {
    const map = new Map<string, LocalRateEntry>();
    const redis = {
      eval: jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2).mockResolvedValueOnce(3),
    } as any;

    expect(await checkWsRateLimit(redis, map, 'ws_rate:bid:u1', 2, 10)).toBe(true);
    expect(await checkWsRateLimit(redis, map, 'ws_rate:bid:u1', 2, 10)).toBe(true);
    expect(await checkWsRateLimit(redis, map, 'ws_rate:bid:u1', 2, 10)).toBe(false);
    expect(redis.eval).toHaveBeenCalledTimes(3);
    expect(redis.eval).toHaveBeenNthCalledWith(1, WS_RATE_LIMIT_LUA, 1, 'ws_rate:bid:u1', '10');
    expect(WS_RATE_LIMIT_LUA).toContain("redis.call('INCR', KEYS[1])");
    expect(WS_RATE_LIMIT_LUA).toContain("redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))");
  });

  it('checkWsRateLimit falls back to in-memory map if Redis fails or is absent', async () => {
    const map = new Map<string, LocalRateEntry>();
    const brokenRedis = {
      eval: jest.fn().mockRejectedValue(new Error('Redis down')),
    } as any;

    expect(await checkWsRateLimit(brokenRedis, map, 'k1', 2, 10)).toBe(true);
    expect(await checkWsRateLimit(brokenRedis, map, 'k1', 2, 10)).toBe(true);
    expect(await checkWsRateLimit(brokenRedis, map, 'k1', 2, 10)).toBe(false);
  });

  it('checkWsRateLimit sweeps expired entries and cleanupWsRateLimit prunes stale keys without wiping active users', async () => {
    const now = Date.now();
    const map = new Map<string, LocalRateEntry>([
      ['ws_rate:bid:expired-user', { count: 5, resetAt: now - 1000 }],
      ['ws_rate:bid:active-user', { count: 3, resetAt: now + 10_000 }],
      ['ws_rate:bid:sock-1', { count: 1, resetAt: now + 10_000 }],
    ]);

    expect(await checkWsRateLimit(undefined, map, 'ws_rate:bid:new-user', 5, 10)).toBe(true);
    expect(map.has('ws_rate:bid:expired-user')).toBe(false);
    expect(map.has('ws_rate:bid:active-user')).toBe(true);
    expect(map.has('ws_rate:bid:new-user')).toBe(true);

    map.set('ws_rate:bid:stale-2', { count: 2, resetAt: now - 500 });
    cleanupWsRateLimit(map, 'ws_rate:bid', 'sock-1', 'active-user');
    expect(map.has('ws_rate:bid:sock-1')).toBe(false);
    expect(map.has('ws_rate:bid:stale-2')).toBe(false);
    expect(map.has('ws_rate:bid:active-user')).toBe(true);
  });
});
