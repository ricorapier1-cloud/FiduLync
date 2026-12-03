import type { MacroSnapshot, ProviderStatus } from '@/types/macro';
import { isFreshByCadence, isFreshInflationObservation, normalizeObservationPeriod } from '@/lib/macro/freshnessCadence';
import { isForwardCalendarVerified } from '@/lib/macro/calendarGovernance';
import { getBlsLaborCoverage } from '@/lib/macro/providerHealth';

function isFresh(date: string | undefined, cadence: 'QUARTERLY' | 'MONTHLY' | 'WEEKLY' | 'DAILY' | 'POLICY' | 'ANNUAL'): boolean {
  return isFreshByCadence(date, cadence);
}

function latestDate(...dates: Array<string | undefined>): string | null {
  return dates.filter((date): date is string => Boolean(date) && normalizeObservationPeriod(date!) !== null)
    .sort((left, right) => (normalizeObservationPeriod(left) ?? 0) - (normalizeObservationPeriod(right) ?? 0)).at(-1) ?? null;
}

function feedStatus(available: boolean, fresh: boolean, configured: boolean) {
  if (available && fresh) return { status: 'HEALTHY' as const, freshness: 'LATEST PUBLISHED' as const };
  if (available) return { status: 'DEGRADED' as const, freshness: 'STALE' as const };
  return { status: configured ? 'DEGRADED' as const : 'UNCONFIGURED' as const, freshness: 'UNAVAILABLE' as const };
}

