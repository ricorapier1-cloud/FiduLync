import 'server-only';

import { createHash } from 'node:crypto';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { generatePairDossier, G8_PAIRS } from '@/lib/macro/dossierEngine';
import { calculateMacroConviction } from '@/lib/macro/macroConviction';
import { buildGoldMacroContext } from '@/lib/macro/goldAndRegimeEngine';
import type { MacroSnapshot } from '@/types/macro';
import { identifyTierOneReleasedEvent } from '@/lib/macro/tierOneEventClassifier';
import { isAdmissibleEcbReferencePrice } from '@/lib/macro/ecbReferencePrice';
import { evaluateScoreConfidencePolicy, classifyScoreComponentFreshness } from '@/lib/macro/scoreConfidencePolicy';

export const MACROLYNC_DAILY_SCORE_MODEL_VERSION = 'MACROLYNC_DAILY_SCORE_V1';

type LedgerRow = {
  score_date: string;
  symbol: string;
  snapshot_kind: 'DAILY' | 'EVENT';
  snapshot_key: string;
  snapshot_at_utc: string;
  event_id: string | null;
  event_released_at_utc: string | null;
  pair_price: number | null;
  total_score: number | null;
  source_manifest: Record<string, unknown>;
  coverage_pct: number | null;
  evidence_grade: 'VERIFIED' | 'PARTIAL' | 'INSUFFICIENT_EVIDENCE';
  model_version: string;
  generated_at_utc: string;
  source_as_of_utc: string;
  source_mode: 'provider' | 'partial';
  directional_bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'INSUFFICIENT_EVIDENCE';
  bias_score: number | null;
  macro_bias_score: number | null;
  conviction_score: number | null;
  macro_regime: string;
  confidence: 'HIGH' | 'MODERATE' | 'LOW' | 'VERY_LOW' | 'NEUTRAL' | 'STALE' | 'INSUFFICIENT_EVIDENCE';
  evidence_status: 'VERIFIED' | 'PARTIAL' | 'INSUFFICIENT_EVIDENCE';
  factors: Record<string, unknown>;
  provenance: Record<string, unknown>;
  evidence_hash: string;
  outcome_status: 'PENDING_OUTCOME' | 'INELIGIBLE';
  record_type: 'REAL' | 'TEST';
  component_breakdown: Record<string, unknown>;
  price_source: string | null;
  price_reference_date: string | null;
  price_retrieved_at_utc: string | null;
  risk_multiplier: number;
  lockout_until_utc: string | null;
  falsification: string[];
  freshness_summary: Record<string, unknown>;
  confidence_penalties: string[];
};

export type DailyScoreLedgerResult = {
  status: 'persisted' | 'skipped' | 'degraded';
  scoreDate: string;
  attemptedRows: number;
  insertedRows: number;
  modelVersion: string;
  reason?: string;
};

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function directionalBias(value: string): LedgerRow['directional_bias'] {
  if (value === 'BULLISH' || value === 'STRONG_BULLISH') return 'BULLISH';
  if (value === 'BEARISH' || value === 'STRONG_BEARISH') return 'BEARISH';
  if (value === 'NEUTRAL') return 'NEUTRAL';
  return 'INSUFFICIENT_EVIDENCE';
}

function finiteScore(value: number | null | undefined, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value))
    : null;
}

