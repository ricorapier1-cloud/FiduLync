import type { MacroSnapshot } from '@/types/macro';
import { isFreshByCadence, isFreshInflationObservation } from './freshnessCadence.ts';
import { getFreshCotPosition } from './cotStatistics.ts';

export const G8_RELATIVE_VALUE_CURRENCIES = ['USD', 'EUR', 'JPY', 'GBP', 'CHF', 'AUD', 'CAD', 'NZD'] as const;
export type RegimeAlignment = 'ALIGNED' | 'DIVERGENT' | 'MIXED' | 'UNAVAILABLE';
export type VixRiskMultiplier = 0 | 0.5 | 1;

export type CurrencyRelativeValue = {
  currency: string;
  normalizedScore: number | null;
  status: 'AVAILABLE' | 'INSUFFICIENT_EVIDENCE';
  crowding: 'EXTREME_LONG' | 'EXTREME_SHORT' | 'NORMAL' | 'UNAVAILABLE';
  evidenceCoveragePct: number;
  blockers: string[];
};

export type MacroConvictionResult = {
  symbol: string;
  macroConvictionScore: number | null;
  macroBiasScore: number | null;
  regimeAlignment: RegimeAlignment;
  vixRiskMultiplier: VixRiskMultiplier | null;
  vix: number | null;
  liquidityWindow: 'LONDON' | 'NEW_YORK' | 'OFF_SESSION';
  liquidityWindowActive: boolean;
  direction: 'LONG_BASE' | 'SHORT_BASE' | 'NEUTRAL' | 'UNAVAILABLE';
  currencyStrength: CurrencyRelativeValue[];
  blockers: string[];
  factors: {
    twoYearYieldSpreadBps: number | null;
    tenYearYieldSpreadBps: number | null;
    policyRateSpreadBps: number | null;
    realPolicyRateSpreadBps: number | null;
    cotPercentileSpread: number | null;
    cotCrowdingGuard: 'APPLIED' | 'NOT_REQUIRED' | 'UNAVAILABLE';
  };
};

const COT_MARKET: Record<string, string> = {
  EUR: 'EUR', JPY: 'JPY', GBP: 'GBP', CHF: 'CHF', AUD: 'AUD', CAD: 'CAD', XAU: 'GOLD',
};

function validYield(
  snapshot: MacroSnapshot,
  currency: MacroSnapshot['currencies'][number] | undefined,
  tenor: 'two' | 'ten',
  nowTimestamp = Date.now(),
): number | null {
  if (!currency) return null;
  if (currency.code === 'USD' && snapshot.usTreasury?.source === 'US TREASURY'
    && isFreshByCadence(snapshot.usTreasury.observationDate, 'DAILY', nowTimestamp)) {
    const treasuryYield = tenor === 'two' ? snapshot.usTreasury.nominal2YPct : snapshot.usTreasury.nominal10YPct;
    if (Number.isFinite(treasuryYield)) return treasuryYield;
  }
  if (tenor === 'two') {
    return currency.twoYearYieldSource === 'provider'
    && isFreshByCadence(currency.twoYearYieldObservationDate, 'DAILY', nowTimestamp)
      && Number.isFinite(currency.twoYearYield) ? currency.twoYearYield! : null;
  }
  return currency.tenYearYieldSource === 'provider'
    && (isFreshByCadence(currency.tenYearYieldObservationDate, 'DAILY', nowTimestamp)
    || isFreshByCadence(currency.tenYearYieldObservationDate, 'MONTHLY', nowTimestamp))
    && Number.isFinite(currency.tenYearYield) ? currency.tenYearYield! : null;
}

function validPolicy(currency: MacroSnapshot['currencies'][number] | undefined, nowTimestamp = Date.now()): number | null {
  return currency?.policyRateSource === 'provider'
    && isFreshByCadence(currency.policyRateObservationDate, 'POLICY', nowTimestamp)
    && Number.isFinite(currency.policyRate) ? currency.policyRate : null;
}

function validInflation(currency: MacroSnapshot['currencies'][number] | undefined, nowTimestamp = Date.now()): number | null {
  return currency?.inflationSource === 'provider'
    && isFreshInflationObservation(currency.inflationObservationDate, currency.inflationProvider, nowTimestamp)
    && Number.isFinite(currency.inflation) ? currency.inflation : null;
}

function validCot(snapshot: MacroSnapshot, code: string, nowTimestamp = Date.now()) {
  const market = COT_MARKET[code];
  if (!market) return null;
  const item = getFreshCotPosition(snapshot, market, nowTimestamp);
  if (!item) return null;
  return item.percentile;
}

