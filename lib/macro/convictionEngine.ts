import type { MacroSnapshot } from '@/types/macro';
import { isObservationFresh } from '@/lib/macro/freshness';

export const CORE_CURRENCIES = ['USD', 'EUR', 'JPY', 'GBP', 'CHF', 'AUD', 'CAD', 'NZD'] as const;
export type CoreCurrency = (typeof CORE_CURRENCIES)[number];

export type CurrencyConviction = {
  currency: CoreCurrency;
  normalizedScore: number | null;
  dataCoveragePct: number;
  twoYearYieldPct: number | null;
  tenYearYieldPct: number | null;
  policyRatePct: number | null;
  forwardPolicyRatePct: number | null;
  cotPercentile: number | null;
  crowdedPosition: boolean | null;
  riskMultiplier: number | null;
  status: 'COMPUTED' | 'INSUFFICIENT_EVIDENCE';
  blockers: string[];
};

export type PairConviction = {
  macroConvictionScore: number | null;
  directionalSpread: number | null;
  regimeAlignment: 'ALIGNED' | 'MIXED' | 'MISALIGNED' | 'INSUFFICIENT_EVIDENCE';
  vixRiskMultiplier: number | null;
  vixLockout: boolean;
  base: CurrencyConviction;
  quote: CurrencyConviction;
  threshold: 65;
  thresholdMet: boolean;
  blockers: string[];
};

function freshYield(date?: string): boolean {
  return isObservationFresh(date, 'DAILY');
}
function freshPolicy(date?: string): boolean {
  return isObservationFresh(date, 'EVENT_DRIVEN');
}

function vixMultiplier(snapshot: MacroSnapshot): number | null {
  const vix = snapshot.vix;
  if (!vix || !isObservationFresh(vix.observationDate, 'DAILY')) return null;
  if (vix.value >= 28) return 0;
  if (vix.value >= 20) return 0.5;
  return 1;
}

function currencyInput(snapshot: MacroSnapshot, code: CoreCurrency, riskMultiplier: number | null): CurrencyConviction {
  const currency = snapshot.currencies.find((item) => item.code === code);
  const cot = snapshot.cot.find((item) => item.market === code);
  const treasury = code === 'USD' && snapshot.usTreasury
    && isObservationFresh(snapshot.usTreasury.observationDate, 'DAILY') ? snapshot.usTreasury : null;
  const twoYear = treasury?.nominal2YPct ?? (currency?.twoYearYieldSource === 'provider'
    && freshYield(currency.twoYearYieldObservationDate) ? currency.twoYearYield ?? null : null);
  const tenYear = treasury?.nominal10YPct ?? (currency?.tenYearYieldSource === 'provider'
    && freshYield(currency.tenYearYieldObservationDate) ? currency.tenYearYield ?? null : null);
  const policy = currency?.policyRateSource === 'provider'
    && freshPolicy(currency.policyRateObservationDate) ? currency.policyRate : null;
  const forward = currency?.forwardPolicyRateSource === 'provider'
    && freshPolicy(currency.forwardPolicyRateObservationDate) ? currency.forwardPolicyRate ?? null : null;
  const percentile = cot && cot.sampleSize !== undefined && cot.sampleSize >= 52
    && cot.percentile !== null && isObservationFresh(cot.reportDate, 'WEEKLY')
      ? cot.percentile : null;
  const crowded = percentile === null ? null : percentile >= 90 || percentile <= 10;
  const components = [twoYear, tenYear, policy, forward, percentile, riskMultiplier];
  const available = components.filter((item) => item !== null).length;
  const blockers: string[] = [];
  if (twoYear === null) blockers.push('FRESH_PROVIDER_2Y_YIELD_MISSING');
  if (tenYear === null) blockers.push('FRESH_PROVIDER_10Y_YIELD_MISSING');
  if (policy === null) blockers.push('FRESH_PROVIDER_POLICY_RATE_MISSING');
  if (forward === null) blockers.push('FRESH_PROVIDER_FORWARD_POLICY_PATH_MISSING');
  if (percentile === null) blockers.push('FRESH_CFTC_NONCOMMERCIAL_PERCENTILE_MISSING');
  if (riskMultiplier === null) blockers.push('FRESH_CBOE_VIX_MISSING');
  // A single-currency score is deliberately not synthesized from an incomplete factor set.
  const complete = blockers.length === 0;
  return {
    currency: code,
    normalizedScore: complete ? 0 : null,
    dataCoveragePct: Math.round(available / components.length * 100),
    twoYearYieldPct: twoYear,
    tenYearYieldPct: tenYear,
    policyRatePct: policy,
    forwardPolicyRatePct: forward,
    cotPercentile: percentile,
    crowdedPosition: crowded,
    riskMultiplier,
    status: complete ? 'COMPUTED' : 'INSUFFICIENT_EVIDENCE',
    blockers,
  };
}