function buildSourceManifest(snapshot: MacroSnapshot, priceEvidence?: Record<string, unknown>, eventEvidence?: Record<string, unknown>): Record<string, unknown> {
  const observations: Array<Record<string, unknown>> = [];
  const observationPeriod = (value: string | undefined): string | null => {
    if (!value) return null;
    const quarter = /^(\\d{4})Q([1-4])$/.exec(value);
    if (quarter) return `${quarter[1]}-${String((Number(quarter[2]) - 1) * 3 + 1).padStart(2, '0')}-01`;
    const month = /^(\\d{4})-(0[1-9]|1[0-2])$/.exec(value);
    if (month) return `${month[1]}-${month[2]}-01`;
    if (/^\\d{4}$/.test(value)) return `${value}-01-01`;
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : null;
  };
  const add = (
    provider: string | undefined,
    seriesId: string,
    regionCode: string,
    observationDate: string | undefined,
    value: number | null | undefined,
    unit = 'percent',
  ) => {
    if (!provider || typeof value !== 'number' || !Number.isFinite(value)) return;
    const period = observationPeriod(observationDate);
    const sourceHash = period
      ? createHash('sha256').update([provider, seriesId, regionCode, period, String(value)].join('|')).digest('hex')
      : null;
    observations.push({
      provider,
      seriesId,
      regionCode,
      observationDate: period,
      value,
      unit,
      sourceHash,
      snapshotCapturedAtUtc: snapshot.asOf,
      retrievedAtUtc: null,
      retrievalTimestampReference: sourceHash ? 'macro_observations.retrieved_at via sourceHash' : null,
      officialReleaseTimestamp: null,
      vintageTimestamp: null,
      provenanceStatus: 'RETRIEVED_ONLY',
    });
  };

  for (const currency of snapshot.currencies) {
    add(currency.policyRateSource === 'provider' ? currency.policyRateProvider : undefined,
      'POLICY_RATE', currency.code, currency.policyRateObservationDate, currency.policyRate);
    add(currency.inflationSource === 'provider' ? currency.inflationProvider : undefined,
      'INFLATION_YOY', currency.code, currency.inflationObservationDate, currency.inflation);
    add(currency.gdpSource === 'provider' ? currency.gdpProvider ?? 'BEA' : undefined,
      'REAL_GDP_GROWTH_YOY', currency.code, currency.gdpObservationDate, currency.gdpGrowthYoY);
    add(currency.unemploymentSource === 'provider' ? currency.unemploymentProvider ?? 'BLS' : undefined,
      'UNEMPLOYMENT_RATE', currency.code, currency.unemploymentObservationDate, currency.unemploymentRate);
    add(currency.wageGrowthSource === 'provider' ? currency.wageGrowthProvider ?? 'BLS' : undefined,
      'WAGE_GROWTH_YOY', currency.code, currency.wageGrowthObservationDate, currency.wageGrowthYoY);
    const twoYearYieldProvider = currency.twoYearYieldProvider ?? (currency.code === 'EUR' ? 'ECB' : currency.code === 'USD' ? 'FRED' : undefined);
    add(currency.twoYearYieldSource === 'provider' ? twoYearYieldProvider : undefined,
      'SOVEREIGN_2Y_YIELD', currency.code, currency.twoYearYieldObservationDate, currency.twoYearYield);
    add(currency.tenYearYieldSource === 'provider' ? currency.tenYearYieldProvider : undefined,
      'SOVEREIGN_10Y_YIELD', currency.code, currency.tenYearYieldObservationDate, currency.tenYearYield);
    add(currency.forwardPolicyRateSource === 'provider' ? currency.forwardPolicyRateProvider : undefined,
      'POLICY_PATH_12M', currency.code, currency.forwardPolicyRateObservationDate, currency.forwardPolicyRate12m);
  }
  const cotProvider = process.env.COT_DATA_PROVIDER_LICENSE_APPROVED === 'true' && process.env.COT_DATA_PROVIDER_URL?.trim()
    ? 'Custom COT provider' : 'CFTC';
  for (const position of snapshot.cot) {
    add(cotProvider,
      'COT_NONCOMMERCIAL_NET', position.market, position.reportDate, position.netContracts, 'contracts');
  }
  for (const [currency, rate] of Object.entries(snapshot.ecbRates ?? {})) {
    add('Frankfurter / ECB reference', 'EUR_REFERENCE_FX_RATE', currency,
      snapshot.ecbRatesObservationDate, rate, 'units per EUR');
  }
  if (snapshot.usTreasury) {
    add('US TREASURY', 'US_TREASURY_NOMINAL_2Y', 'USD', snapshot.usTreasury.observationDate, snapshot.usTreasury.nominal2YPct);
    add('US TREASURY', 'US_TREASURY_NOMINAL_3M', 'USD', snapshot.usTreasury.observationDate, snapshot.usTreasury.nominal3MPct);
    add('US TREASURY', 'US_TREASURY_NOMINAL_10Y', 'USD', snapshot.usTreasury.observationDate, snapshot.usTreasury.nominal10YPct);
    add('US TREASURY', 'US_TREASURY_TIPS_10Y', 'USD', snapshot.usTreasury.observationDate, snapshot.usTreasury.real10YPct);
  }
  if (snapshot.vix) add('CBOE', 'CBOE_VIX_CLOSE', 'USD', snapshot.vix.observationDate, snapshot.vix.value, 'index points');
  if (snapshot.energyMarkets) {
    add('EIA', 'PET.RWTC.D', 'USD', snapshot.energyMarkets.wti.observationDate ?? undefined, snapshot.energyMarkets.wti.valueUsdPerBarrel, 'USD/barrel');
    add('EIA', 'PET.RBRTE.D', 'USD', snapshot.energyMarkets.brent.observationDate ?? undefined, snapshot.energyMarkets.brent.valueUsdPerBarrel, 'USD/barrel');
  }

  return {
    snapshotTimestampUtc: snapshot.asOf,
    providerSnapshotMode: snapshot.source,
    observations,
    providerStatus: (snapshot.providerStatus ?? []).map((provider) => ({
      name: provider.name,
      status: provider.status,
      latestObservationDate: provider.latestObservationDate ?? null,
      lastSuccessfulSyncUtc: provider.lastSuccessfulSyncUtc ?? null,
    })),
    priceEvidence: priceEvidence ?? { status: 'UNAVAILABLE', source: null, referenceDate: null },
    eventEvidence: eventEvidence ?? null,
    crossAsset: snapshot.crossAsset ?? null,
    usdBroadIndex: snapshot.usdBroadIndex ?? null,
    energyMarkets: snapshot.energyMarkets ?? null,
    regime: snapshot.regime ?? null,
    countryProfiles: snapshot.countryProfiles ?? null,
  };
}

