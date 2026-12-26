import 'server-only';
import type { CotPosition, EconomicCatalyst, MacroCurrency, MacroSnapshot, TreasuryYieldData, CboeVixData } from '@/types/macro';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import {
  getBankOfCanadaMacroInputs,
  getBankOfCanadaYieldCurve,
  getBankOfEnglandPolicyRate,
  getEcbMacroInputs,
  getWorldBankG10Inflation,
  getRiksbankPolicyRate,
  getNorgesBankPolicyRate,
} from '@/lib/internationalMacro';
import { getCachedData, getCachedDataWithMetadata, type CacheResult } from '@/lib/redisCache';
import { persistMacroObservations, purgeFREDObservations } from '@/lib/macro/observationPersistence';
import { recordProviderHealth } from '@/lib/macro/providerHealthMonitor';
import { getTreasuryYieldData } from '@/lib/treasuryData';
import { getCboeVixHistory } from '@/lib/cboeVix';
import { isFreshByCadence, isFreshInflationObservation, normalizeObservationPeriod, shouldReplaceInflationObservation } from '@/lib/macro/freshnessCadence';
import { buildCotMarketFilter, getTrailingCotStatistics, parseCotNumber } from '@/lib/macro/cotStatistics';
import { getSynchronizedBrentWtiSpread } from '@/lib/macro/energyMarkets';
import { parseProviderNumber } from '@/lib/macro/observationParsing';

export const EMPTY_SNAPSHOT: MacroSnapshot = {
  asOf: '',
  source: 'fallback',
  cotSource: 'unavailable',
  calendarSource: 'unavailable',
  currencies: [],
  cot: [],
  catalysts: [],
};

export function sanitizeMacroSnapshotPermissions(snapshot: MacroSnapshot): MacroSnapshot {
  if (process.env.FRED_DATA_STORAGE_PERMISSION_APPROVED?.trim().toLowerCase() !== 'false') return snapshot;
  let removed = false;
  const currencies = snapshot.currencies.flatMap((currency) => {
    // Do not replace disallowed observations with zero-valued placeholders.
    if (currency.policyRateProvider === 'FRED' || currency.inflationProvider === 'FRED') {
      removed = true;
      return [];
    }
    const next = { ...currency };
    if (next.code === 'USD' && next.twoYearYieldSource === 'provider'
      && (next.twoYearYieldProvider === 'FRED' || !next.twoYearYieldProvider)) {
      delete next.twoYearYield;
      delete next.twoYearYieldSource;
      delete next.twoYearYieldObservationDate;
      delete next.twoYearYieldProvider;
      removed = true;
    }
    return [next];
  });
  return removed ? { ...snapshot, currencies, source: snapshot.source === 'provider' ? 'partial' : snapshot.source } : snapshot;
}

export function getFallbackSnapshot(): MacroSnapshot {
  return {
    ...EMPTY_SNAPSHOT,
    currencies: [],
    cot: [],
    catalysts: [],
  };
}