export function getEightCurrencyConviction(snapshot: MacroSnapshot): CurrencyConviction[] {
  const riskMultiplier = vixMultiplier(snapshot);
  const rows = CORE_CURRENCIES.map((code) => currencyInput(snapshot, code, riskMultiplier));
  // Normalize only when every currency has the same verified component set.
  if (rows.some((row) => row.status !== 'COMPUTED')) return rows;
  const features = [
    (row: CurrencyConviction) => row.twoYearYieldPct!,
    (row: CurrencyConviction) => row.tenYearYieldPct!,
    (row: CurrencyConviction) => row.policyRatePct!,
    (row: CurrencyConviction) => row.forwardPolicyRatePct!,
    (row: CurrencyConviction) => (row.cotPercentile! - 50) * (row.crowdedPosition ? 0.5 : 1),
  ];
  const normalized = features.map((feature) => {
    const values = rows.map(feature);
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
    const sd = Math.sqrt(variance);
    return values.map((value) => sd > 0 ? (value - mean) / sd : 0);
  });
  return rows.map((row, index) => {
    const composite = normalized[0][index] * 0.30
      + normalized[1][index] * 0.20
      + normalized[2][index] * 0.15
      + normalized[3][index] * 0.15
      + normalized[4][index] * 0.20;
    const risk = row.riskMultiplier ?? 0;
    return { ...row, normalizedScore: Math.max(-100, Math.min(100, Math.round(composite * 30 * risk))) };
  });
}

export function getPairMacroConviction(
  snapshot: MacroSnapshot,
  symbol: string,
  regimeBiasScore: number | null,
): PairConviction {
  const all = getEightCurrencyConviction(snapshot);
  const base = all.find((item) => item.currency === symbol.slice(0, 3)) ?? currencyInput(snapshot, 'USD', vixMultiplier(snapshot));
  const quote = all.find((item) => item.currency === symbol.slice(3, 6)) ?? currencyInput(snapshot, 'USD', vixMultiplier(snapshot));
  const vixRiskMultiplier = vixMultiplier(snapshot);
  const vixLockout = vixRiskMultiplier === 0;
  const directionalSpread = base.normalizedScore !== null && quote.normalizedScore !== null
    ? base.normalizedScore - quote.normalizedScore : null;
  const macroConvictionScore = directionalSpread === null || vixRiskMultiplier === null
    ? null : Math.min(100, Math.round(Math.abs(directionalSpread) * 1.5));
  const regimeAlignment = directionalSpread === null || regimeBiasScore === null
    ? 'INSUFFICIENT_EVIDENCE'
    : Math.sign(directionalSpread) === Math.sign(regimeBiasScore) ? 'ALIGNED'
      : Math.sign(directionalSpread) === 0 || Math.sign(regimeBiasScore) === 0 ? 'MIXED' : 'MISALIGNED';
  const blockers = [...new Set([
    ...base.blockers.map((item) => 'BASE_' + item),
    ...quote.blockers.map((item) => 'QUOTE_' + item),
    ...(vixRiskMultiplier === null ? ['VIX_UNAVAILABLE'] : []),
    ...(vixLockout ? ['VIX_GE_28_RISK_LOCKOUT'] : []),
    ...(macroConvictionScore !== null && macroConvictionScore < 65 ? ['MACRO_CONVICTION_BELOW_65'] : []),
  ])];
  return {
    macroConvictionScore,
    directionalSpread,
    regimeAlignment,
    vixRiskMultiplier,
    vixLockout,
    base,
    quote,
    threshold: 65,
    thresholdMet: macroConvictionScore !== null && macroConvictionScore >= 65 && !vixLockout,
    blockers,
  };
}

export function getUtcLiquidityWindow(now = new Date()): 'LONDON' | 'NEW_YORK' | 'CLOSED' {
  const weekday = now.getUTCDay();
  if (weekday === 0 || weekday === 6) return 'CLOSED';
  const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  if (minutes >= 7 * 60 && minutes < 11 * 60 + 30) return 'LONDON';
  if (minutes >= 12 * 60 && minutes < 16 * 60 + 30) return 'NEW_YORK';
  return 'CLOSED';
}
