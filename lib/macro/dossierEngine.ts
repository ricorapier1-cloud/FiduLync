import type {
  ConfidenceLevel,
  FundamentalBias,
  
  MacroSnapshot,
  PairDossier,
} from '@/types/macro';
import { getCrossAssetTelemetry, classifyMacroRegime } from '@/lib/macro/crossAssetEngine';
import { getCountryProfiles } from '@/lib/macro/countryProfiles';

export const G8_PAIRS = [
  'EURUSD', 'USDJPY', 'GBPUSD', 'AUDUSD', 'NZDUSD', 'USDCAD', 'USDCHF',
  'EURJPY', 'GBPJPY', 'AUDJPY', 'CADJPY', 'CHFJPY', 'NZDJPY',
  'EURGBP', 'EURAUD', 'EURCAD', 'EURCHF', 'EURNZD',
  'GBPAUD', 'GBPCAD', 'GBPCHF', 'GBPNZD',
  'AUDCAD', 'AUDCHF', 'AUDNZD',
  'CADCHF', 'NZDCAD', 'NZDCHF',
  'XAUUSD',
] as const;

function isFreshObservation(date: string | undefined, maxAgeDays: number): boolean {
  if (!date) return false;
  const timestamp = Date.parse(date);
  const age = Date.now() - timestamp;
  return Number.isFinite(timestamp) && age >= -5 * 60_000 && age <= maxAgeDays * 86_400_000;
}

function inflationFreshnessDays(currencyCode: string): number {
  return currencyCode === 'AUD' ? 180 : 120;
}