export function deriveEcbReferencePairPrices(
  snapshot: MacroSnapshot,
  snapshotAtUtc: string,
): { pairPrices: Record<string, number>; pairPriceEvidence: Record<string, Record<string, unknown>> } {
  const pairPrices: Record<string, number> = {};
  const pairPriceEvidence: Record<string, Record<string, unknown>> = {};
  const rates = snapshot.ecbRates;
  const referenceDate = snapshot.ecbRatesObservationDate;
  const retrievedAtUtc = snapshot.ecbRatesRetrievedAtUtc;
  const admissible = rates && isAdmissibleEcbReferencePrice(referenceDate, retrievedAtUtc, snapshotAtUtc);
  if (!admissible) return { pairPrices, pairPriceEvidence };

  for (const symbol of G8_PAIRS) {
    if (symbol === 'XAUUSD' || !/^[A-Z]{6}$/.test(symbol)) continue;
    const base = symbol.slice(0, 3);
    const quote = symbol.slice(3, 6);
    const basePerEur = base === 'EUR' ? 1 : rates[base];
    const quotePerEur = quote === 'EUR' ? 1 : rates[quote];
    if (!(typeof basePerEur === 'number' && Number.isFinite(basePerEur) && basePerEur > 0)
      || !(typeof quotePerEur === 'number' && Number.isFinite(quotePerEur) && quotePerEur > 0)) continue;
    const price = quotePerEur / basePerEur;
    if (!Number.isFinite(price) || price <= 0) continue;
    pairPrices[symbol] = price;
    pairPriceEvidence[symbol] = {
      status: 'AVAILABLE',
      source: 'FRANKFURTER_ECB_REFERENCE',
      referenceDate,
      retrievedAtUtc,
      priceKind: 'DAILY_REFERENCE_NOT_EXECUTABLE',
      derivation: 'EUR_BASE_CURRENCY_CROSS_RATE',
    };
  }
  return { pairPrices, pairPriceEvidence };
}