function mergeWithFallback(snapshot: MacroSnapshot): MacroSnapshot {
  // Preserve only the actual payload; never add placeholder currencies or metrics.
  return {
    ...EMPTY_SNAPSHOT,
    ...snapshot,
    currencies: snapshot.currencies,
    cot: snapshot.cot,
    catalysts: snapshot.catalysts,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function filterCurrentCatalysts(catalysts: EconomicCatalyst[]): EconomicCatalyst[] {
  const now = Date.now();
  const earliest = now - 60 * 60 * 1000;
  const latest = now + 45 * 24 * 60 * 60 * 1000;
  return catalysts.filter((event) => {
    const scheduledAt = Date.parse(event.scheduledAt);
    return Number.isFinite(scheduledAt) && scheduledAt >= earliest && scheduledAt <= latest;
  });
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isCurrency(value: unknown): value is MacroCurrency {
  return isRecord(value)
    && typeof value.code === 'string'
    && typeof value.centralBank === 'string'
    && isFiniteNumber(value.policyRate)
    && isFiniteNumber(value.inflation)
    && typeof value.inflationLabel === 'string'
    && (value.corePce === undefined || isFiniteNumber(value.corePce))
    && (value.cpi === undefined || isFiniteNumber(value.cpi))
    && (value.twoYearYield === undefined || isFiniteNumber(value.twoYearYield))
    && (value.twoYearYieldSource === undefined || value.twoYearYieldSource === 'provider' || value.twoYearYieldSource === 'reference')
    && (value.twoYearYieldProvider === undefined || typeof value.twoYearYieldProvider === 'string')
    && (value.policyRateSource === undefined || value.policyRateSource === 'provider' || value.policyRateSource === 'reference')
    && (value.inflationSource === undefined || value.inflationSource === 'provider' || value.inflationSource === 'reference')
    && (value.policyRateObservationDate === undefined || typeof value.policyRateObservationDate === 'string')
    && (value.policyRateProvider === undefined || typeof value.policyRateProvider === 'string')
    && (value.inflationObservationDate === undefined || typeof value.inflationObservationDate === 'string')
    && (value.inflationProvider === undefined || typeof value.inflationProvider === 'string')
    && (value.twoYearYieldObservationDate === undefined || typeof value.twoYearYieldObservationDate === 'string')
    && (value.tenYearYield === undefined || isFiniteNumber(value.tenYearYield))
    && (value.tenYearYieldSource === undefined || value.tenYearYieldSource === 'provider' || value.tenYearYieldSource === 'reference')
    && (value.tenYearYieldProvider === undefined || typeof value.tenYearYieldProvider === 'string')
    && (value.tenYearYieldObservationDate === undefined || typeof value.tenYearYieldObservationDate === 'string')
    && (value.forwardPolicyRate12m === undefined || isFiniteNumber(value.forwardPolicyRate12m))
    && (value.forwardPolicyRateSource === undefined || value.forwardPolicyRateSource === 'provider' || value.forwardPolicyRateSource === 'reference')
    && (value.forwardPolicyRateProvider === undefined || typeof value.forwardPolicyRateProvider === 'string')
    && (value.forwardPolicyRateObservationDate === undefined || typeof value.forwardPolicyRateObservationDate === 'string')
    && (value.gdpObservationDate === undefined || typeof value.gdpObservationDate === 'string')
    && (value.unemploymentObservationDate === undefined || typeof value.unemploymentObservationDate === 'string')
    && (value.wageGrowthObservationDate === undefined || typeof value.wageGrowthObservationDate === 'string')
    && (value.gdpProvider === undefined || typeof value.gdpProvider === 'string')
    && (value.unemploymentProvider === undefined || typeof value.unemploymentProvider === 'string')
    && (value.wageGrowthProvider === undefined || typeof value.wageGrowthProvider === 'string')
    && (value.gdpSource === undefined || value.gdpSource === 'provider' || value.gdpSource === 'reference')
    && (value.unemploymentSource === undefined || value.unemploymentSource === 'provider' || value.unemploymentSource === 'reference')
    && (value.wageGrowthSource === undefined || value.wageGrowthSource === 'provider' || value.wageGrowthSource === 'reference')
    && typeof value.stance === 'string';
}

function isCotPosition(value: unknown): value is CotPosition {
  return isRecord(value)
    && typeof value.market === 'string'
    && isFiniteNumber(value.netContracts)
    && (value.percentile === null || (isFiniteNumber(value.percentile) && value.percentile >= 0 && value.percentile <= 100))
    && (value.weeklyChange === null || isFiniteNumber(value.weeklyChange))
    && (value.sampleSize === undefined || (Number.isSafeInteger(value.sampleSize) && Number(value.sampleSize) >= 0));
}

function isCatalyst(value: unknown): value is EconomicCatalyst {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.region === 'string'
    && typeof value.title === 'string'
    && typeof value.scheduledAt === 'string'
    && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value.scheduledAt)
    && Number.isFinite(Date.parse(value.scheduledAt))
    && (value.impact === 'High' || value.impact === 'Medium')
    && typeof value.consensus === 'string'
    && (typeof value.actual === 'string' || value.actual === null);
}

function parseProviderSnapshot(value: unknown): Pick<MacroSnapshot, 'currencies' | 'cot' | 'catalysts' | 'energyMarkets' | 'usTreasury' | 'vix' | 'usdBroadIndex' | 'calendarRetrievedAtUtc' | 'calendarCoverageEndUtc' | 'calendarCoverageCurrencies' | 'calendarLatencyMs' | 'providerLatencyMs'> | null {
  if (!isRecord(value)
    || !Array.isArray(value.currencies)
    || !Array.isArray(value.cot)
    || !Array.isArray(value.catalysts)) return null;

  if (!value.currencies.every(isCurrency) || !value.cot.every(isCotPosition) || !value.catalysts.every(isCatalyst)) return null;
  const calendarRetrievedAtUtc = value.calendarRetrievedAtUtc;
  const calendarCoverageEndUtc = value.calendarCoverageEndUtc;
  const calendarCoverageCurrencies = Array.isArray(value.calendarCoverageCurrencies)
    && value.calendarCoverageCurrencies.every((item) => typeof item === 'string' && /^[A-Z]{3}$/.test(item))
    ? value.calendarCoverageCurrencies as string[] : [];
  const calendarLatencyMs = isFiniteNumber(value.calendarLatencyMs) && value.calendarLatencyMs >= 0 ? value.calendarLatencyMs : undefined;
  const providerLatencyMs = isRecord(value.providerLatencyMs)
    ? Object.fromEntries(Object.entries(value.providerLatencyMs).filter((entry): entry is [string, number] => /^[A-Z_]+$/.test(entry[0]) && isFiniteNumber(entry[1]) && entry[1] >= 0))
    : undefined;
  const calendarMetadataValid = typeof calendarRetrievedAtUtc === 'string'
    && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(calendarRetrievedAtUtc)
    && Number.isFinite(Date.parse(calendarRetrievedAtUtc))
    && typeof calendarCoverageEndUtc === 'string'
    && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(calendarCoverageEndUtc)
    && Number.isFinite(Date.parse(calendarCoverageEndUtc));
  return {
    currencies: value.currencies,
    cot: value.cot,
    catalysts: calendarMetadataValid ? value.catalysts : [],
    ...(calendarMetadataValid ? {
      calendarRetrievedAtUtc: calendarRetrievedAtUtc as string,
      calendarCoverageEndUtc: calendarCoverageEndUtc as string,
      calendarCoverageCurrencies,
      ...(calendarLatencyMs !== undefined ? { calendarLatencyMs } : {}),
    } : {}),
    ...(providerLatencyMs ? { providerLatencyMs } : {}),
    ...(isRecord(value.energyMarkets)
      ? (() => {
        const parseEnergyObservation = (raw: unknown): NonNullable<MacroSnapshot['energyMarkets']>['wti'] | null => {
          if (!isRecord(raw) || raw.source !== 'EIA'
            || (raw.freshness !== 'LATEST PUBLISHED' && raw.freshness !== 'STALE' && raw.freshness !== 'UNAVAILABLE')
            || typeof raw.retrievedAtUtc !== 'string' || !Number.isFinite(Date.parse(raw.retrievedAtUtc))
            || (raw.valueUsdPerBarrel !== null && (!isFiniteNumber(raw.valueUsdPerBarrel) || raw.valueUsdPerBarrel <= 0))
            || (raw.observationDate !== null && typeof raw.observationDate !== 'string')) return null;
          const valueUsdPerBarrel = isFiniteNumber(raw.valueUsdPerBarrel) ? raw.valueUsdPerBarrel : null;
          const observationDate = typeof raw.observationDate === 'string' ? raw.observationDate : null;
          if (raw.freshness === 'UNAVAILABLE'
            ? valueUsdPerBarrel !== null || observationDate !== null
            : valueUsdPerBarrel === null || observationDate === null) return null;
          return {
            valueUsdPerBarrel,
            observationDate,
            retrievedAtUtc: raw.retrievedAtUtc,
            source: 'EIA',
           freshness: valueUsdPerBarrel !== null && observationDate
             ? isFreshByCadence(observationDate, 'WEEKLY') ? 'LATEST PUBLISHED' : 'STALE'
             : 'UNAVAILABLE',
          };
        };
        const wti = parseEnergyObservation(value.energyMarkets.wti);
        const brent = parseEnergyObservation(value.energyMarkets.brent);
        return wti && brent ? {
          energyMarkets: {
            wti,
            brent,
            brentWtiSpreadUsd: getSynchronizedBrentWtiSpread(wti, brent),
          },
        } : {};
      })() : {}),
    ...(isRecord(value.usTreasury)
      && value.usTreasury.source === 'US TREASURY'
      && typeof value.usTreasury.observationDate === 'string'
      && typeof value.usTreasury.retrievedAtUtc === 'string'
      && ['nominal2YPct', 'nominal3MPct', 'nominal10YPct', 'real10YPct', 'twoYearTenYearSpreadBps', 'twoYearThreeMonthSpreadBps', 'breakevenTenYearPct'].every((key) => isFiniteNumber(value.usTreasury[key]))
      && (value.usTreasury.freshness === 'LATEST PUBLISHED' || value.usTreasury.freshness === 'STALE')
      ? { usTreasury: {
        ...value.usTreasury,
        freshness: isFreshByCadence(value.usTreasury.observationDate, 'DAILY') ? 'LATEST PUBLISHED' : 'STALE',
      } as unknown as TreasuryYieldData } : {}),
    ...(isRecord(value.vix)
      && value.vix.source === 'CBOE'
      && isFiniteNumber(value.vix.value)
      && typeof value.vix.observationDate === 'string'
      && typeof value.vix.retrievedAtUtc === 'string'
      && (value.vix.freshness === 'LATEST PUBLISHED' || value.vix.freshness === 'STALE')
      && Array.isArray(value.vix.history)
      && value.vix.history.every((item) => isRecord(item) && typeof item.date === 'string' && isFiniteNumber(item.value))
      ? { vix: {
        ...value.vix,
        freshness: isFreshByCadence(value.vix.observationDate, 'DAILY') ? 'LATEST PUBLISHED' : 'STALE',
      } as unknown as CboeVixData } : {}),
    ...(isRecord(value.usdBroadIndex)
      && value.usdBroadIndex.source === 'FRED'
      && isFiniteNumber(value.usdBroadIndex.value)
      && typeof value.usdBroadIndex.observationDate === 'string'
      && (value.usdBroadIndex.freshness === 'LATEST PUBLISHED' || value.usdBroadIndex.freshness === 'STALE')
      ? { usdBroadIndex: {
        ...value.usdBroadIndex,
        freshness: isFreshByCadence(value.usdBroadIndex.observationDate, 'DAILY') ? 'LATEST PUBLISHED' : 'STALE',
      } as unknown as MacroSnapshot['usdBroadIndex'] } : {}),
  };
}

type EiaOilObservation = { period: string; value: number; retrievedAtUtc: string };

async function getEiaOilSeries(seriesId: 'PET.RWTC.D' | 'PET.RBRTE.D', apiKey: string): Promise<EiaOilObservation> {
  const url = new URL('https://api.eia.gov/v2/seriesid/' + seriesId);
  url.searchParams.set('api_key', apiKey);
  url.searchParams.set('length', '30');
  url.searchParams.set('sort[0][column]', 'period');
  url.searchParams.set('sort[0][direction]', 'desc');
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error('EIA returned ' + response.status + ' for ' + seriesId + '.');
  const payload: unknown = await response.json();
  if (!isRecord(payload) || !isRecord(payload.response) || !Array.isArray(payload.response.data)) throw new Error('EIA returned an invalid ' + seriesId + ' response.');
  const observations = payload.response.data.flatMap((row): EiaOilObservation[] => {
    if (!isRecord(row) || typeof row.period !== 'string') return [];
    const value = parseProviderNumber(row.value);
    return normalizeObservationPeriod(row.period) !== null && value !== undefined && value > 0
      ? [{ period: row.period, value, retrievedAtUtc: new Date().toISOString() }] : [];
  }).sort((a, b) => b.period.localeCompare(a.period));
  const latest = observations[0];
  if (!latest) throw new Error('EIA returned no usable daily observation for ' + seriesId + '.');
  return latest;
}

async function getEiaEnergyMarkets(apiKey: string): Promise<NonNullable<MacroSnapshot['energyMarkets']>> {
  const [wtiResult, brentResult] = await Promise.allSettled([
    getCachedData('macro:eia-wti-v2', () => getEiaOilSeries('PET.RWTC.D', apiKey), 6 * 60 * 60),
    getCachedData('macro:eia-brent-v2', () => getEiaOilSeries('PET.RBRTE.D', apiKey), 6 * 60 * 60),
  ]);
  if (wtiResult.status === 'rejected' && brentResult.status === 'rejected') {
    throw new Error('EIA returned no validated WTI or Brent observations.');
  }
  const nowUtc = new Date().toISOString();
  const toObservation = (
    result: PromiseSettledResult<EiaOilObservation>,
    series: string,
  ): NonNullable<MacroSnapshot['energyMarkets']>['wti'] => {
    if (result.status === 'rejected') {
      console.warn(`EIA ${series} observations are unavailable; retaining independent coverage for the other leg.`);
      return {
        valueUsdPerBarrel: null,
        observationDate: null,
        retrievedAtUtc: nowUtc,
        source: 'EIA',
        freshness: 'UNAVAILABLE',
      };
    }
    return {
      valueUsdPerBarrel: result.value.value,
      observationDate: result.value.period,
      retrievedAtUtc: result.value.retrievedAtUtc,
      source: 'EIA',
      freshness: isFreshByCadence(result.value.period, 'WEEKLY') ? 'LATEST PUBLISHED' : 'STALE',
    };
  };
  const wti = toObservation(wtiResult, 'WTI');
  const brent = toObservation(brentResult, 'Brent');
  return {
    wti,
    brent,
    brentWtiSpreadUsd: getSynchronizedBrentWtiSpread(wti, brent),
  };
}

type Observation = { date: string; value: number };

async function getFredObservations(seriesId: string, apiKey: string): Promise<Observation[]> {
  const providerUrl = new URL('https://api.stlouisfed.org/fred/series/observations');
  providerUrl.searchParams.set('series_id', seriesId);
  providerUrl.searchParams.set('api_key', apiKey);
  providerUrl.searchParams.set('file_type', 'json');
  providerUrl.searchParams.set('sort_order', 'desc');
  providerUrl.searchParams.set('limit', '24');
  const response = await fetch(providerUrl, {
    cache: 'no-store',
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`FRED returned ${response.status} for ${seriesId}.`);
  const payload: unknown = await response.json();
  if (!isRecord(payload) || !Array.isArray(payload.observations)) {
    throw new Error(`FRED returned an invalid ${seriesId} observation series.`);
  }
  return payload.observations.flatMap((item): Observation[] => {
    if (!isRecord(item) || typeof item.date !== 'string' || typeof item.value !== 'string') return [];
    const value = parseProviderNumber(item.value);
    return normalizeObservationPeriod(item.date) !== null && value !== undefined
      ? [{ date: item.date, value }] : [];
  }).sort((left, right) => right.date.localeCompare(left.date));
}

async function getFredUsdUpdates(apiKey: string) {
  const [rateResult, pceResult, cpiResult, twoYearResult, broadUsdResult] = await Promise.allSettled([
    getFredObservations('DFEDTARU', apiKey), getFredObservations('PCEPILFE', apiKey),
    getFredObservations('CPIAUCSL', apiKey), getFredObservations('DGS2', apiKey),
    getFredObservations('DTWEXBGS', apiKey),
  ]);
  const latestYearOverYear = (observations: Observation[]) => {
    const latest = observations[0];
    if (!latest) return undefined;
    const priorYear = observations.find((item) => item.date.slice(0, 7) === `${Number(latest.date.slice(0, 4)) - 1}${latest.date.slice(4, 7)}`);
    return priorYear && priorYear.value !== 0 ? (latest.value / priorYear.value - 1) * 100 : undefined;
  };
  if (rateResult.status === 'rejected') console.warn('FRED federal funds rate is unavailable:', rateResult.reason);
  if (pceResult.status === 'rejected') console.warn('FRED Core PCE is unavailable:', pceResult.reason);
  if (cpiResult.status === 'rejected') console.warn('FRED CPI is unavailable:', cpiResult.reason);
  if (twoYearResult.status === 'rejected') console.warn('FRED 2-Year Treasury yield is unavailable:', twoYearResult.reason);
  if (broadUsdResult.status === 'rejected') console.warn('FRED broad trade-weighted USD is unavailable:', broadUsdResult.reason);
  return {
    policyRate: rateResult.status === 'fulfilled' ? rateResult.value[0]?.value : undefined,
    policyRateObservationDate: rateResult.status === 'fulfilled' ? rateResult.value[0]?.date : undefined,
    corePce: pceResult.status === 'fulfilled' ? latestYearOverYear(pceResult.value) : undefined,
    corePceObservationDate: pceResult.status === 'fulfilled' ? pceResult.value[0]?.date : undefined,
    cpi: cpiResult.status === 'fulfilled' ? latestYearOverYear(cpiResult.value) : undefined,
    cpiObservationDate: cpiResult.status === 'fulfilled' ? cpiResult.value[0]?.date : undefined,
    twoYearYield: twoYearResult.status === 'fulfilled' ? twoYearResult.value[0]?.value : undefined,
    twoYearYieldObservationDate: twoYearResult.status === 'fulfilled' ? twoYearResult.value[0]?.date : undefined,
    usdBroadIndex: broadUsdResult.status === 'fulfilled' ? broadUsdResult.value[0]?.value : undefined,
    usdBroadIndexObservationDate: broadUsdResult.status === 'fulfilled' ? broadUsdResult.value[0]?.date : undefined,
  };
}

async function getFredG8TenYearYields(apiKey: string) {
  const seriesByCurrency: Record<string, string> = {
    GBP: 'IRLTLT01GBM156N',
    JPY: 'IRLTLT01JPM156N',
    CHF: 'IRLTLT01CHM156N',
    AUD: 'IRLTLT01AUM156N',
    CAD: 'IRLTLT01CAM156N',
    NZD: 'IRLTLT01NZM156N',
  };
  const entries = await Promise.allSettled(Object.entries(seriesByCurrency).map(async ([code, seriesId]) => ({
    code,
    observations: await getFredObservations(seriesId, apiKey),
  })));
  return entries.flatMap((entry) => {
    if (entry.status !== 'fulfilled') return [];
    const latest = entry.value.observations[0];
    return latest ? [{ code: entry.value.code, value: latest.value, observationDate: latest.date }] : [];
  });
}

function blsPeriodDate(year: string, period: string): string | undefined {
  if (!/^M(0[1-9]|1[0-2])$/.test(period)) return undefined;
  return `${year}-${period.slice(1)}`;
}

async function getBlsUsdUpdates(apiKey?: string) {
  const currentYear = new Date().getUTCFullYear();
  const version = apiKey ? 'v2' : 'v1';
  const requestBody: Record<string, unknown> = {
    seriesid: ['CUSR0000SA0', 'CUUR0000SA0', 'LNS14000000', 'CES0500000003'],
    startyear: String(currentYear - 2),
    endyear: String(currentYear),
  };
  if (apiKey) requestBody.registrationkey = apiKey;
  const response = await fetch('https://api.bls.gov/publicAPI/' + version + '/timeseries/data/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requestBody),
    cache: 'no-store',
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`BLS returned ${response.status}.`);
  const payload: unknown = await response.json();
  if (!isRecord(payload) || payload.status !== 'REQUEST_SUCCEEDED' || !isRecord(payload.Results) || !Array.isArray(payload.Results.series)) {
    throw new Error('BLS returned an unsuccessful or invalid response.');
  }

  const seriesMap = new Map<string, Observation[]>();
  for (const rawSeries of payload.Results.series) {
    if (!isRecord(rawSeries) || typeof rawSeries.seriesID !== 'string' || !Array.isArray(rawSeries.data)) continue;
    const observations = rawSeries.data.flatMap((raw): Observation[] => {
      if (!isRecord(raw) || typeof raw.year !== 'string' || typeof raw.period !== 'string' || typeof raw.value !== 'string') return [];
      const date = blsPeriodDate(raw.year, raw.period);
      const value = parseProviderNumber(raw.value);
      return date && value !== undefined ? [{ date, value }] : [];
    }).sort((a, b) => b.date.localeCompare(a.date));
    seriesMap.set(rawSeries.seriesID, observations);
  }

  const cpi = (seriesMap.get('CUSR0000SA0')?.length ? seriesMap.get('CUSR0000SA0') : seriesMap.get('CUUR0000SA0')) ?? [];
  const unemployment = seriesMap.get('LNS14000000') ?? [];
  const wages = seriesMap.get('CES0500000003') ?? [];
  const yoy = (items: Observation[]) => {
    const latest = items[0];
    if (!latest) return undefined;
    const prior = items.find((item) => item.date.slice(0, 4) === String(Number(latest.date.slice(0, 4)) - 1)
      && item.date.slice(5, 7) === latest.date.slice(5, 7));
    return prior && prior.value !== 0 ? (latest.value / prior.value - 1) * 100 : undefined;
  };
  return {
    inflation: yoy(cpi),
    inflationObservationDate: cpi[0]?.date,
    unemploymentRate: unemployment[0]?.value,
    unemploymentObservationDate: unemployment[0]?.date,
    wageGrowthYoY: yoy(wages),
    wageGrowthObservationDate: wages[0]?.date,
  };
}

async function getBeaRealGdpYoY(apiKey: string) {
  const currentYear = new Date().getUTCFullYear();
  const url = new URL('https://apps.bea.gov/api/data/');
  url.searchParams.set('UserID', apiKey);
  url.searchParams.set('method', 'GetData');
  url.searchParams.set('datasetname', 'NIPA');
  url.searchParams.set('TableName', 'T10106');
  url.searchParams.set('Frequency', 'Q');
  url.searchParams.set('Year', Array.from({ length: 6 }, (_, index) => String(currentYear - 5 + index)).join(','));
  url.searchParams.set('ResultFormat', 'JSON');
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`BEA returned ${response.status}.`);
  const payload: unknown = await response.json();
  if (!isRecord(payload) || !isRecord(payload.BEAAPI) || !isRecord(payload.BEAAPI.Results)
    || !Array.isArray(payload.BEAAPI.Results.Data)) throw new Error('BEA returned an invalid NIPA response.');
  const rows = payload.BEAAPI.Results.Data.flatMap((raw): Array<{ period: string; value: number }> => {
    if (!isRecord(raw) || String(raw.LineNumber) !== '1' || typeof raw.TimePeriod !== 'string'
      || typeof raw.DataValue !== 'string' || !/^\d{4}Q[1-4]$/.test(raw.TimePeriod)) return [];
    const value = Number(raw.DataValue.replace(/,/g, ''));
    return Number.isFinite(value) ? [{ period: raw.TimePeriod, value }] : [];
  }).sort((a, b) => a.period.localeCompare(b.period));
  const latest = rows.at(-1);
  if (!latest) throw new Error('BEA returned no usable real GDP observations.');
  const yearAgo = rows.find((item) => item.period === `${Number(latest.period.slice(0, 4)) - 1}${latest.period.slice(4)}`);
  return {
    gdpGrowthYoY: yearAgo && yearAgo.value !== 0 ? (latest.value / yearAgo.value - 1) * 100 : undefined,
    gdpObservationDate: latest.period,
  };
}

function parseBisCsvRow(line: string): string[] {
  const cells: string[] = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') { value += '"'; i += 1; }
      else quoted = !quoted;
    } else if (char === ',' && !quoted) {
      cells.push(value.trim()); value = '';
    } else value += char;
  }
  cells.push(value.trim());
  return cells;
}