/**
 * Health is derived from actual observations in the snapshot, never from the
 * mere presence of a key. Adapter response latency is measured around each
 * adapter call (including a cache response when the adapter is cache-backed).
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
  const calendarConfigured = true;
  const blsLabor = getBlsLaborCoverage(usd);
  const bls = feedStatus(blsLabor.available, blsLabor.fresh, true);
  const bea = feedStatus(usd?.gdpProvider === 'BEA' && Boolean(usd.gdpObservationDate), isFresh(usd?.gdpObservationDate, 'QUARTERLY'), Boolean(process.env.BEA_API_KEY?.trim()));

  const fred = !fredStorageAllowed && fredKeyPresent
    ? { status: 'PERMISSION_REQUIRED' as const, freshness: 'UNAVAILABLE' as const }
    : feedStatus(fredStorageAllowed && Boolean(usd?.policyRateProvider === 'FRED' && usd.inflationProvider === 'FRED'),
      fredStorageAllowed && isFresh(usd?.policyRateObservationDate, 'POLICY')
        && isFreshInflationObservation(usd?.inflationObservationDate, usd?.inflationProvider), fredKeyPresent && fredStorageAllowed);
  const ecbDirect = feedStatus(eur?.policyRateProvider === 'ECB' && eur.inflationProvider === 'ECB',
    isFresh(eur?.policyRateObservationDate, 'POLICY')
      && isFreshInflationObservation(eur?.inflationObservationDate, eur?.inflationProvider), true);
  const bisEuroPolicyRateHealthy = eur?.policyRateProvider === 'BIS'
    && Number.isFinite(eur.policyRate)
    && isFresh(eur.policyRateObservationDate, 'POLICY');
  const ecbPolicyRateHealthy = Boolean(eur?.policyRateProvider === 'ECB'
    && eur.policyRateObservationDate && Number.isFinite(eur.policyRate)
    && isFresh(eur.policyRateObservationDate, 'POLICY'));
  const ecb = ecbDirect.status === 'HEALTHY' ? ecbDirect
    : ecbPolicyRateHealthy || bisEuroPolicyRateHealthy
      ? { status: 'STANDBY' as const, freshness: 'LATEST PUBLISHED' as const }
      : ecbDirect;
  const ecbDetail = ecbDirect.status === 'HEALTHY'
    ? 'HEALTHY • ECB ACTIVE · Eurozone policy rate and HICP observations are fresh.'
    : ecbPolicyRateHealthy
    ? 'STANDBY • ECB POLICY ACTIVE · Eurozone policy rate ' + eur!.policyRate.toFixed(2) + '% (' + eur!.policyRateObservationDate + '); inflation-series validation remains separate.'
    : bisEuroPolicyRateHealthy
      ? 'STANDBY • BIS ACTIVE · Eurozone policy rate ' + eur!.policyRate.toFixed(2) + '% (' + eur!.policyRateObservationDate + '); ECB SDMX is not the active policy-rate source.'
      : undefined;
  const boe = feedStatus(gbp?.policyRateProvider === 'Bank of England' && Boolean(gbp.policyRateObservationDate),
    isFresh(gbp?.policyRateObservationDate, 'POLICY'), true);
  const boc = feedStatus(cad?.policyRateProvider === 'Bank of Canada' && cad.inflationProvider === 'Bank of Canada',
    isFresh(cad?.policyRateObservationDate, 'POLICY')
      && isFreshInflationObservation(cad?.inflationObservationDate, cad?.inflationProvider), true);
  const requiredCotMarkets = ['JPY', 'GBP', 'CHF', 'CAD', 'GOLD', 'AUD', 'EUR'];
  const freshCotMarkets = new Set(snapshot.cot
    .filter((item) => item.sampleSize !== undefined && item.sampleSize >= 52
      && item.percentile !== null && isFresh(item.reportDate, 'WEEKLY'))
    .map((item) => item.market));
  const completeCotCoverage = requiredCotMarkets.every((market) => freshCotMarkets.has(market));
  const cftc = feedStatus(snapshot.cotSource === 'provider' && freshCotMarkets.size > 0,
    snapshot.cotSource === 'provider' && completeCotCoverage, true);
  const calendarActive = isForwardCalendarVerified(snapshot);
  const calendar = feedStatus(calendarActive, calendarActive, calendarConfigured);
  const freshBisPolicyCoverage = snapshot.currencies.filter((item) => item.policyRateProvider === 'BIS'
    && isFresh(item.policyRateObservationDate, 'POLICY')).length;
  const freshBisInflationCoverage = snapshot.currencies.filter((item) => item.inflationProvider === 'BIS'
    && isFreshInflationObservation(item.inflationObservationDate, item.inflationProvider)).length;
  const bisHealthy = freshBisPolicyCoverage >= 4 && freshBisInflationCoverage >= 4;
  const bis = feedStatus(bisHealthy, bisHealthy, true);
  const riksbank = feedStatus(sek?.policyRateProvider === 'Sveriges Riksbank',
    isFresh(sek?.policyRateObservationDate, 'POLICY'), true);
  const norgesBank = feedStatus(nok?.policyRateProvider === 'Norges Bank',
    isFresh(nok?.policyRateObservationDate, 'POLICY'), true);
  const freshWorldBankCurrencies = worldBankCurrencies.filter((item) =>
    isFreshInflationObservation(item.inflationObservationDate, item.inflationProvider));
  const worldBankOnStandby = bis.status === 'HEALTHY' && freshWorldBankCurrencies.length === 0;
  const worldBank = worldBankOnStandby
    ? { status: 'STANDBY' as const, freshness: 'UNAVAILABLE' as const }
    : feedStatus(worldBankCurrencies.length > 0,
      freshWorldBankCurrencies.length > 0, true);
  const eiaConfigured = Boolean(process.env.EIA_API_KEY?.trim());
  const treasury = feedStatus(Boolean(snapshot.usTreasury),
    isFresh(snapshot.usTreasury?.observationDate, 'DAILY'), true);
  const cboeVix = feedStatus(Boolean(snapshot.vix),
    isFresh(snapshot.vix?.observationDate, 'DAILY'), true);
  const eia = feedStatus(Boolean(snapshot.energyMarkets),
    Boolean(snapshot.energyMarkets && isFresh(snapshot.energyMarkets.wti.observationDate, 'DAILY') && isFresh(snapshot.energyMarkets.brent.observationDate, 'DAILY')), eiaConfigured);

  return [
    { name: 'FRED / Federal Reserve Economic Data', endpoint: 'https://api.stlouisfed.org/fred/series/observations', ...fred, latencyMs: snapshot.providerLatencyMs?.FRED ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: latestDate(usd?.policyRateObservationDate, usd?.inflationObservationDate), detail: !fredStorageAllowed && fredKeyPresent ? 'FRED key is configured but storage permission is not approved; cached FRED observations are excluded from active research.' : 'Provider status is based on fresh observations, not key presence.', nextAction: !fredStorageAllowed && fredKeyPresent ? 'Confirm FRED data-use/storage rights, then set FRED_DATA_STORAGE_PERMISSION_APPROVED=true in Vercel Production. Treasury, BIS and BLS alternatives remain active.' : undefined, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'ECB Data Portal', endpoint: 'https://data-api.ecb.europa.eu/service/data', ...ecb, latencyMs: snapshot.providerLatencyMs?.ECB ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: latestDate(eur?.policyRateObservationDate, eur?.inflationObservationDate), detail: ecbDetail, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'Bank of England', endpoint: 'https://www.bankofengland.co.uk/boeapps/database/_iadb-fromshowcolumns.asp', ...boe, latencyMs: snapshot.providerLatencyMs?.BOE ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: gbp?.policyRateObservationDate ?? null, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'Bank of Canada Valet', endpoint: 'https://www.bankofcanada.ca/valet/observations', ...boc, latencyMs: snapshot.providerLatencyMs?.BOC ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: latestDate(cad?.policyRateObservationDate, cad?.inflationObservationDate), rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'CFTC Commitments of Traders', endpoint: 'https://publicreporting.cftc.gov/resource/6dca-aqww.json', ...cftc, latencyMs: snapshot.providerLatencyMs?.CFTC ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: latestDate(...snapshot.cot.map((item) => item.reportDate)), detail: `${freshCotMarkets.size}/${requiredCotMarkets.length} required markets have a fresh weekly report date and 52-week percentile.`, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'BIS Statistics / G8 policy rates & CPI', endpoint: 'https://stats.bis.org/api/v2/data/dataflow/BIS', ...bis, detail: `Fresh BIS coverage: policy rates ${freshBisPolicyCoverage}/8; inflation ${freshBisInflationCoverage}/8.`, latencyMs: snapshot.providerLatencyMs?.BIS ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: latestDate(...snapshot.currencies.filter((item) => item.policyRateProvider === 'BIS' || item.inflationProvider === 'BIS').flatMap((item) => [item.policyRateObservationDate, item.inflationObservationDate])), rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'World Bank CPI', endpoint: 'https://api.worldbank.org/v2/country', ...worldBank, latencyMs: snapshot.providerLatencyMs?.WORLD_BANK ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: latestDate(...worldBankCurrencies.map((item) => item.inflationObservationDate)), detail: worldBankOnStandby ? 'STANDBY • BIS ACTIVE. World Bank CPI is a redundant fallback while BIS G8 coverage is healthy.' : freshWorldBankCurrencies.length > 0 ? `ACTIVE FALLBACK • Fresh annual CPI for ${freshWorldBankCurrencies.length} currencies.` : undefined, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'U.S. Energy Information Administration (WTI / Brent)', endpoint: 'https://api.eia.gov/v2/seriesid/', ...eia, latencyMs: snapshot.providerLatencyMs?.EIA ?? null, lastSuccessfulSyncUtc: snapshot.energyMarkets?.wti.retrievedAtUtc ?? null, latestObservationDate: latestDate(snapshot.energyMarkets?.wti.observationDate, snapshot.energyMarkets?.brent.observationDate) ?? null, detail: snapshot.energyMarkets ? `WTI observation: ${snapshot.energyMarkets.wti.observationDate}; Brent observation: ${snapshot.energyMarkets.brent.observationDate}. Health requires both observations to be fresh.` : 'No validated WTI and Brent observations are available.', rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'U.S. Treasury daily nominal and TIPS yield curves', endpoint: 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml', ...treasury, latencyMs: snapshot.providerLatencyMs?.TREASURY ?? null, lastSuccessfulSyncUtc: snapshot.usTreasury?.retrievedAtUtc ?? null, latestObservationDate: snapshot.usTreasury?.observationDate ?? null, detail: 'Latest published observation date for nominal and TIPS yield curves.', rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'Cboe VIX daily closing history', endpoint: 'https://cdn-api.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv', ...cboeVix, latencyMs: snapshot.providerLatencyMs?.CBOE ?? null, lastSuccessfulSyncUtc: snapshot.vix?.retrievedAtUtc ?? null, latestObservationDate: snapshot.vix?.observationDate ?? null, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'Sveriges Riksbank policy rate', endpoint: 'https://api.riksbank.se/swea/v1/Observations/Latest/SECBREPOEFF', ...riksbank, latencyMs: snapshot.providerLatencyMs?.RIKSBANK ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: sek?.policyRateObservationDate ?? null, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'Norges Bank policy rate', endpoint: 'https://data.norges-bank.no/api/data/IR/B.KPRA.SD.R', ...norgesBank, latencyMs: snapshot.providerLatencyMs?.NORGES_BANK ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: nok?.policyRateObservationDate ?? null, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'US Bureau of Labor Statistics', endpoint: 'https://api.bls.gov/publicAPI/v2/timeseries/data/', ...bls, detail: blsLabor.fresh ? `Fresh BLS unemployment and wage observations; active inflation source: ${usd?.inflationProvider ?? 'unavailable'}.` : 'BLS unemployment and wage observations are missing or stale.', latencyMs: snapshot.providerLatencyMs?.BLS ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: latestDate(usd?.unemploymentObservationDate, usd?.wageGrowthObservationDate), rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'US Bureau of Economic Analysis', endpoint: 'https://apps.bea.gov/api/data/', ...bea, latencyMs: snapshot.providerLatencyMs?.BEA ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: usd?.gdpObservationDate ?? null, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'Economic Calendar' + (snapshot.calendarProvider ? ' · ' + snapshot.calendarProvider : ''), endpoint: snapshot.calendarProvider === 'FAIRECONOMY_PUBLIC' ? 'https://nfs.faireconomy.media/ff_calendar_thisweek.json + ff_calendar_nextweek.json' : 'Provider calendar adapter', ...calendar, latencyMs: snapshot.calendarLatencyMs ?? null, lastSuccessfulSyncUtc: calendarActive ? snapshot.calendarRetrievedAtUtc ?? null : null, latestObservationDate: calendarActive ? snapshot.calendarCoverageEndUtc?.slice(0, 10) ?? null : null, detail: calendarActive ? 'Verified ' + snapshot.calendarProvider + ' feed retrieved at ' + snapshot.calendarRetrievedAtUtc + '; forward coverage through ' + snapshot.calendarCoverageEndUtc + '. High-impact event timestamps are timezone-aware UTC.' : 'Calendar is unavailable, stale, or lacks 72 hours of verified forward coverage. Event risk remains fail-closed; no static dates are inserted.', nextAction: calendarActive ? undefined : 'Restore the public or entitled calendar adapter and verify its forward coverage; event risk remains blocked.', rateLimitRemaining: null, circuitBreakerTripped: false },
  ];
}
