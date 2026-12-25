import 'server-only';

import { getSupabaseAdmin } from '@/lib/serverSupabase';

export type ProviderFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'EVENT';
export type ProviderFreshness = 'fresh' | 'stale' | 'down';

type ProviderHealthInput = {
  provider: string;
  domain: string;
  tier: 'A' | 'B' | 'C' | 'INFRASTRUCTURE';
  attemptedAt: string;
  succeededAt?: string | null;
  lastObservationDate?: string | null;
  expectedFrequency: ProviderFrequency;
  error?: string | null;
  fallback?: string | null;
};

const FRESH_MAX_AGE_MS: Record<ProviderFrequency, number> = {
  DAILY: 3 * 86_400_000, WEEKLY: 12 * 86_400_000,
  MONTHLY: 45 * 86_400_000, EVENT: 6 * 60 * 60_000,
};
const DOWN_MAX_AGE_MS: Record<ProviderFrequency, number> = {
  DAILY: 6 * 86_400_000, WEEKLY: 24 * 86_400_000,
  MONTHLY: 90 * 86_400_000, EVENT: 24 * 60 * 60_000,
};

export function classifyProviderFreshness(
  frequency: ProviderFrequency,
  lastSuccessAt: string | null | undefined,
  now = new Date(),
): ProviderFreshness {
  if (!lastSuccessAt) return 'down';
  const timestamp = Date.parse(lastSuccessAt);
  const age = now.getTime() - timestamp;
  if (!Number.isFinite(timestamp) || age < 0) return 'down';
  if (age <= FRESH_MAX_AGE_MS[frequency]) return 'fresh';
  if (age <= DOWN_MAX_AGE_MS[frequency]) return 'stale';
  return 'down';
}

/** Server-side health telemetry only; never grants or denies trade execution. */
export async function recordProviderHealth(input: ProviderHealthInput): Promise<void> {
  const { error } = await getSupabaseAdmin().from('macrolinc_provider_health').upsert({
    provider: input.provider,
    domain: input.domain,
    tier: input.tier,
    last_attempt_at: input.attemptedAt,
    last_success_at: input.succeededAt ?? null,
    last_observation_date: input.lastObservationDate ?? null,
    expected_frequency: input.expectedFrequency,
    freshness_status: classifyProviderFreshness(input.expectedFrequency, input.succeededAt, new Date(input.attemptedAt)),
    error: input.error ?? null,
    fallback: input.fallback ?? null,
    updated_at: input.attemptedAt,
  }, { onConflict: 'provider' });
  if (error) throw new Error(`PROVIDER_HEALTH_PERSISTENCE_FAILED:${error.code ?? 'UNKNOWN'}`);
}
