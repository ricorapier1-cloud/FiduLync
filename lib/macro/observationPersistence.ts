import 'server-only';

import { createHash } from 'node:crypto';
import type { MacroSnapshot } from '@/types/macro';
import { getSupabaseAdmin } from '@/lib/serverSupabase';
import { getMissingCadenceColumn, getSafeErrorMetadata } from '@/lib/macro/syncDiagnostics';

type ObservationRow = {
  provider: string;
  series_id: string;
  region_code: string;
  observation_period: string;
  observation_date: string;
  value: number;
  unit: string;
  observation_at: string;
  released_at: null;
  provenance_status: 'RETRIEVED_ONLY';
  retrieved_at: string;
  fetched_at_utc: string;
  cadence: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'ANNUAL';
  vintage_at: null;
  revision_at: null;
  source_url: string;
  source_hash: string;
};

function toObservationPeriod(value: string | undefined): string | null {
  if (!value) return null;
  const quarter = /^(\d{4})Q([1-4])$/.exec(value);
  if (quarter) return `${quarter[1]}-${String((Number(quarter[2]) - 1) * 3 + 1).padStart(2, '0')}-01`;
  const month = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value);
  if (month) return `${month[1]}-${month[2]}-01`;
  if (/^\d{4}$/.test(value)) return `${value}-01-01`;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : null;
}

function sourceUrl(provider: string): string {
  const urls: Record<string, string> = {
    FRED: 'https://fred.stlouisfed.org/',
    'US TREASURY': 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates',
    CBOE: 'https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv',
    EIA: 'https://api.eia.gov/v2/seriesid/',
    'Frankfurter / ECB reference': 'https://api.frankfurter.app/latest?from=EUR',
    BLS: 'https://www.bls.gov/data/',
    BEA: 'https://apps.bea.gov/api/',
    ECB: 'https://data.ecb.europa.eu/',
    BIS: 'https://data.bis.org/',
    'Bank of England': 'https://www.bankofengland.co.uk/boeapps/database/',
    'Bank of Canada': 'https://www.bankofcanada.ca/valet/',
    'World Bank': 'https://data.worldbank.org/',
    'Sveriges Riksbank': 'https://api.riksbank.se/swea/v1/Observations/Latest/SECBREPOEFF',
    'Norges Bank': 'https://data.norges-bank.no/api/data/IR/B.KPRA.SD.R',
    CFTC: 'https://www.cftc.gov/MarketReports/CommitmentsofTraders/index.htm',
  };
  return urls[provider] ?? 'https://www.cftc.gov/';
}

function makeRow(
  provider: string,
  seriesId: string,
  regionCode: string,
  observationDate: string | undefined,
  value: number | undefined,
  unit: string,
  cadence: ObservationRow['cadence'],
  retrievedAt: string,
): ObservationRow | null {
  const period = toObservationPeriod(observationDate);
  if (!period || typeof value !== 'number' || !Number.isFinite(value)) return null;
  const observationAt = `${period}T00:00:00.000Z`;
  const sourceHash = createHash('sha256')
    .update([provider, seriesId, regionCode, period, String(value)].join('|'))
    .digest('hex');
  return {
    provider,
    series_id: seriesId,
    region_code: regionCode,
    observation_period: period,
    observation_date: period,
    value,
    unit,
    observation_at: observationAt,
    // Provider release timestamps are not supplied by every adapter. Keep them NULL
    // rather than misrepresenting retrieval time as the official release time.
    released_at: null,
    // Retrieval is proven; release and vintage timestamps remain unknown until an adapter supplies official evidence.
    provenance_status: 'RETRIEVED_ONLY',
    retrieved_at: retrievedAt,
    fetched_at_utc: retrievedAt,
    cadence,
    vintage_at: null,
    revision_at: null,
    source_url: sourceUrl(provider),
    source_hash: sourceHash,
  };
}

function fredStorageAllowed(): boolean {
  return process.env.FRED_DATA_STORAGE_PERMISSION_APPROVED?.trim().toLowerCase() !== 'false';
}

