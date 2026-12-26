import 'server-only';

import { randomUUID } from 'node:crypto';
import { Redis } from '@upstash/redis';

type CacheEntry<T> = {
  value: T;
  expiresAt: number;
  upstreamFetchedAt: string | null;
};
export type CacheResult<T> = {
  value: T;
  dataOrigin: 'UPSTREAM' | 'CACHE' | 'UNKNOWN';
  upstreamFetchedAt: string | null;
  cacheHitAt: string | null;
};

export function isCacheResult<T>(value: unknown): value is CacheResult<T> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return 'value' in record
    && (record.dataOrigin === 'UPSTREAM' || record.dataOrigin === 'CACHE' || record.dataOrigin === 'UNKNOWN')
    && (record.upstreamFetchedAt === null || typeof record.upstreamFetchedAt === 'string')
    && (record.cacheHitAt === null || typeof record.cacheHitAt === 'string');
}

const memoryCache = new Map<string, CacheEntry<unknown>>();
const staleMemoryCache = new Map<string, unknown>();
const inFlight = new Map<string, Promise<unknown>>();
const warned = new Set<string>();
let redisClient: Redis | null | undefined;

function warnOnce(key: string, message: string, error?: unknown) {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(message, error);
}

function getRedisClient() {
  if (redisClient !== undefined) return redisClient;

  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) {
    warnOnce('missing-credentials', 'Upstash cache is not configured; using in-process caching.');
    redisClient = null;
    return redisClient;
  }

  try {
    redisClient = Redis.fromEnv();
  } catch (error) {
    warnOnce('client-init', 'Upstash client could not be initialized; using in-process caching.', error);
    redisClient = null;
  }
  return redisClient;
}

