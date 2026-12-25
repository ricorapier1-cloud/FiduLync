import 'server-only';

import { getSupabaseAdmin } from '@/lib/serverSupabase';

import { classifyProviderFreshness, type ProviderFrequency } from '@/lib/macro/providerHealthPolicy';

type ProviderHealthInput = {
  provider: string;
  domain: string;
  tier: 'A' | 'B' | 'C' | 'INFRASTRUCTURE';
  attemptedAt: string;
  succeededAt?: string | null;
  dataOrigin?: 'UPSTREAM' | 'CACHE' | 'UNKNOWN';
  upstreamFetchedAt?: string | null;
  cacheHitAt?: string | null;
  dataOrigin?: 'UPSTREAM' | 'CACHE' | 'UNKNOWN';
  upstreamFetchedAt?: string | null;
  cacheHitAt?: string | null;
  lastObservationDate?: string | null;
  expectedFrequency: ProviderFrequency;
  error?: string | null;
  fallback?: string | null;
};

/** Server-side health telemetry only; never grants or denies trade execution. */
export async function recordProviderHealth(input: ProviderHealthInput): Promise<void> {
  const db = getSupabaseAdmin();
  const { data: previous, error: readError } = await db.from('macrolinc_provider_health')
    .select('last_success_at,last_upstream_success_at,last_cache_hit_at,last_observation_date').eq('provider', input.provider).maybeSingle();
  if (readError) throw new Error(`PROVIDER_HEALTH_READ_FAILED:${readError.code ?? 'UNKNOWN'}`);
  const dataOrigin = input.dataOrigin ?? 'UNKNOWN';
  const upstreamSuccessAt = dataOrigin === 'UPSTREAM' ? (input.upstreamFetchedAt ?? input.succeededAt ?? null) : (previous?.last_upstream_success_at ?? previous?.last_success_at ?? null);
  const cacheHitAt = dataOrigin === 'CACHE' ? (input.cacheHitAt ?? input.attemptedAt) : (previous?.last_cache_hit_at ?? null);
  const lastSuccessAt = upstreamSuccessAt ?? previous?.last_success_at ?? null;
  const lastObservationDate = input.lastObservationDate ?? previous?.last_observation_date ?? null;
  const { error } = await db.from('macrolinc_provider_health').upsert({
    provider: input.provider,
    domain: input.domain,
    tier: input.tier,
    last_attempt_at: input.attemptedAt,
    last_success_at: lastSuccessAt,
    last_upstream_success_at: upstreamSuccessAt,
    last_cache_hit_at: cacheHitAt,
    data_origin: dataOrigin,
    last_upstream_success_at: upstreamSuccessAt,
    last_cache_hit_at: cacheHitAt,
    data_origin: dataOrigin,
    last_observation_date: lastObservationDate,
    expected_frequency: input.expectedFrequency,
    freshness_status: classifyProviderFreshness(input.expectedFrequency, lastSuccessAt, new Date(input.attemptedAt)),
    error: input.error ?? null,
    fallback: input.fallback ?? null,
    updated_at: input.attemptedAt,
  }, { onConflict: 'provider' });
  if (error) throw new Error(`PROVIDER_HEALTH_PERSISTENCE_FAILED:${error.code ?? 'UNKNOWN'}`);
}
