import 'server-only';

import { createHash } from 'node:crypto';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { MACROLYNC_DAILY_SCORE_MODEL_VERSION } from '@/lib/macro/dailyScoreLedger';

// V2 adds the 3-trading-day horizon; V1 outcome rows remain untouched.
export const OUTCOME_MODEL_VERSION = 'ECB_REFERENCE_OUTCOME_V2';
const PRICE_SOURCE = 'FRANKFURTER_ECB_REFERENCE';
export const SCORE_OUTCOME_HORIZONS = [1, 3, 5, 20] as const;

type LedgerPriceRow = {
  id: string;
  symbol: string;
  snapshot_at_utc: string;
  price_reference_date: string | null;
  price_source: string | null;
  pair_price: number | null;
  total_score: number | null;
};

type ReferenceObservation = {
  region_code: string;
  observation_date: string;
  value: number;
  retrieved_at: string;
  source_hash: string;
};

type PairedPrice = {
  date: string;
  price: number;
  retrievedAtUtc: string;
  sourceHashes: string[];
};

export type ScoreOutcomeCollectionResult = {
  status: 'persisted' | 'skipped' | 'degraded';
  eligibleSnapshots: number;
  attemptedOutcomes: number;
  insertedOutcomes: number;
  reason?: string;
};

