import type { MacroSnapshot, ProviderStatus } from '@/types/macro';
import { isFreshByCadence, isFreshInflationObservation, normalizeObservationPeriod } from '@/lib/macro/freshnessCadence';
import { isForwardCalendarVerified } from '@/lib/macro/calendarGovernance';
import { getBlsLaborCoverage } from '@/lib/macro/providerHealth';
import { isFreshEnergyObservation } from '@/lib/macro/energyMarkets';
import { getFreshCotPosition } from '@/lib/macro/cotStatistics';
import { getBankOfCanadaHealth } from '@/lib/macro/bankOfCanadaHealth';
import { getBankOfCanadaFeedHealthRecords } from '@/lib/macro/providerHealthMonitor';

function isFresh(date: string | undefined, cadence: 'QUARTERLY' | 'MONTHLY' | 'WEEKLY' | 'DAILY' | 'POLICY' | 'ANNUAL', nowTimestamp = Date.now()): boolean {
  return isFreshByCadence(date, cadence, nowTimestamp);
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
export async function getProviderTelemetry(snapshot: MacroSnapshot, nowTimestamp = Date.now()): Promise<ProviderStatus[]> {
  const usd = snapshot.currencies.find((item) => item.code === 'USD');
  const eur = snapshot.currencies.find((item) => item.code === 'EUR');
  const gbp = snapshot.currencies.find((item) => item.code === 'GBP');
  const cad = snapshot.currencies.find((item) => item.code === 'CAD');
  const sek = snapshot.currencies.find((item) => item.code === 'SEK');
  const nok = snapshot.currencies.find((item) => item.code === 'NOK');
  const worldBankCurrencies = snapshot.currencies.filter((item) => item.inflationProvider === 'World Bank' && item.inflationObservationDate);
  const fredKeyPresent = Boolean(process.env.FRED_API_KEY?.trim());
  const fredStorageAllowed = process.env.FRED_DATA_STORAGE_PERMISSION_APPROVED?.trim().toLowerCase() !== 'false';
  // The public ShowMyTrades adapter requires no API key; health depends on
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
  const bocHealth = getBankOfCanadaHealth(cad, nowTimestamp);
  const persistedBocFeeds = await getBankOfCanadaFeedHealthRecords();
  const bocFeed = (feedId: string, fallback: Pick<ProviderStatus, 'status' | 'freshness'>, latestObservationDate: string | null, cadence: 'POLICY' | 'MONTHLY' | 'DAILY'): ProviderStatus => {
    const persisted = persistedBocFeeds.find((item) => item.feed === feedId);
    const observationDate = persisted?.latestObservationDate ?? latestObservationDate;
    const stale = observationDate ? !isFresh(observationDate, cadence, nowTimestamp) : (persisted?.staleThresholdExceeded ?? true);
    const failures = persisted?.consecutiveFailures ?? 0;
    const status = stale || failures > 0 ? 'DEGRADED' as const : fallback.status;
    return {
      name: feedId === 'BOC_POLICY_RATE' ? 'Bank of Canada policy rate' : feedId === 'BOC_CPI' ? 'Bank of Canada CPI' : 'Bank of Canada benchmark yields',
      feedId,
      endpoint: 'https://www.bankofcanada.ca/valet/observations',
      status,
      freshness: stale ? 'STALE' : fallback.freshness,
      latencyMs: snapshot.providerLatencyMs?.[feedId] ?? null,
      lastAttemptedAtUtc: persisted?.lastAttemptedAtUtc ?? null,
      lastSuccessfulSyncUtc: persisted?.lastSucceededAtUtc ?? null,
      consecutiveFailures: failures,
      staleThresholdExceeded: stale,
      latestObservationDate: observationDate,
      detail: persisted?.lastError ? 'Most recent upstream attempt failed; prior success timestamp retained.' : 'Independent upstream feed health; cache or snapshot serving does not advance upstream success.',
      rateLimitRemaining: null,
      circuitBreakerTripped: false,
    };
  };
  const bocPolicy = bocFeed('BOC_POLICY_RATE', feedStatus(cad?.policyRateProvider === 'Bank of Canada' && Boolean(cad.policyRateObservationDate), isFresh(cad?.policyRateObservationDate, 'POLICY', nowTimestamp), true), cad?.policyRateObservationDate ?? null, 'POLICY');
  const bocCpi = bocFeed('BOC_CPI', feedStatus(cad?.inflationProvider === 'Bank of Canada' && Boolean(cad.inflationObservationDate), isFreshInflationObservation(cad?.inflationObservationDate, cad?.inflationProvider, nowTimestamp), true), cad?.inflationObservationDate ?? null, 'MONTHLY');
  const bocYields = bocFeed('BOC_BENCHMARK_YIELDS', bocHealth.yields, cad?.twoYearYieldObservationDate ?? null, 'DAILY');
  const requiredCotMarkets = ['JPY', 'GBP', 'CHF', 'CAD', 'GOLD', 'AUD', 'EUR'];
  const freshCotMarkets = new Set(requiredCotMarkets
    .filter((market) => getFreshCotPosition(snapshot, market, nowTimestamp) !== undefined));
  const completeCotCoverage = requiredCotMarkets.every((market) => freshCotMarkets.has(market));
  const cftc = feedStatus(snapshot.cotSource === 'provider' && freshCotMarkets.size > 0,
    snapshot.cotSource === 'provider' && completeCotCoverage, true);
  const calendarActive = isForwardCalendarVerified(snapshot);
  const calendar = feedStatus(calendarActive, calendarActive, calendarConfigured);
  const freshBisPolicyCoverage = snapshot.currencies.filter((item) => item.policyRateProvider === 'BIS'
    && ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'NZD', 'CHF'].includes(item.code)
    && isFresh(item.policyRateObservationDate, 'POLICY')).length;
  const freshBisInflationCoverage = snapshot.currencies.filter((item) => item.inflationProvider === 'BIS'
    && ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'NZD', 'CHF'].includes(item.code)
    && isFreshInflationObservation(item.inflationObservationDate, item.inflationProvider)).length;
  const g8 = ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'NZD', 'CHF'];
  const freshG8Policy = g8.filter((code) => {
    const currency = snapshot.currencies.find((item) => item.code === code);
    return currency?.policyRateSource === 'provider' && isFresh(currency.policyRateObservationDate, 'POLICY');
  });
  const freshG8Inflation = g8.filter((code) => {
    const currency = snapshot.currencies.find((item) => item.code === code);
    return currency?.inflationSource === 'provider'
      && isFreshInflationObservation(currency.inflationObservationDate, currency.inflationProvider);
  });
  const g8CoverageGaps = g8.flatMap((code) => {
    const currency = snapshot.currencies.find((item) => item.code === code);
    return [
      ...(currency?.policyRateSource === 'provider' && isFresh(currency.policyRateObservationDate, 'POLICY') ? [] : [`${code} policy rate`]),
      ...(currency?.inflationSource === 'provider' && isFreshInflationObservation(currency.inflationObservationDate, currency.inflationProvider) ? [] : [`${code} inflation`]),
    ];
  });
  const bisHasFreshData = freshBisPolicyCoverage > 0 || freshBisInflationCoverage > 0;
  const bisComplete = freshBisPolicyCoverage === 8 && freshBisInflationCoverage === 8;
  const allSourceG8Complete = freshG8Policy.length === 8 && freshG8Inflation.length === 8;
  const directPolicyCoverage = freshG8Policy.length - freshBisPolicyCoverage;
  const directInflationCoverage = freshG8Inflation.length - freshBisInflationCoverage;
  const bis = allSourceG8Complete && bisHasFreshData && !bisComplete
    ? { status: 'SUPPLEMENTED' as const, freshness: 'LATEST PUBLISHED' as const }
    : feedStatus(bisHasFreshData, bisComplete, true);
  const g8Composite: ProviderStatus = {
    name: 'G8 Macro Composite Coverage',
    endpoint: 'internal verified observation coverage',
    status: allSourceG8Complete ? 'HEALTHY' : 'DEGRADED',
    freshness: allSourceG8Complete ? 'LATEST PUBLISHED' : 'STALE',
    summary: `${allSourceG8Complete ? 'HEALTHY' : 'DEGRADED'} (${freshG8Policy.length}/8 Policy · ${freshG8Inflation.length}/8 Inflation)`,
    detail: `${freshG8Policy.length}/8 Policy · ${freshG8Inflation.length}/8 Inflation${g8CoverageGaps.length ? `. Gaps: ${g8CoverageGaps.join(', ')}.` : ' · zero gaps.'}`,
    latencyMs: null,
    lastSuccessfulSyncUtc: null,
    latestObservationDate: null,
    rateLimitRemaining: null,
    circuitBreakerTripped: false,
  };
  const bisDetail = allSourceG8Complete
    ? `SUPPLEMENTED (${freshBisPolicyCoverage}/8 BIS · ${directPolicyCoverage}/8 Direct CB/Fallback) · Policy rates; inflation ${freshBisInflationCoverage}/8 BIS · ${directInflationCoverage}/8 Direct CB/Fallback. All-source G8 coverage is complete.`
    : `BIS fresh coverage: policy rates ${freshBisPolicyCoverage}/8; inflation ${freshBisInflationCoverage}/8. All-source fresh G8 coverage: policy rates ${freshG8Policy.length}/8; inflation ${freshG8Inflation.length}/8.${g8CoverageGaps.length ? ` Gaps: ${g8CoverageGaps.join(', ')}.` : ' No fresh G8 policy or inflation gaps.'}`;
  const riksbank = feedStatus(sek?.policyRateProvider === 'Sveriges Riksbank',
    isFresh(sek?.policyRateObservationDate, 'POLICY'), true);
  const norgesBank = feedStatus(nok?.policyRateProvider === 'Norges Bank',
    isFresh(nok?.policyRateObservationDate, 'POLICY'), true);
  const freshWorldBankCurrencies = worldBankCurrencies.filter((item) =>
    isFreshInflationObservation(item.inflationObservationDate, item.inflationProvider));
  const worldBankOnStandby = (bis.status === 'HEALTHY' || bis.status === 'SUPPLEMENTED')
    && freshWorldBankCurrencies.length === 0;
  const worldBank = worldBankOnStandby
    ? { status: 'STANDBY' as const, freshness: 'UNAVAILABLE' as const }
    : feedStatus(worldBankCurrencies.length > 0,
      freshWorldBankCurrencies.length > 0, true);
  const eiaConfigured = Boolean(process.env.EIA_API_KEY?.trim());
  const treasury = feedStatus(Boolean(snapshot.usTreasury),
    isFresh(snapshot.usTreasury?.observationDate, 'DAILY'), true);
  const cboeVix = feedStatus(Boolean(snapshot.vix),
    isFresh(snapshot.vix?.observationDate, 'DAILY'), true);
  const frankfurter = feedStatus(Boolean(snapshot.ecbRates && Object.keys(snapshot.ecbRates).length > 0
    && snapshot.ecbRatesObservationDate),
    isFresh(snapshot.ecbRatesObservationDate, 'DAILY'), true);
  const wtiFresh = isFreshEnergyObservation(snapshot.energyMarkets?.wti);
  const brentFresh = isFreshEnergyObservation(snapshot.energyMarkets?.brent);
  const eiaHasObservation = [snapshot.energyMarkets?.wti, snapshot.energyMarkets?.brent]
    .some((leg) => typeof leg?.valueUsdPerBarrel === 'number'
      && Number.isFinite(leg.valueUsdPerBarrel) && Boolean(leg.observationDate));
  const eiaComplete = wtiFresh && brentFresh;
  const eia = {
    status: eiaComplete ? 'HEALTHY' as const
      : eiaHasObservation ? 'DEGRADED' as const
        : eiaConfigured ? 'OFFLINE' as const : 'UNCONFIGURED' as const,
    freshness: eiaComplete ? 'LATEST PUBLISHED' as const
      : eiaHasObservation ? 'STALE' as const : 'UNAVAILABLE' as const,
  };
  const eiaDates = [snapshot.energyMarkets?.wti.observationDate, snapshot.energyMarkets?.brent.observationDate];
  const eiaRetrievedAtUtc = [snapshot.energyMarkets?.wti.retrievedAtUtc, snapshot.energyMarkets?.brent.retrievedAtUtc]
    .filter((date): date is string => Boolean(date)
      && [snapshot.energyMarkets?.wti, snapshot.energyMarkets?.brent]
        .some((leg) => leg?.retrievedAtUtc === date
          && typeof leg.valueUsdPerBarrel === 'number' && Boolean(leg.observationDate)))
    .sort()
    .at(-1) ?? null;
  const eiaDetail = snapshot.energyMarkets
    ? `${eiaComplete ? 'FULL FRESH LEG COVERAGE' : eiaHasObservation ? 'PARTIAL / DEGRADED LEG COVERAGE' : 'TOTAL OUTAGE'} • WTI ${wtiFresh ? 'FRESH' : snapshot.energyMarkets.wti.observationDate ? 'STALE' : 'UNAVAILABLE'} (${snapshot.energyMarkets.wti.observationDate ?? 'no observation'}); Brent ${brentFresh ? 'FRESH' : snapshot.energyMarkets.brent.observationDate ? 'STALE' : 'UNAVAILABLE'} (${snapshot.energyMarkets.brent.observationDate ?? 'no observation'}). Spread requires both fresh legs on the same observation date.`
    : eiaConfigured ? 'TOTAL OUTAGE • No validated WTI or Brent observations are available.' : 'No validated WTI or Brent observations are available.';

  return [
    g8Composite,
    { name: 'FRED / Federal Reserve Economic Data', endpoint: 'https://api.stlouisfed.org/fred/series/observations', ...fred, latencyMs: snapshot.providerLatencyMs?.FRED ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: latestDate(usd?.policyRateObservationDate, usd?.inflationObservationDate), detail: !fredStorageAllowed && fredKeyPresent ? 'FRED key is configured but storage permission is not approved; cached FRED observations are excluded from active research.' : 'Provider status is based on fresh observations, not key presence.', nextAction: !fredStorageAllowed && fredKeyPresent ? 'Confirm FRED data-use/storage rights, then set FRED_DATA_STORAGE_PERMISSION_APPROVED=true in Vercel Production. Treasury, BIS and BLS alternatives remain active.' : undefined, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'ECB Data Portal', endpoint: 'https://data-api.ecb.europa.eu/service/data', ...ecb, latencyMs: snapshot.providerLatencyMs?.ECB ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: latestDate(eur?.policyRateObservationDate, eur?.inflationObservationDate, eur?.twoYearYieldObservationDate, eur?.tenYearYieldObservationDate), detail: ecbDetail, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'Bank of England', endpoint: 'https://www.bankofengland.co.uk/boeapps/database/_iadb-fromshowcolumns.asp', ...boe, latencyMs: snapshot.providerLatencyMs?.BOE ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: gbp?.policyRateObservationDate ?? null, rateLimitRemaining: null, circuitBreakerTripped: false },
    bocPolicy,
    bocCpi,
    bocYields,
    { name: 'CFTC Commitments of Traders', endpoint: 'https://publicreporting.cftc.gov/resource/6dca-aqww.json', ...cftc, latencyMs: snapshot.providerLatencyMs?.CFTC ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: latestDate(...snapshot.cot.map((item) => item.reportDate)), detail: `${freshCotMarkets.size}/${requiredCotMarkets.length} required markets have a fresh weekly report date and 52-week percentile.`, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'BIS Statistics / G8 policy rates & CPI', endpoint: 'https://stats.bis.org/api/v2/data/dataflow/BIS', ...bis, detail: bisDetail, latencyMs: snapshot.providerLatencyMs?.BIS ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: latestDate(...snapshot.currencies.filter((item) => item.policyRateProvider === 'BIS' || item.inflationProvider === 'BIS').flatMap((item) => [item.policyRateObservationDate, item.inflationObservationDate])), rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'World Bank CPI', endpoint: 'https://api.worldbank.org/v2/country', ...worldBank, latencyMs: snapshot.providerLatencyMs?.WORLD_BANK ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: latestDate(...worldBankCurrencies.map((item) => item.inflationObservationDate)), detail: worldBankOnStandby ? 'STANDBY • BIS ACTIVE. World Bank CPI is a redundant fallback while BIS G8 coverage is healthy.' : freshWorldBankCurrencies.length > 0 ? `ACTIVE FALLBACK • Fresh annual CPI for ${freshWorldBankCurrencies.length} currencies.` : undefined, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'U.S. Energy Information Administration (WTI / Brent)', endpoint: 'https://api.eia.gov/v2/seriesid/', ...eia, latencyMs: snapshot.providerLatencyMs?.EIA ?? null, lastSuccessfulSyncUtc: eiaRetrievedAtUtc, latestObservationDate: latestDate(...eiaDates.map((date) => date ?? undefined)), detail: eiaDetail, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'U.S. Treasury daily nominal and TIPS yield curves', endpoint: 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml', ...treasury, latencyMs: snapshot.providerLatencyMs?.TREASURY ?? null, lastSuccessfulSyncUtc: snapshot.usTreasury?.retrievedAtUtc ?? null, latestObservationDate: snapshot.usTreasury?.observationDate ?? null, detail: 'Latest published observation date for nominal and TIPS yield curves.', rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'Cboe VIX daily closing history', endpoint: 'https://cdn-api.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv', ...cboeVix, latencyMs: snapshot.providerLatencyMs?.CBOE ?? null, lastSuccessfulSyncUtc: snapshot.vix?.retrievedAtUtc ?? null, latestObservationDate: snapshot.vix?.observationDate ?? null, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'Frankfurter / ECB daily reference rates', endpoint: 'https://api.frankfurter.app/latest?from=EUR', ...frankfurter, latencyMs: snapshot.providerLatencyMs?.FRANKFURTER ?? null, lastSuccessfulSyncUtc: snapshot.ecbRatesRetrievedAtUtc ?? null, latestObservationDate: snapshot.ecbRatesObservationDate ?? null, detail: 'Indicative daily ECB reference rates; not broker bid/ask quotes.', rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'Sveriges Riksbank policy rate', endpoint: 'https://api.riksbank.se/swea/v1/Observations/Latest/SECBREPOEFF', ...riksbank, latencyMs: snapshot.providerLatencyMs?.RIKSBANK ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: sek?.policyRateObservationDate ?? null, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'Norges Bank policy rate', endpoint: 'https://data.norges-bank.no/api/data/IR/B.KPRA.SD.R', ...norgesBank, latencyMs: snapshot.providerLatencyMs?.NORGES_BANK ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: nok?.policyRateObservationDate ?? null, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'US Bureau of Labor Statistics', endpoint: 'https://api.bls.gov/publicAPI/v2/timeseries/data/', ...bls, detail: blsLabor.fresh ? `Fresh BLS unemployment and wage observations; active inflation source: ${usd?.inflationProvider ?? 'unavailable'}.` : 'BLS unemployment and wage observations are missing or stale.', latencyMs: snapshot.providerLatencyMs?.BLS ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: latestDate(usd?.unemploymentObservationDate, usd?.wageGrowthObservationDate), rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'US Bureau of Economic Analysis', endpoint: 'https://apps.bea.gov/api/data/', ...bea, latencyMs: snapshot.providerLatencyMs?.BEA ?? null, lastSuccessfulSyncUtc: null, latestObservationDate: usd?.gdpObservationDate ?? null, rateLimitRemaining: null, circuitBreakerTripped: false },
    { name: 'Economic Calendar' + (snapshot.calendarProvider ? ' · ' + snapshot.calendarProvider : ''), endpoint: snapshot.calendarProvider === 'SHOWMYTRADES_PUBLIC' ? 'https://showmytrades.com/api/public/calendar/v1' : snapshot.calendarProvider === 'FINNHUB' ? 'https://finnhub.io/api/v1/calendar/economic' : snapshot.calendarProvider === 'FMP' ? 'https://financialmodelingprep.com/stable/economic-calendar' : 'Provider calendar adapter', ...calendar, latencyMs: snapshot.calendarLatencyMs ?? null, lastSuccessfulSyncUtc: calendarActive ? snapshot.calendarRetrievedAtUtc ?? null : null, latestObservationDate: calendarActive ? snapshot.calendarCoverageEndUtc?.slice(0, 10) ?? null : null, detail: calendarActive ? 'Verified ' + snapshot.calendarProvider + ' feed retrieved at ' + snapshot.calendarRetrievedAtUtc + '; forward coverage through ' + snapshot.calendarCoverageEndUtc + '. High-impact event timestamps are timezone-aware UTC.' : 'Calendar is unavailable, stale, or lacks 72 hours of verified forward coverage. Event risk remains fail-closed; no static dates are inserted.', nextAction: calendarActive ? undefined : 'Restore the public or entitled calendar adapter and verify its forward coverage; event risk remains blocked.', rateLimitRemaining: null, circuitBreakerTripped: false },
  ];
}
