import type { MacroSnapshot, ProviderStatus } from '@/types/macro';
import { isForwardCalendarVerified } from '@/lib/macro/calendarRisk';
import { isObservationFresh } from '@/lib/macro/freshness';

function isFresh(date: string | undefined, maxAgeDays: number): boolean {
  if (!date) return false;
  const timestamp = Date.parse(date);
  const age = Date.now() - timestamp;
  return Number.isFinite(timestamp) && age >= -5 * 60_000 && age <= maxAgeDays * 86_400_000;
}

function latestDate(...dates: Array<string | undefined>): string | null {
  return dates.filter((date): date is string => Boolean(date) && Number.isFinite(Date.parse(date!))).sort().at(-1) ?? null;
}

function feedStatus(available: boolean, fresh: boolean, configured: boolean) {
  if (available && fresh) return { status: 'HEALTHY' as const, freshness: 'LATEST PUBLISHED' as const };
  if (available) return { status: 'DEGRADED' as const, freshness: 'STALE' as const };
  return { status: configured ? 'DEGRADED' as const : 'UNCONFIGURED' as const, freshness: 'UNAVAILABLE' as const };
}

/**
 * Health is derived from actual observations in the snapshot, never from the
 * mere presence of a key. Adapter latency is supplied by timed ingestion calls;
 * calendar latency is retained with the cached successful upstream response.
 */