export function generatePairDossier(snapshot: MacroSnapshot, symbol: string): PairDossier {
  const normSymbol = symbol.trim().toUpperCase();
  const isGold = normSymbol === 'XAUUSD';
  const base = isGold ? 'XAU' : normSymbol.slice(0, 3);
  const quote = isGold ? 'USD' : normSymbol.slice(3, 6);

  const crossAsset = getCrossAssetTelemetry(snapshot);
  const macroRegime = classifyMacroRegime(snapshot);
  const profiles = getCountryProfiles(snapshot);

  const baseProfile = isGold ? null : profiles.find((p) => p.currency === base);
  const quoteProfile = profiles.find((p) => p.currency === quote);

  const baseCcy = snapshot.currencies.find((c) => c.code === base);
  const quoteCcy = snapshot.currencies.find((c) => c.code === quote);
  const baseCotRaw = snapshot.cot.find((c) => c.market === (isGold ? 'GOLD' : base));
  const quoteCotRaw = snapshot.cot.find((c) => c.market === quote);
  const baseCot = baseCotRaw && baseCotRaw.sampleSize !== undefined && baseCotRaw.sampleSize >= 52
    && baseCotRaw.percentile !== null && isFreshObservation(baseCotRaw.reportDate, 14) ? baseCotRaw : undefined;
  const quoteCot = quoteCotRaw && quoteCotRaw.sampleSize !== undefined && quoteCotRaw.sampleSize >= 52
    && quoteCotRaw.percentile !== null && isFreshObservation(quoteCotRaw.reportDate, 14) ? quoteCotRaw : undefined;

  // Missing data detection and penalty
  let missingComponents = 0;
  if (!quoteCcy) missingComponents += 2;
  if (!isGold && !baseCcy) missingComponents += 2;
  if (!baseCot) missingComponents += 1;
  if (!quoteCot) missingComponents += 1;

  const quoteVerified = quoteCcy?.policyRateSource === 'provider' && quoteCcy.inflationSource === 'provider'
    && isFreshObservation(quoteCcy.policyRateObservationDate, 180)
    && isFreshObservation(quoteCcy.inflationObservationDate, inflationFreshnessDays(quoteCcy.code));
  const baseVerified = isGold
    ? false
    : baseCcy?.policyRateSource === 'provider' && baseCcy.inflationSource === 'provider'
      && isFreshObservation(baseCcy.policyRateObservationDate, 180)
      && isFreshObservation(baseCcy.inflationObservationDate, inflationFreshnessDays(baseCcy.code));
  const essentialEvidenceVerified = quoteVerified && baseVerified;
  let confidence: ConfidenceLevel = 'INSUFFICIENT_EVIDENCE';
  if (essentialEvidenceVerified && missingComponents === 0) confidence = 'HIGH';
  else if (essentialEvidenceVerified && missingComponents <= 2) confidence = 'MODERATE';
  else if (essentialEvidenceVerified) confidence = 'LOW';

  // Rate differentials
  const basePolicy = isGold ? null : baseCcy?.policyRate ?? null;
  const quotePolicy = quoteVerified ? quoteCcy?.policyRate ?? null : null;
  const policyDiffBps = essentialEvidenceVerified && basePolicy !== null && quotePolicy !== null
    ? Math.round((basePolicy - quotePolicy) * 100) : null;

  const baseInflation = isGold ? null : baseCcy?.inflation ?? null;
  const quoteInflation = quoteVerified ? quoteCcy?.inflation ?? null : null;
  const baseRealPolicyRate = basePolicy !== null && baseInflation !== null ? basePolicy - baseInflation : null;
  const quoteRealPolicyRate = quotePolicy !== null && quoteInflation !== null ? quotePolicy - quoteInflation : null;
  const realPolicyRateDiffBps = essentialEvidenceVerified && baseRealPolicyRate !== null && quoteRealPolicyRate !== null
    ? Math.round((baseRealPolicyRate - quoteRealPolicyRate) * 100) : null;

  const base2Y = !isGold && baseCcy?.twoYearYieldSource === 'provider' && isFreshObservation(baseCcy.twoYearYieldObservationDate, 14)
    ? baseCcy.twoYearYield ?? null : null;
  const quote2Y = quoteCcy?.twoYearYieldSource === 'provider' && isFreshObservation(quoteCcy.twoYearYieldObservationDate, 14)
    ? quoteCcy.twoYearYield ?? null : null;
  const twoYearYieldDiffBps = base2Y !== null && quote2Y !== null
    ? Math.round((base2Y - quote2Y) * 100)
    : null;

  const cotPercentileDiff = baseCot && quoteCot && baseCot.percentile !== null && quoteCot.percentile !== null
    ? Math.round(baseCot.percentile - quoteCot.percentile) : null;

  // Directional scoring uses only sourced policy, inflation, sovereign-yield and COT observations.
  // Country-profile baseline assumptions and hardcoded cross-asset constants are excluded.
  let rawScore = 0;
  if (essentialEvidenceVerified) {
    const policyImpact = ((policyDiffBps ?? 0) / 100) * 14;
    const realPolicyRateImpact = ((realPolicyRateDiffBps ?? 0) / 100) * 16;
    const twoYearImpact = twoYearYieldDiffBps === null ? 0 : (twoYearYieldDiffBps / 100) * 10;
    const cotImpact = cotPercentileDiff === null ? 0 : (cotPercentileDiff / 100) * 12;
    rawScore = Math.round(policyImpact + realPolicyRateImpact + twoYearImpact + cotImpact);
  }

  // Apply penalty factor for missing components
  // COT is supporting weekly evidence, not a required macro input; absence should
  // lower evidence confidence without suppressing a valid policy/inflation thesis.
  const penaltyMultiplier = Math.max(0.75, 1.0 - (missingComponents * 0.08));
  const biasScore = Math.max(-100, Math.min(100, Math.round(rawScore * penaltyMultiplier)));

  let fundamentalBias: FundamentalBias = 'NEUTRAL';
  if (confidence === 'INSUFFICIENT_EVIDENCE') {
    fundamentalBias = 'NEUTRAL';
  } else if (biasScore >= 55) {
    fundamentalBias = 'STRONG_BULLISH';
  } else if (biasScore >= 20) {
    fundamentalBias = 'BULLISH';
  } else if (biasScore <= -55) {
    fundamentalBias = 'STRONG_BEARISH';
  } else if (biasScore <= -20) {
    fundamentalBias = 'BEARISH';
  }

  // Supporting and contradicting evidence
  const supporting: string[] = [];
  const contradicting: string[] = [];

  if (policyDiffBps !== null && policyDiffBps > 0) {
    supporting.push(`Base currency holds a ${policyDiffBps} bps nominal policy rate premium.`);
  } else if (policyDiffBps !== null && policyDiffBps < 0) {
    contradicting.push(`Base currency suffers a ${Math.abs(policyDiffBps)} bps nominal policy rate discount.`);
  }

  if (realPolicyRateDiffBps !== null && realPolicyRateDiffBps > 0) {
    supporting.push(`Real interest rate differential favors base currency by ${realPolicyRateDiffBps} bps.`);
  } else if (realPolicyRateDiffBps !== null && realPolicyRateDiffBps < 0) {
    contradicting.push(`Real interest rate differential favors quote currency by ${Math.abs(realPolicyRateDiffBps)} bps.`);
  }

  if (twoYearYieldDiffBps !== null) {
    if (twoYearYieldDiffBps > 0) {
      supporting.push(`2-Year sovereign bond yield spread confirms carry demand (+${twoYearYieldDiffBps} bps).`);
    } else {
      contradicting.push(`2-Year sovereign yield spread disfavors base currency (${twoYearYieldDiffBps} bps).`);
    }
  }

  if (baseCot && baseCot.percentile !== null && baseCot.percentile > 75) {
    contradicting.push(`Speculative positioning on ${base} is crowded (${baseCot.percentile}%ile); vulnerable to unwind.`);
  } else if (baseCot && baseCot.percentile !== null && baseCot.percentile < 25) {
    supporting.push(`Speculative short positioning on ${base} is exhausted (${baseCot.percentile}%ile); short-covering potential.`);
  }

  // Cross-asset confirmation reports only independently sourced observations.
  const crossAssetEvidence: string[] = [];
  if (crossAsset.usTenYearRealYield !== null) crossAssetEvidence.push('US 10Y real yield ' + crossAsset.usTenYearRealYield.toFixed(2) + '%');
  if (crossAsset.usTwoYearYield !== null && crossAsset.usTenYearYield !== null) crossAssetEvidence.push('US 2s10s curve ' + ((crossAsset.usTenYearYield - crossAsset.usTwoYearYield) * 100).toFixed(0) + ' bps');
  if (crossAsset.vix !== null) crossAssetEvidence.push('CBOE VIX ' + crossAsset.vix.toFixed(2) + ' (' + crossAsset.vixRegime + ')');
  if (crossAsset.crudeWti !== null) crossAssetEvidence.push('WTI ' + crossAsset.crudeWti.toFixed(2) + ' USD/bbl');
  const crossAssetConfirmation = crossAssetEvidence.length ? crossAssetEvidence.join(' · ') : 'UNAVAILABLE — no fresh cross-asset observations passed validation.'

  // Upcoming catalysts
  const now = Date.now();
  const relevantRegions = new Set([base, quote, 'US', 'EU', 'UK', 'JP', 'CH', 'CA', 'AU', 'NZ']);
  const calendarRetrievedAtMs = snapshot.calendarRetrievedAtUtc ? Date.parse(snapshot.calendarRetrievedAtUtc) : NaN;
  const calendarCoverageEndMs = snapshot.calendarCoverageEndUtc ? Date.parse(snapshot.calendarCoverageEndUtc) : NaN;
  const calendarVerified = snapshot.calendarSource === 'provider' && Boolean(snapshot.calendarProvider)
    && Number.isFinite(calendarRetrievedAtMs)
    && now - calendarRetrievedAtMs <= 60 * 60_000
    && now - calendarRetrievedAtMs >= -30_000
    && Number.isFinite(calendarCoverageEndMs)
    && calendarCoverageEndMs >= now + 24 * 60 * 60_000;
  const relevantEvents = calendarVerified
    ? snapshot.catalysts.filter((event) => relevantRegions.has(event.region)) : [];
  const activeHighImpactLockout = !calendarVerified || relevantEvents.some((event) => event.impact === 'High'
    && Math.abs(Date.parse(event.scheduledAt) - now) <= 30 * 60 * 1000);
  const upcoming = relevantEvents.filter((event) => Date.parse(event.scheduledAt) >= now)
    .sort((left, right) => Date.parse(left.scheduledAt) - Date.parse(right.scheduledAt));
  const nextCatalyst = calendarVerified && upcoming[0] ? {
    title: upcoming[0].title, scheduledAt: upcoming[0].scheduledAt, region: upcoming[0].region,
    impact: upcoming[0].impact, lockoutActive: activeHighImpactLockout,
  } : null;
  // Calendar uncertainty itself is a lockout; absence of events is not proof of no event risk.
  const eventRiskLockout = activeHighImpactLockout;

  // Invalidation triggers
  const riskRegimeInvalidation = crossAsset.globalRiskAppetite === 'UNAVAILABLE'
    ? 'Cross-asset risk-regime invalidation cannot be assessed until a verified risk feed is connected.'
    : `Global risk sentiment regime flipping to ${crossAsset.globalRiskAppetite === 'RISK_ON' ? 'STRESS / RISK-OFF' : 'RISK-ON'}.`;
  const invalidationTriggers: string[] = [
    ...(!calendarVerified ? ['Economic calendar is unavailable, stale, or lacks verified forward coverage.'] : []),
    `Unexpected central bank policy rate change or forward guidance shift by ${baseProfile?.centralBank ?? base}.`,
    `Tier-1 inflation print diverging more than 40 bps from consensus for ${quoteProfile?.country ?? quote}.`,
    policyDiffBps === null ? 'Policy differential is unavailable; no numerical invalidation threshold is inferred.'
      : `Rapid expansion of sovereign yield curve spread violating the ${policyDiffBps} bps nominal threshold.`,
    riskRegimeInvalidation,
  ];

  // Scenario probabilities are deliberately null until calibrated against
  // reproducible point-in-time, out-of-sample return data.
  const scenarios = {
    bullish: {
      probabilityPct: null,
      title: `${base} Relative Strength Expansion`,
      catalysts: [
        `Central bank stance remains more restrictive than markets price.`,
        `Real yield differential expands in favor of ${base}.`,
      ],
    },
    bearish: {
      probabilityPct: null,
      title: `${quote} Dominance / Carry Drawdown`,
      catalysts: [
        `Disinflation acceleration in ${base} prompts accelerated rate cuts.`,
        `Capital flight into ${quote} safe-haven or high-yield assets.`,
      ],
    },
    neutral: {
      probabilityPct: null,
      title: 'Range-Bound Equilibrium',
      catalysts: [
        `Central banks maintain balanced pause; no policy divergence catalyst.`,
        `Offsetting macro data releases prevent structural directional trend.`,
      ],
    },
  };

  const summary = confidence === 'INSUFFICIENT_EVIDENCE'
    ? 'INSUFFICIENT EVIDENCE — NO RELIABLE CONCLUSION. Both currencies require provider-sourced policy-rate and inflation observations before a directional macro assessment is permitted.'
    : `${normSymbol} fundamental bias is ${fundamentalBias.replace('_', ' ')} (${biasScore > 0 ? '+' : ''}${biasScore}/100) under the ${macroRegime.replace(/_/g, ' ')} regime with ${confidence} confidence.`;

  return {
    symbol: normSymbol,
    base,
    quote,
    macroRegime,
    fundamentalBias,
    biasScore,
    confidence,
    policyDiffBps,
    realPolicyRateDiffBps,
    twoYearYieldDiffBps,
    cotPercentileDiff,
    crossAssetConfirmation,
    summary,
    supportingEvidence: supporting.length ? supporting : ['No verified supporting observations available.'],
    contradictingEvidence: contradicting.length ? contradicting : ['No verified contradicting observations available.'],
    scenarios,
    invalidationTriggers,
    nextCatalyst,
    eventRiskLockout,
  };
}
