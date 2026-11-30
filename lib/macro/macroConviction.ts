import type { MacroSnapshot } from '@/types/macro';
import { isFreshByCadence } from '@/lib/macro/freshnessCadence';

export const G8_RELATIVE_VALUE_CURRENCIES = ['USD', 'EUR', 'JPY', 'GBP', 'CHF', 'AUD', 'CAD', 'NZD'] as const;
export type RegimeAlignment = 'ALIGNED' | 'DIVERGENT' | 'MIXED' | 'UNAVAILABLE';
export type VixRiskMultiplier = 0 | 0.5 | 1;

export type CurrencyRelativeValue = {
  currency: string;
  normalizedScore: number | null;
  status: 'AVAILABLE' | 'INSUFFICIENT_EVIDENCE';
  crowding: 'EXTREME_LONG' | 'EXTREME_SHORT' | 'NORMAL' | 'UNAVAILABLE';
  blockers: string[];
};

export type MacroConvictionResult = {
  symbol: string;
  macroConvictionScore: number | null;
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
    forwardPolicyPathSpreadBps: number | null;
    cotPercentileSpread: number | null;
    cotCrowdingGuard: 'APPLIED' | 'NOT_REQUIRED' | 'UNAVAILABLE';
  };
};

const COT_MARKET: Record<string, string> = {
  EUR: 'EUR', JPY: 'JPY', GBP: 'GBP', CHF: 'CHF', AUD: 'AUD', CAD: 'CAD', XAU: 'GOLD',
};

function validYield(currency: MacroSnapshot['currencies'][number] | undefined, tenor: 'two' | 'ten'): number | null {
  if (!currency) return null;
  if (tenor === 'two') {
    return currency.twoYearYieldSource === 'provider'
      && isFreshByCadence(currency.twoYearYieldObservationDate, 'DAILY')
      && Number.isFinite(currency.twoYearYield) ? currency.twoYearYield! : null;
  }
  return currency.tenYearYieldSource === 'provider'
    && isFreshByCadence(currency.tenYearYieldObservationDate, 'DAILY')
    && Number.isFinite(currency.tenYearYield) ? currency.tenYearYield! : null;
}

function validPolicy(currency: MacroSnapshot['currencies'][number] | undefined): number | null {
  return currency?.policyRateSource === 'provider'
    && isFreshByCadence(currency.policyRateObservationDate, 'POLICY')
    && Number.isFinite(currency.policyRate) ? currency.policyRate : null;
}

function validForwardPolicy(currency: MacroSnapshot['currencies'][number] | undefined): number | null {
  return currency?.forwardPolicyRateSource === 'provider'
    && isFreshByCadence(currency.forwardPolicyRateObservationDate, 'POLICY')
    && Number.isFinite(currency.forwardPolicyRate12m) ? currency.forwardPolicyRate12m! : null;
}