function buildFxRow(snapshot: MacroSnapshot, symbol: string, scoreDate: string, generatedAtUtc: string, identity: { kind: 'DAILY' | 'EVENT'; key: string; eventId?: string; eventReleasedAtUtc?: string; pairPrice: number | null; recordType: 'REAL' | 'TEST'; priceEvidence?: Record<string, unknown>; eventEvidence?: Record<string, unknown> }): LedgerRow {
  const dossier = generatePairDossier(snapshot, symbol);
  const conviction = calculateMacroConviction(snapshot, symbol, new Date(generatedAtUtc));
  const sourceManifest = buildSourceManifest(snapshot, identity.priceEvidence, identity.eventEvidence);
  const manifestObservations = Array.isArray(sourceManifest.observations)
    ? sourceManifest.observations as Array<Record<string, unknown>> : [];
  const componentFreshness = manifestObservations.map((item) => classifyScoreComponentFreshness(item, new Date(generatedAtUtc)));
  const retrievedOnlyCount = manifestObservations.filter((item) => item.provenanceStatus === 'RETRIEVED_ONLY' || item.officialReleaseTimestamp == null || item.vintageTimestamp == null).length;
  const providerDown = (snapshot.providerStatus ?? []).some((item) => item.status === 'down' || item.status === 'DOWN');
  const sourceAge = Date.parse(generatedAtUtc) - Date.parse(snapshot.asOf);
  const policy = evaluateScoreConfidencePolicy({ score: dossier.biasScore, baseStrong: dossier.confidence === 'HIGH' || dossier.confidence === 'MODERATE', providerDown, scoreExpired: !Number.isFinite(Date.parse(snapshot.asOf)) || sourceAge > 86400000, componentFreshness });
  const confidence: LedgerRow['confidence'] = policy.confidence;
  const verified = confidence !== 'INSUFFICIENT_EVIDENCE';
  const evidenceStatus: LedgerRow['evidence_status'] = !verified
    ? 'INSUFFICIENT_EVIDENCE'
    : snapshot.source === 'provider' && confidence === 'HIGH' ? 'VERIFIED' : 'PARTIAL';
  const coverageInputs = [
    conviction.factors.twoYearYieldSpreadBps,
    conviction.factors.tenYearYieldSpreadBps,
    conviction.factors.policyRateSpreadBps,
    conviction.factors.realPolicyRateSpreadBps,
    conviction.factors.cotPercentileSpread,
  ];
  const coveragePct = Math.round(
    coverageInputs.filter((value) => typeof value === 'number' && Number.isFinite(value)).length
    / coverageInputs.length * 100,
  );
  const factors = {
    policyDiffBps: dossier.policyDiffBps,
    realPolicyRateDiffBps: dossier.realPolicyRateDiffBps,
    twoYearYieldDiffBps: dossier.twoYearYieldDiffBps,
    cotPercentileDiff: dossier.cotPercentileDiff,
    convictionFactors: conviction.factors,
    convictionBlockers: conviction.blockers,
    supportingEvidence: dossier.supportingEvidence,
    contradictingEvidence: dossier.contradictingEvidence,
    invalidationTriggers: dossier.invalidationTriggers,
  };
  const provenance = {
    snapshotAsOfUtc: snapshot.asOf,
    sourceManifest,
    priceEvidence: identity.priceEvidence ?? { status: 'UNAVAILABLE', source: null, referenceDate: null },
    sourceMode: snapshot.source,
    providerStatus: (snapshot.providerStatus ?? []).map((item) => ({
      name: item.name,
      status: item.status,
      latestObservationDate: item.latestObservationDate ?? null,
    })),
  };
  const prediction = {
    scoreDate, symbol, modelVersion: MACROLYNC_DAILY_SCORE_MODEL_VERSION,
    sourceAsOfUtc: snapshot.asOf, coveragePct, directionalBias: verified ? directionalBias(dossier.fundamentalBias) : 'INSUFFICIENT_EVIDENCE',
    biasScore: verified ? finiteScore(dossier.biasScore, -100, 100) : null,
    macroBiasScore: finiteScore(conviction.macroBiasScore, -100, 100),
    convictionScore: finiteScore(conviction.macroConvictionScore, 0, 100),
    macroRegime: dossier.macroRegime,
    confidence,
    evidenceStatus, factors, provenance,
  };
  return {
    score_date: scoreDate,
    symbol,
    snapshot_kind: identity.kind,
    snapshot_key: identity.key,
    snapshot_at_utc: generatedAtUtc,
    event_id: identity.eventId ?? null,
    event_released_at_utc: identity.eventReleasedAtUtc ?? null,
    pair_price: identity.pairPrice,
    total_score: prediction.biasScore,
    source_manifest: provenance,
    component_breakdown: factors,
    price_source: identity.pairPrice !== null && typeof identity.priceEvidence?.source === 'string' ? identity.priceEvidence.source : null,
    price_reference_date: identity.pairPrice !== null && typeof identity.priceEvidence?.referenceDate === 'string' ? identity.priceEvidence.referenceDate : null,
    price_retrieved_at_utc: identity.pairPrice !== null && typeof identity.priceEvidence?.retrievedAtUtc === 'string' ? identity.priceEvidence.retrievedAtUtc : null,
    risk_multiplier: policy.riskMultiplier,
    lockout_until_utc: null,
    falsification: dossier.invalidationTriggers,
    freshness_summary: { status: componentFreshness.includes('UNKNOWN') ? 'UNKNOWN' : componentFreshness.includes('STALE') ? 'STALE' : 'CLASSIFIED', components: componentFreshness, observations: manifestObservations.length, retrievedOnlyCount },
    confidence_penalties: policy.penalties,
    coverage_pct: coveragePct,
    evidence_grade: evidenceStatus,
    model_version: MACROLYNC_DAILY_SCORE_MODEL_VERSION,
    generated_at_utc: generatedAtUtc,
    source_as_of_utc: snapshot.asOf,
    source_mode: snapshot.source === 'provider' ? 'provider' : 'partial',
    directional_bias: prediction.directionalBias,
    bias_score: prediction.biasScore,
    macro_bias_score: prediction.macroBiasScore,
    conviction_score: prediction.convictionScore,
    macro_regime: dossier.macroRegime,
    confidence,
    evidence_status: evidenceStatus,
    factors,
    provenance,
    evidence_hash: digest(prediction),
    outcome_status: verified ? 'PENDING_OUTCOME' : 'INELIGIBLE',
    record_type: identity.recordType,
  };
}

