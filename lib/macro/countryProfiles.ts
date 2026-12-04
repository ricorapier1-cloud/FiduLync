import type { CountryFundamentalProfile, MacroSnapshot } from '@/types/macro';

export const G8_CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD'] as const;
export type G8Currency = (typeof G8_CURRENCIES)[number];

export const BASELINE_COUNTRY_PROFILES: Record<string, never> = {};

const COUNTRY_META: Record<G8Currency, {
  country: string;
  centralBank: string;
  commoditySensitivity: CountryFundamentalProfile['commoditySensitivity'];
}> = {
  USD: { country: 'United States', centralBank: 'Federal Reserve', commoditySensitivity: 'SOVEREIGN_HEDGE' },
  EUR: { country: 'Euro Area', centralBank: 'European Central Bank', commoditySensitivity: 'NET_IMPORTER' },
  GBP: { country: 'United Kingdom', centralBank: 'Bank of England', commoditySensitivity: 'NET_IMPORTER' },
  JPY: { country: 'Japan', centralBank: 'Bank of Japan', commoditySensitivity: 'NET_IMPORTER' },
  CHF: { country: 'Switzerland', centralBank: 'Swiss National Bank', commoditySensitivity: 'SOVEREIGN_HEDGE' },
  CAD: { country: 'Canada', centralBank: 'Bank of Canada', commoditySensitivity: 'NET_EXPORTER' },
  AUD: { country: 'Australia', centralBank: 'Reserve Bank of Australia', commoditySensitivity: 'NET_EXPORTER' },
  NZD: { country: 'New Zealand', centralBank: 'Reserve Bank of New Zealand', commoditySensitivity: 'NET_EXPORTER' },
};

export function getCountryProfiles(snapshot: MacroSnapshot): CountryFundamentalProfile[] {
  return G8_CURRENCIES.flatMap((currency) => {
    const item = snapshot.currencies.find((entry) => entry.code === currency);
    if (!item) return [];
    const meta = COUNTRY_META[currency];
    const policy = item.policyRateSource === 'provider' && Number.isFinite(item.policyRate) ? item.policyRate : null;
    const inflation = item.inflationSource === 'provider' && Number.isFinite(item.inflation) ? item.inflation : null;
    const realRate = policy !== null && inflation !== null ? policy - inflation : null;
    const dates = [
      item.policyRateObservationDate,
      item.inflationObservationDate,
      item.twoYearYieldObservationDate,
      item.tenYearYieldObservationDate,
      item.gdpObservationDate,
      item.unemploymentObservationDate,
      item.wageGrowthObservationDate,
    ].filter((date): date is string => Boolean(date));
    const latest = dates
      .map((date) => Date.parse(date))
      .filter((timestamp) => Number.isFinite(timestamp))
      .sort((left, right) => right - left)[0];
    const stance: CountryFundamentalProfile['centralBankStance'] =
      policy === null || inflation === null ? 'NEUTRAL'
        : realRate !== null && realRate >= 1.5 ? 'RESTRICTIVE_HOLD'
          : realRate !== null && realRate > 0 ? 'HAWKISH_TIGHTENING'
            : realRate !== null && realRate >= -0.5 ? 'NEUTRAL'
              : 'ACCOMMODATIVE';
    return [{
      currency,
      country: meta.country,
      centralBank: meta.centralBank,
      policyRate: policy,
      headlineInflation: inflation,
      coreInflation: item.corePce !== undefined && Number.isFinite(item.corePce) ? item.corePce : null,
      inflationAcceleration: 'UNAVAILABLE',
      gdpGrowthYoY: item.gdpGrowthYoY !== undefined && Number.isFinite(item.gdpGrowthYoY) ? item.gdpGrowthYoY : null,
      gdpGrowthQoQ: null,
      pmiComposite: null,
      unemploymentRate: item.unemploymentRate !== undefined && Number.isFinite(item.unemploymentRate) ? item.unemploymentRate : null,
      wageGrowthYoY: item.wageGrowthYoY !== undefined && Number.isFinite(item.wageGrowthYoY) ? item.wageGrowthYoY : null,
      currentAccountGdpPct: null,
      fiscalBalanceGdpPct: null,
      commoditySensitivity: meta.commoditySensitivity,
      centralBankStance: stance,
      twoYearSovereignYield: item.twoYearYieldSource === 'provider' && Number.isFinite(item.twoYearYield) ? item.twoYearYield! : null,
      tenYearSovereignYield: item.tenYearYieldSource === 'provider' && Number.isFinite(item.tenYearYield) ? item.tenYearYield! : null,
      realRatePct: realRate,
      freshness: latest !== undefined ? 'LATEST PUBLISHED' : 'UNAVAILABLE',
      lastUpdatedUtc: latest !== undefined ? new Date(latest).toISOString() : snapshot.asOf,
    }];
  });
}