export function getProviderTelemetry(snapshot: MacroSnapshot): ProviderStatus[] {
  const usd = snapshot.currencies.find((item) => item.code === 'USD');
  const eur = snapshot.currencies.find((item) => item.code === 'EUR');
  const gbp = snapshot.currencies.find((item) => item.code === 'GBP');
  const cad = snapshot.currencies.find((item) => item.code === 'CAD');
  const sek = snapshot.currencies.find((item) => item.code === 'SEK');
  const nok = snapshot.currencies.find((item) => item.code === 'NOK');
  const worldBankCurrencies = snapshot.currencies.filter((item) => item.inflationProvider === 'World Bank' && item.inflationObservationDate);
  const fredKeyPresent = Boolean(process.env.FRED_API_KEY?.trim());
  const fredStorageAllowed = process.env.FRED_DATA_STORAGE_PERMISSION_APPROVED?.trim().toLowerCase() !== 'false';
  // The public FairEconomy adapter requires no API key; health depends on
  // observed retrieval freshness and verified forward coverage below.
  const bls = feedStatus(usd?.nonfarmPayrollsProvider === 'BLS' && usd.unemploymentProvider === 'BLS',
    isFresh(usd?.nonfarmPayrollsObservationDate, 45) && isFresh(usd?.unemploymentObservationDate, 45), true);
  const gdpPeriodFresh = (period?: string) => {
    if (!period || period.length !== 6 || period[4] !== 'Q') return false;
    const year = Number(period.slice(0, 4));
    const quarter = Number(period.slice(5));
    if (!Number.isInteger(year) || String(year) !== period.slice(0, 4) || ![1, 2, 3, 4].includes(quarter)) return false;
    const periodEnd = Date.UTC(year, quarter * 3, 0);
    const age = Date.now() - periodEnd;
    return age >= -5 * 60_000 && age <= 105 * 86_400_000;
  };
  const bea = feedStatus(usd?.gdpProvider === 'BEA' && Boolean(usd.gdpObservationDate), gdpPeriodFresh(usd?.gdpObservationDate), Boolean(process.env.BEA_API_KEY?.trim()));

  const fred = !fredStorageAllowed && fredKeyPresent
    ? { status: 'PERMISSION_REQUIRED' as const, freshness: 'UNAVAILABLE' as const }
    : feedStatus(fredStorageAllowed && Boolean(usd?.policyRateProvider === 'FRED' && usd.inflationProvider === 'FRED'),
      fredStorageAllowed && isFresh(usd?.policyRateObservationDate, 180) && isFresh(usd?.inflationObservationDate, 45), fredKeyPresent && fredStorageAllowed);
  const ecbDirect = feedStatus(eur?.policyRateProvider === 'ECB' && eur.inflationProvider === 'ECB',
    isFresh(eur?.policyRateObservationDate, 180) && isFresh(eur?.inflationObservationDate, 45), true);
  const bisEuroPolicyRateHealthy = eur?.policyRateProvider === 'BIS'
    && Number.isFinite(eur.policyRate)
    && isFresh(eur.policyRateObservationDate, 180);
  const ecbPolicyRateHealthy = Boolean(eur?.policyRateProvider === 'ECB'
    && eur.policyRateObservationDate && Number.isFinite(eur.policyRate)
    && isFresh(eur.policyRateObservationDate, 180));
  const ecb = ecbDirect.status === 'HEALTHY' ? ecbDirect
    : ecbPolicyRateHealthy || bisEuroPolicyRateHealthy
      ? { status: 'STANDBY' as const, freshness: 'LATEST PUBLISHED' as const }
      : ecbDirect;
  const ecbDetail = ecbPolicyRateHealthy
    ? 'STANDBY • ECB POLICY ACTIVE · Eurozone policy rate ' + eur!.policyRate.toFixed(2) + '% (' + eur!.policyRateObservationDate + '); inflation-series validation remains separate.'
    : bisEuroPolicyRateHealthy
      ? 'STANDBY • BIS ACTIVE · Eurozone policy rate ' + eur!.policyRate.toFixed(2) + '% (' + eur!.policyRateObservationDate + '); ECB SDMX is not the active policy-rate source.'
      : undefined;
  const boe = feedStatus(gbp?.policyRateProvider === 'Bank of England' && Boolean(gbp.policyRateObservationDate),
    isFresh(gbp?.policyRateObservationDate, 180), true);
  const boc = feedStatus(cad?.policyRateProvider === 'Bank of Canada' && cad.inflationProvider === 'Bank of Canada',
    isFresh(cad?.policyRateObservationDate, 180) && isFresh(cad?.inflationObservationDate, 45), true);
  const cftc = feedStatus(snapshot.cotSource === 'provider' && snapshot.cot.length > 0,
    snapshot.cot.some((item) => item.sampleSize !== undefined && item.sampleSize >= 52
      && item.percentile !== null && isFresh(item.reportDate, 10)), true);
  const calendarRetrievedAtMs = snapshot.calendarRetrievedAtUtc ? Date.parse(snapshot.calendarRetrievedAtUtc) : NaN;
  const calendarAgeMs = Number.isFinite(calendarRetrievedAtMs) ? Date.now() - calendarRetrievedAtMs : Number.POSITIVE_INFINITY;
  const calendarActive = isForwardCalendarVerified(snapshot);
  const calendar = {
    status: calendarActive ? 'HEALTHY' as const : 'DEGRADED' as const,
    freshness: calendarActive ? calendarAgeMs <= 60 * 60_000 ? 'LATEST PUBLISHED' as const : 'CACHED' as const : 'UNAVAILABLE' as const,
  };
  const calendarLatencyKey = snapshot.calendarProvider === 'FAIRECONOMY_PUBLIC' ? 'FairEconomy calendar'
    : snapshot.calendarProvider === 'FINNHUB' ? 'Finnhub calendar' : 'FMP calendar';
  const calendarLatency = snapshot.providerLatencyMs?.[calendarLatencyKey] ?? null;
  const latency = (name: string) => snapshot.providerLatencyMs?.[name] ?? null;
  const bisCoverage = snapshot.currencies.filter((item) => item.policyRateProvider === 'BIS' && item.inflationProvider === 'BIS').length;
  const bis = feedStatus(bisCoverage >= 4, bisCoverage >= 4, true);
  const riksbank = feedStatus(sek?.policyRateProvider === 'Sveriges Riksbank',
    isFresh(sek?.policyRateObservationDate, 180), true);
  const norgesBank = feedStatus(nok?.policyRateProvider === 'Norges Bank',
    isFresh(nok?.policyRateObservationDate, 180), true);
  const worldBank = bis.status === 'HEALTHY'
    ? { status: 'STANDBY' as const, freshness: 'UNAVAILABLE' as const }
    : feedStatus(worldBankCurrencies.length > 0,
      worldBankCurrencies.some((item) => isFresh(item.inflationObservationDate, 365)), true);
  const eiaConfigured = Boolean(process.env.EIA_API_KEY?.trim());
  const treasury = feedStatus(Boolean(snapshot.usTreasury),
    isObservationFresh(snapshot.usTreasury?.observationDate, 'DAILY'), true);
  const cboeVix = feedStatus(Boolean(snapshot.vix),
    isObservationFresh(snapshot.vix?.observationDate, 'DAILY'), true);
  const eia = feedStatus(Boolean(snapshot.energyMarkets),
    Boolean(snapshot.energyMarkets && isFresh(snapshot.energyMarkets.wti.observationDate, 10) && isFresh(snapshot.energyMarkets.brent.observationDate, 10)), eiaConfigured);

  return [
    { name: 'FRED / Federal Reserve Economic Data', endpoint: 'https://api.stlouisfed.org/fred/series/observations', ...fred, latencyMs: latency('FRED'), lastSuccessfulSyncUtc: null, latestObservationDate: latestDate(usd?.policyRateObservationDate, usd?.inflationObservationDate), detail: !fredStorageAllowed && fredKeyPresent ? 'FRED key is configured but storage permission is not approved; cached FRED observations are excluded from active research.' : 'Provider status is based on fresh observations, not key presence.', nextAction: !fredStorageAllowed && fredKeyPresent ? 'Confirm FRED data-use/storage rights, then set FRED_DATA_STORAGE_PERMISSION_APPROVED=true in Vercel Production. Treasury, BIS and BLS alternatives remain active.' : undefined, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'ECB Data Portal', endpoint: 'https://data-api.ecb.europa.eu/service/data', ...ecb, latencyMs: latency('ECB'), lastSuccessfulSyncUtc: null, latestObservationDate: latestDate(eur?.policyRateObservationDate, eur?.inflationObservationDate), detail: ecbDetail, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'Bank of England', endpoint: 'https://www.bankofengland.co.uk/boeapps/database/_iadb-fromshowcolumns.asp', ...boe, latencyMs: latency('Bank of England'), lastSuccessfulSyncUtc: null, latestObservationDate: gbp?.policyRateObservationDate ?? null, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'Bank of Canada Valet', endpoint: 'https://www.bankofcanada.ca/valet/observations', ...boc, latencyMs: latency('Bank of Canada'), lastSuccessfulSyncUtc: null, latestObservationDate: latestDate(cad?.policyRateObservationDate, cad?.inflationObservationDate), rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'CFTC Commitments of Traders', endpoint: 'https://publicreporting.cftc.gov/resource/6dca-aqww.json', ...cftc, latencyMs: latency('CFTC COT'), lastSuccessfulSyncUtc: null, latestObservationDate: latestDate(...snapshot.cot.map((item) => item.reportDate)), rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'BIS Statistics / G8 policy rates & CPI', endpoint: 'https://stats.bis.org/api/v2/data/dataflow/BIS', ...bis, latencyMs: latency('BIS'), lastSuccessfulSyncUtc: null, latestObservationDate: latestDate(...snapshot.currencies.filter((item) => item.policyRateProvider === 'BIS' || item.inflationProvider === 'BIS').flatMap((item) => [item.policyRateObservationDate, item.inflationObservationDate])), rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'World Bank CPI', endpoint: 'https://api.worldbank.org/v2/country', ...worldBank, latencyMs: latency('World Bank'), lastSuccessfulSyncUtc: null, latestObservationDate: latestDate(...worldBankCurrencies.map((item) => item.inflationObservationDate)), detail: bis.status === 'HEALTHY' ? 'STANDBY • BIS ACTIVE. World Bank CPI is a redundant fallback and is demoted while BIS G8 policy-rate and CPI coverage is healthy.' : undefined, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'U.S. Energy Information Administration (WTI / Brent)', endpoint: 'https://api.eia.gov/v2/seriesid/', ...eia, latencyMs: latency('EIA'), lastSuccessfulSyncUtc: snapshot.energyMarkets?.wti.retrievedAtUtc ?? null, latestObservationDate: latestDate(snapshot.energyMarkets?.wti.observationDate, snapshot.energyMarkets?.brent.observationDate) ?? null, detail: bis.status === 'HEALTHY' ? 'WTI and Brent observation dates reflect the latest published EIA period.' : 'Latest published EIA observation dates for WTI and Brent.', rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'U.S. Treasury daily nominal and TIPS yield curves', endpoint: 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml', ...treasury, latencyMs: latency('US Treasury'), lastSuccessfulSyncUtc: snapshot.usTreasury?.retrievedAtUtc ?? null, latestObservationDate: snapshot.usTreasury?.observationDate ?? null, detail: 'Latest published observation date for nominal and TIPS yield curves.', rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'Cboe VIX daily closing history', endpoint: 'https://cdn-api.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv', ...cboeVix, latencyMs: latency('CBOE VIX'), lastSuccessfulSyncUtc: snapshot.vix?.retrievedAtUtc ?? null, latestObservationDate: snapshot.vix?.observationDate ?? null, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'Sveriges Riksbank policy rate', endpoint: 'https://api.riksbank.se/swea/v1/Observations/Latest/SECBREPOEFF', ...riksbank, latencyMs: latency('Riksbank'), lastSuccessfulSyncUtc: null, latestObservationDate: sek?.policyRateObservationDate ?? null, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'Norges Bank policy rate', endpoint: 'https://data.norges-bank.no/api/data/IR/B.KPRA.SD.R', ...norgesBank, latencyMs: latency('Norges Bank'), lastSuccessfulSyncUtc: null, latestObservationDate: nok?.policyRateObservationDate ?? null, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'US Bureau of Labor Statistics', endpoint: 'https://api.bls.gov/publicAPI/v2/timeseries/data/', ...bls, latencyMs: latency('BLS'), lastSuccessfulSyncUtc: null, latestObservationDate: latestDate(usd?.nonfarmPayrollsObservationDate, usd?.unemploymentObservationDate, usd?.wageGrowthObservationDate), rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'US Bureau of Economic Analysis', endpoint: 'https://apps.bea.gov/api/data/', ...bea, latencyMs: latency('BEA'), lastSuccessfulSyncUtc: null, latestObservationDate: usd?.gdpObservationDate ?? null, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'Economic Calendar' + (snapshot.calendarProvider ? ' · ' + snapshot.calendarProvider : ''), endpoint: snapshot.calendarProvider === 'FAIRECONOMY_PUBLIC' ? 'https://nfs.faireconomy.media/ff_calendar_thisweek.json + ff_calendar_nextweek.json' : 'Provider calendar adapter', ...calendar, latencyMs: calendarLatency, lastSuccessfulSyncUtc: calendarActive ? snapshot.calendarRetrievedAtUtc ?? null : null, latestObservationDate: calendarActive ? snapshot.calendarCoverageEndUtc?.slice(0, 10) ?? null : null, detail: calendarActive ? 'Verified ' + snapshot.calendarProvider + ' feed retrieved at ' + snapshot.calendarRetrievedAtUtc + '; forward coverage through ' + snapshot.calendarCoverageEndUtc + '. High-impact event timestamps are timezone-aware UTC.' : 'All calendar adapters and the cached forward calendar are unavailable or lack 72 hours of verified coverage. A successfully fetched empty event list is a verified quiet window, not a feed failure.', nextAction: calendarActive ? undefined : 'Restore an approved calendar adapter or allow the cached verified forward window to refresh; event risk remains blocked until 72-hour coverage is verified.', rateLimitRemaining: null, circuitBreakerTripped: false },
  ];
}