function buildGoldRow(
  snapshot: MacroSnapshot,
  gold: Awaited<ReturnType<typeof buildGoldMacroContext>>,
  scoreDate: string,
  generatedAtUtc: string,
  identity: { kind: 'DAILY' | 'EVENT'; key: string; eventId?: string; eventReleasedAtUtc?: string; pairPrice: number | null; recordType: 'REAL' | 'TEST'; priceEvidence?: Record<string, unknown>; eventEvidence?: Record<string, unknown> },
): LedgerRow {
  const available = gold.overallState === 'AVAILABLE' && gold.goldBiasScore !== null;
  const sourceManifest = buildSourceManifest(snapshot, identity.priceEvidence, identity.eventEvidence);
  const manifestObservations = Array.isArray(sourceManifest.observations)
    ? sourceManifest.observations as Array<Record<string, unknown>> : [];
  const componentFreshness = manifestObservations.map((item) => classifyScoreComponentFreshness(item, new Date(generatedAtUtc)));
  const retrievedOnlyCount = manifestObservations.filter((item) => item.provenanceStatus === 'RETRIEVED_ONLY' || item.officialReleaseTimestamp == null || item.vintageTimestamp == null).length;
  const providerDown = (snapshot.providerStatus ?? []).some((item) => item.status === 'down' || item.status === 'DOWN');
  const sourceAge = Date.parse(generatedAtUtc) - Date.parse(snapshot.asOf);
  const policy = evaluateScoreConfidencePolicy({ score: available ? gold.goldBiasScore : null, baseStrong: available && gold.evidenceCoveragePct >= 75, providerDown, scoreExpired: !Number.isFinite(Date.parse(snapshot.asOf)) || sourceAge > 86400000, componentFreshness });
  const confidence: LedgerRow['confidence'] = policy.confidence;
  const evidenceStatus: LedgerRow['evidence_status'] = !available
    ? 'INSUFFICIENT_EVIDENCE'
    : snapshot.source === 'provider' && confidence === 'MODERATE' && gold.evidenceCoveragePct >= 100 ? 'VERIFIED' : 'PARTIAL';
  const factors = {
    evidenceCoveragePct: gold.evidenceCoveragePct,
    drivers: gold.drivers,
    cot: gold.cot,
    methodology: gold.methodology,
    supportingEvidence: gold.supportingEvidence,
    contradictingEvidence: gold.contradictingEvidence,
    invalidationTriggers: gold.invalidationTriggers,
  };
  const provenance = {
    snapshotAsOfUtc: snapshot.asOf,
    sourceManifest,
    priceEvidence: identity.priceEvidence ?? { status: 'UNAVAILABLE', source: null, referenceDate: null },
    sourceMode: snapshot.source,
    goldGeneratedAtUtc: gold.generatedAtUtc,
    cftcReportDate: gold.cftcReportDate,
  };
  const score = available ? finiteScore(gold.goldBiasScore, -100, 100) : null;
  const prediction = {
    scoreDate, symbol: 'XAUUSD', modelVersion: MACROLYNC_DAILY_SCORE_MODEL_VERSION,
    sourceAsOfUtc: snapshot.asOf, directionalBias: available ? directionalBias(gold.directionalVerdict) : 'INSUFFICIENT_EVIDENCE',
    biasScore: score, macroBiasScore: null, convictionScore: null,
    macroRegime: gold.liquidityRegime, confidence, evidenceStatus, factors, provenance,
  };
  return {
    score_date: scoreDate,
    symbol: 'XAUUSD',
    snapshot_kind: identity.kind,
    snapshot_key: identity.key,
    snapshot_at_utc: generatedAtUtc,
    event_id: identity.eventId ?? null,
    event_released_at_utc: identity.eventReleasedAtUtc ?? null,
    pair_price: identity.pairPrice,
    total_score: score,
    source_manifest: provenance,
    component_breakdown: factors,
    price_source: identity.pairPrice !== null && typeof identity.priceEvidence?.source === 'string' ? identity.priceEvidence.source : null,
    price_reference_date: typeof identity.priceEvidence?.referenceDate === 'string' ? identity.priceEvidence.referenceDate : null,
    price_retrieved_at_utc: typeof identity.priceEvidence?.retrievedAtUtc === 'string' ? identity.priceEvidence.retrievedAtUtc : null,
    risk_multiplier: policy.riskMultiplier,
    lockout_until_utc: null,
    falsification: gold.invalidationTriggers,
    freshness_summary: { status: componentFreshness.includes('UNKNOWN') ? 'UNKNOWN' : componentFreshness.includes('STALE') ? 'STALE' : 'CLASSIFIED', components: componentFreshness, observations: manifestObservations.length, retrievedOnlyCount },
    confidence_penalties: policy.penalties,
    coverage_pct: gold.evidenceCoveragePct,
    evidence_grade: evidenceStatus,
    model_version: MACROLYNC_DAILY_SCORE_MODEL_VERSION,
    generated_at_utc: generatedAtUtc,
    source_as_of_utc: snapshot.asOf,
    source_mode: snapshot.source === 'provider' ? 'provider' : 'partial',
    directional_bias: prediction.directionalBias,
    bias_score: score,
    macro_bias_score: null,
    conviction_score: null,
    macro_regime: gold.liquidityRegime,
    confidence,
    evidence_status: evidenceStatus,
    factors,
    provenance,
    evidence_hash: digest(prediction),
    outcome_status: available ? 'PENDING_OUTCOME' : 'INELIGIBLE',
    record_type: identity.recordType,
  };
}

