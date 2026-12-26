import type { Redis } from 'ioredis';

export interface LocalRateEntry {
  count: number;
  resetAt: number;
}

export const WS_RATE_LIMIT_LUA = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
elseif redis.call('TTL', KEYS[1]) == -1 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
end
return count
`.trim();

export async function checkWsRateLimit(
  redis: Redis | undefined,
  fallbackMap: Map<string, LocalRateEntry>,
  key: string,
  maxCount: number,
  windowSeconds: number,
): Promise<boolean> {
  if (redis) {
    try {
      const rawCount = await redis.eval(WS_RATE_LIMIT_LUA, 1, key, String(windowSeconds));
      return Number(rawCount) <= maxCount;
    } catch {
      // Fallback cleanly to per-process map if Redis is temporarily unavailable
    }
  }

  const now = Date.now();
  const entry = fallbackMap.get(key);
  if (!entry || entry.resetAt <= now) {
    // Sweep expired keys from the fallback map so entries do not accumulate unboundedly
    for (const [entryKey, entryValue] of fallbackMap.entries()) {
      if (entryValue.resetAt <= now) {
        fallbackMap.delete(entryKey);
      }
    }
    fallbackMap.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
    return true;
  }
  if (entry.count >= maxCount) {
    return false;
  }
  entry.count += 1;
  return true;
}

export function cleanupWsRateLimit(
  fallbackMap: Map<string, LocalRateEntry>,
  prefix: string,
  clientId: string,
  userId?: string,
): void {
  const now = Date.now();
  fallbackMap.delete(`${prefix}:${clientId}`);
  if (userId) {
    const userEntry = fallbackMap.get(`${prefix}:${userId}`);
    if (userEntry && userEntry.resetAt <= now) {
      fallbackMap.delete(`${prefix}:${userId}`);
    }
  }
  for (const [entryKey, entryValue] of fallbackMap.entries()) {
    if (entryValue.resetAt <= now) {
      fallbackMap.delete(entryKey);
    }
  }
}