async function fetchBisCsv(url: URL): Promise<Array<Record<string, string>>> {
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error(`BIS Data Portal returned ${response.status}.`);
  const text = (await response.text()).replace(/^\uFEFF/, '').trim();
  const lines = text.split(/\r?\n/);
  if (lines.length < 2) throw new Error('BIS Data Portal returned no observation rows.');
  const headers = parseBisCsvRow(lines[0]);
  return lines.slice(1).flatMap((line) => {
    const cells = parseBisCsvRow(line);
    if (cells.length !== headers.length) return [];
    return [Object.fromEntries(headers.map((header, index) => [header, cells[index]]))];
  });
}

async function getBisG8MacroInputs() {
  const startPolicy = new Date(Date.now() - 120 * 24 * 60 * 60 * 1_000).toISOString().slice(0, 10);
  const startCpi = `${new Date().getUTCFullYear() - 2}-01`;
  const policyDailyUrl = new URL('https://stats.bis.org/api/v2/data/dataflow/BIS/WS_CBPOL/1.0/D.');
  policyDailyUrl.searchParams.set('startPeriod', startPolicy);
  policyDailyUrl.searchParams.set('format', 'csvfile');
  const policyMonthlyUrl = new URL('https://stats.bis.org/api/v2/data/dataflow/BIS/WS_CBPOL/1.0/M.');
  policyMonthlyUrl.searchParams.set('startPeriod', startPolicy);
  policyMonthlyUrl.searchParams.set('format', 'csvfile');
  const cpiUrl = new URL('https://stats.bis.org/api/v2/data/dataflow/BIS/WS_LONG_CPI/1.0/M..771');
  cpiUrl.searchParams.set('startPeriod', startCpi);
  cpiUrl.searchParams.set('format', 'csvfile');

  const [dailyResult, monthlyResult, cpiResult] = await Promise.allSettled([
    fetchBisCsv(policyDailyUrl), fetchBisCsv(policyMonthlyUrl), fetchBisCsv(cpiUrl),
  ]);
  const currencyMap: Record<string, string> = {
    US: 'USD', XM: 'EUR', GB: 'GBP', JP: 'JPY',
    CH: 'CHF', CA: 'CAD', AU: 'AUD', NZ: 'NZD', SE: 'SEK', NO: 'NOK',
  };
  const policies = [
    ...(dailyResult.status === 'fulfilled' ? dailyResult.value : []),
    ...(monthlyResult.status === 'fulfilled' ? monthlyResult.value : []),
  ];
  const inflationRows = cpiResult.status === 'fulfilled' ? cpiResult.value : [];
  const latest = new Map<string, { policyRate?: number; policyDate?: string; inflation?: number; inflationDate?: string }>();
  for (const row of policies) {
    const code = currencyMap[row.REF_AREA];
    const date = row.TIME_PERIOD;
    const value = parseProviderNumber(row.OBS_VALUE);
    if (!code || !date || normalizeObservationPeriod(date) === null || value === undefined
      || (row.OBS_STATUS && !['A', 'E', 'P'].includes(row.OBS_STATUS))) continue;
    const current = latest.get(code) ?? {};
    if (!current.policyDate || date > current.policyDate) {
      latest.set(code, { ...current, policyRate: value, policyDate: date });
    }
  }
  for (const row of inflationRows) {
    const code = currencyMap[row.REF_AREA];
    const date = row.TIME_PERIOD;
    const value = parseProviderNumber(row.OBS_VALUE);
    if (!code || !date || normalizeObservationPeriod(date) === null || value === undefined
      || (row.OBS_STATUS && !['A', 'E', 'P'].includes(row.OBS_STATUS))) continue;
    const current = latest.get(code) ?? {};
    if (!current.inflationDate || date > current.inflationDate) {
      latest.set(code, { ...current, inflation: value, inflationDate: date });
    }
  }
  const result = [...latest.entries()].map(([code, values]) => ({ code, ...values }));
  if (result.length === 0) {
    const reasons = [dailyResult, monthlyResult, cpiResult].filter((item) => item.status === 'rejected')
      .map((item) => item.status === 'rejected' ? String(item.reason) : '');
    throw new Error(`BIS did not return usable G8 observations. ${reasons.join('; ')}`);
  }
  return result;
}

type EcbReferenceRates = { rates: Record<string, number>; observationDate: string; retrievedAtUtc: string };

async function getFrankfurterRates(): Promise<EcbReferenceRates> {
  const response = await fetch('https://api.frankfurter.app/latest?from=EUR', {
    cache: 'no-store',
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`Frankfurter returned ${response.status}.`);
  const payload: unknown = await response.json();
  if (!isRecord(payload) || !isRecord(payload.rates) || typeof payload.date !== 'string'
    || normalizeObservationPeriod(payload.date) === null) {
    throw new Error('Frankfurter returned an invalid ECB benchmark payload.');
  }
  const rates: Record<string, number> = {};
  for (const [code, value] of Object.entries(payload.rates)) {
    if (/^[A-Z]{3}$/.test(code) && typeof value === 'number' && Number.isFinite(value) && value > 0) rates[code] = value;
  }
  if (!Object.keys(rates).length) throw new Error('Frankfurter returned no usable ECB benchmark rates.');
  return {
    rates,
    observationDate: payload.date,
    retrievedAtUtc: new Date().toISOString(),
  };
}

type CalendarFeedData = {
  events: EconomicCatalyst[];
  retrievedAtUtc: string;
  coverageStartUtc: string;
  coverageEndUtc: string;
  coverageCurrencies: string[];
  latencyMs: number;
};

function currentWeekCoverageStartUtc(): string {
  const now = new Date();
  const daysSinceMonday = (now.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysSinceMonday)).toISOString();
}

function nextWeekCoverageEndUtc(): string {
  const now = new Date();
  const daysUntilSunday = (7 - now.getUTCDay()) % 7;
  const currentSunday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysUntilSunday, 23, 59, 59);
  return new Date(currentSunday + 7 * 24 * 60 * 60 * 1000).toISOString();
}

async function fetchFairEconomyWeek(fileName: 'ff_calendar_thisweek.json' | 'ff_calendar_nextweek.json'): Promise<unknown[]> {
  const response = await fetch(`https://nfs.faireconomy.media/${fileName}`, {
    cache: 'no-store',
    headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; MacroLync/1.0)' },
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) {
    throw new Error(`FairEconomy ${fileName} returned HTTP ${response.status}.`);
  }
  const payload: unknown = await response.json();
  if (!Array.isArray(payload)) {
    throw new Error(`FairEconomy ${fileName} returned a malformed calendar payload.`);
  }
  return payload;
}

async function getFairEconomyCatalysts(): Promise<CalendarFeedData> {
  const startedAt = performance.now();
  // Both calendar weeks must be fetched directly. A stale this-week cache is not
  // sufficient to clear next week's event-risk lockout.
  const [thisWeek, nextWeek] = await Promise.all([
    fetchFairEconomyWeek('ff_calendar_thisweek.json'),
    fetchFairEconomyWeek('ff_calendar_nextweek.json'),
  ]);
  const payload = [...thisWeek, ...nextWeek];
  // An empty event array is valid, but coverage is verified only when both
  // current- and next-week endpoints returned schema-valid schedules.
  const regionMap: Record<string, string> = {
    USD: 'US', US: 'US', USA: 'US', 'UNITED STATES': 'US',
    EUR: 'EU', EU: 'EU', 'EURO AREA': 'EU', EUROZONE: 'EU',
    GBP: 'UK', UK: 'UK', GB: 'UK', 'UNITED KINGDOM': 'UK',
    JPY: 'JP', JP: 'JP', JAPAN: 'JP', CHF: 'CH', CH: 'CH', SWITZERLAND: 'CH',
    CAD: 'CA', CA: 'CA', CANADA: 'CA', AUD: 'AU', AU: 'AU', AUSTRALIA: 'AU',
    NZD: 'NZ', NZ: 'NZ', 'NEW ZEALAND': 'NZ', SEK: 'SE', SE: 'SE', SWEDEN: 'SE',
    NOK: 'NO', NO: 'NO', NORWAY: 'NO',
  };
  if (!payload.every(isRecord)) throw new Error('FairEconomy returned a malformed event record.');
  const highImpactEvents = payload.filter((item) => item.impact === 'High');
  const hasInvalidHighImpact = highImpactEvents.some((item) => {
    const region = typeof item.country === 'string' ? item.country.toUpperCase()
      : typeof item.currency === 'string' ? item.currency.toUpperCase() : '';
    return typeof item.title !== 'string' || !item.title.trim()
      || typeof item.date !== 'string'
      || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(item.date)
      || !Number.isFinite(Date.parse(item.date))
      || !regionMap[region];
  });
  if (hasInvalidHighImpact) throw new Error('FairEconomy high-impact event lacks a valid time zone, title, or supported region.');
  const events = payload.flatMap((item, index): EconomicCatalyst[] => {
    const code = typeof item.country === 'string' ? item.country : typeof item.currency === 'string' ? item.currency : '';
    if (!code || typeof item.title !== 'string' || typeof item.date !== 'string') return [];
    const impact = item.impact === 'High' ? 'High' : null;
    const scheduledAt = new Date(item.date);
    if (!impact || !regionMap[code.toUpperCase()] || !Number.isFinite(scheduledAt.getTime())) return [];
    return [{
      id: `fair-economy-${scheduledAt.toISOString()}-${index}`,
      region: regionMap[code.toUpperCase()],
      title: item.title,
      scheduledAt: scheduledAt.toISOString(),
      impact,
      consensus: typeof item.forecast === 'string' && item.forecast ? item.forecast : 'TBD',
      actual: typeof item.actual === 'string' && item.actual ? item.actual : null,
      previous: typeof item.previous === 'string' && item.previous ? item.previous : undefined,
    }];
  });
  return {
    events,
    retrievedAtUtc: new Date().toISOString(),
    coverageStartUtc: currentWeekCoverageStartUtc(),
    coverageEndUtc: nextWeekCoverageEndUtc(),
    coverageCurrencies: ['USD', 'EUR', 'JPY', 'GBP', 'CHF'],
    latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
  };
}

