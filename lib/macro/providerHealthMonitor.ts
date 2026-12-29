import 'server-only';

import { getSupabaseAdmin } from '@/lib/serverSupabase';

import { classifyProviderFreshness, resolveProviderLastSuccessAt, type ProviderFrequency } from '@/lib/macro/providerHealthPolicy';
import { transitionBankOfCanadaFeedHealth, type BankOfCanadaFeed } from '@/lib/macro/bankOfCanadaFeedHealth';

type ProviderHealthInput = {
  provider: string;
  domain: string;
  tier: 'A' | 'B' | 'C' | 'INFRASTRUCTURE';
  attemptedAt: string;
  succeededAt?: string | null;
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
  const upstreamSuccessAt = dataOrigin === 'UPSTREAM' ? (input.upstreamFetchedAt ?? input.succeededAt ?? null) : (previous?.last_upstream_success_at ?? null);
  const cacheHitAt = dataOrigin === 'CACHE' ? (input.cacheHitAt ?? input.attemptedAt) : (previous?.last_cache_hit_at ?? null);
  const lastSuccessAt = resolveProviderLastSuccessAt({
    dataOrigin,
    attemptedAt: input.attemptedAt,
    upstreamFetchedAt: input.upstreamFetchedAt,
    cacheHitAt: input.cacheHitAt,
    succeededAt: input.succeededAt,
    previousLastSuccessAt: previous?.last_success_at ?? null,
  });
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
    last_observation_date: lastObservationDate,
    expected_frequency: input.expectedFrequency,
    freshness_status: classifyProviderFreshness(input.expectedFrequency, lastSuccessAt, new Date(input.attemptedAt)),
    error: input.error ?? null,
    fallback: input.fallback ?? null,
    updated_at: input.attemptedAt,
  }, { onConflict: 'provider' });
  if (error) throw new Error(`PROVIDER_HEALTH_PERSISTENCE_FAILED:${error.code ?? 'UNKNOWN'}`);
}


export async function recordBankOfCanadaFeedHealth(input: {
  feed: BankOfCanadaFeed;
  attemptedAtUtc: string;
  succeeded: boolean;
  observationDate?: string | null;
  staleThresholdExceeded: boolean;
  error?: string | null;
}): Promise<void> {
  const db = getSupabaseAdmin();
  const { data: previous, error: readError } = await db.from('macrolinc_provider_feed_health')
    .select('feed,last_attempt_at,last_success_at,consecutive_failures,stale_threshold_exceeded,latest_observation_date,last_error')
    .eq('feed', input.feed).maybeSingle();
  if (readError) throw new Error(`BOC_FEED_HEALTH_READ_FAILED:${readError.code ?? 'UNKNOWN'}`);
  const state = transitionBankOfCanadaFeedHealth({
    feed: input.feed,
    lastAttemptedAtUtc: previous?.last_attempt_at ?? null,
    lastSucceededAtUtc: previous?.last_success_at ?? null,
    consecutiveFailures: previous?.consecutive_failures ?? 0,
    staleThresholdExceeded: previous?.stale_threshold_exceeded ?? true,
    latestObservationDate: previous?.latest_observation_date ?? null,
    lastError: previous?.last_error ?? null,
  }, input);
  const { error } = await db.from('macrolinc_provider_feed_health').upsert({
    feed: state.feed,
    provider: 'BANK_OF_CANADA',
    last_attempt_at: state.lastAttemptedAtUtc,
    last_success_at: state.lastSucceededAtUtc,
    consecutive_failures: state.consecutiveFailures,
    stale_threshold_exceeded: state.staleThresholdExceeded,
    latest_observation_date: state.latestObservationDate,
    last_error: state.lastError,
    updated_at: input.attemptedAtUtc,
  }, { onConflict: 'feed' });
  if (error) throw new Error(`BOC_FEED_HEALTH_PERSIST_FAILED:${error.code ?? 'UNKNOWN'}`);
}

export async function getBankOfCanadaFeedHealthRecords(): Promise<Array<{
  feed: BankOfCanadaFeed;
  lastAttemptedAtUtc: string | null;
  lastSucceededAtUtc: string | null;
  consecutiveFailures: number;
  staleThresholdExceeded: boolean;
  latestObservationDate: string | null;
  lastError: string | null;
}>> {
  const db = getSupabaseAdmin();
  const { data, error } = await db.from('macrolinc_provider_feed_health')
    .select('feed,last_attempt_at,last_success_at,consecutive_failures,stale_threshold_exceeded,latest_observation_date,last_error');
  if (error) {
    console.warn('Bank of Canada per-feed health unavailable:', error.code ?? 'UNKNOWN');
    return [];
  }
  return (data ?? []).map((row) => ({
    feed: row.feed as BankOfCanadaFeed,
    lastAttemptedAtUtc: row.last_attempt_at ?? null,
    lastSucceededAtUtc: row.last_success_at ?? null,
    consecutiveFailures: row.consecutive_failures ?? 0,
    staleThresholdExceeded: row.stale_threshold_exceeded ?? true,
    latestObservationDate: row.latest_observation_date ?? null,
    lastError: row.last_error ?? null,
  }));
}
