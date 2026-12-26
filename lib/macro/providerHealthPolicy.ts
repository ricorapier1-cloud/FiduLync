export type ProviderFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'EVENT';
export type ProviderFreshness = 'fresh' | 'stale' | 'down';
export type ProviderDataOrigin = 'UPSTREAM' | 'CACHE' | 'UNKNOWN';
const FRESH_MAX_AGE_MS: Record<ProviderFrequency, number> = {
  DAILY: 3 * 86_400_000, WEEKLY: 12 * 86_400_000,
  MONTHLY: 45 * 86_400_000, EVENT: 6 * 60 * 60_000,
};
const DOWN_MAX_AGE_MS: Record<ProviderFrequency, number> = {
  DAILY: 6 * 86_400_000, WEEKLY: 24 * 86_400_000,
  MONTHLY: 90 * 86_400_000, EVENT: 24 * 60 * 60_000,
};

/**
 * Resolve the latest successful retrieval independently from upstream success.
 * A cache hit proves the cache-backed provider path returned usable data, but
 * does not advance the upstream timestamp or claim a new observation.
 */
export function resolveProviderLastSuccessAt(input: {
  dataOrigin: ProviderDataOrigin;
  attemptedAt: string;
  upstreamFetchedAt?: string | null;
  cacheHitAt?: string | null;
  succeededAt?: string | null;
  previousLastSuccessAt?: string | null;
}): string | null {
  if (input.dataOrigin === 'UPSTREAM') {
    return input.upstreamFetchedAt ?? input.succeededAt ?? input.previousLastSuccessAt ?? null;
  }
  if (input.dataOrigin === 'CACHE') {
    return input.cacheHitAt ?? input.attemptedAt ?? input.previousLastSuccessAt ?? null;
  }
  return input.previousLastSuccessAt ?? null;
}

/** Pure cadence policy. Invalid or future timestamps fail closed to DOWN. */
export function classifyProviderFreshness(
  frequency: ProviderFrequency, lastSuccessAt: string | null | undefined, now = new Date(),
): ProviderFreshness {
  if (!lastSuccessAt) return 'down';
  const timestamp = Date.parse(lastSuccessAt);
  const age = now.getTime() - timestamp;
  if (!Number.isFinite(timestamp) || age < 0) return 'down';
  if (age <= FRESH_MAX_AGE_MS[frequency]) return 'fresh';
  if (age <= DOWN_MAX_AGE_MS[frequency]) return 'stale';
  return 'down';
}