export type ObservationProviderPersistence = {
  provider: string;
  status: 'persisted' | 'degraded';
  attemptedRows: number;
  persistedRows: number;
  schemaFallbackUsed: boolean;
  error_code?: string;
  error_message?: string;
};

export type MacroObservationPersistence = {
  attemptedRows: number;
  persistedRows: number;
  schemaFallbackUsed: boolean;
  providers: ObservationProviderPersistence[];
};

export async function purgeFREDObservations(): Promise<void> {
  if (fredStorageAllowed()) return;
  if (!(process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())) return;
  try {
    const { error } = await getSupabaseAdmin().from('macro_observations').delete().eq('provider', 'FRED');
    if (error) throw error;
  } catch (error) {
    console.error('FRED observation purge failed after storage permission was disabled:', error);
  }
}

export async function persistMacroObservations(snapshot: MacroSnapshot): Promise<MacroObservationPersistence> {
  if (!(process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())) {
    return { attemptedRows: 0, persistedRows: 0, schemaFallbackUsed: false, providers: [] };
  }

  const snapshotRetrievedAt = Date.parse(snapshot.asOf);
  if (!Number.isFinite(snapshotRetrievedAt)) {
    throw new Error('Macro snapshot has an invalid asOf timestamp; refusing to persist point-in-time observations.');
  }
  const retrievedAt = new Date(snapshotRetrievedAt).toISOString();
  const rows: ObservationRow[] = [];
  const add = (
    provider: string | undefined,
    series: string,
    code: string,
    date: string | undefined,
    value: number | undefined,
    unit = 'percent',
    cadence: ObservationRow['cadence'] = 'MONTHLY',
  ) => {
    if (!provider || (provider === 'FRED' && !fredStorageAllowed())) return;
    const row = makeRow(provider, series, code, date, value, unit, cadence, retrievedAt);
    if (row) rows.push(row);
  };

  for (const currency of snapshot.currencies) {
    add(currency.policyRateSource === 'provider' ? currency.policyRateProvider : undefined,
      'POLICY_RATE', currency.code, currency.policyRateObservationDate, currency.policyRate, 'percent', 'MONTHLY');
    add(currency.inflationSource === 'provider' ? currency.inflationProvider : undefined,
      'INFLATION_YOY', currency.code, currency.inflationObservationDate, currency.inflation, 'percent',
      currency.inflationProvider === 'World Bank' ? 'ANNUAL' : 'MONTHLY');
    add(currency.gdpSource === 'provider' ? currency.gdpProvider ?? 'BEA' : undefined,
      'REAL_GDP_GROWTH_YOY', currency.code, currency.gdpObservationDate, currency.gdpGrowthYoY, 'percent', 'QUARTERLY');
    add(currency.unemploymentSource === 'provider' ? currency.unemploymentProvider ?? 'BLS' : undefined,
      'UNEMPLOYMENT_RATE', currency.code, currency.unemploymentObservationDate, currency.unemploymentRate, 'percent', 'MONTHLY');
    add(currency.wageGrowthSource === 'provider' ? currency.wageGrowthProvider ?? 'BLS' : undefined,
      'WAGE_GROWTH_YOY', currency.code, currency.wageGrowthObservationDate, currency.wageGrowthYoY, 'percent', 'MONTHLY');
    const yieldProvider = currency.twoYearYieldProvider ?? (currency.code === 'EUR' ? 'ECB' : currency.code === 'USD' ? 'FRED' : undefined);
    add(currency.twoYearYieldSource === 'provider' ? yieldProvider : undefined,
      'SOVEREIGN_2Y_YIELD', currency.code, currency.twoYearYieldObservationDate, currency.twoYearYield, 'percent', 'DAILY');
    add(currency.tenYearYieldSource === 'provider' ? currency.tenYearYieldProvider : undefined,
      'SOVEREIGN_10Y_YIELD', currency.code, currency.tenYearYieldObservationDate, currency.tenYearYield, 'percent', 'DAILY');
    add(currency.forwardPolicyRateSource === 'provider' ? currency.forwardPolicyRateProvider : undefined,
      'POLICY_PATH_12M', currency.code, currency.forwardPolicyRateObservationDate, currency.forwardPolicyRate12m, 'percent', 'MONTHLY');
  }

  const cotProvider = process.env.COT_DATA_PROVIDER_LICENSE_APPROVED === 'true'
    && process.env.COT_DATA_PROVIDER_URL?.trim() ? 'Custom COT provider' : 'CFTC';
  for (const position of snapshot.cot) {
    add(cotProvider, 'COT_NONCOMMERCIAL_NET', position.market, position.reportDate,
      position.netContracts, 'contracts', 'WEEKLY');
  }

  for (const [seriesId, observation] of [
    ['PET.RWTC.D', snapshot.energyMarkets?.wti],
    ['PET.RBRTE.D', snapshot.energyMarkets?.brent],
  ] as const) {
    add(observation?.source, seriesId, 'USD', observation?.observationDate ?? undefined,
      observation?.valueUsdPerBarrel ?? undefined, 'USD/barrel', 'WEEKLY');
  }
  if (snapshot.usTreasury) {
    for (const [seriesId, value] of [
      ['US_TREASURY_NOMINAL_2Y', snapshot.usTreasury.nominal2YPct],
      ['US_TREASURY_NOMINAL_3M', snapshot.usTreasury.nominal3MPct],
      ['US_TREASURY_NOMINAL_10Y', snapshot.usTreasury.nominal10YPct],
      ['US_TREASURY_TIPS_10Y', snapshot.usTreasury.real10YPct],
    ] as const) {
      add('US TREASURY', seriesId, 'USD', snapshot.usTreasury.observationDate, value, 'percent', 'DAILY');
    }
  }
  if (snapshot.vix) {
    add('CBOE', 'CBOE_VIX_CLOSE', 'USD', snapshot.vix.observationDate, snapshot.vix.value, 'index points', 'DAILY');
  }
  for (const [currency, rate] of Object.entries(snapshot.ecbRates ?? {})) {
    add('Frankfurter / ECB reference', 'EUR_REFERENCE_FX_RATE', currency,
      snapshot.ecbRatesObservationDate, rate, 'units per EUR', 'DAILY');
  }

  if (!rows.length) {
    return { attemptedRows: 0, persistedRows: 0, schemaFallbackUsed: false, providers: [] };
  }

  const rowsByProvider = new Map<string, ObservationRow[]>();
  for (const row of rows) {
    const providerRows = rowsByProvider.get(row.provider) ?? [];
    providerRows.push(row);
    rowsByProvider.set(row.provider, providerRows);
  }

  const providers: ObservationProviderPersistence[] = [];
  for (const [provider, providerRows] of rowsByProvider) {
    let schemaFallbackUsed = false;
    try {
      const omittedColumns = new Set<string>();
      let error: unknown = null;
      for (let attempt = 0; attempt <= 3; attempt += 1) {
        const compatibleRows = providerRows.map((row) => {
          const compatibleRow: Record<string, unknown> = { ...row };
          for (const column of omittedColumns) delete compatibleRow[column];
          return compatibleRow;
        });
        ({ error } = await getSupabaseAdmin().from('macro_observations')
          .upsert(compatibleRows, { onConflict: 'source_hash', ignoreDuplicates: true }));
        if (!error) break;
        const missingColumn = getMissingCadenceColumn(error);
        if (!missingColumn || omittedColumns.has(missingColumn)) break;
        schemaFallbackUsed = true;
        omittedColumns.add(missingColumn);
      }
      if (error) throw error;
      providers.push({
        provider,
        status: 'persisted',
        attemptedRows: providerRows.length,
        persistedRows: providerRows.length,
        schemaFallbackUsed,
      });
    } catch (error) {
      const metadata = getSafeErrorMetadata(error);
      console.error('Normalized macro observation provider persistence failed:', JSON.stringify({
        provider,
        ...metadata,
      }));
      providers.push({
        provider,
        status: 'degraded',
        attemptedRows: providerRows.length,
        persistedRows: 0,
        schemaFallbackUsed,
        ...metadata,
      });
    }
  }

  return {
    attemptedRows: rows.length,
    persistedRows: providers.reduce((total, provider) => total + provider.persistedRows, 0),
    schemaFallbackUsed: providers.some((provider) => provider.schemaFallbackUsed),
    providers,
  };
}