/**
 * Called by the protected daily macro synchronization job. A unique
 * (UTC date, symbol, model version, snapshot kind and key) identity preserves the first daily snapshot;
 * retries are idempotent and never overwrite the original prediction.
 */
export async function persistDailyMacroScores(
  snapshot: MacroSnapshot,
  now = new Date(),
  identity: { kind?: 'DAILY' | 'EVENT'; key?: string; eventId?: string; eventReleasedAtUtc?: string; pairPrices?: Record<string, number>; pairPriceEvidence?: Record<string, Record<string, unknown>>; recordType?: 'REAL' | 'TEST'; eventEvidence?: Record<string, unknown> } = {},
): Promise<DailyScoreLedgerResult> {
  const scoreDate = now.toISOString().slice(0, 10);
  const generatedAtUtc = now.toISOString();
  const snapshotKind = identity.kind ?? 'DAILY';
  const recordType = identity.recordType ?? 'REAL';
  const snapshotKey = identity.key ?? (snapshotKind === 'DAILY' ? (recordType === 'TEST' ? 'TEST-DAILY' : 'DAILY') : identity.eventId ?? generatedAtUtc);
  if (snapshotKind === 'EVENT') {
    const releaseTime = identity.eventReleasedAtUtc ? Date.parse(identity.eventReleasedAtUtc) : Number.NaN;
    if (!identity.eventId || !Number.isFinite(releaseTime) || releaseTime > now.getTime() + 10_000) {
      throw new Error('EVENT_SNAPSHOT_REQUIRES_VERIFIED_EVENT_ID_AND_RELEASE_TIMESTAMP');
    }
  }
  const rowIdentity = (symbol: string) => {
    const priceEvidence = identity.pairPriceEvidence?.[symbol] ?? { status: 'UNAVAILABLE', source: null, referenceDate: null };
    const hasCompletePriceEvidence = typeof priceEvidence.source === 'string'
      && typeof priceEvidence.referenceDate === 'string'
      && typeof priceEvidence.retrievedAtUtc === 'string';
    return {
      kind: snapshotKind,
      key: snapshotKey,
      eventId: identity.eventId,
      eventReleasedAtUtc: identity.eventReleasedAtUtc,
      recordType,
      priceEvidence,
      eventEvidence: identity.eventEvidence,
      pairPrice: hasCompletePriceEvidence
        && typeof identity.pairPrices?.[symbol] === 'number'
        && Number.isFinite(identity.pairPrices[symbol])
        && identity.pairPrices[symbol] > 0 ? identity.pairPrices[symbol] : null,
    };
  };
  if (snapshot.source !== 'provider' && snapshot.source !== 'partial') {
    return {
      status: 'skipped', scoreDate, attemptedRows: 0, insertedRows: 0,
      modelVersion: MACROLYNC_DAILY_SCORE_MODEL_VERSION,
      reason: 'REFERENCE_OR_FALLBACK_DATA_IS_NOT_ELIGIBLE_FOR_DAILY_SCORE_HISTORY',
    };
  }
  if (!(process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())) {
    return {
      status: 'degraded', scoreDate, attemptedRows: G8_PAIRS.length, insertedRows: 0,
      modelVersion: MACROLYNC_DAILY_SCORE_MODEL_VERSION,
      reason: 'SUPABASE_SERVER_STORAGE_NOT_CONFIGURED',
    };
  }

  const gold = await buildGoldMacroContext(snapshot);
  const rows = G8_PAIRS.map((symbol) => symbol === 'XAUUSD'
    ? buildGoldRow(snapshot, gold, scoreDate, generatedAtUtc, rowIdentity(symbol))
    : buildFxRow(snapshot, symbol, scoreDate, generatedAtUtc, rowIdentity(symbol)));

  const db = getSupabaseAdmin();
  const writeRows = async (payload: LedgerRow[]) => db
    .from('macrolinc_daily_score_ledger')
    .upsert(payload, {
      onConflict: 'score_date,symbol,model_version,snapshot_kind,snapshot_key,record_type',
      ignoreDuplicates: true,
    })
    .select('id');
  let { data, error } = await writeRows(rows);
  let metadataOmitted = false;
  // Safe rollout order: old code/schema can still publish the legacy fields.
  // New metadata is omitted only for a recognized missing-column response;
  // this is reported DEGRADED so the deployment order problem is visible.
  if (error && (error.code === 'PGRST204' || error.code === '42703'
    || /column .* does not exist|could not find the .* column/i.test(error.message ?? ''))) {
    metadataOmitted = true;
    const legacyRows = rows.map((row) => {
      const legacy = { ...row };
      delete legacy.risk_multiplier;
      delete legacy.lockout_until_utc;
      delete legacy.falsification;
      delete legacy.freshness_summary;
      delete legacy.confidence_penalties;
      return legacy;
    });
    ({ data, error } = await writeRows(legacyRows));
  }
  if (error) {
    console.error('MacroLync daily score ledger persistence failed:', {
      code: error.code ?? 'DAILY_SCORE_LEDGER_WRITE_FAILED',
      message: error.message,
    });
    return {
      status: 'degraded', scoreDate, attemptedRows: rows.length, insertedRows: 0,
      modelVersion: MACROLYNC_DAILY_SCORE_MODEL_VERSION,
      reason: error.code ?? 'DAILY_SCORE_LEDGER_WRITE_FAILED',
    };
  }
  return {
    status: metadataOmitted ? 'degraded' : 'persisted',
    scoreDate,
    attemptedRows: rows.length,
    insertedRows: Array.isArray(data) ? data.length : 0,
    modelVersion: MACROLYNC_DAILY_SCORE_MODEL_VERSION,
    ...(metadataOmitted ? { reason: 'STEP2_LEDGER_COLUMNS_NOT_MIGRATED_LEGACY_FIELDS_ONLY' } : {}),
  };
}