function utcMinuteOfDay(now: Date): number {
  return now.getUTCHours() * 60 + now.getUTCMinutes();
}

export function getQuantLiquidityWindow(now = new Date()): 'LONDON' | 'NEW_YORK' | 'OFF_SESSION' {
  const day = now.getUTCDay();
  if (day === 0 || day === 6) return 'OFF_SESSION';
  const minute = utcMinuteOfDay(now);
  if (minute >= 7 * 60 && minute < 11 * 60 + 30) return 'LONDON';
  if (minute >= 12 * 60 && minute < 16 * 60 + 30) return 'NEW_YORK';
  return 'OFF_SESSION';
}

function getVixMultiplier(snapshot: MacroSnapshot): { value: VixRiskMultiplier | null; vix: number | null; blocker: string | null } {
  const vix = snapshot.vix;
  if (!vix || !isFreshByCadence(vix.observationDate, 'DAILY')) {
    return { value: null, vix: null, blocker: 'FRESH_CBOE_VIX_REQUIRED' };
  }
  if (vix.value >= 28) return { value: 0, vix: vix.value, blocker: 'VIX_STRESS_LOCKOUT_28_OR_HIGHER' };
  if (vix.value >= 20) return { value: 0.5, vix: vix.value, blocker: null };
  return { value: 1, vix: vix.value, blocker: null };
}

function crowdingState(percentile: number | null): CurrencyRelativeValue['crowding'] {
  if (percentile === null) return 'UNAVAILABLE';
  if (percentile >= 90) return 'EXTREME_LONG';
  if (percentile <= 10) return 'EXTREME_SHORT';
  return 'NORMAL';
}

export function getEightCurrencyRelativeValue(snapshot: MacroSnapshot, nowTimestamp = Date.now()): CurrencyRelativeValue[] {
  const source = G8_RELATIVE_VALUE_CURRENCIES.map((currency) => {
    const item = snapshot.currencies.find((entry) => entry.code === currency);
    const policy = validPolicy(item, nowTimestamp);
    const inflation = validInflation(item, nowTimestamp);
    const two = validYield(snapshot, item, 'two', nowTimestamp);
    const ten = validYield(snapshot, item, 'ten', nowTimestamp);
    const cot = validCot(snapshot, currency, nowTimestamp);
    const blockers: string[] = [];
    if (policy === null) blockers.push('FRESH_PROVIDER_POLICY_RATE_MISSING');
    if (inflation === null) blockers.push('FRESH_PROVIDER_CPI_INFLATION_MISSING');
    if (two === null) blockers.push('FRESH_PROVIDER_2Y_SOVEREIGN_YIELD_MISSING');
    if (ten === null) blockers.push('FRESH_PROVIDER_10Y_SOVEREIGN_YIELD_MISSING');
    return { currency, two, ten, policy, inflation, cot, blockers, coreAvailable: policy !== null && inflation !== null };
  });
  const raw = source.filter((item) => item.coreAvailable).map((item) => {
    const factors = [
      { value: item.policy! - item.inflation!, weight: 0.5 },
      ...(item.two === null ? [] : [{ value: item.two, weight: 0.2 }]),
      ...(item.ten === null ? [] : [{ value: item.ten, weight: 0.2 }]),
      ...(item.cot === null ? [] : [{ value: (item.cot - 50) / 10, weight: 0.1 }]),
    ];
    const availableWeight = factors.reduce((sum, factor) => sum + factor.weight, 0);
    return {
      currency: item.currency,
      score: factors.reduce((sum, factor) => sum + factor.value * factor.weight, 0) / availableWeight
        * (item.cot !== null && (item.cot >= 90 || item.cot <= 10) ? 0.5 : 1),
      crowding: crowdingState(item.cot),
      evidenceCoveragePct: Math.round(availableWeight * 100),
    };
  });
  const mean = raw.reduce((sum, item) => sum + item.score, 0) / raw.length;
  const deviation = Math.sqrt(raw.reduce((sum, item) => sum + (item.score - mean) ** 2, 0) / raw.length);
  const normalizedByCurrency = new Map<string, number>();
  if (!Number.isFinite(deviation) || deviation <= 1e-9) {
    for (const item of raw) normalizedByCurrency.set(item.currency, 0);
  } else {
    for (const item of raw) {
      normalizedByCurrency.set(item.currency,
        Math.round(Math.max(-100, Math.min(100, ((item.score - mean) / (2 * deviation)) * 100))));
    }
  }
  const evidenceByCurrency = new Map(raw.map((item) => [item.currency, item]));
  return source.map((item) => {
    const evidence = evidenceByCurrency.get(item.currency);
    return {
      currency: item.currency,
      normalizedScore: evidence ? normalizedByCurrency.get(item.currency)! : null,
      status: evidence ? 'AVAILABLE' as const : 'INSUFFICIENT_EVIDENCE' as const,
      crowding: crowdingState(item.cot),
      evidenceCoveragePct: evidence?.evidenceCoveragePct ?? 0,
      blockers: item.blockers,
    };
  });
}

