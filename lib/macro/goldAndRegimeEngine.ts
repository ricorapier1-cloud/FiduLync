import 'server-only';

import { getCachedData } from '@/lib/redisCache';
import { getCboeVixHistory } from '@/lib/cboeVix';
import { getTreasuryYieldData } from '@/lib/treasuryData';
import type { MacroSnapshot } from '@/types/macro';
import { isObservationFresh } from '@/lib/macro/freshness';

type Observation = {
  date: string;
  value: number;
};

type FeedState = 'HEALTHY' | 'STALE' | 'UNAVAILABLE' | 'UNCONFIGURED';

export type DriverObservation = {
  seriesId: string;
  value: number | null;
  observationDate: string | null;
  retrievedAtUtc: string | null;
  latencyMs: number | null;
  state: FeedState;
  observationsUsed: number;
  zScore65: number | null;
};

export type GoldMacroContext = {
  generatedAtUtc: string;
  cftcReportDate: string | null;
  overallState: 'AVAILABLE' | 'INSUFFICIENT_EVIDENCE' | 'UNAVAILABLE';
  liquidityRegime:
    | 'RISK_ON_CARRY'
    | 'NEUTRAL_BALANCED'
    | 'RISK_OFF_DELEVERAGING'
    | 'INSUFFICIENT_EVIDENCE';
  goldBiasScore: number | null;
  evidenceCoveragePct: number;
  directionalVerdict:
    | 'BULLISH'
    | 'BEARISH'
    | 'NEUTRAL'
    | 'INSUFFICIENT_EVIDENCE';
  supportingEvidence: string[];
  contradictingEvidence: string[];
  invalidationTriggers: string[];
  drivers: {
    DFII10: DriverObservation;
    T10YIE: DriverObservation;
    DGS2: DriverObservation;
    DGS10: DriverObservation;
    DTB3: DriverObservation;
    BAMLH0A0HYM2: DriverObservation;
    VIXCLS: DriverObservation;
    twoYearMinusThreeMonthPct: number | null;
  };
  cot: {
    market: string;
    nonCommercialNet: number | null;
    percentile: number | null;
    sampleSize: number;
    reportDate: string | null;
    retrievedAtUtc: string | null;
    latencyMs: number | null;
    state: FeedState;
  };
  telemetry: {
    totalLatencyMs: number;
    fredLatencyMs: number | null;
    treasuryLatencyMs: number | null;
    cftcLatencyMs: number | null;
  };
  methodology: {
    rollingWindowObservations: 65;
    rollingZScoreFormula: string;
    dailyMacroSeriesCadence: 'PUBLISHED_DAILY';
    cftcCadence: 'WEEKLY';
    interpretation: string;
    scoreWeights: {
      DFII10RealYieldZ: 35;
      HighYieldOasZ: 20;
      T10YIE20ObservationChange: 15;
      DGS2MinusDTB3: 10;
      VIXCLS: 10;
      CFTCNetPosition: 10;
    };
  };
};

type TimedResult<T> = {
  value: T;
  latencyMs: number;
  retrievedAtUtc: string;
};

const FRED_SERIES = [
  'DFII10',
  'T10YIE',
  'DGS2',
  'DGS10',
  'DTB3',
  'BAMLH0A0HYM2',
  'VIXCLS',
] as const;

const FRED_WINDOW = 65;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseObservationRows(payload: unknown): Observation[] {
  if (!isRecord(payload) || !Array.isArray(payload.observations)) return [];
  return payload.observations.flatMap((raw): Observation[] => {
    if (!isRecord(raw) || typeof raw.date !== 'string') return [];
    const value = finiteNumber(raw.value);
    if (value === null || !/^\d{4}-\d{2}-\d{2}$/.test(raw.date)) return [];
    return [{ date: raw.date, value }];
  }).sort((left, right) => left.date.localeCompare(right.date));
}

type TimedFetchError = Error & { latencyMs: number };

function failedLatency(error: unknown): number | null {
  return isRecord(error) ? finiteNumber(error.latencyMs) : null;
}