export type TierOneEventSnapshotResult = {
  status: 'persisted' | 'skipped' | 'degraded';
  eventsDetected: number;
  eventsCaptured: number;
  attemptedRows: number;
  insertedRows: number;
  reason?: string;
};

/**
 * Captures a separate immutable snapshot when a verified high-impact Tier-1
 * calendar event has a published actual value. The calendar's scheduled time
 * is retained as a release-time proxy; the observed snapshot timestamp is
 * stored separately because the free calendar feed does not expose an
 * independently verified official release timestamp.
 */
export async function persistTierOneEventSnapshots(
  snapshot: MacroSnapshot,
): Promise<TierOneEventSnapshotResult> {
  const snapshotTime = Date.parse(snapshot.asOf);
  if (!Number.isFinite(snapshotTime)) {
    return {
      status: 'degraded', eventsDetected: 0, eventsCaptured: 0,
      attemptedRows: 0, insertedRows: 0, reason: 'INVALID_MACRO_SNAPSHOT_TIMESTAMP',
    };
  }

  const candidates = (snapshot.catalysts ?? [])
    .map((event) => identifyTierOneReleasedEvent(event, snapshot.asOf))
    .filter((event): event is NonNullable<typeof event> => event !== null);
  if (!candidates.length) {
    return {
      status: 'skipped', eventsDetected: 0, eventsCaptured: 0,
      attemptedRows: 0, insertedRows: 0, reason: 'NO_NEW_TIER1_RELEASED_EVENTS',
    };
  }

  const referencePrices = deriveEcbReferencePairPrices(snapshot, snapshot.asOf);
  let eventsCaptured = 0;
  let attemptedRows = 0;
  let insertedRows = 0;
  let degraded = false;

  for (const candidate of candidates) {
    const result = await persistDailyMacroScores(snapshot, new Date(snapshot.asOf), {
      kind: 'EVENT',
      key: candidate.snapshotKey,
      eventId: candidate.eventId,
      eventReleasedAtUtc: candidate.eventReleasedAtUtc,
      ...referencePrices,
      eventEvidence: {
        ...candidate.eventEvidence,
        calendarProvider: snapshot.calendarProvider ?? null,
        calendarSource: snapshot.calendarSource,
        calendarRetrievedAtUtc: snapshot.calendarRetrievedAtUtc ?? null,
      },
    });
    attemptedRows += result.attemptedRows;
    insertedRows += result.insertedRows;
    if (result.status === 'degraded') degraded = true;
    if (result.status === 'persisted') eventsCaptured += 1;
  }

  return {
    status: degraded ? 'degraded' : 'persisted',
    eventsDetected: candidates.length,
    eventsCaptured,
    attemptedRows,
    insertedRows,
    reason: degraded ? 'ONE_OR_MORE_TIER1_EVENT_SNAPSHOTS_FAILED' : undefined,
  };
}

export type TestCorrectionVerification = {
  status: 'verified' | 'unavailable' | 'degraded';
  originalId: string | null;
  correctionId: string | null;
  originalUnchanged: boolean;
  reason?: string;
};

/**
 * Creates one idempotent TEST-only correction record linked to the TEST daily
 * snapshot. It deliberately preserves the score values and proves that the
 * original evidence remains unchanged after a correction is appended.
 */
