import type { CrossAssetTelemetry, MacroRegime, MacroSnapshot } from '@/types/macro';
import { isObservationFresh } from '@/lib/macro/freshness';
import { isFreshEnergyObservation } from '@/lib/macro/energyMarkets';

/**
 * Populate only independently sourced observations attached to the snapshot.
 * Unsupported cross-asset inputs remain null; never infer regimes from placeholders.
 */
export function getCrossAssetTelemetry(snapshot: MacroSnapshot): CrossAssetTelemetry {
  const usd = snapshot.currencies.find((currency) => currency.code === 'USD');
  const verifiedTwoYear = usd?.twoYearYieldSource === 'provider'
    && isObservationFresh(usd.twoYearYieldObservationDate, 'DAILY') ? usd.twoYearYield : null;
  const treasury = snapshot.usTreasury && isObservationFresh(snapshot.usTreasury.observationDate, 'DAILY') ? snapshot.usTreasury : undefined;
  const vixObservation = snapshot.vix && isObservationFresh(snapshot.vix.observationDate, 'DAILY') ? snapshot.vix : undefined;
  const wtiObservation = isFreshEnergyObservation(snapshot.energyMarkets?.wti) ? snapshot.energyMarkets.wti : undefined;
  const brentObservation = isFreshEnergyObservation(snapshot.energyMarkets?.brent) ? snapshot.energyMarkets.brent : undefined;
  const wti = wtiObservation?.valueUsdPerBarrel ?? null;
  const brent = brentObservation?.valueUsdPerBarrel ?? null;
  const latestObservationDate = [treasury?.observationDate, vixObservation?.observationDate, snapshot.energyMarkets?.wti.observationDate, snapshot.energyMarkets?.brent.observationDate]
    .filter((date): date is string => Boolean(date))
    .sort()
    .at(-1);
  return {
    usTwoYearYield: treasury?.nominal2YPct ?? verifiedTwoYear ?? null,
    usTenYearYield: treasury?.nominal10YPct ?? null,
    usTenYearRealYield: treasury?.real10YPct ?? null,
    usBreakevenTenYear: treasury?.breakevenTenYearPct ?? null,
    broadTradeWeightedUsd: snapshot.usdBroadIndex?.value ?? null,
    vix: vixObservation?.value ?? null,
    vixRegime: vixObservation ? vixObservation.value < 20 ? 'LOW' : vixObservation.value < 28 ? 'ELEVATED' : 'STRESS' : 'UNAVAILABLE',
    goldUsd: null,
    crudeWti: wti,
    brentCrude: brent,
    copperUsd: null,
    highYieldSpreadBps: null,
    globalRiskAppetite: 'UNAVAILABLE',
    timestampUtc: latestObservationDate ?? snapshot.asOf ?? '',
    freshness: treasury || vixObservation || wti !== null || brent !== null ? 'LATEST PUBLISHED' : 'UNAVAILABLE',
  };
}

function isFreshObservation(date: string | undefined, maxAgeDays: number): boolean {
  if (!date) return false;
  const timestamp = Date.parse(date);
  const age = Date.now() - timestamp;
  return Number.isFinite(timestamp) && age >= -5 * 60_000 && age <= maxAgeDays * 86_400_000;
}

export function classifyMacroRegime(snapshot: MacroSnapshot): MacroRegime {
  const highImpactSoon = snapshot.catalysts.some((event) => {
    if (event.impact !== 'High') return false;
    const time = Date.parse(event.scheduledAt);
    return Number.isFinite(time) && Math.abs(time - Date.now()) <= 30 * 60 * 1000;
  });
  if (highImpactSoon) return 'EVENT_LOCKOUT_HIGH_UNCERTAINTY';

  const g8 = ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD'];
  const verified = g8.map((code) => snapshot.currencies.find((currency) => currency.code === code))
    .filter((currency) => currency?.policyRateSource === 'provider' && currency.inflationSource === 'provider'
      && isFreshObservation(currency.policyRateObservationDate, 180)
      && isFreshObservation(currency.inflationObservationDate, 45));
  if (verified.length < 4) return 'INSUFFICIENT_EVIDENCE';

  const rates = verified.map((currency) => currency!.policyRate);
  const dispersion = Math.max(...rates) - Math.min(...rates);
  return dispersion >= 2.5 ? 'POLICY_DIVERGENCE_CARRY' : 'INSUFFICIENT_EVIDENCE';
}
