import 'server-only';

import { getSupabaseAdmin } from '@/lib/serverSupabase';

import { classifyProviderFreshness, type ProviderFrequency } from '@/lib/macro/providerHealthPolicy';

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
