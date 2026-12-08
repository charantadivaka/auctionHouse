import type { Redis } from 'ioredis';

export interface LocalRateEntry {
  count: number;
  resetAt: number;
}

export async function checkWsRateLimit(
  redis: Redis | undefined,
  fallbackMap: Map<string, LocalRateEntry>,
  key: string,
  maxCount: number,
  windowSeconds: number,
): Promise<boolean> {
  if (redis) {
    try {
      const count = await redis.incr(key);
      if (count === 1) {
        await redis.expire(key, windowSeconds);
      }
      return count <= maxCount;
    } catch {
      // Fallback cleanly to per-process map if Redis is temporarily unavailable
    }
  }

  const now = Date.now();
  const entry = fallbackMap.get(key);
  if (!entry || entry.resetAt <= now) {
    fallbackMap.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
    return true;
  }
  if (entry.count >= maxCount) {
    return false;
  }
  entry.count += 1;
  return true;
}