export function calculateMacroConviction(snapshot: MacroSnapshot, symbol: string, now = new Date()): MacroConvictionResult {
  const normalized = symbol.trim().toUpperCase();
  const base = normalized.slice(0, 3);
  const quote = normalized.slice(3, 6);
  const nowTimestamp = now.getTime();
  const baseCurrency = snapshot.currencies.find((item) => item.code === base);
  const quoteCurrency = snapshot.currencies.find((item) => item.code === quote);
  const base2Y = validYield(snapshot, baseCurrency, 'two', nowTimestamp);
  const quote2Y = validYield(snapshot, quoteCurrency, 'two', nowTimestamp);
  const base10Y = validYield(snapshot, baseCurrency, 'ten', nowTimestamp);
  const quote10Y = validYield(snapshot, quoteCurrency, 'ten', nowTimestamp);
  const basePolicy = validPolicy(baseCurrency, nowTimestamp);
  const quotePolicy = validPolicy(quoteCurrency, nowTimestamp);
  const baseInflation = validInflation(baseCurrency, nowTimestamp);
  const quoteInflation = validInflation(quoteCurrency, nowTimestamp);
  const baseCot = validCot(snapshot, base, nowTimestamp);
  const quoteCot = validCot(snapshot, quote, nowTimestamp);
  const vix = getVixMultiplier(snapshot);
  const blockers: string[] = [];
  if (base2Y === null || quote2Y === null) blockers.push('PAIR_2Y_SOVEREIGN_YIELD_SPREAD_UNAVAILABLE');
  if (base10Y === null || quote10Y === null) blockers.push('PAIR_10Y_SOVEREIGN_YIELD_SPREAD_UNAVAILABLE');
  if (basePolicy === null || quotePolicy === null) blockers.push('PAIR_POLICY_RATE_SPREAD_UNAVAILABLE');
  if (baseInflation === null || quoteInflation === null) blockers.push('PAIR_CPI_INFLATION_SPREAD_UNAVAILABLE');
  const baseCotRequired = Boolean(COT_MARKET[base]);
  const quoteCotRequired = Boolean(COT_MARKET[quote]);
  if ((baseCotRequired && baseCot === null) || (quoteCotRequired && quoteCot === null)) {
    blockers.push('PAIR_COT_PERCENTILE_CROWDING_INPUT_UNAVAILABLE');
  }
  if (vix.value === null) blockers.push(vix.blocker ?? 'FRESH_VIX_UNAVAILABLE');
  if (vix.value === 0) blockers.push(vix.blocker ?? 'VIX_STRESS_LOCKOUT');

  const twoYearYieldSpreadBps = base2Y !== null && quote2Y !== null ? Math.round((base2Y - quote2Y) * 100) : null;
  const tenYearYieldSpreadBps = base10Y !== null && quote10Y !== null ? Math.round((base10Y - quote10Y) * 100) : null;
  const policyRateSpreadBps = basePolicy !== null && quotePolicy !== null ? Math.round((basePolicy - quotePolicy) * 100) : null;
  const realPolicyRateSpreadBps = basePolicy !== null && baseInflation !== null && quotePolicy !== null && quoteInflation !== null
    ? Math.round(((basePolicy - baseInflation) - (quotePolicy - quoteInflation)) * 100) : null;
  const cotPercentileSpread = baseCot !== null && quoteCot !== null ? baseCot - quoteCot
    : baseCot !== null ? baseCot - 50 : quoteCot !== null ? 50 - quoteCot : null;
  const regimeSpreads = [twoYearYieldSpreadBps, tenYearYieldSpreadBps, policyRateSpreadBps, realPolicyRateSpreadBps];
  const regimeAlignment: RegimeAlignment = regimeSpreads.some((value) => value === null)
    ? 'UNAVAILABLE'
    : regimeSpreads.every((value) => Math.sign(value!) === Math.sign(regimeSpreads[0]!))
      && Math.sign(regimeSpreads[0]!) !== 0 ? 'ALIGNED'
      : regimeSpreads.some((value) => value! > 0) && regimeSpreads.some((value) => value! < 0)
        ? 'DIVERGENT' : 'MIXED';

  const baseCrowded = baseCot !== null && (baseCot >= 90 || baseCot <= 10);
  const quoteCrowded = quoteCot !== null && (quoteCot >= 90 || quoteCot <= 10);
  const crowdingPenalty = baseCrowded && quoteCrowded ? 0.25 : baseCrowded || quoteCrowded ? 0.5 : 1;
  const requiredCotMissing = (baseCotRequired && baseCot === null) || (quoteCotRequired && quoteCot === null);
  const crowdingGuard: MacroConvictionResult['factors']['cotCrowdingGuard'] = requiredCotMissing
    ? 'UNAVAILABLE' : baseCrowded || quoteCrowded ? 'APPLIED' : 'NOT_REQUIRED';

  let macroBiasScore: number | null = null;
  if (!requiredCotMissing && twoYearYieldSpreadBps !== null && tenYearYieldSpreadBps !== null
    && policyRateSpreadBps !== null && realPolicyRateSpreadBps !== null) {
    const directionalFactors =
      0.25 * Math.tanh(twoYearYieldSpreadBps / 100)
      + 0.25 * Math.tanh(tenYearYieldSpreadBps / 150)
      + 0.15 * Math.tanh(policyRateSpreadBps / 100)
      + 0.2 * Math.tanh(realPolicyRateSpreadBps / 100);
    const cotFactor = cotPercentileSpread === null ? 0 : 0.15 * Math.tanh(cotPercentileSpread / 25);
    const composite = (directionalFactors + cotFactor) / (cotPercentileSpread === null ? 0.85 : 1);
    const alignmentPenalty = regimeAlignment === 'ALIGNED' ? 1 : regimeAlignment === 'MIXED' ? 0.75 : 0.5;
    macroBiasScore = Math.round(Math.max(-100, Math.min(100,
      composite * 100 * alignmentPenalty * crowdingPenalty)));
  }

  let macroConvictionScore: number | null = null;
  let direction: MacroConvictionResult['direction'] = 'UNAVAILABLE';
  if (blockers.length === 0 && twoYearYieldSpreadBps !== null && tenYearYieldSpreadBps !== null
    && policyRateSpreadBps !== null && realPolicyRateSpreadBps !== null && vix.value !== null) {
    const macroFactors =
      0.25 * Math.tanh(twoYearYieldSpreadBps / 100)
      + 0.25 * Math.tanh(tenYearYieldSpreadBps / 150)
      + 0.15 * Math.tanh(policyRateSpreadBps / 100)
      + 0.2 * Math.tanh(realPolicyRateSpreadBps / 100);
    const cotFactor = cotPercentileSpread === null ? 0 : 0.15 * Math.tanh(cotPercentileSpread / 25);
    const composite = (macroFactors + cotFactor) / (cotPercentileSpread === null ? 0.85 : 1);
    const alignmentPenalty = regimeAlignment === 'ALIGNED' ? 1 : regimeAlignment === 'MIXED' ? 0.75 : 0.5;
    macroConvictionScore = Math.round(Math.max(0, Math.min(100,
      Math.abs(composite) * 100 * alignmentPenalty * crowdingPenalty * vix.value)));
    direction = composite > 0.05 ? 'LONG_BASE' : composite < -0.05 ? 'SHORT_BASE' : 'NEUTRAL';
  } else if (vix.value === 0) {
    macroConvictionScore = 0;
  }

  const liquidityWindow = getQuantLiquidityWindow(now);
  const currencyStrength = getEightCurrencyRelativeValue(snapshot, nowTimestamp);
  return {
    symbol: normalized,
    macroConvictionScore,
    macroBiasScore,
    regimeAlignment,
    vixRiskMultiplier: vix.value,
    vix: vix.vix,
    liquidityWindow,
    liquidityWindowActive: liquidityWindow !== 'OFF_SESSION',
    direction,
    currencyStrength,
    blockers,
    factors: {
      twoYearYieldSpreadBps,
      tenYearYieldSpreadBps,
      policyRateSpreadBps,
      realPolicyRateSpreadBps,
      cotPercentileSpread,
      cotCrowdingGuard: crowdingGuard,
    },
  };
}