async function getShowMyTradesCatalysts(): Promise<CalendarFeedData> {
  const startedAt = performance.now();
  const providerUrl = new URL('https://showmytrades.com/api/public/calendar/v1');
  providerUrl.searchParams.set('currency', 'USD,EUR,GBP,JPY,CHF');
  providerUrl.searchParams.set('impact', 'high,medium,low');
  providerUrl.searchParams.set('days', '30');
  providerUrl.searchParams.set('format', 'json');
  const response = await fetch(providerUrl, {
    cache: 'no-store',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`ShowMyTrades calendar returned HTTP ${response.status}.`);
  const payload: unknown = await response.json();
  if (!isRecord(payload) || !Array.isArray(payload.events)
    || typeof payload.server_time_iso !== 'string'
    || typeof payload.generated_at !== 'string'
    || typeof payload.from !== 'string' || typeof payload.to !== 'string') {
    throw new Error('ShowMyTrades calendar response is missing required schedule metadata.');
  }
  const serverTime = Date.parse(payload.server_time_iso);
  const generatedAt = Date.parse(payload.generated_at);
  const coverageStart = Date.parse(payload.from);
  const coverageEnd = Date.parse(payload.to);
  const now = Date.now();
  if (![serverTime, generatedAt, coverageStart, coverageEnd].every(Number.isFinite)
    || serverTime > now + 30_000 || Math.abs(serverTime - now) > 10 * 60_000
    || generatedAt > serverTime + 30_000 || serverTime - generatedAt > 15 * 60_000
    || coverageStart > now + 5 * 60_000 || coverageEnd < now + 72 * 60 * 60_000) {
    throw new Error('ShowMyTrades calendar clock, freshness, or forward coverage failed verification.');
  }
  const regions: Record<string, string> = {
    USD: 'US', EUR: 'EU', GBP: 'UK', JPY: 'JP', CHF: 'CH',
    AUD: 'AU', CAD: 'CA', NZD: 'NZ', CNY: 'CN',
  };
  const events = payload.events.flatMap((item, index): EconomicCatalyst[] => {
    if (!isRecord(item)) return [];
    const impactText = typeof item.impact === 'string' ? item.impact.toLowerCase() : '';
    if (impactText !== 'high' && impactText !== 'medium') return [];
    if (typeof item.time !== 'string' || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(item.time)
      || typeof item.currency !== 'string' || !regions[item.currency]
      || typeof item.title !== 'string' || !item.title.trim()) {
      throw new Error('ShowMyTrades high/medium-impact event failed schema or timestamp validation.');
    }
    const scheduledAt = new Date(item.time);
    if (!Number.isFinite(scheduledAt.getTime())) throw new Error('ShowMyTrades returned an invalid event timestamp.');
    return [{
      id: typeof item.id === 'string' && item.id ? `showmytrades-${item.id}` : `showmytrades-${scheduledAt.toISOString()}-${index}`,
      region: regions[item.currency],
      title: item.title,
      scheduledAt: scheduledAt.toISOString(),
      impact: impactText === 'high' ? 'High' : 'Medium',
      consensus: typeof item.forecast === 'string' && item.forecast ? item.forecast : 'TBD',
      actual: typeof item.actual === 'string' && item.actual ? item.actual : null,
      previous: typeof item.previous === 'string' && item.previous ? item.previous : undefined,
    }];
  });
  return {
    events,
    retrievedAtUtc: new Date(serverTime).toISOString(),
    coverageStartUtc: new Date(coverageStart).toISOString(),
    coverageEndUtc: new Date(coverageEnd).toISOString(),
    coverageCurrencies: ['USD', 'EUR', 'JPY', 'GBP', 'CHF'],
    latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
  };
}

async function getFinnhubCatalysts(apiKey: string): Promise<CalendarFeedData> {
  const startedAt = performance.now();
  const from = new Date().toISOString().slice(0, 10);
  const to = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const providerUrl = new URL('https://finnhub.io/api/v1/calendar/economic');
  providerUrl.searchParams.set('from', from);
  providerUrl.searchParams.set('to', to);
  providerUrl.searchParams.set('token', apiKey);
  const response = await fetch(providerUrl, { cache: 'no-store', signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error(`Finnhub economic calendar returned ${response.status}.`);
  const payload: unknown = await response.json();
  if (!isRecord(payload) || !Array.isArray(payload.economicCalendar)) {
    throw new Error('Finnhub economic calendar payload is invalid.');
  }
  const regions: Record<string, string> = {
    US: 'US', EU: 'EU', GB: 'UK', JP: 'JP', AU: 'AU', CH: 'CH', CA: 'CA', NZ: 'NZ', NO: 'NO', SE: 'SE',
  };
  const hasUntimedHighImpact = payload.economicCalendar.some((item) => isRecord(item)
    && typeof item.impact === 'string' && item.impact.toLowerCase().includes('high')
    && (typeof item.time !== 'string' || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(item.time)));
  if (hasUntimedHighImpact) throw new Error('Finnhub high-impact event has no explicit timezone.');
  const events = payload.economicCalendar.flatMap((item, index): EconomicCatalyst[] => {
    if (!isRecord(item) || typeof item.time !== 'string' || typeof item.country !== 'string'
      || typeof item.event !== 'string' || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(item.time)) return [];
    const impactText = typeof item.impact === 'string' ? item.impact.toLowerCase() : '';
    const impact = impactText.includes('high') ? 'High' : impactText.includes('medium') ? 'Medium' : null;
    const scheduledAt = new Date(item.time);
    if (!impact || !Number.isFinite(scheduledAt.getTime()) || !regions[item.country]) return [];
    const consensus = item.estimate === null || item.estimate === undefined ? 'Pending' : String(item.estimate);
    const actual = item.actual === null || item.actual === undefined ? null : String(item.actual);
    return [{
      id: `finnhub-${scheduledAt.toISOString()}-${index}`,
      region: regions[item.country],
      title: item.event,
      scheduledAt: scheduledAt.toISOString(),
      impact,
      consensus,
      actual,
    }];
  });
  return {
    events,
    retrievedAtUtc: new Date().toISOString(),
    coverageStartUtc: `${from}T00:00:00.000Z`,
    coverageEndUtc: `${to}T23:59:59.999Z`,
    coverageCurrencies: ['USD', 'EUR', 'JPY', 'GBP', 'CHF'],
    latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
  };
}

async function getAlphaVantageObservations(functionName: 'FEDERAL_FUNDS_RATE' | 'CPI', apiKey: string): Promise<Observation[]> {
  const providerUrl = new URL('https://www.alphavantage.co/query');
  providerUrl.searchParams.set('function', functionName);
  providerUrl.searchParams.set('apikey', apiKey);
  if (functionName === 'FEDERAL_FUNDS_RATE') providerUrl.searchParams.set('interval', 'monthly');
  const response = await fetch(providerUrl, {
    cache: 'no-store',
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`Alpha Vantage returned ${response.status}.`);
  const payload: unknown = await response.json();
  if (!isRecord(payload) || !Array.isArray(payload.data)) throw new Error('Alpha Vantage observation payload is unavailable.');
  return payload.data.flatMap((item): Observation[] => {
    if (!isRecord(item) || typeof item.date !== 'string') return [];
    const value = parseProviderNumber(item.value);
    return normalizeObservationPeriod(item.date) !== null && value !== undefined ? [{ date: item.date, value }] : [];
  }).sort((left, right) => Date.parse(right.date) - Date.parse(left.date));
}

async function getAlphaVantageUsdUpdates(apiKey: string) {
  const [rateResult, cpiResult] = await Promise.allSettled([
    getAlphaVantageObservations('FEDERAL_FUNDS_RATE', apiKey),
    getAlphaVantageObservations('CPI', apiKey),
  ]);
  if (rateResult.status === 'rejected') console.error('Alpha Vantage policy-rate series unavailable:', rateResult.reason);
  if (cpiResult.status === 'rejected') console.error('Alpha Vantage CPI series unavailable:', cpiResult.reason);
  const rates = rateResult.status === 'fulfilled' ? rateResult.value : [];
  const cpi = cpiResult.status === 'fulfilled' ? cpiResult.value : [];
  const policyRate = rates[0]?.value;
  const latestCpi = cpi[0];
  const priorCpi = latestCpi && cpi.find((item) => item.date.slice(0, 7) === `${Number(latestCpi.date.slice(0, 4)) - 1}${latestCpi.date.slice(4, 7)}`);
  const inflation = latestCpi && priorCpi && priorCpi.value !== 0
    ? (latestCpi.value / priorCpi.value - 1) * 100
    : undefined;
  return { policyRate, policyRateObservationDate: rates[0]?.date, inflation, inflationObservationDate: latestCpi?.date };
}

async function getFmpCatalysts(apiKey: string): Promise<CalendarFeedData> {
  const startedAt = performance.now();
  const now = new Date();
  const end = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const from = now.toISOString().slice(0, 10);
  const to = end.toISOString().slice(0, 10);
  const providerUrl = new URL('https://financialmodelingprep.com/stable/economic-calendar');
  providerUrl.searchParams.set('from', from);
  providerUrl.searchParams.set('to', to);
  providerUrl.searchParams.set('apikey', apiKey);
  const response = await fetch(providerUrl, {
    cache: 'no-store',
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`Financial Modeling Prep returned ${response.status}.`);
  const payload: unknown = await response.json();
  if (!Array.isArray(payload)) throw new Error('Financial Modeling Prep calendar payload is unavailable.');
  const regions: Record<string, string> = {
    US: 'US', 'United States': 'US', 'Euro Area': 'EU', 'United Kingdom': 'UK',
    Japan: 'JP', Australia: 'AU', Switzerland: 'CH', Canada: 'CA', 'New Zealand': 'NZ',
  };
  const hasUntimedHighImpact = payload.some((item) => isRecord(item)
    && typeof item.impact === 'string' && item.impact.toLowerCase().includes('high')
    && (typeof item.date !== 'string' || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(item.date)));
  if (hasUntimedHighImpact) throw new Error('FMP high-impact event has no explicit timezone.');
  const events = payload.flatMap((item, index): EconomicCatalyst[] => {
    if (!isRecord(item) || typeof item.date !== 'string'
      || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(item.date)) return [];
    const scheduledAt = new Date(item.date);
    const impactText = typeof item.impact === 'string' ? item.impact.toLowerCase() : '';
    const impact = impactText.includes('high') ? 'High' : impactText.includes('medium') ? 'Medium' : null;
    const country = typeof item.country === 'string' ? item.country : '';
    const title = typeof item.event === 'string' ? item.event : '';
    if (!Number.isFinite(scheduledAt.getTime()) || !impact || !regions[country] || !title) return [];
    const consensus = item.estimate === null || item.estimate === undefined ? 'Pending' : String(item.estimate);
    const actual = item.actual === null || item.actual === undefined ? null : String(item.actual);
    return [{
      id: `fmp-${scheduledAt.toISOString()}-${index}`,
      region: regions[country],
      title,
      scheduledAt: scheduledAt.toISOString(),
      impact,
      consensus,
      actual,
    }];
  });
  return {
    events,
    retrievedAtUtc: new Date().toISOString(),
    coverageStartUtc: `${from}T00:00:00.000Z`,
    coverageEndUtc: `${to}T23:59:59.999Z`,
    coverageCurrencies: ['USD', 'EUR', 'JPY', 'GBP', 'CHF'],
    latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
  };
}

async function getCotProvider(urlValue: string, token?: string): Promise<CotPosition[]> {
  const providerUrl = new URL(urlValue);
  if (providerUrl.protocol !== 'https:') throw new Error('COT provider must use HTTPS.');
  const response = await fetch(providerUrl, {
    cache: 'no-store',
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`COT provider returned ${response.status}.`);
  const payload: unknown = await response.json();
  const positions = Array.isArray(payload) ? payload : isRecord(payload) ? payload.cot : null;
  if (!Array.isArray(positions) || !positions.every(isCotPosition)) throw new Error('COT provider payload failed validation.');
  return positions;
}

async function getCftcCot(): Promise<CotPosition[]> {
  // COT is a weekly publication. Cache successful provider responses for six hours
  // to reduce repeated upstream load and smooth over intermittent CFTC latency.
  return getCachedData('macro:cftc-cot-v4', async () => {
  const providerUrl = new URL('https://publicreporting.cftc.gov/resource/6dca-aqww.json');
  const cutoff = new Date(Date.now() - 3 * 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const markets = [
    ['EURO FX - CHICAGO MERCANTILE EXCHANGE', 'EUR'],
    ['JAPANESE YEN - CHICAGO MERCANTILE EXCHANGE', 'JPY'],
    ['BRITISH POUND - CHICAGO MERCANTILE EXCHANGE', 'GBP'],
    ['AUSTRALIAN DOLLAR - CHICAGO MERCANTILE EXCHANGE', 'AUD'],
    ['SWISS FRANC - CHICAGO MERCANTILE EXCHANGE', 'CHF'],
    ['CANADIAN DOLLAR - CHICAGO MERCANTILE EXCHANGE', 'CAD'],
    ['GOLD - COMMODITY EXCHANGE INC.', 'GOLD'],
  ] as const;
  const marketFilter = buildCotMarketFilter(markets.map(([name]) => name));
  providerUrl.searchParams.set('$select', [
    'report_date_as_yyyy_mm_dd',
    'market_and_exchange_names',
    'noncomm_positions_long_all',
    'noncomm_positions_short_all',
    'change_in_noncomm_long_all',
    'change_in_noncomm_short_all',
  ].join(','));
  providerUrl.searchParams.set('$where', `report_date_as_yyyy_mm_dd >= '${cutoff}' AND (${marketFilter})`);
  providerUrl.searchParams.set('$order', 'report_date_as_yyyy_mm_dd DESC');
  providerUrl.searchParams.set('$limit', '2000');

  const response = await fetch(providerUrl, {
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`CFTC returned ${response.status}.`);
  const payload: unknown = await response.json();
  if (!Array.isArray(payload)) throw new Error('CFTC positioning payload is unavailable.');

  const byMarket = new Map<string, Array<{ date: string; netContracts: number; weeklyChange: number | null }>>();
  for (const row of payload) {
    if (!isRecord(row) || typeof row.market_and_exchange_names !== 'string'
      || typeof row.report_date_as_yyyy_mm_dd !== 'string') continue;
    const marketName = row.market_and_exchange_names.toUpperCase();
    const reportDate = row.report_date_as_yyyy_mm_dd;
    if (normalizeObservationPeriod(reportDate.slice(0, 10)) === null) continue;
    const market = markets.find(([name]) => marketName === name)?.[1];
    if (!market) continue;
    const long = parseCotNumber(row.noncomm_positions_long_all);
    const short = parseCotNumber(row.noncomm_positions_short_all);
    if (long === undefined || short === undefined) continue;
    const changeLong = parseCotNumber(row.change_in_noncomm_long_all);
    const changeShort = parseCotNumber(row.change_in_noncomm_short_all);
    const position = {
      date: reportDate,
      netContracts: long - short,
      weeklyChange: changeLong !== undefined && changeShort !== undefined
        ? changeLong - changeShort : null,
    };
    const history = byMarket.get(market) ?? [];
    history.push(position);
    byMarket.set(market, history);
  }

  const positions = [...byMarket.entries()].flatMap(([market, history]): CotPosition[] => {
    history.sort((left, right) => Date.parse(right.date) - Date.parse(left.date));
    const latest = history[0];
    if (!latest) return [];
    const { percentile, sampleSize } = getTrailingCotStatistics(history);
    return [{
      market,
      netContracts: latest.netContracts,
      percentile,
      weeklyChange: latest.weeklyChange,
      sampleSize,
      reportDate: latest.date.slice(0, 10),
      freshness: isFreshByCadence(latest.date.slice(0, 10), 'WEEKLY') ? 'LATEST PUBLISHED' : 'STALE',
    }];
  });
  if (!positions.length) throw new Error('CFTC returned no supported currency or gold positions.');
  return positions;
  }, 6 * 60 * 60);
}

function latestProviderObservationDate(value: unknown, depth = 0): string | null {
  if (depth > 4 || value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    const dates = value.map((item) => latestProviderObservationDate(item, depth + 1)).filter((item): item is string => Boolean(item));
    return dates.sort().at(-1) ?? null;
  }
  if (!isRecord(value)) return null;
  for (const key of ['observationDate', 'reportDate', 'observation_date', 'report_date']) {
    const candidate = value[key];
    if (typeof candidate === 'string' && /^\\d{4}-\\d{2}-\\d{2}/.test(candidate)) return candidate.slice(0, 10);
  }
  const dates = Object.values(value).map((item) => latestProviderObservationDate(item, depth + 1))
    .filter((item): item is string => Boolean(item));
  return dates.sort().at(-1) ?? null;
}

const PROVIDER_HEALTH_META: Record<string, { domain: string; tier: 'A' | 'B' | 'C'; frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'EVENT' }> = {
  FRED: { domain: 'fred.stlouisfed.org', tier: 'A', frequency: 'DAILY' },
  ECB: { domain: 'data.ecb.europa.eu', tier: 'A', frequency: 'MONTHLY' },
  BLS: { domain: 'bls.gov', tier: 'A', frequency: 'MONTHLY' },
  CFTC: { domain: 'cftc.gov', tier: 'A', frequency: 'WEEKLY' },
  CALENDAR: { domain: 'forexfactory.com', tier: 'B', frequency: 'EVENT' },
  SHOWMYTRADES: { domain: 'showmytrades.com', tier: 'B', frequency: 'EVENT' },
  FINNHUB: { domain: 'finnhub.io', tier: 'B', frequency: 'EVENT' },
  FMP: { domain: 'financialmodelingprep.com', tier: 'B', frequency: 'EVENT' },
  FRANKFURTER: { domain: 'frankfurter.app', tier: 'A', frequency: 'DAILY' },
  TREASURY: { domain: 'home.treasury.gov', tier: 'A', frequency: 'DAILY' },
  BEA: { domain: 'bea.gov', tier: 'A', frequency: 'MONTHLY' },
};

type ProviderMeasurement<T> = {
  value: T;
  date: string | null;
  dataOrigin: 'UPSTREAM' | 'CACHE' | 'UNKNOWN';
  upstreamFetchedAt: string | null;
  cacheHitAt: string | null;
};

function unwrapProviderResult<T>(
  result: PromiseSettledResult<ProviderMeasurement<T>>,
): PromiseSettledResult<T>;
function unwrapProviderResult<T>(
  result: PromiseSettledResult<ProviderMeasurement<T> | null>,
): PromiseSettledResult<T | null>;
function unwrapProviderResult<T>(
  result: PromiseSettledResult<ProviderMeasurement<T> | null>,
): PromiseSettledResult<T | null> {
  if (result.status === 'rejected') return result;
  return { status: 'fulfilled', value: result.value === null ? null : result.value.value };
}

async function recordProviderMeasurement<T>(
  latencies: Record<string, number>,
  name: string,
  request: Promise<ProviderMeasurement<T>>,
): Promise<ProviderMeasurement<T>> {
  const startedAt = performance.now();
  const attemptedAt = new Date().toISOString();
  const health = PROVIDER_HEALTH_META[name];
  try {
    const measurement = await request;
    if (health) {
      try {
        await recordProviderHealth({
          provider: name,
          domain: health.domain,
          tier: health.tier,
          attemptedAt,
          succeededAt: measurement.dataOrigin === 'UPSTREAM' ? measurement.upstreamFetchedAt : null,
          dataOrigin: measurement.dataOrigin,
          upstreamFetchedAt: measurement.upstreamFetchedAt,
          cacheHitAt: measurement.cacheHitAt,
          lastObservationDate: measurement.date,
          expectedFrequency: health.frequency,
        });
      } catch (healthError) {
        console.warn('Provider health telemetry unavailable:', name, healthError);
      }
    }
    return measurement;
  } catch (error) {
    if (health) {
      try {
        await recordProviderHealth({
          provider: name,
          domain: health.domain,
          tier: health.tier,
          attemptedAt,
          succeededAt: null,
          dataOrigin: 'UNKNOWN',
          expectedFrequency: health.frequency,
          error: error instanceof Error ? error.message.slice(0, 500) : 'PROVIDER_REQUEST_FAILED',
        });
      } catch (healthError) {
        console.warn('Provider health failure telemetry unavailable:', name, healthError);
      }
    }
    throw error;
  } finally {
    latencies[name] = Math.max(0, Math.round(performance.now() - startedAt));
  }
}

async function measureProvider<T>(
  latencies: Record<string, number>,
  name: string,
  request: Promise<T>,
): Promise<ProviderMeasurement<T>> {
  return recordProviderMeasurement(latencies, name, request.then((value) => ({
    value,
    date: latestProviderObservationDate(value),
    dataOrigin: 'UPSTREAM',
    upstreamFetchedAt: new Date().toISOString(),
    cacheHitAt: null,
  })));
}

function measureCachedProvider<T>(
  latencies: Record<string, number>,
  name: string,
  request: Promise<CacheResult<T>>,
): Promise<ProviderMeasurement<T>> {
  return recordProviderMeasurement(latencies, name, request.then((cached) => ({
    value: cached.value,
    date: latestProviderObservationDate(cached.value),
    dataOrigin: cached.dataOrigin,
    upstreamFetchedAt: cached.upstreamFetchedAt,
    cacheHitAt: cached.cacheHitAt,
  })));
}

const G8_CENTRAL_BANKS: Record<string, string> = {
  USD: 'Federal Reserve',
  EUR: 'European Central Bank',
  GBP: 'Bank of England',
  JPY: 'Bank of Japan',
  CHF: 'Swiss National Bank',
  CAD: 'Bank of Canada',
  AUD: 'Reserve Bank of Australia',
  NZD: 'Reserve Bank of New Zealand',
  SEK: 'Sveriges Riksbank',
  NOK: 'Norges Bank',
};

function upsertCurrency(snapshot: MacroSnapshot, code: string): MacroCurrency {
  let currency = snapshot.currencies.find((item) => item.code === code);
  if (!currency) {
    currency = {
      code,
      centralBank: G8_CENTRAL_BANKS[code] ?? (code + " Central Bank"),
      policyRate: Number.NaN,
      inflation: Number.NaN,
      inflationLabel: 'CPI',
      stance: 'Live observations',
    };
    snapshot.currencies.push(currency);
  }
  return currency;
}

async function getLiveProviderSnapshot(cachedSnapshot: MacroSnapshot = getFallbackSnapshot()): Promise<MacroSnapshot | null> {
  const fredApiKey = process.env.FRED_DATA_STORAGE_PERMISSION_APPROVED?.trim().toLowerCase() !== 'false' ? process.env.FRED_API_KEY?.trim() : undefined;
  const finnhubApiKey = process.env.FINNHUB_PERSONAL_PLAN_ACTIVE === 'true' ? process.env.FINNHUB_API_KEY?.trim() : undefined;
  const alphaVantageKey = process.env.ALPHA_VANTAGE_COMMERCIAL_USE_APPROVED === 'true' ? process.env.ALPHA_VANTAGE_API_KEY?.trim() : undefined;
  const fmpKey = process.env.FMP_COMMERCIAL_USE_APPROVED === 'true' ? process.env.FMP_API_KEY?.trim() : undefined;
  const cotProviderUrl = process.env.COT_DATA_PROVIDER_LICENSE_APPROVED === 'true' ? process.env.COT_DATA_PROVIDER_URL?.trim() : undefined;
  const cotProviderToken = process.env.COT_DATA_PROVIDER_TOKEN?.trim();
  const eiaApiKey = process.env.EIA_API_KEY?.trim();

  const snapshot: MacroSnapshot = {
    ...cachedSnapshot,
    currencies: cachedSnapshot.currencies.map((currency) => ({ ...currency })),
    cot: cachedSnapshot.cot.map((position) => ({ ...position })),
    catalysts: cachedSnapshot.catalysts.map((catalyst) => ({ ...catalyst })),
    asOf: new Date().toISOString(),
    source: cachedSnapshot.source === 'fallback' ? 'fallback' : 'partial',
  };
  const providerLatencyMs: Record<string, number> = {};
  const [fredMeasured, fredG8YieldMeasured, finnhubMeasured, alphaMeasured, fmpMeasured, cotMeasured, frankfurterMeasured, calendarMeasured, showMyTradesMeasured, ecbMeasured, bocMeasured, bocYieldMeasured, boeMeasured, worldBankMeasured, blsMeasured, beaMeasured, bisMeasured, riksbankMeasured, norgesBankMeasured, eiaMeasured, treasuryMeasured, vixMeasured] = await Promise.allSettled([
    fredApiKey ? measureProvider(providerLatencyMs, 'FRED', getFredUsdUpdates(fredApiKey)) : Promise.resolve(null),
    fredApiKey ? measureProvider(providerLatencyMs, 'FRED', getFredG8TenYearYields(fredApiKey)) : Promise.resolve(null),
    finnhubApiKey ? measureProvider(providerLatencyMs, 'FINNHUB', getFinnhubCatalysts(finnhubApiKey)) : Promise.resolve(null),
    alphaVantageKey ? measureProvider(providerLatencyMs, 'ALPHA_VANTAGE', getAlphaVantageUsdUpdates(alphaVantageKey)) : Promise.resolve(null),
    fmpKey ? measureProvider(providerLatencyMs, 'FMP', getFmpCatalysts(fmpKey)) : Promise.resolve(null),
    measureProvider(providerLatencyMs, 'CFTC', cotProviderUrl ? getCotProvider(cotProviderUrl, cotProviderToken) : getCftcCot()),
    measureProvider(providerLatencyMs, 'FRANKFURTER', getFrankfurterRates()),
    measureProvider(providerLatencyMs, 'CALENDAR', getFairEconomyCatalysts()),
    measureProvider(providerLatencyMs, 'SHOWMYTRADES', getShowMyTradesCatalysts()),
    measureProvider(providerLatencyMs, 'ECB', getEcbMacroInputs()),
    measureProvider(providerLatencyMs, 'BOC', getBankOfCanadaMacroInputs()),
    measureProvider(providerLatencyMs, 'BOC', getBankOfCanadaYieldCurve()),
    measureProvider(providerLatencyMs, 'BOE', getBankOfEnglandPolicyRate()),
    measureProvider(providerLatencyMs, 'WORLD_BANK', getWorldBankG10Inflation()),
    measureCachedProvider(providerLatencyMs, 'BLS', getCachedDataWithMetadata('macro:bls-usd-updates-v1', () => getBlsUsdUpdates(process.env.BLS_API_KEY?.trim()), 6 * 60 * 60)),
    process.env.BEA_API_KEY?.trim() ? measureProvider(providerLatencyMs, 'BEA', getBeaRealGdpYoY(process.env.BEA_API_KEY.trim())) : Promise.resolve(null),
    measureProvider(providerLatencyMs, 'BIS', getBisG8MacroInputs()),
    measureProvider(providerLatencyMs, 'RIKSBANK', getRiksbankPolicyRate()),
    measureProvider(providerLatencyMs, 'NORGES_BANK', getNorgesBankPolicyRate()),
    eiaApiKey ? measureProvider(providerLatencyMs, 'EIA', getEiaEnergyMarkets(eiaApiKey)) : Promise.resolve(null),
    measureCachedProvider(providerLatencyMs, 'TREASURY', getCachedDataWithMetadata('macro:us-treasury-yields-history-v2', getTreasuryYieldData, 60 * 60)),
    measureCachedProvider(providerLatencyMs, 'CBOE', getCachedDataWithMetadata('macro:cboe-vix-history-v1', getCboeVixHistory, 60 * 60)),
  ] as const);
  const fredResult = unwrapProviderResult(fredMeasured);
  const fredG8YieldResult = unwrapProviderResult(fredG8YieldMeasured);
  const finnhubResult = unwrapProviderResult<CalendarFeedData>(finnhubMeasured);
  const alphaResult = unwrapProviderResult(alphaMeasured);
  const fmpResult = unwrapProviderResult<CalendarFeedData>(fmpMeasured);
  const cotResult = unwrapProviderResult(cotMeasured);
  const frankfurterResult = unwrapProviderResult(frankfurterMeasured);
  const calendarResult = unwrapProviderResult<CalendarFeedData>(calendarMeasured);
  const showMyTradesResult = unwrapProviderResult<CalendarFeedData>(showMyTradesMeasured);
  const ecbResult = unwrapProviderResult(ecbMeasured);
  const bocResult = unwrapProviderResult(bocMeasured);
  const bocYieldResult = unwrapProviderResult(bocYieldMeasured);
  const boeResult = unwrapProviderResult(boeMeasured);
  const worldBankResult = unwrapProviderResult(worldBankMeasured);
  const blsResult = unwrapProviderResult(blsMeasured);
  const beaResult = unwrapProviderResult(beaMeasured);
  const bisResult = unwrapProviderResult(bisMeasured);
  const riksbankResult = unwrapProviderResult(riksbankMeasured);
  const norgesBankResult = unwrapProviderResult(norgesBankMeasured);
  const eiaResult = unwrapProviderResult<NonNullable<MacroSnapshot['energyMarkets']>>(eiaMeasured);
  const treasuryResult = unwrapProviderResult(treasuryMeasured);
  const vixResult = unwrapProviderResult(vixMeasured);
  snapshot.providerLatencyMs = providerLatencyMs;
  snapshot.calendarLatencyMs = calendarResult.status === 'fulfilled' ? calendarResult.value.latencyMs
    : finnhubResult.status === 'fulfilled' && finnhubResult.value ? finnhubResult.value.latencyMs
      : fmpResult.status === 'fulfilled' && fmpResult.value ? fmpResult.value.latencyMs
        : providerLatencyMs.CALENDAR ?? null;
  let hasMacroData = false;
  let hasAnyProviderData = false;
  if (eiaResult.status === 'fulfilled' && eiaResult.value) { snapshot.energyMarkets = eiaResult.value; hasAnyProviderData = true; }
  else if (eiaResult.status === 'rejected') console.warn('EIA crude oil spot observations are unavailable:', eiaResult.reason);
  if (treasuryResult.status === 'fulfilled') {
    snapshot.usTreasury = treasuryResult.value;
    const usd = upsertCurrency(snapshot, 'USD');
    usd.twoYearYield = treasuryResult.value.nominal2YPct;
    usd.twoYearYieldSource = 'provider';
    usd.twoYearYieldProvider = 'US TREASURY';
    usd.twoYearYieldObservationDate = treasuryResult.value.observationDate;
    usd.tenYearYield = treasuryResult.value.nominal10YPct;
    usd.tenYearYieldSource = 'provider';
    usd.tenYearYieldProvider = 'US TREASURY';
    usd.tenYearYieldObservationDate = treasuryResult.value.observationDate;
    hasAnyProviderData = true;
  }
  else if (treasuryResult.status === 'rejected') console.warn('Official U.S. Treasury yield observations are unavailable:', treasuryResult.reason);
  if (vixResult.status === 'fulfilled') { snapshot.vix = vixResult.value; hasAnyProviderData = true; }
  else if (vixResult.status === 'rejected') console.warn('Official Cboe daily VIX observations are unavailable:', vixResult.reason);
  if (fredResult.status === 'fulfilled' && isRecord(fredResult.value)) {
    let usd = snapshot.currencies.find((currency) => currency.code === 'USD');
    const policyRate = isFiniteNumber(fredResult.value.policyRate)
      ? fredResult.value.policyRate
      : usd?.policyRate;
    const corePce = isFiniteNumber(fredResult.value.corePce) ? fredResult.value.corePce : usd?.corePce;
    const cpi = isFiniteNumber(fredResult.value.cpi) ? fredResult.value.cpi : usd?.cpi;
    const inflation = cpi ?? corePce ?? usd?.inflation;
    if (policyRate !== undefined && inflation !== undefined) {
      if (!usd) {
        usd = {
          code: 'USD',
          centralBank: 'Federal Reserve',
          policyRate,
          inflation,
          inflationLabel: cpi !== undefined ? 'CPI' : 'Core PCE',
          stance: 'Live observations',
        };
        snapshot.currencies.push(usd);
      }
      if (isFiniteNumber(fredResult.value.policyRate)) {
        usd.policyRate = fredResult.value.policyRate;
        usd.policyRateSource = 'provider';
        usd.policyRateProvider = 'FRED';
        usd.policyRateObservationDate = typeof fredResult.value.policyRateObservationDate === 'string' ? fredResult.value.policyRateObservationDate : undefined;
        hasMacroData = true;
        hasAnyProviderData = true;
      }
      if (isFiniteNumber(fredResult.value.corePce)) {
        usd.corePce = fredResult.value.corePce;
      }
      if (isFiniteNumber(fredResult.value.cpi)) {
        usd.cpi = fredResult.value.cpi;
        usd.inflation = fredResult.value.cpi;
        usd.inflationLabel = 'CPI';
        usd.inflationSource = 'provider';
        usd.inflationObservationDate = typeof fredResult.value.cpiObservationDate === 'string' ? fredResult.value.cpiObservationDate : undefined;
        usd.inflationProvider = 'FRED';
        hasMacroData = true;
        hasAnyProviderData = true;
      } else if (isFiniteNumber(fredResult.value.corePce)) {
        usd.inflation = fredResult.value.corePce;
        usd.inflationLabel = 'Core PCE';
        usd.inflationSource = 'provider';
        usd.inflationObservationDate = typeof fredResult.value.corePceObservationDate === 'string' ? fredResult.value.corePceObservationDate : undefined;
        usd.inflationProvider = 'FRED';
        hasMacroData = true;
        hasAnyProviderData = true;
      }
      if (isFiniteNumber(fredResult.value.twoYearYield) && usd.twoYearYieldSource !== 'provider') {
        usd.twoYearYield = fredResult.value.twoYearYield;
        usd.twoYearYieldSource = 'provider';
        usd.twoYearYieldProvider = 'FRED';
        usd.twoYearYieldObservationDate = typeof fredResult.value.twoYearYieldObservationDate === 'string' ? fredResult.value.twoYearYieldObservationDate : undefined;
        hasMacroData = true;
        hasAnyProviderData = true;
      }
    }
  } else if (fredResult.status === 'rejected') {
    console.warn('FRED macro series unavailable; retaining cached USD observations:', fredResult.reason);
  }
  if (fredG8YieldResult.status === 'fulfilled' && Array.isArray(fredG8YieldResult.value)) {
    for (const observation of fredG8YieldResult.value) {
      if (!isRecord(observation) || typeof observation.code !== 'string'
        || !isFiniteNumber(observation.value) || typeof observation.observationDate !== 'string') continue;
      const currency = upsertCurrency(snapshot, observation.code);
      if (currency.tenYearYieldSource !== 'provider') {
        currency.tenYearYield = observation.value;
        currency.tenYearYieldSource = 'provider';
        currency.tenYearYieldProvider = 'FRED';
        currency.tenYearYieldObservationDate = observation.observationDate;
        hasMacroData = true;
        hasAnyProviderData = true;
      }
    }
  } else if (fredG8YieldResult.status === 'rejected') {
    console.warn('FRED G8 10-year sovereign yield observations are unavailable:', fredG8YieldResult.reason);
  }
  if (finnhubResult.status === 'rejected') {
    console.warn('Finnhub economic calendar unavailable; checking configured calendar adapters:', finnhubResult.reason);
  }
  if (frankfurterResult.status === 'fulfilled' && isRecord(frankfurterResult.value)) {
    snapshot.ecbRates = frankfurterResult.value.rates;
    snapshot.ecbRatesObservationDate = frankfurterResult.value.observationDate;
    snapshot.ecbRatesRetrievedAtUtc = frankfurterResult.value.retrievedAtUtc;
    hasAnyProviderData = true;
  } else if (frankfurterResult.status === 'rejected') {
    console.warn('ECB benchmark exchange rates are unavailable:', frankfurterResult.reason);
  }
  const calendarCandidates = [
    showMyTradesResult.status === 'fulfilled'
      ? { provider: 'SHOWMYTRADES_PUBLIC' as const, ...showMyTradesResult.value }
      : null,
    fmpResult.status === 'fulfilled' && fmpResult.value
      ? { provider: 'FMP' as const, ...fmpResult.value }
      : null,
    finnhubResult.status === 'fulfilled' && finnhubResult.value
      ? { provider: 'FINNHUB' as const, ...finnhubResult.value }
      : null,
    calendarResult.status === 'fulfilled'
      ? { provider: 'FAIRECONOMY_PUBLIC' as const, ...calendarResult.value }
      : null,
  ].filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== null);

  const requiredCalendarCurrencies = ['USD', 'EUR', 'JPY', 'GBP', 'CHF'];
  const selectedCalendar = calendarCandidates.find((candidate) => {
    const retrievedAt = Date.parse(candidate.retrievedAtUtc);
    const coverageStart = Date.parse(candidate.coverageStartUtc);
    const coverageEnd = Date.parse(candidate.coverageEndUtc);
    return Number.isFinite(retrievedAt) && retrievedAt <= Date.now() + 30_000
      && Number.isFinite(coverageStart) && coverageStart <= Date.now() + 5 * 60_000
      && Number.isFinite(coverageEnd) && coverageEnd >= Date.now() + 72 * 60 * 60_000
      && requiredCalendarCurrencies.every((code) => candidate.coverageCurrencies.includes(code));
  });

  const providerCalendar = selectedCalendar
    ? filterCurrentCatalysts(selectedCalendar.events)
      .filter((event) => (event.impact === 'High' || event.impact === 'Medium') && ['US', 'EU', 'UK', 'JP', 'AU', 'CH', 'CA', 'NZ', 'SE', 'NO', 'CN'].includes(event.region))
    : [];

  const cachedCalendarRetrievedAt = cachedSnapshot.calendarRetrievedAtUtc ? Date.parse(cachedSnapshot.calendarRetrievedAtUtc) : NaN;
  const cachedCalendarCoverageEnd = cachedSnapshot.calendarCoverageEndUtc ? Date.parse(cachedSnapshot.calendarCoverageEndUtc) : NaN;
  const cachedCalendarVerified = cachedSnapshot.calendarSource === 'provider'
    && Number.isFinite(cachedCalendarRetrievedAt) && cachedCalendarRetrievedAt <= Date.now() + 30_000
    && Date.now() - cachedCalendarRetrievedAt <= 10 * 24 * 60 * 60_000
    && Number.isFinite(cachedCalendarCoverageEnd) && cachedCalendarCoverageEnd >= Date.now() + 72 * 60 * 60_000
    && requiredCalendarCurrencies.every((code) => cachedSnapshot.calendarCoverageCurrencies?.includes(code));

  if (selectedCalendar) {
    snapshot.catalysts = providerCalendar;
    snapshot.calendarSource = 'provider';
    snapshot.calendarProvider = selectedCalendar.provider;
    snapshot.calendarRetrievedAtUtc = selectedCalendar.retrievedAtUtc;
    snapshot.calendarCoverageEndUtc = selectedCalendar.coverageEndUtc;
    snapshot.calendarCoverageCurrencies = selectedCalendar.coverageCurrencies;
    snapshot.calendarLatencyMs = selectedCalendar.latencyMs;
    hasAnyProviderData = true;
  } else if (cachedCalendarVerified) {
    // Keep the last verified forward schedule during a simultaneous provider
    // outage until its actual coverage window expires.
    snapshot.catalysts = filterCurrentCatalysts(cachedSnapshot.catalysts);
    snapshot.calendarSource = 'provider';
    snapshot.calendarProvider = cachedSnapshot.calendarProvider;
    snapshot.calendarRetrievedAtUtc = cachedSnapshot.calendarRetrievedAtUtc;
    snapshot.calendarCoverageEndUtc = cachedSnapshot.calendarCoverageEndUtc;
    snapshot.calendarCoverageCurrencies = cachedSnapshot.calendarCoverageCurrencies;
    snapshot.calendarLatencyMs = cachedSnapshot.calendarLatencyMs ?? null;
  } else {
    snapshot.catalysts = [];
    snapshot.calendarSource = 'unavailable';
    snapshot.calendarProvider = undefined;
    snapshot.calendarRetrievedAtUtc = undefined;
    snapshot.calendarCoverageEndUtc = undefined;
    snapshot.calendarCoverageCurrencies = [];
    snapshot.calendarLatencyMs = null;
    console.warn('All forward calendar adapters failed and verified cached coverage has expired; event-risk remains locked.');
  }
  if (ecbResult.status === 'fulfilled') {
    const eur = upsertCurrency(snapshot, 'EUR');
    if (eur) {
      if (isFiniteNumber(ecbResult.value.policyRate)) {
        eur.policyRate = ecbResult.value.policyRate;
        eur.policyRateSource = 'provider';
        eur.policyRateObservationDate = ecbResult.value.policyRateObservationDate;
        eur.policyRateProvider = 'ECB';
        hasMacroData = true;
        hasAnyProviderData = true;
      }
      if (isFiniteNumber(ecbResult.value.inflation)) {
        eur.inflation = ecbResult.value.inflation;
        eur.inflationLabel = 'HICP';
        eur.inflationSource = 'provider';
        eur.inflationObservationDate = ecbResult.value.inflationObservationDate;
        eur.inflationProvider = 'ECB';
        hasMacroData = true;
        hasAnyProviderData = true;
      }
      if (isFiniteNumber(ecbResult.value.twoYearYield)) {
        eur.twoYearYield = ecbResult.value.twoYearYield;
        eur.twoYearYieldSource = 'provider';
        eur.twoYearYieldProvider = 'ECB';
        eur.twoYearYieldObservationDate = ecbResult.value.twoYearYieldObservationDate;
        hasMacroData = true;
        hasAnyProviderData = true;
      }
      if (isFiniteNumber(ecbResult.value.tenYearYield)) {
        eur.tenYearYield = ecbResult.value.tenYearYield;
        eur.tenYearYieldSource = 'provider';
        eur.tenYearYieldProvider = 'ECB';
        eur.tenYearYieldObservationDate = ecbResult.value.tenYearYieldObservationDate;
        hasMacroData = true;
        hasAnyProviderData = true;
      }
    }
  } else {
    console.warn('ECB policy, HICP, or yield series is unavailable:', ecbResult.reason);
  }
  if (bocResult.status === 'fulfilled') {
    const cad = upsertCurrency(snapshot, 'CAD');
    if (cad) {
      if (isFiniteNumber(bocResult.value.policyRate)) {
        cad.policyRate = bocResult.value.policyRate;
        cad.policyRateSource = 'provider';
        cad.policyRateObservationDate = bocResult.value.policyRateObservationDate;
        cad.policyRateProvider = 'Bank of Canada';
        hasMacroData = true;
        hasAnyProviderData = true;
      }
      if (isFiniteNumber(bocResult.value.inflation)) {
        cad.inflation = bocResult.value.inflation;
        cad.inflationLabel = 'CPI';
        cad.inflationSource = 'provider';
        cad.inflationObservationDate = bocResult.value.inflationObservationDate;
        cad.inflationProvider = 'Bank of Canada';
        hasMacroData = true;
        hasAnyProviderData = true;
      }
    }
  } else {
    console.warn('Bank of Canada Valet policy or inflation series is unavailable:', bocResult.reason);
  }
  if (bocYieldResult.status === 'fulfilled') {
    const cad = upsertCurrency(snapshot, 'CAD');
    cad.twoYearYield = bocYieldResult.value.twoYear;
    cad.twoYearYieldSource = 'provider';
    cad.twoYearYieldProvider = 'Bank of Canada';
    cad.twoYearYieldObservationDate = bocYieldResult.value.observationDate;
    cad.tenYearYield = bocYieldResult.value.tenYear;
    cad.tenYearYieldSource = 'provider';
    cad.tenYearYieldProvider = 'Bank of Canada';
    cad.tenYearYieldObservationDate = bocYieldResult.value.observationDate;
    hasMacroData = true;
    hasAnyProviderData = true;
  } else {
    console.warn('Bank of Canada benchmark yield curve is unavailable:', bocYieldResult.reason);
  }
  if (boeResult.status === 'fulfilled') {
    const gbp = upsertCurrency(snapshot, 'GBP');
    if (gbp) {
      gbp.policyRate = boeResult.value.value;
      gbp.policyRateSource = 'provider';
      gbp.policyRateObservationDate = boeResult.value.date;
      gbp.policyRateProvider = 'Bank of England';
      hasMacroData = true;
        hasAnyProviderData = true;
    }
  } else {
    console.warn('Bank of England official Bank Rate is unavailable:', boeResult.reason);
  }
  if (riksbankResult.status === 'fulfilled') {
    const sek = snapshot.currencies.find((currency) => currency.code === 'SEK');
    if (sek && isFiniteNumber(riksbankResult.value.value)) {
      sek.policyRate = riksbankResult.value.value;
      sek.policyRateSource = 'provider';
      sek.policyRateObservationDate = riksbankResult.value.date;
      sek.policyRateProvider = 'Sveriges Riksbank';
      hasMacroData = true;
        hasAnyProviderData = true;
    }
  } else {
    console.warn('Sveriges Riksbank policy rate is unavailable:', riksbankResult.reason);
  }
  if (norgesBankResult.status === 'fulfilled') {
    const nok = snapshot.currencies.find((currency) => currency.code === 'NOK');
    if (nok && isFiniteNumber(norgesBankResult.value.value)) {
      nok.policyRate = norgesBankResult.value.value;
      nok.policyRateSource = 'provider';
      nok.policyRateObservationDate = norgesBankResult.value.date;
      nok.policyRateProvider = 'Norges Bank';
      hasMacroData = true;
        hasAnyProviderData = true;
    }
  } else {
    console.warn('Norges Bank policy rate is unavailable:', norgesBankResult.reason);
  }
  if (worldBankResult.status === 'fulfilled') {
    for (const observation of worldBankResult.value) {
      const currency = snapshot.currencies.find((item) => item.code === observation.currency);
      const observationDate = observation.observationDate || observation.year;
      if (!currency || !shouldReplaceInflationObservation(
        currency.inflationObservationDate,
        currency.inflationProvider,
        observationDate,
        'World Bank',
      )) continue;
      currency.inflation = observation.inflation;
      currency.inflationLabel = `CPI (annual, ${observation.year})`;
      currency.inflationSource = 'provider';
      currency.inflationObservationDate = observationDate;
      currency.inflationProvider = 'World Bank';
      hasMacroData = true;
        hasAnyProviderData = true;
    }
  } else {
    console.warn('World Bank G10 inflation data is unavailable:', worldBankResult.reason);
  }
  if (blsResult.status === 'fulfilled' && isRecord(blsResult.value)) {
    const usd = snapshot.currencies.find((currency) => currency.code === 'USD');
    if (usd) {
      if (isFiniteNumber(blsResult.value.inflation) && usd.inflationSource !== 'provider') {
        usd.inflation = blsResult.value.inflation;
        usd.inflationLabel = 'CPI-U (annual)';
        usd.inflationSource = 'provider';
        usd.inflationObservationDate = typeof blsResult.value.inflationObservationDate === 'string' ? blsResult.value.inflationObservationDate : undefined;
        usd.inflationProvider = 'BLS';
        hasMacroData = true;
        hasAnyProviderData = true;
      }
      if (isFiniteNumber(blsResult.value.unemploymentRate)) {
        usd.unemploymentRate = blsResult.value.unemploymentRate;
        usd.unemploymentSource = 'provider';
        usd.unemploymentProvider = 'BLS';
        usd.unemploymentObservationDate = typeof blsResult.value.unemploymentObservationDate === 'string' ? blsResult.value.unemploymentObservationDate : undefined;
        hasMacroData = true;
        hasAnyProviderData = true;
      }
      if (isFiniteNumber(blsResult.value.wageGrowthYoY)) {
        usd.wageGrowthYoY = blsResult.value.wageGrowthYoY;
        usd.wageGrowthSource = 'provider';
        usd.wageGrowthProvider = 'BLS';
        usd.wageGrowthObservationDate = typeof blsResult.value.wageGrowthObservationDate === 'string' ? blsResult.value.wageGrowthObservationDate : undefined;
        hasMacroData = true;
        hasAnyProviderData = true;
      }
    }
  } else if (blsResult.status === 'rejected') {
    console.warn('BLS CPI, unemployment or wage data unavailable:', blsResult.reason);
  }
  if (beaResult.status === 'fulfilled' && isRecord(beaResult.value)) {
    const usd = snapshot.currencies.find((currency) => currency.code === 'USD');
    if (usd && isFiniteNumber(beaResult.value.gdpGrowthYoY)) {
      usd.gdpGrowthYoY = beaResult.value.gdpGrowthYoY;
      usd.gdpSource = 'provider';
      usd.gdpProvider = 'BEA';
      usd.gdpObservationDate = typeof beaResult.value.gdpObservationDate === 'string' ? beaResult.value.gdpObservationDate : undefined;
      hasMacroData = true;
        hasAnyProviderData = true;
    }
  } else if (beaResult.status === 'rejected') {
    console.warn('BEA real GDP data unavailable:', beaResult.reason);
  }
  if (bisResult.status === 'fulfilled') {
    for (const observation of bisResult.value) {
      const currency = upsertCurrency(snapshot, observation.code);
      if (isFiniteNumber(observation.policyRate)
        && observation.policyDate
        && (!currency.policyRateObservationDate || Date.parse(observation.policyDate) > Date.parse(currency.policyRateObservationDate))) {
        currency.policyRate = observation.policyRate;
        currency.policyRateSource = 'provider';
        currency.policyRateProvider = 'BIS';
        currency.policyRateObservationDate = observation.policyDate;
        hasMacroData = true;
        hasAnyProviderData = true;
      }
      if (isFiniteNumber(observation.inflation)
        && observation.inflationDate
        && shouldReplaceInflationObservation(
          currency.inflationObservationDate,
          currency.inflationProvider,
          observation.inflationDate,
          'BIS',
        )) {
        currency.inflation = observation.inflation;
        currency.inflationLabel = 'CPI annual change';
        currency.inflationSource = 'provider';
        currency.inflationProvider = 'BIS';
        currency.inflationObservationDate = observation.inflationDate;
        hasMacroData = true;
        hasAnyProviderData = true;
      }
    }
  } else {
    console.warn('BIS G8 policy-rate and CPI observations are unavailable:', bisResult.reason);
  }
  if (!fredApiKey && alphaVantageKey) {
    if (alphaResult.status === 'fulfilled' && isRecord(alphaResult.value)) {
      let usd = snapshot.currencies.find((currency) => currency.code === 'USD');
      const policyRate = isFiniteNumber(alphaResult.value.policyRate)
        ? alphaResult.value.policyRate
        : usd?.policyRate;
      const inflation = isFiniteNumber(alphaResult.value.inflation)
        ? alphaResult.value.inflation
        : usd?.inflation;
      if (policyRate !== undefined && inflation !== undefined) {
        if (!usd) {
          usd = {
            code: 'USD',
            centralBank: 'Federal Reserve',
            policyRate,
            inflation,
            inflationLabel: 'CPI',
            stance: 'Live observations',
          };
          snapshot.currencies.push(usd);
        }
        if (isFiniteNumber(alphaResult.value.policyRate)) {
          usd.policyRate = alphaResult.value.policyRate;
          usd.policyRateSource = 'provider';
          usd.policyRateObservationDate = typeof alphaResult.value.policyRateObservationDate === 'string' ? alphaResult.value.policyRateObservationDate : undefined;
          hasMacroData = true;
        hasAnyProviderData = true;
        }
        if (isFiniteNumber(alphaResult.value.inflation)) {
          usd.inflation = alphaResult.value.inflation;
          usd.cpi = alphaResult.value.inflation;
          usd.inflationLabel = 'CPI';
          usd.inflationSource = 'provider';
          usd.inflationObservationDate = typeof alphaResult.value.inflationObservationDate === 'string' ? alphaResult.value.inflationObservationDate : undefined;
          hasMacroData = true;
        hasAnyProviderData = true;
        }
      }
    } else if (alphaResult.status === 'rejected') {
      console.error('Alpha Vantage unavailable; retaining cached USD macro values:', alphaResult.reason);
    }
  }
  if (fmpResult.status === 'rejected') {
    console.error('Financial Modeling Prep unavailable; retaining available calendar events:', fmpResult.reason);
  }
  if (cotResult.status === 'fulfilled' && Array.isArray(cotResult.value) && cotResult.value.every(isCotPosition)) {
    snapshot.cot = cotResult.value;
    snapshot.cotSource = 'provider';
    hasAnyProviderData = true;
  } else if (cotResult.status === 'rejected') {
    console.error('COT provider unavailable; retaining cached positioning:', cotResult.reason);
  }
  snapshot.currencies = snapshot.currencies.filter((c) => Number.isFinite(c.policyRate) && Number.isFinite(c.inflation));
  if (hasMacroData) {
    const coreG10 = ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD', 'SEK', 'NOK'];
    const completeG10MacroCoverage = coreG10.every((code) => {
      const currency = snapshot.currencies.find((item) => item.code === code);
      return currency?.policyRateSource === 'provider'
        && currency.inflationSource === 'provider'
        && isFreshByCadence(currency.policyRateObservationDate, 'POLICY')
        && isFreshInflationObservation(currency.inflationObservationDate, currency.inflationProvider);
    });
    // A live calendar, COT report or reference FX rate cannot make a partial
    // macro snapshot look fully provider-verified.
    snapshot.source = completeG10MacroCoverage ? 'provider' : 'partial';
  } else if (hasAnyProviderData) {
    snapshot.source = 'partial';
  }
  return hasAnyProviderData ? snapshot : null;
}

async function getPersistedSnapshot(): Promise<MacroSnapshot | null> {
  if (!(process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())) return null;
  try {
    const { data, error } = await getSupabaseAdmin().from('macro_snapshot_payloads')
      .select('payload,refreshed_at')
      .eq('snapshot_key', 'global')
      .maybeSingle();
    if (error) {
      console.warn('Persisted macro snapshot lookup failed:', error);
      return null;
    }
    if (!data || !isRecord(data.payload)) return null;
    if (data.payload.source !== 'provider' && data.payload.source !== 'partial') return null;
    const parsed = parseProviderSnapshot(data.payload);
    if (!parsed || !Number.isFinite(Date.parse(data.refreshed_at))) return null;
    const calendarRetrievedAtMs = parsed.calendarRetrievedAtUtc ? Date.parse(parsed.calendarRetrievedAtUtc) : NaN;
    const calendarCoverageEndMs = parsed.calendarCoverageEndUtc ? Date.parse(parsed.calendarCoverageEndUtc) : NaN;
    const calendarVerified = data.payload.calendarSource === 'provider'
      && Number.isFinite(calendarRetrievedAtMs) && calendarRetrievedAtMs <= Date.now() + 30_000
      && Number.isFinite(calendarCoverageEndMs) && calendarCoverageEndMs >= Date.now() + 72 * 60 * 60_000
      && ['USD', 'EUR', 'JPY', 'GBP', 'CHF'].every((code) => parsed.calendarCoverageCurrencies?.includes(code));
    const persistedCatalysts = calendarVerified ? filterCurrentCatalysts(parsed.catalysts) : [];
    const ecbRates = isRecord(data.payload.ecbRates)
      ? Object.fromEntries(Object.entries(data.payload.ecbRates)
        .filter((entry): entry is [string, number] => /^[A-Z]{3}$/.test(entry[0])
          && isFiniteNumber(entry[1]) && entry[1] > 0))
      : undefined;
    const ecbRatesObservationDate = typeof data.payload.ecbRatesObservationDate === 'string'
      && normalizeObservationPeriod(data.payload.ecbRatesObservationDate) !== null
      ? data.payload.ecbRatesObservationDate : undefined;
    const ecbRatesRetrievedAtUtc = typeof data.payload.ecbRatesRetrievedAtUtc === 'string'
      && Number.isFinite(Date.parse(data.payload.ecbRatesRetrievedAtUtc))
      ? data.payload.ecbRatesRetrievedAtUtc : undefined;
    return sanitizeMacroSnapshotPermissions({
      ...parsed,
      source: data.payload.source === 'partial'
        ? 'partial'
        : data.payload.source === 'provider'
          ? 'provider'
          : 'fallback',
      cotSource: data.payload.cotSource === 'provider' ? 'provider' : 'unavailable',
      catalysts: persistedCatalysts,
      calendarSource: calendarVerified ? 'provider' : 'unavailable',
      calendarProvider: calendarVerified ? (data.payload.calendarProvider === 'FAIRECONOMY_PUBLIC' ? 'FAIRECONOMY_PUBLIC'
        : data.payload.calendarProvider === 'FINNHUB' ? 'FINNHUB'
          : data.payload.calendarProvider === 'FMP' ? 'FMP'
            : data.payload.calendarProvider === 'CUSTOM_MACRO_PROVIDER' ? 'CUSTOM_MACRO_PROVIDER' : undefined) : undefined,
      calendarRetrievedAtUtc: calendarVerified ? parsed.calendarRetrievedAtUtc : undefined,
      calendarCoverageEndUtc: calendarVerified ? parsed.calendarCoverageEndUtc : undefined,
      calendarCoverageCurrencies: calendarVerified ? parsed.calendarCoverageCurrencies : [],
      calendarLatencyMs: parsed.calendarLatencyMs ?? null,
      providerLatencyMs: parsed.providerLatencyMs,
      ...(parsed.energyMarkets ? { energyMarkets: parsed.energyMarkets } : {}),
      ...(parsed.usdBroadIndex ? { usdBroadIndex: parsed.usdBroadIndex } : {}),
      asOf: data.refreshed_at,
      ...(ecbRates && Object.keys(ecbRates).length > 0 && ecbRatesObservationDate && ecbRatesRetrievedAtUtc
        ? { ecbRates, ecbRatesObservationDate, ecbRatesRetrievedAtUtc } : {}),
    });
  } catch (error) {
    console.warn('Persisted macro snapshot is unavailable:', error);
    return null;
  }
}

async function persistMacroSnapshot(snapshot: MacroSnapshot): Promise<void> {
  if (!(process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())) return;
  const safeSnapshot = sanitizeMacroSnapshotPermissions(snapshot);
  const refreshedAt = safeSnapshot.asOf && Number.isFinite(Date.parse(safeSnapshot.asOf))
    ? safeSnapshot.asOf
    : new Date().toISOString();
  try {
    const { error } = await getSupabaseAdmin().from('macro_snapshot_payloads').upsert({
      snapshot_key: 'global',
      payload: safeSnapshot,
      refreshed_at: refreshedAt,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'snapshot_key' });
    if (error) throw error;
    await persistMacroObservations(safeSnapshot);
  } catch (error) {
    // Persistence failure must not turn a valid live provider response into a failed refresh.
    console.error('Macro snapshot persistence failed:', error);
  }
}

export async function purgeFREDStorageArtifacts(snapshot: MacroSnapshot): Promise<void> {
  if (process.env.FRED_DATA_STORAGE_PERMISSION_APPROVED?.trim().toLowerCase() !== 'false') return;
  const safeSnapshot = sanitizeMacroSnapshotPermissions(snapshot);
  await persistMacroSnapshot(safeSnapshot);
  await purgeFREDObservations();
}

export async function loadMacroSnapshot(): Promise<MacroSnapshot> {
  const persisted = await getPersistedSnapshot();
  const baseline = mergeWithFallback(persisted ?? getFallbackSnapshot());
  const endpoint = process.env.MACRO_DATA_PROVIDER_LICENSE_APPROVED === 'true' ? process.env.MACRO_DATA_PROVIDER_URL?.trim() : undefined;
  if (endpoint) {
    try {
      const providerUrl = new URL(endpoint);
      if (providerUrl.protocol !== 'https:') throw new Error('Macro provider must use HTTPS.');

      const token = process.env.MACRO_DATA_PROVIDER_TOKEN?.trim();
      const response = await fetch(providerUrl, {
        cache: 'no-store',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) throw new Error(`Macro provider returned ${response.status}.`);

      const parsed = parseProviderSnapshot(await response.json() as unknown);
      if (!parsed) throw new Error('Macro provider payload failed validation.');
      const providerCatalysts = filterCurrentCatalysts(parsed.catalysts);
      let ecbReferenceRates: EcbReferenceRates | undefined = persisted?.ecbRates
        && persisted.ecbRatesObservationDate && persisted.ecbRatesRetrievedAtUtc
        ? {
          rates: persisted.ecbRates,
          observationDate: persisted.ecbRatesObservationDate,
          retrievedAtUtc: persisted.ecbRatesRetrievedAtUtc,
        } : undefined;
      try {
        ecbReferenceRates = await getFrankfurterRates();
      } catch (error) {
        console.warn('ECB benchmark exchange rates are unavailable:', error);
      }
      const merged = mergeWithFallback({
        ...baseline,
        ...parsed,
        currencies: [
          ...baseline.currencies,
          ...parsed.currencies.map((currency) => ({
            ...currency,
            policyRateSource: 'provider' as const,
            inflationSource: 'provider' as const,
            ...(currency.twoYearYieldSource === 'provider' && currency.twoYearYield !== undefined
              ? { twoYearYieldProvider: currency.twoYearYieldProvider ?? 'CUSTOM MACRO PROVIDER' }
              : {}),
          })),
        ],
        cot: parsed.cot.length > 0 ? parsed.cot : baseline.cot,
        catalysts: parsed.calendarRetrievedAtUtc && parsed.calendarCoverageEndUtc
          && Date.parse(parsed.calendarRetrievedAtUtc) <= Date.now() + 30_000
          && Date.parse(parsed.calendarCoverageEndUtc) >= Date.now() + 72 * 60 * 60_000
          && ['USD', 'EUR', 'JPY', 'GBP', 'CHF'].every((code) => parsed.calendarCoverageCurrencies?.includes(code))
          ? providerCatalysts : [],
        source: 'provider',
        cotSource: 'provider',
        calendarSource: parsed.calendarRetrievedAtUtc && parsed.calendarCoverageEndUtc
          && Date.parse(parsed.calendarRetrievedAtUtc) <= Date.now() + 30_000
          && Date.parse(parsed.calendarCoverageEndUtc) >= Date.now() + 72 * 60 * 60_000
          && ['USD', 'EUR', 'JPY', 'GBP', 'CHF'].every((code) => parsed.calendarCoverageCurrencies?.includes(code))
          ? 'provider' : 'unavailable',
        calendarProvider: parsed.calendarRetrievedAtUtc && parsed.calendarCoverageEndUtc
          && ['USD', 'EUR', 'JPY', 'GBP', 'CHF'].every((code) => parsed.calendarCoverageCurrencies?.includes(code))
          ? 'CUSTOM_MACRO_PROVIDER' : undefined,
        calendarRetrievedAtUtc: parsed.calendarRetrievedAtUtc,
        calendarCoverageEndUtc: parsed.calendarCoverageEndUtc,
        calendarCoverageCurrencies: parsed.calendarCoverageCurrencies ?? [],
        calendarLatencyMs: parsed.calendarLatencyMs ?? null,
        providerLatencyMs: parsed.providerLatencyMs,
        asOf: new Date().toISOString(),
        ...(ecbReferenceRates ? {
          ecbRates: ecbReferenceRates.rates,
          ecbRatesObservationDate: ecbReferenceRates.observationDate,
          ecbRatesRetrievedAtUtc: ecbReferenceRates.retrievedAtUtc,
        } : {}),
      });
      await persistMacroSnapshot(merged);
      return merged;
    } catch (error) {
      console.error('Macro data provider unavailable; checking live API adapters:', error);
    }
  }

  try {
    const liveSnapshot = await getLiveProviderSnapshot(baseline);
    if (liveSnapshot) {
      const merged = mergeWithFallback(liveSnapshot);
      await persistMacroSnapshot(merged);
      return merged;
    }
  } catch (error) {
    console.error('Live macro APIs unavailable; checking the persisted snapshot:', error);
  }
  if (persisted) return mergeWithFallback(persisted);
  console.warn('No live macro source or sufficiently fresh persisted snapshot is available; returning an unavailable state.');
  return getFallbackSnapshot();
}