async function timedFetch<T>(operation: () => Promise<T>): Promise<TimedResult<T>> {
  const started = performance.now();
  try {
    const value = await operation();
    return {
      value,
      latencyMs: Math.max(0, Math.round(performance.now() - started)),
      retrievedAtUtc: new Date().toISOString(),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Upstream request failed.';
    const failure = new Error(message) as TimedFetchError;
    failure.latencyMs = Math.max(0, Math.round(performance.now() - started));
    throw failure;
  }
}

async function fetchFredSeries(seriesId: typeof FRED_SERIES[number], apiKey: string): Promise<TimedResult<Observation[]>> {
  return timedFetch(async () => {
    const url = new URL('https://api.stlouisfed.org/fred/series/observations');
    url.searchParams.set('series_id', seriesId);
    url.searchParams.set('api_key', apiKey);
    url.searchParams.set('file_type', 'json');
    url.searchParams.set('sort_order', 'desc');
    url.searchParams.set('limit', '100');
    const start = new Date();
    start.setUTCDate(start.getUTCDate() - 365);
    url.searchParams.set('observation_start', start.toISOString().slice(0, 10));

    const response = await fetch(url, {
      cache: 'no-store',
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) throw new Error('FRED ' + seriesId + ' returned HTTP ' + response.status + '.');
    const observations = parseObservationRows(await response.json() as unknown)
      .sort((left, right) => right.date.localeCompare(left.date));
    if (observations.length === 0) throw new Error('FRED ' + seriesId + ' returned no usable observations.');
    return observations;
  });
}

function rollingZScore(observations: Observation[]): number | null {
  if (observations.length < FRED_WINDOW) return null;
  const window = observations.slice(0, FRED_WINDOW).map((item) => item.value);
  const mean = window.reduce((sum, value) => sum + value, 0) / window.length;
  const variance = window.reduce((sum, value) => sum + ((value - mean) ** 2), 0) / window.length;
  const standardDeviation = Math.sqrt(variance);
  if (!Number.isFinite(standardDeviation) || standardDeviation === 0) return null;
  return (window[0] - mean) / standardDeviation;
}

function makeUnavailableDriver(seriesId: string): DriverObservation {
  return {
    seriesId,
    value: null,
    observationDate: null,
    retrievedAtUtc: null,
    latencyMs: null,
    state: 'UNAVAILABLE',
    observationsUsed: 0,
    zScore65: null,
  };
}

function makeDriver(
  seriesId: typeof FRED_SERIES[number],
  result: TimedResult<Observation[]> | null,
): DriverObservation {
  if (!result) return makeUnavailableDriver(seriesId);
  const latest = result.value[0];
  if (!latest) return makeUnavailableDriver(seriesId);
  const state: FeedState = isObservationFresh(latest.date, 'DAILY') ? 'HEALTHY' : 'STALE';
  return {
    seriesId,
    value: latest.value,
    observationDate: latest.date,
    retrievedAtUtc: result.retrievedAtUtc,
    latencyMs: result.latencyMs,
    state,
    observationsUsed: result.value.length,
    zScore65: seriesId === 'DFII10' || seriesId === 'BAMLH0A0HYM2'
      ? rollingZScore(result.value)
      : null,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function latestChange(observations: Observation[], lookback: number): number | null {
  if (observations.length <= lookback) return null;
  return observations[0].value - observations[lookback].value;
}

function getGoldCot(snapshot: MacroSnapshot): GoldMacroContext['cot'] {
  const position = snapshot.cot.find((item) => item.market === 'GOLD');
  const fresh = snapshot.cotSource === 'provider'
    && position?.sampleSize !== undefined && position.sampleSize >= 52
    && position.percentile !== null && isObservationFresh(position.reportDate ?? '', 'WEEKLY');
  return {
    market: 'COMEX GOLD (088691)',
    nonCommercialNet: fresh ? position.netContracts : null,
    percentile: fresh ? position.percentile : null,
    sampleSize: position?.sampleSize ?? 0,
    reportDate: fresh ? position.reportDate ?? null : null,
    retrievedAtUtc: fresh ? snapshot.asOf : null,
    latencyMs: snapshot.providerLatencyMs?.CFTC ?? null,
    state: fresh ? 'HEALTHY' : position ? 'STALE' : 'UNAVAILABLE',
  };
}

function classifyRegime(
  realYieldZ: number | null,
  creditOasZ: number | null,
  vix: number | null,
  twoYearThreeMonthSpread: number | null,
): GoldMacroContext['liquidityRegime'] {
  if (realYieldZ === null || vix === null || twoYearThreeMonthSpread === null) return 'INSUFFICIENT_EVIDENCE';
  if (vix >= 30 || (realYieldZ !== null && realYieldZ > 0 && vix >= 22)
    || (creditOasZ !== null && ((creditOasZ >= 1.0 && vix >= 22) || creditOasZ >= 2.0))) {
    return 'RISK_OFF_DELEVERAGING';
  }
  if (creditOasZ !== null && creditOasZ <= 0.5 && vix < 20 && twoYearThreeMonthSpread >= -0.5) {
    return 'RISK_ON_CARRY';
  }
  return 'NEUTRAL_BALANCED';
}

export async function buildGoldMacroContext(snapshot: MacroSnapshot): Promise<GoldMacroContext> {
  const totalStarted = performance.now();
  const fredApiKey = process.env.FRED_DATA_STORAGE_PERMISSION_APPROVED?.trim().toLowerCase() !== 'false' ? process.env.FRED_API_KEY?.trim() ?? '' : '';

  const treasuryStarted = performance.now();
  const treasuryPromise = getCachedData('macro:us-treasury-yields-history-v2', getTreasuryYieldData, 60 * 60).catch(() => null);
  const cboeVixStarted = performance.now();
  const cboeVixPromise = getCachedData('macro:cboe-vix-history-v1', getCboeVixHistory, 60 * 60).catch(() => null);
  const fredPromises = fredApiKey
    ? FRED_SERIES.map(async (seriesId) => {
      try {
        return [seriesId, await getCachedData('xau:fred:' + seriesId + ':v1', () => fetchFredSeries(seriesId, fredApiKey), 15 * 60), null] as const;
      } catch (error) {
        return [seriesId, null, failedLatency(error)] as const;
      }
    })
    : FRED_SERIES.map(async (seriesId) => [seriesId, null, null] as const);

  const [fredResults, cboeVixResult, treasuryResult] = await Promise.all([
    Promise.all(fredPromises), cboeVixPromise, treasuryPromise,
  ]);
  const treasuryLatencyMs = Math.max(0, Math.round(performance.now() - treasuryStarted));

  const fredBySeries = new Map<string, TimedResult<Observation[]> | null>();
  for (const [seriesId, result] of fredResults) fredBySeries.set(seriesId, result);
  // Prefer the validated snapshot observation so gold research and the
  // cross-asset board use the same current CBOE vintage.
  const snapshotVix = snapshot.vix && isObservationFresh(snapshot.vix.observationDate, 'DAILY') ? snapshot.vix : null;
  if (snapshotVix) {
    fredBySeries.set('VIXCLS', {
      value: [
        { date: snapshotVix.observationDate, value: snapshotVix.value },
        ...snapshotVix.history.filter((item) => item.date !== snapshotVix.observationDate).map((item) => ({ date: item.date, value: item.value })),
      ].sort((left, right) => right.date.localeCompare(left.date)),
      latencyMs: Math.max(0, Math.round(performance.now() - cboeVixStarted)),
      retrievedAtUtc: snapshotVix.retrievedAtUtc,
    });
  } else if (cboeVixResult) {
    fredBySeries.set('VIXCLS', {
      value: cboeVixResult.history.map((item) => ({ date: item.date, value: item.value })),
      latencyMs: Math.max(0, Math.round(performance.now() - cboeVixStarted)),
      retrievedAtUtc: cboeVixResult.retrievedAtUtc,
    });
  }
  const snapshotTreasury = snapshot.usTreasury;
  const treasuryHistory = snapshotTreasury?.history?.length
    ? snapshotTreasury.history
    : treasuryResult?.history?.length
      ? treasuryResult.history
      : snapshotTreasury ? [{
        date: snapshotTreasury.observationDate,
        nominal2YPct: snapshotTreasury.nominal2YPct,
        nominal3MPct: snapshotTreasury.nominal3MPct,
        nominal10YPct: snapshotTreasury.nominal10YPct,
        real10YPct: snapshotTreasury.real10YPct,
        breakevenTenYearPct: snapshotTreasury.breakevenTenYearPct,
      }] : [];
  const treasuryRetrievedAtUtc = snapshotTreasury?.retrievedAtUtc ?? treasuryResult?.retrievedAtUtc ?? new Date().toISOString();
  const treasuryObservedLatencyMs = snapshotTreasury ? 0 : treasuryResult ? treasuryLatencyMs : null;
  const newestFirst = (items: Observation[]) => items.sort((left, right) => right.date.localeCompare(left.date));
  const treasurySeries: Record<string, Observation[]> = {
    DFII10: newestFirst(treasuryHistory.map((item) => ({ date: item.date, value: item.real10YPct }))),
    T10YIE: newestFirst(treasuryHistory.map((item) => ({ date: item.date, value: item.breakevenTenYearPct }))),
    DGS2: newestFirst(treasuryHistory.map((item) => ({ date: item.date, value: item.nominal2YPct }))),
    DGS10: newestFirst(treasuryHistory.map((item) => ({ date: item.date, value: item.nominal10YPct }))),
    DTB3: newestFirst(treasuryHistory.map((item) => ({ date: item.date, value: item.nominal3MPct }))),
  };
  if (treasuryHistory.length > 0) for (const [seriesId, observations] of Object.entries(treasurySeries)) {
    if (observations.length > 0 && (seriesId === 'DFII10' || !fredBySeries.get(seriesId))) {
      fredBySeries.set(seriesId, {
        value: observations,
        latencyMs: treasuryObservedLatencyMs ?? 0,
        retrievedAtUtc: treasuryRetrievedAtUtc,
      });
    }
  }
  const drivers = {
    DFII10: makeDriver('DFII10', fredBySeries.get('DFII10') ?? null),
    T10YIE: makeDriver('T10YIE', fredBySeries.get('T10YIE') ?? null),
    DGS2: makeDriver('DGS2', fredBySeries.get('DGS2') ?? null),
    DGS10: makeDriver('DGS10', fredBySeries.get('DGS10') ?? null),
    DTB3: makeDriver('DTB3', fredBySeries.get('DTB3') ?? null),
    BAMLH0A0HYM2: makeDriver('BAMLH0A0HYM2', fredBySeries.get('BAMLH0A0HYM2') ?? null),
    VIXCLS: makeDriver('VIXCLS', fredBySeries.get('VIXCLS') ?? null),
    twoYearMinusThreeMonthPct: null as number | null,
  };

  const dgs2 = fredBySeries.get('DGS2')?.value[0];
  const dtb3 = fredBySeries.get('DTB3')?.value[0];
  if (dgs2 && dtb3 && drivers.DGS2.state === 'HEALTHY' && drivers.DTB3.state === 'HEALTHY') {
    drivers.twoYearMinusThreeMonthPct = Number((dgs2.value - dtb3.value).toFixed(4));
  }

  if (!treasuryResult && snapshotTreasury) {
    for (const seriesId of ['DFII10', 'T10YIE', 'DGS2', 'DTB3'] as const) drivers[seriesId].latencyMs = null;
  }

  const cot = getGoldCot(snapshot);
  const cotReportDate = cot.reportDate;
  const fredLatencyValues = fredResults.flatMap(([, result, failureLatency]) => result ? [result.latencyMs] : failureLatency === null ? [] : [failureLatency]);
  const fredLatencyMs = fredLatencyValues.length
    ? Math.max(...fredLatencyValues)
    : null;
  const cftcLatencyMs = cot.latencyMs;
  const totalLatencyMs = Math.max(0, Math.round(performance.now() - totalStarted));

  const requiredDailySeries = ['DFII10', 'T10YIE', 'DGS2', 'DGS10', 'DTB3', 'VIXCLS'] as const;
  const requiredFeedsHealthy = Boolean(cot.state === 'HEALTHY'
    && requiredDailySeries.every((seriesId) => drivers[seriesId].state === 'HEALTHY' && drivers[seriesId].value !== null)
    && drivers.twoYearMinusThreeMonthPct !== null);

  const realYieldZ = drivers.DFII10.zScore65;
  const realYield = drivers.DFII10.value;
  const realYieldSignal = realYield === null ? null : realYield - 2.25;
  const creditOasZ = drivers.BAMLH0A0HYM2.state === 'HEALTHY' ? drivers.BAMLH0A0HYM2.zScore65 : null;
  const vix = drivers.VIXCLS.value;
  const breakevenChange = latestChange(fredBySeries.get('T10YIE')?.value ?? [], 20);
  const breakevenLevel = drivers.T10YIE.value;
  const forwardSpread = drivers.twoYearMinusThreeMonthPct;
  const cotNet = cot.nonCommercialNet;

  let goldBiasScore: number | null = null;
  let evidenceCoveragePct = 0;
  let directionalVerdict: GoldMacroContext['directionalVerdict'] = 'INSUFFICIENT_EVIDENCE';
  let liquidityRegime: GoldMacroContext['liquidityRegime'] = 'INSUFFICIENT_EVIDENCE';
  const supportingEvidence: string[] = [];
  const contradictingEvidence: string[] = [];
  const invalidationTriggers: string[] = [];

  if (requiredFeedsHealthy
    && realYield !== null
    && realYieldSignal !== null
    && vix !== null
    && breakevenLevel !== null
    && forwardSpread !== null
    && cotNet !== null) {
    const cotDirection = cot.percentile === null ? 0 : clamp((cot.percentile - 50) / 40, -1, 1);
    const components: Array<{ name: string; score: number; weight: number; evidence: string }> = [
      { name: '10Y real-yield pressure', weight: 35, score: -35 * clamp(realYieldSignal / 0.5, -1, 1), evidence: 'US Treasury 10Y TIPS real yield ' + realYield.toFixed(2) + '% (bearish-gold threshold 2.25%)' },
      { name: 'breakeven inflation', weight: 15, score: 15 * clamp((breakevenChange ?? (breakevenLevel - 2.0)) / 0.5, -1, 1), evidence: breakevenChange === null ? 'US Treasury 10Y breakeven level ' + breakevenLevel.toFixed(2) + '% (20-observation momentum unavailable)' : 'US Treasury 10Y breakeven 20-observation change ' + breakevenChange.toFixed(3) + ' percentage points' },
      { name: '2Y minus 3M curve', weight: 10, score: 10 * clamp(forwardSpread / 1.5, -1, 1), evidence: 'US Treasury 2Y minus 3M curve ' + forwardSpread.toFixed(3) + ' percentage points' },
      { name: 'volatility stress', weight: 10, score: 10 * clamp((vix - 20) / 20, -1, 1), evidence: 'CBOE VIX latest published value ' + vix.toFixed(2) },
      { name: 'CFTC non-commercial positioning', weight: 10, score: 10 * cotDirection, evidence: 'CFTC COMEX Gold non-commercial positioning at the ' + cot.percentile + 'th percentile (52-week sample)' },
    ];
    if (creditOasZ !== null && drivers.BAMLH0A0HYM2.state === 'HEALTHY') components.push({
      name: 'high-yield credit stress', weight: 20,
      score: 20 * clamp(creditOasZ / 3, -1, 1),
      evidence: 'ICE BofA US HY OAS 65-observation z-score ' + creditOasZ.toFixed(2),
    });
    evidenceCoveragePct = components.reduce((sum, item) => sum + item.weight, 0);
    goldBiasScore = Math.round(clamp(components.reduce((sum, item) => sum + item.score, 0), -100, 100));
    if (realYield > 2.25) goldBiasScore = Math.min(goldBiasScore, -20);
    directionalVerdict = realYield > 2.25
      ? 'BEARISH'
      : goldBiasScore >= 20
        ? 'BULLISH'
        : goldBiasScore <= -20
          ? 'BEARISH'
          : 'NEUTRAL';
    liquidityRegime = classifyRegime(realYieldSignal, creditOasZ, vix, forwardSpread);

    for (const component of components) {
      if (component.score >= 3) supportingEvidence.push(component.evidence);
      else if (component.score <= -3) contradictingEvidence.push(component.evidence);
    }
    if (realYield > 2.25 && !contradictingEvidence.some((item) => item.includes('bearish-gold threshold'))) {
      contradictingEvidence.push('US Treasury 10Y TIPS real yield ' + realYield.toFixed(2) + '% is above the 2.25% bearish-gold threshold.');
    }
    if (realYield > 2.25) invalidationTriggers.push('Real-yield headwind: reassess bearish gold exposure if the 10Y TIPS yield falls back below 2.25%.');
    if (realYield <= 2.25 && realYieldZ !== null && realYieldZ > 1) invalidationTriggers.push('Reassess bullish gold exposure if the DFII10 rolling z-score remains above +1.0.');
    if (creditOasZ > 1.5) invalidationTriggers.push('Reassess the risk-off interpretation if high-yield OAS normalizes below its rolling mean.');
    if (cotNet !== 0) invalidationTriggers.push('Reassess positioning confirmation after the next published CFTC COMEX Gold report.');
    if (creditOasZ === null) invalidationTriggers.push('High-yield credit-spread confirmation is unavailable; the score uses 80% of defined component weights.');
    if (invalidationTriggers.length === 0) invalidationTriggers.push('Reassess the score when any required official observation is revised or a new release is published.');
  }

  const anyEvidence = FRED_SERIES.some((seriesId) => drivers[seriesId].value !== null)
    || cot.reportDate !== null;
  const overallState = requiredFeedsHealthy && goldBiasScore !== null
    ? 'AVAILABLE'
    : anyEvidence ? 'INSUFFICIENT_EVIDENCE' : 'UNAVAILABLE';

  return {
    generatedAtUtc: new Date().toISOString(),
    cftcReportDate: cotReportDate,
    overallState,
    liquidityRegime,
    goldBiasScore,
    evidenceCoveragePct,
    directionalVerdict,
    supportingEvidence,
    contradictingEvidence,
    invalidationTriggers,
    drivers,
    cot,
    telemetry: {
      totalLatencyMs,
      fredLatencyMs,
      treasuryLatencyMs: treasuryObservedLatencyMs,
      cftcLatencyMs,
    },
    methodology: {
      rollingWindowObservations: FRED_WINDOW,
      rollingZScoreFormula: 'Z = (latest observation - arithmetic mean of latest 65 valid observations) / population standard deviation of those 65 observations.',
      dailyMacroSeriesCadence: 'PUBLISHED_DAILY',
      cftcCadence: 'WEEKLY',
      interpretation: 'Deterministic fundamental research heuristic, not a calibrated probability or trading instruction. The core score requires fresh Treasury nominal and real yields, breakeven inflation, CBOE VIX and a current CFTC 52-week positioning percentile. The 10Y real-yield level above 2.25% applies a bearish-gold directional override. A 65-observation z-score and 20-observation breakeven change are supplementary diagnostics, not hard data gates. High-yield OAS is an optional 20% input when approved FRED access is enabled. No broker quote, candle, or spread input enters the score.',
      scoreWeights: {
        DFII10RealYieldZ: 35,
        HighYieldOasZ: 20,
        T10YIE20ObservationChange: 15,
        DGS2MinusDTB3: 10,
        VIXCLS: 10,
        CFTCNetPosition: 10,
      },
    },
  };
}