async function loadCachedData<T>(
  key: string,
  fetchFn: () => Promise<T>,
  ttl: number,
  forceRefresh = false,
): Promise<CacheResult<T>> {
  const now = Date.now();
  const cached = memoryCache.get(key) as CacheEntry<T> | undefined;
  const redis = getRedisClient();

  if (!forceRefresh && cached?.expiresAt && cached.expiresAt > now) return { value: cached.value as T, dataOrigin: 'CACHE', upstreamFetchedAt: cached.upstreamFetchedAt, cacheHitAt: new Date(now).toISOString() };

  if (!forceRefresh && redis) {
    try {
      const value = await redis.get<T>(key);
      if (value !== null) {
        const metadata = await redis.get<{ upstreamFetchedAt?: string }>(`${key}:metadata`).catch(() => null);
        const upstreamFetchedAt = metadata?.upstreamFetchedAt ?? null;
        memoryCache.set(key, { value, expiresAt: now + ttl * 1000, upstreamFetchedAt });
        staleMemoryCache.set(key, value);
        return { value, dataOrigin: 'CACHE', upstreamFetchedAt, cacheHitAt: new Date(now).toISOString() };
      }
    } catch (error) {
      warnOnce('read-failure', 'Upstash cache read failed; fetching the upstream value.', error);
    }
  }

  let lockToken: string | null = null;
  if (redis) {
    try {
      const token = randomUUID();
      const acquired = await redis.set(`${key}:refresh-lock`, token, { nx: true, ex: 15 });
      if (acquired === 'OK') {
        lockToken = token;
      } else {
        const staleValue = await redis.get<T>(`${key}:stale`);
        if (staleValue !== null) {
          staleMemoryCache.set(key, staleValue);
          const metadata = await redis.get<{ upstreamFetchedAt?: string }>(`${key}:metadata`).catch(() => null);
          const upstreamFetchedAt = metadata?.upstreamFetchedAt ?? null;
          memoryCache.set(key, { value: staleValue, expiresAt: now + Math.min(ttl, 5) * 1000, upstreamFetchedAt });
          return { value: staleValue, dataOrigin: 'CACHE', upstreamFetchedAt, cacheHitAt: new Date(now).toISOString() };
        }
      }
    } catch (error) {
      warnOnce('lock-failure', 'Upstash refresh lock failed; relying on in-process request coalescing.', error);
    }
  }

  try {
    const value = await fetchFn();
    const upstreamFetchedAt = new Date().toISOString();
    memoryCache.set(key, { value, expiresAt: Date.now() + ttl * 1000, upstreamFetchedAt });
    staleMemoryCache.set(key, value);

    if (redis) {
      try {
        await redis.set(key, value, { ex: ttl });
        await redis.set(`${key}:stale`, value, { ex: Math.max(ttl * 24, 86_400) });
        await redis.set(`${key}:metadata`, { upstreamFetchedAt }, { ex: Math.max(ttl * 24, 86_400) });
      } catch (error) {
        warnOnce('write-failure', 'Upstash cache write failed; retaining the in-process value.', error);
      }
    }
    return { value, dataOrigin: 'UPSTREAM', upstreamFetchedAt, cacheHitAt: null };
  } catch (error) {
    const staleMemoryValue = staleMemoryCache.get(key) as T | undefined;
    if (staleMemoryValue !== undefined) {
      warnOnce(`fetch-failure:${key}`, `Upstream request failed for ${key}; serving the in-process snapshot.`, error);
      const cachedEntry = memoryCache.get(key) as CacheEntry<T> | undefined;
      return { value: staleMemoryValue, dataOrigin: 'CACHE', upstreamFetchedAt: cachedEntry?.upstreamFetchedAt ?? null, cacheHitAt: new Date().toISOString() };
    }

    if (redis) {
      try {
        const staleRedisValue = await redis.get<T>(`${key}:stale`);
        if (staleRedisValue !== null) {
          staleMemoryCache.set(key, staleRedisValue);
          warnOnce(`fetch-failure:${key}`, `Upstream request failed for ${key}; serving the Redis snapshot.`, error);
          const metadata = await redis.get<{ upstreamFetchedAt?: string }>(`${key}:metadata`).catch(() => null);
          return { value: staleRedisValue, dataOrigin: 'CACHE', upstreamFetchedAt: metadata?.upstreamFetchedAt ?? null, cacheHitAt: new Date().toISOString() };
        }
      } catch (cacheError) {
        warnOnce('stale-read-failure', 'Upstash stale snapshot read failed.', cacheError);
      }
    }
    throw error;
  } finally {
    if (redis && lockToken) {
      try {
        await redis.eval(
          'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end',
          [`${key}:refresh-lock`],
          [lockToken],
        );
      } catch (error) {
        warnOnce('lock-release-failure', 'Upstash refresh lock will expire automatically.', error);
      }
    }
  }
}

export function getCachedDataWithMetadata<T>(
  key: string,
  fetchFn: () => Promise<T>,
  ttl: number,
  forceRefresh = false,
): Promise<CacheResult<T>> {
  const pending = inFlight.get(key);
  if (pending) return pending as Promise<CacheResult<T>>;

  const request = loadCachedData(key, fetchFn, ttl, forceRefresh);
  inFlight.set(key, request);
  return request.finally(() => {
    if (inFlight.get(key) === request) inFlight.delete(key);
  });
}

export function getCachedData<T>(key: string, fetchFn: () => Promise<T>, ttl: number, forceRefresh = false): Promise<T> {
  return getCachedDataWithMetadata(key, fetchFn, ttl, forceRefresh).then((result) => result.value);
}

export async function deleteCachedData(key: string): Promise<void> {
  memoryCache.delete(key);
  staleMemoryCache.delete(key);
  const redis = getRedisClient();
  if (!redis) return;
  try {
    await redis.del(key, `${key}:stale`, `${key}:refresh-lock`, `${key}:metadata`);
  } catch (error) {
    warnOnce(`delete-failure:${key}`, `Upstash cache cleanup failed for ${key}.`, error);
  }
}