function validCot(snapshot: MacroSnapshot, code: string) {
  const market = COT_MARKET[code];
  if (!market) return null;
  const item = snapshot.cot.find((position) => position.market === market);
  if (!item || snapshot.cotSource !== 'provider' || item.sampleSize === undefined || item.sampleSize < 52
    || item.percentile === null || item.percentile === undefined || !isFreshByCadence(item.reportDate, 'WEEKLY')) return null;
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
  if (!vix || vix.freshness !== 'LATEST PUBLISHED' || !isFreshByCadence(vix.observationDate, 'DAILY')) {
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

export function getEightCurrencyRelativeValue(snapshot: MacroSnapshot): CurrencyRelativeValue[] {
  const source = G8_RELATIVE_VALUE_CURRENCIES.map((currency) => {
    const item = snapshot.currencies.find((entry) => entry.code === currency);
    const two = validYield(item, 'two');
    const ten = validYield(item, 'ten');
    const policy = validPolicy(item);
    const forward = validForwardPolicy(item);
    const cot = validCot(snapshot, currency);
    const blockers: string[] = [];
    if (two === null) blockers.push('FRESH_PROVIDER_2Y_SOVEREIGN_YIELD_MISSING');
    if (ten === null) blockers.push('FRESH_PROVIDER_10Y_SOVEREIGN_YIELD_MISSING');
    if (policy === null) blockers.push('FRESH_PROVIDER_POLICY_RATE_MISSING');
    if (forward === null) blockers.push('FRESH_PROVIDER_12M_FORWARD_POLICY_PATH_MISSING');
    if (COT_MARKET[currency] && cot === null) blockers.push('FRESH_CFTC_COT_PERCENTILE_MISSING');
    return { currency, two, ten, policy, forward, cot, blockers };
  });
  if (source.some((item) => item.blockers.length > 0)) {
    return source.map((item) => ({
      currency: item.currency,
      normalizedScore: null,
      status: 'INSUFFICIENT_EVIDENCE' as const,
      crowding: crowdingState(item.cot),
      blockers: item.blockers,
    }));
  }

  const raw = source.map((item) => ({
    currency: item.currency,
    score: ((0.25 * item.two! + 0.25 * item.ten! + 0.2 * item.policy! + 0.2 * item.forward!
      + (item.cot === null ? 0 : 0.1 * ((item.cot - 50) / 10))) / (item.cot === null ? 0.9 : 1))
      * (item.cot !== null && (item.cot >= 90 || item.cot <= 10) ? 0.5 : 1),
    crowding: crowdingState(item.cot),
  }));
  const mean = raw.reduce((sum, item) => sum + item.score, 0) / raw.length;
  const deviation = Math.sqrt(raw.reduce((sum, item) => sum + (item.score - mean) ** 2, 0) / raw.length);
  if (!Number.isFinite(deviation) || deviation <= 1e-9) {
    return raw.map((item) => ({ currency: item.currency, normalizedScore: 0, status: 'AVAILABLE' as const, crowding: item.crowding, blockers: [] }));
  }
  return raw.map((item) => ({
    currency: item.currency,
    normalizedScore: Math.round(Math.max(-100, Math.min(100, ((item.score - mean) / (2 * deviation)) * 100))),
    status: 'AVAILABLE' as const,
    crowding: item.crowding,
    blockers: [],
  }));
}

export function calculateMacroConviction(snapshot: MacroSnapshot, symbol: string, now = new Date()): MacroConvictionResult {
  const normalized = symbol.trim().toUpperCase();
  const base = normalized.slice(0, 3);
  const quote = normalized.slice(3, 6);
  const baseCurrency = snapshot.currencies.find((item) => item.code === base);
  const quoteCurrency = snapshot.currencies.find((item) => item.code === quote);
  const base2Y = validYield(baseCurrency, 'two');
  const quote2Y = validYield(quoteCurrency, 'two');
  const base10Y = validYield(baseCurrency, 'ten');
  const quote10Y = validYield(quoteCurrency, 'ten');
  const basePolicy = validPolicy(baseCurrency);
  const quotePolicy = validPolicy(quoteCurrency);
  const baseForward = validForwardPolicy(baseCurrency);
  const quoteForward = validForwardPolicy(quoteCurrency);
  const baseCot = validCot(snapshot, base);
  const quoteCot = validCot(snapshot, quote);
  const vix = getVixMultiplier(snapshot);
  const blockers: string[] = [];
  if (base2Y === null || quote2Y === null) blockers.push('PAIR_2Y_SOVEREIGN_YIELD_SPREAD_UNAVAILABLE');
  if (base10Y === null || quote10Y === null) blockers.push('PAIR_10Y_SOVEREIGN_YIELD_SPREAD_UNAVAILABLE');
  if (basePolicy === null || quotePolicy === null) blockers.push('PAIR_POLICY_RATE_SPREAD_UNAVAILABLE');
  if (baseForward === null || quoteForward === null) blockers.push('PAIR_12M_FORWARD_POLICY_PATH_UNAVAILABLE');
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
  const forwardPolicyPathSpreadBps = baseForward !== null && quoteForward !== null ? Math.round((baseForward - quoteForward) * 100) : null;
  const cotPercentileSpread = baseCot !== null && quoteCot !== null ? baseCot - quoteCot
    : baseCot !== null ? baseCot - 50 : quoteCot !== null ? 50 - quoteCot : null;
  const regimeSpreads = [twoYearYieldSpreadBps, tenYearYieldSpreadBps, policyRateSpreadBps, forwardPolicyPathSpreadBps];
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

  let macroConvictionScore: number | null = null;
  let direction: MacroConvictionResult['direction'] = 'UNAVAILABLE';
  if (blockers.length === 0 && twoYearYieldSpreadBps !== null && tenYearYieldSpreadBps !== null
    && policyRateSpreadBps !== null && forwardPolicyPathSpreadBps !== null && vix.value !== null) {
    const macroFactors =
      0.25 * Math.tanh(twoYearYieldSpreadBps / 100)
      + 0.25 * Math.tanh(tenYearYieldSpreadBps / 150)
      + 0.15 * Math.tanh(policyRateSpreadBps / 100)
      + 0.2 * Math.tanh(forwardPolicyPathSpreadBps / 100);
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
  const currencyStrength = getEightCurrencyRelativeValue(snapshot);
  return {
    symbol: normalized,
    macroConvictionScore,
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
      forwardPolicyPathSpreadBps,
      cotPercentileSpread,
      cotCrowdingGuard: crowdingGuard,
    },
  };
}