function hashEvidence(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function buildPairedPrices(
  symbol: string,
  referenceDate: string,
  snapshotAtUtc: string,
  observationsByDate: Map<string, Map<string, ReferenceObservation>>,
): PairedPrice[] {
  if (!/^[A-Z]{6}$/.test(symbol) || symbol === 'XAUUSD') return [];
  const base = symbol.slice(0, 3);
  const quote = symbol.slice(3, 6);
  const paired: PairedPrice[] = [];
  for (const [date, currencies] of [...observationsByDate.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (date <= referenceDate) continue;
    const baseObservation = base === 'EUR' ? null : currencies.get(base);
    const quoteObservation = quote === 'EUR' ? null : currencies.get(quote);
    const baseRate = base === 'EUR' ? 1 : baseObservation?.value;
    const quoteRate = quote === 'EUR' ? 1 : quoteObservation?.value;
    if (!isPositiveFinite(baseRate) || !isPositiveFinite(quoteRate)) continue;
    const retrievedTimes = [baseObservation?.retrieved_at, quoteObservation?.retrieved_at]
      .filter((value): value is string => typeof value === 'string')
      .map(Date.parse);
    if (!retrievedTimes.length) continue;
    const retrievedAtUtc = new Date(Math.max(...retrievedTimes)).toISOString();
    if (Date.parse(retrievedAtUtc) <= Date.parse(snapshotAtUtc)) continue;
    const price = quoteRate / baseRate;
    if (!isPositiveFinite(price)) continue;
    paired.push({
      date,
      price,
      retrievedAtUtc,
      sourceHashes: [baseObservation?.source_hash, quoteObservation?.source_hash]
        .filter((value): value is string => typeof value === 'string'),
    });
  }
  return paired;
}

/**
 * Measures forward close-to-close direction from independent ECB reference rates.
 * It deliberately leaves MFE/MAE NULL because daily reference rates do not contain
 * intraday or daily high/low path data.
 */
export async function persistMaturedScoreOutcomes(): Promise<ScoreOutcomeCollectionResult> {
  const db = getSupabaseAdmin();
  const { data: snapshots, error: snapshotError } = await db
    .from('macrolinc_daily_score_ledger')
    .select('id,symbol,snapshot_at_utc,price_reference_date,price_source,pair_price,total_score')
    .eq('record_type', 'REAL')
    .eq('snapshot_kind', 'DAILY')
    .eq('model_version', MACROLYNC_DAILY_SCORE_MODEL_VERSION)
    .eq('price_source', PRICE_SOURCE)
    .not('pair_price', 'is', null)
    .not('price_reference_date', 'is', null)
    .order('snapshot_at_utc', { ascending: true })
    .limit(1000);
  if (snapshotError) {
    return { status: 'degraded', eligibleSnapshots: 0, attemptedOutcomes: 0, insertedOutcomes: 0, reason: snapshotError.code ?? 'SCORE_OUTCOME_SNAPSHOT_READ_FAILED' };
  }
  const eligible = (snapshots ?? []) as LedgerPriceRow[];
  if (!eligible.length) return { status: 'skipped', eligibleSnapshots: 0, attemptedOutcomes: 0, insertedOutcomes: 0, reason: 'NO_ELIGIBLE_REAL_ECB_PRICED_SNAPSHOTS' };

  const earliestReferenceDate = eligible.reduce((earliest, row) =>
    row.price_reference_date && row.price_reference_date < earliest ? row.price_reference_date : earliest,
  eligible[0].price_reference_date ?? '9999-12-31');
  const { data: rawObservations, error: observationError } = await db
    .from('macro_observations')
    .select('region_code,observation_date,value,retrieved_at,source_hash')
    .eq('provider', 'Frankfurter / ECB reference')
    .eq('series_id', 'EUR_REFERENCE_FX_RATE')
    .gt('observation_date', earliestReferenceDate)
    .order('observation_date', { ascending: true })
    .limit(20000);
  if (observationError) {
    return { status: 'degraded', eligibleSnapshots: eligible.length, attemptedOutcomes: 0, insertedOutcomes: 0, reason: observationError.code ?? 'ECB_OUTCOME_PRICE_READ_FAILED' };
  }

  const observationsByDate = new Map<string, Map<string, ReferenceObservation>>();
  for (const raw of (rawObservations ?? []) as ReferenceObservation[]) {
    if (!/^[A-Z]{3}$/.test(raw.region_code) || !isPositiveFinite(raw.value)
      || !raw.observation_date || !Number.isFinite(Date.parse(raw.retrieved_at))) continue;
    const day = observationsByDate.get(raw.observation_date) ?? new Map<string, ReferenceObservation>();
    const current = day.get(raw.region_code);
    if (!current || Date.parse(raw.retrieved_at) > Date.parse(current.retrieved_at)) {
      day.set(raw.region_code, raw);
    }
    observationsByDate.set(raw.observation_date, day);
  }

  const outcomes: Array<Record<string, unknown>> = [];
  for (const snapshot of eligible) {
    if (!snapshot.price_reference_date || !isPositiveFinite(snapshot.pair_price)) continue;
    const paired = buildPairedPrices(snapshot.symbol, snapshot.price_reference_date, snapshot.snapshot_at_utc, observationsByDate);
    for (const horizon of SCORE_OUTCOME_HORIZONS) {
      if (paired.length < horizon) continue;
      const target = paired[horizon - 1];
      const forwardReturnPct = ((target.price / snapshot.pair_price) - 1) * 100;
      if (!Number.isFinite(forwardReturnPct)) continue;
      const directionCorrect = typeof snapshot.total_score === 'number' && snapshot.total_score !== 0 && forwardReturnPct !== 0
        ? Math.sign(snapshot.total_score) === Math.sign(forwardReturnPct)
        : null;
      const evidence = {
        snapshotId: snapshot.id,
        startPrice: snapshot.pair_price,
        startReferenceDate: snapshot.price_reference_date,
        target,
        path: paired.slice(0, horizon),
        source: PRICE_SOURCE,
        outcomeModelVersion: OUTCOME_MODEL_VERSION,
      };
      outcomes.push({
        score_snapshot_id: snapshot.id,
        horizon_trading_days: horizon,
        outcome_model_version: OUTCOME_MODEL_VERSION,
        price_source: PRICE_SOURCE,
        start_price: snapshot.pair_price,
        end_price: target.price,
        start_at_utc: snapshot.snapshot_at_utc,
        end_at_utc: target.retrievedAtUtc,
        forward_return_pct: Number(forwardReturnPct.toFixed(8)),
        max_favorable_excursion_pct: null,
        max_adverse_excursion_pct: null,
        observation_count: horizon,
        price_evidence_hash: hashEvidence(evidence),
        completeness: 'PARTIAL',
        direction_correct: directionCorrect,
        outcome_price: target.price,
        outcome_price_source: PRICE_SOURCE,
        outcome_reference_date: target.date,
      });
    }
  }
  if (!outcomes.length) {
    return { status: 'skipped', eligibleSnapshots: eligible.length, attemptedOutcomes: 0, insertedOutcomes: 0, reason: 'NO_MATURED_FORWARD_REFERENCE_PRICE_HORIZONS' };
  }

  const { data, error } = await db
    .from('macrolinc_score_outcomes')
    .upsert(outcomes, {
      onConflict: 'score_snapshot_id,horizon_trading_days,price_source,outcome_model_version',
      ignoreDuplicates: true,
    })
    .select('id');
  if (error) {
    return { status: 'degraded', eligibleSnapshots: eligible.length, attemptedOutcomes: outcomes.length, insertedOutcomes: 0, reason: error.code ?? 'SCORE_OUTCOME_PERSISTENCE_FAILED' };
  }
  return {
    status: 'persisted',
    eligibleSnapshots: eligible.length,
    attemptedOutcomes: outcomes.length,
    insertedOutcomes: Array.isArray(data) ? data.length : 0,
  };
}