export async function createTestCorrectionLink(now = new Date()): Promise<TestCorrectionVerification> {
  const db = getSupabaseAdmin();
  const { data: original, error: readError } = await db
    .from('macrolinc_daily_score_ledger')
    .select('*')
    .eq('record_type', 'TEST')
    .eq('snapshot_kind', 'DAILY')
    .eq('symbol', 'EURUSD')
    .eq('model_version', MACROLYNC_DAILY_SCORE_MODEL_VERSION)
    .order('snapshot_at_utc', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (readError) return { status: 'degraded', originalId: null, correctionId: null, originalUnchanged: false, reason: readError.code ?? 'TEST_ORIGINAL_READ_FAILED' };
  if (!original) return { status: 'unavailable', originalId: null, correctionId: null, originalUnchanged: false, reason: 'TEST_SNAPSHOT_NOT_FOUND' };

  const correctionReason = 'PHASE1_TEST_ONLY_CORRECTION_LINK_VALIDATION; ORIGINAL_SCORE_EVIDENCE_UNCHANGED';
  const correctionTimestamp = now.toISOString();
  const correction = {
    score_date: original.score_date,
    symbol: original.symbol,
    model_version: original.model_version,
    generated_at_utc: correctionTimestamp,
    source_as_of_utc: original.source_as_of_utc,
    source_mode: original.source_mode,
    directional_bias: original.directional_bias,
    bias_score: original.bias_score,
    macro_bias_score: original.macro_bias_score,
    conviction_score: original.conviction_score,
    macro_regime: original.macro_regime,
    confidence: original.confidence,
    evidence_status: original.evidence_status,
    factors: original.factors,
    provenance: original.provenance,
    evidence_hash: digest({ originalEvidenceHash: original.evidence_hash, correctionReason, correctionTimestamp }),
    outcome_status: 'INELIGIBLE' as const,
    snapshot_kind: 'CORRECTION' as const,
    snapshot_key: 'TEST-CORRECTION-LINK',
    snapshot_at_utc: correctionTimestamp,
    event_id: null,
    event_released_at_utc: null,
    pair_price: original.pair_price,
    coverage_pct: original.coverage_pct,
    evidence_grade: original.evidence_grade,
    supersedes_id: original.id,
    correction_reason: correctionReason,
    total_score: original.total_score,
    source_manifest: original.source_manifest,
    component_breakdown: original.component_breakdown,
    price_source: original.price_source,
    price_reference_date: original.price_reference_date,
    price_retrieved_at_utc: original.price_retrieved_at_utc,
    record_type: 'TEST' as const,
  };

  const { data: inserted, error: insertError } = await db
    .from('macrolinc_daily_score_ledger')
    .upsert(correction, {
      onConflict: 'score_date,symbol,model_version,snapshot_kind,snapshot_key,record_type',
      ignoreDuplicates: true,
    })
    .select('id')
    .maybeSingle();
  if (insertError) return { status: 'degraded', originalId: original.id, correctionId: null, originalUnchanged: false, reason: insertError.code ?? 'TEST_CORRECTION_INSERT_FAILED' };

  let correctionId = inserted?.id ?? null;
  if (!correctionId) {
    const { data: existingCorrection, error: correctionReadError } = await db
      .from('macrolinc_daily_score_ledger')
      .select('id')
      .eq('record_type', 'TEST')
      .eq('snapshot_kind', 'CORRECTION')
      .eq('snapshot_key', 'TEST-CORRECTION-LINK')
      .eq('supersedes_id', original.id)
      .maybeSingle();
    if (correctionReadError) return { status: 'degraded', originalId: original.id, correctionId: null, originalUnchanged: false, reason: correctionReadError.code ?? 'TEST_CORRECTION_READ_FAILED' };
    correctionId = existingCorrection?.id ?? null;
  }

  const { data: originalAfter, error: verifyError } = await db
    .from('macrolinc_daily_score_ledger')
    .select('id,evidence_hash,total_score,bias_score')
    .eq('id', original.id)
    .maybeSingle();
  if (verifyError) return { status: 'degraded', originalId: original.id, correctionId, originalUnchanged: false, reason: verifyError.code ?? 'TEST_ORIGINAL_VERIFY_FAILED' };
  const originalUnchanged = Boolean(originalAfter
    && originalAfter.id === original.id
    && originalAfter.evidence_hash === original.evidence_hash
    && originalAfter.total_score === original.total_score
    && originalAfter.bias_score === original.bias_score);
  return {
    status: correctionId && originalUnchanged ? 'verified' : 'degraded',
    originalId: original.id,
    correctionId,
    originalUnchanged,
    reason: correctionId && originalUnchanged ? undefined : 'CORRECTION_LINK_OR_IMMUTABILITY_VERIFICATION_FAILED',
  };
}
