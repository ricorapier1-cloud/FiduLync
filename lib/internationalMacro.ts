import 'server-only';

import { getCachedData } from '@/lib/redisCache';
import { parseProviderNumber } from '@/lib/macro/observationParsing';
import { normalizeObservationPeriod } from '@/lib/macro/freshnessCadence';

type Observation = { date: string; value: number };
export type WorldBankInflation = { currency: string; inflation: number; year: string; observationDate: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function latestYearOverYear(observations: Observation[]) {
  const latest = observations[0];
  if (!latest) return undefined;
  const yearAgo = observations.find((item) =>
    item.date.slice(0, 7) === `${Number(latest.date.slice(0, 4)) - 1}${latest.date.slice(4, 7)}`);
  return yearAgo && yearAgo.value !== 0 ? (latest.value / yearAgo.value - 1) * 100 : undefined;
}

function parseCsvRow(row: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < row.length; index += 1) {
    const character = row[index];
    if (character === '"' && quoted && row[index + 1] === '"') {
      cell += '"';
      index += 1;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === ',' && !quoted) {
      cells.push(cell);
      cell = '';
    } else {
      cell += character;
    }
  }
  cells.push(cell);
  return cells;
}

async function getEcbSeries(series: string): Promise<{ value: number; date?: string } | undefined> {
  const separator = series.indexOf('.');
  if (separator <= 0 || separator === series.length - 1) throw new Error(`ECB series key is invalid: ${series}.`);
  const dataflow = series.slice(0, separator);
  const seriesKey = series.slice(separator + 1);
  const url = new URL(`https://data-api.ecb.europa.eu/service/data/${dataflow}/${seriesKey}`);
  url.searchParams.set('lastNObservations', '12');
  url.searchParams.set('format', 'csvdata');
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error(`ECB returned ${response.status} for ${series}.`);
  const rows = (await response.text()).trim().split(/\r?\n/);
  const header = parseCsvRow(rows[0] ?? '');
  const keyColumn = header.indexOf('KEY');
  const valueColumn = header.indexOf('OBS_VALUE');
  const dateColumn = header.indexOf('TIME_PERIOD');
  const statusColumn = header.indexOf('OBS_STATUS');
  const observations = rows.slice(1).flatMap((row) => {
    const cells = parseCsvRow(row);
    if (keyColumn < 0 || cells[keyColumn] !== series
      || valueColumn < 0 || dateColumn < 0
      || (statusColumn >= 0 && !['A', 'E', 'P'].includes(cells[statusColumn]))) return [];
    const value = parseProviderNumber(cells[valueColumn]);
    const date = cells[dateColumn];
    if (value === undefined || normalizeObservationPeriod(date) === null) return [];
    return [{ value, date }];
  }).sort((left, right) => right.date.localeCompare(left.date));
  const latest = observations[0];
  if (!latest) throw new Error(`ECB returned no validated observation for ${series}.`);
  return latest;
}

export async function getEcbMacroInputs() {
  const [policyResult, inflationResult, twoYearYieldResult, tenYearYieldResult] = await Promise.allSettled([
    getEcbSeries('FM.D.U2.EUR.4F.KR.MRR_FR.LEV'),
    getEcbSeries('HICP.M.U2.N.000000.4D0.ANR'),
    getEcbSeries('YC.B.U2.EUR.4F.G_N_A.SV_C_YM.SR_2Y'),
    getEcbSeries('YC.B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y'),
  ]);
  if (policyResult.status === 'rejected') console.warn('ECB policy rate is unavailable:', policyResult.reason);
  if (inflationResult.status === 'rejected') console.warn('ECB HICP is unavailable:', inflationResult.reason);
  if (twoYearYieldResult.status === 'rejected') console.warn('ECB 2-year benchmark yield is unavailable:', twoYearYieldResult.reason);
  if (tenYearYieldResult.status === 'rejected') console.warn('ECB 10-year benchmark yield is unavailable:', tenYearYieldResult.reason);
  return {
    policyRate: policyResult.status === 'fulfilled' ? policyResult.value?.value : undefined,
    policyRateObservationDate: policyResult.status === 'fulfilled' ? policyResult.value?.date : undefined,
    inflation: inflationResult.status === 'fulfilled' ? inflationResult.value?.value : undefined,
    inflationObservationDate: inflationResult.status === 'fulfilled' ? inflationResult.value?.date : undefined,
    twoYearYield: twoYearYieldResult.status === 'fulfilled' ? twoYearYieldResult.value?.value : undefined,
    twoYearYieldObservationDate: twoYearYieldResult.status === 'fulfilled' ? twoYearYieldResult.value?.date : undefined,
    tenYearYield: tenYearYieldResult.status === 'fulfilled' ? tenYearYieldResult.value?.value : undefined,
    tenYearYieldObservationDate: tenYearYieldResult.status === 'fulfilled' ? tenYearYieldResult.value?.date : undefined,
  };
}

function formatBankOfEnglandDate(date: Date) {
  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = date.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });
  return `${day}/${month}/${date.getUTCFullYear()}`;
}

export async function getBankOfEnglandPolicyRate(): Promise<{ value: number; date?: string }> {
  const url = new URL('https://www.bankofengland.co.uk/boeapps/database/_iadb-fromshowcolumns.asp');
  url.searchParams.set('csv.x', 'show');
  url.searchParams.set('Datefrom', formatBankOfEnglandDate(new Date(Date.now() - 180 * 24 * 60 * 60 * 1_000)));
  url.searchParams.set('Dateto', formatBankOfEnglandDate(new Date()));
  url.searchParams.set('SeriesCodes', 'IUDBEDR');
  url.searchParams.set('CSVF', 'TN');
  url.searchParams.set('UsingCodes', 'Y');
  url.searchParams.set('VPD', 'Y');
  url.searchParams.set('VFD', 'N');
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error(`Bank of England returned ${response.status} for official Bank Rate.`);
  const rows = (await response.text()).trim().split(/\r?\n/);
  const header = parseCsvRow(rows[0] ?? '');
  const valueColumn = header.indexOf('IUDBEDR');
  const dateColumn = header.findIndex((name) => name.toUpperCase() === 'DATE');
  for (const row of rows.slice(1).reverse()) {
    const cells = parseCsvRow(row);
    const value = parseProviderNumber(cells[valueColumn]);
    if (valueColumn >= 0 && value !== undefined) return { value, date: dateColumn >= 0 ? cells[dateColumn] : undefined };
  }
  throw new Error('Bank of England returned no usable official Bank Rate observation.');
}

async function getBankOfCanadaObservations(series: string): Promise<Observation[]> {
  const url = new URL(`https://www.bankofcanada.ca/valet/observations/${series}/json`);
  url.searchParams.set('recent', '24');
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Bank of Canada Valet returned ${response.status} for ${series}.`);
  const payload: unknown = await response.json();
  if (!isRecord(payload) || !Array.isArray(payload.observations)) {
    throw new Error(`Bank of Canada Valet returned invalid ${series} observations.`);
  }
  return payload.observations.flatMap((item): Observation[] => {
    if (!isRecord(item) || typeof item.d !== 'string'
      || normalizeObservationPeriod(item.d) === null
      || !isRecord(item[series])) return [];
    const value = parseProviderNumber(item[series].v);
    return value !== undefined ? [{ date: item.d, value }] : [];
  }).sort((left, right) => right.date.localeCompare(left.date));
}

export async function getBankOfCanadaPolicyRateObservation(): Promise<Observation> {
  const observations = await getBankOfCanadaObservations('V39079');
  const latest = observations[0];
  if (!latest) throw new Error('Bank of Canada returned no usable policy-rate observation.');
  return latest;
}

export async function getBankOfCanadaCpiObservation(): Promise<Observation & { inflation: number }> {
  const observations = await getBankOfCanadaObservations('V41690973');
  const latest = observations[0];
  const inflation = latestYearOverYear(observations);
  if (!latest || inflation === undefined) throw new Error('Bank of Canada returned no usable CPI observation.');
  return { ...latest, inflation };
}

export async function getBankOfCanadaMacroInputs() {
  const [policyResult, cpiResult] = await Promise.allSettled([
    getBankOfCanadaPolicyRateObservation(),
    getBankOfCanadaCpiObservation(),
  ]);
  if (policyResult.status === 'rejected') console.warn('Bank of Canada policy rate is unavailable:', policyResult.reason);
  if (cpiResult.status === 'rejected') console.warn('Bank of Canada CPI is unavailable:', cpiResult.reason);
  return {
    policyRate: policyResult.status === 'fulfilled' ? policyResult.value.value : undefined,
    policyRateObservationDate: policyResult.status === 'fulfilled' ? policyResult.value.date : undefined,
    inflation: cpiResult.status === 'fulfilled' ? cpiResult.value.inflation : undefined,
    inflationObservationDate: cpiResult.status === 'fulfilled' ? cpiResult.value.date : undefined,
  };
}

export type SovereignYieldCurve = {
  twoYear: number;
  tenYear: number;
  observationDate: string;
};

export async function getBankOfCanadaYieldCurve(): Promise<SovereignYieldCurve> {
  const url = new URL('https://www.bankofcanada.ca/valet/observations/BD.CDN.2YR.DQ.YLD,BD.CDN.10YR.DQ.YLD/json');
  url.searchParams.set('recent', '10');
  const response = await fetch(url, {
    cache: 'no-store',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`Bank of Canada yield curve returned ${response.status}.`);
  const payload: unknown = await response.json();
  if (!isRecord(payload) || !isRecord(payload.observations) || !Array.isArray(payload.observations)) {
    throw new Error('Bank of Canada yield curve returned an invalid observation payload.');
  }
  for (const row of [...payload.observations].reverse()) {
    if (!isRecord(row) || typeof row.d !== 'string') continue;
    const two = isRecord(row['BD.CDN.2YR.DQ.YLD']) ? Number(row['BD.CDN.2YR.DQ.YLD'].v) : NaN;
    const ten = isRecord(row['BD.CDN.10YR.DQ.YLD']) ? Number(row['BD.CDN.10YR.DQ.YLD'].v) : NaN;
    if (Number.isFinite(two) && two >= 0 && Number.isFinite(ten) && ten >= 0
      && Number.isFinite(Date.parse(row.d))) {
      return { twoYear: two, tenYear: ten, observationDate: row.d };
    }
  }
  throw new Error('Bank of Canada returned no usable paired 2-year/10-year benchmark observations.');
}

async function getWorldBankInflation(countryCode: string, currency: string): Promise<WorldBankInflation> {
  return getCachedData(`macro:worldbank-inflation:${countryCode}`, async () => {
    const url = new URL(`https://api.worldbank.org/v2/country/${countryCode}/indicator/FP.CPI.TOTL.ZG`);
    url.searchParams.set('format', 'json');
    url.searchParams.set('per_page', '10');
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8_000) });
    if (!response.ok) throw new Error(`World Bank returned ${response.status} for ${countryCode} CPI.`);
    const payload: unknown = await response.json();
    if (!Array.isArray(payload) || !Array.isArray(payload[1])) {
      throw new Error(`World Bank returned invalid ${countryCode} CPI data.`);
    }
    const observation = payload[1].find((item) =>
      isRecord(item)
      && item.indicator && isRecord(item.indicator)
      && item.indicator.id === 'FP.CPI.TOTL.ZG'
      && item.countryiso3code === countryCode
      && typeof item.date === 'string' && /^\d{4}$/.test(item.date)
      && typeof item.value === 'number' && Number.isFinite(item.value));
    if (!isRecord(observation) || typeof observation.date !== 'string'
      || !/^\d{4}$/.test(observation.date)
      || typeof observation.value !== 'number' || !Number.isFinite(observation.value)) {
      throw new Error(`World Bank returned no usable ${countryCode} CPI observation.`);
    }
    return { currency, inflation: observation.value, year: observation.date, observationDate: observation.date };
  }, 86_400);
}

export async function getWorldBankG10Inflation(): Promise<WorldBankInflation[]> {
  const countries: Array<[string, string]> = [
    ['GBR', 'GBP'], ['JPN', 'JPY'], ['CHE', 'CHF'], ['AUS', 'AUD'],
    ['NZL', 'NZD'], ['SWE', 'SEK'], ['NOR', 'NOK'],
  ];
  const results = await Promise.allSettled(countries.map(([country, currency]) =>
    getWorldBankInflation(country, currency)));
  return results.flatMap((result, index) => {
    if (result.status === 'fulfilled') return [result.value];
    console.warn(`World Bank annual CPI is unavailable for ${countries[index][1]}:`, result.reason);
    return [];
  });
}


export type OfficialPolicyRate = { value: number; date: string };

function parseProviderCsvRow(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"' && quoted && line[index + 1] === '"') {
      cell += '"';
      index += 1;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === delimiter && !quoted) {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += character;
    }
  }
  cells.push(cell.trim());
  return cells;
}

export async function getRiksbankPolicyRate(): Promise<OfficialPolicyRate> {
  return getCachedData('macro:riksbank:policy-rate-v2', async () => {
    const response = await fetch('https://api.riksbank.se/swea/v1/Observations/Latest/SECBREPOEFF', {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw new Error(`Sveriges Riksbank returned ${response.status} for SECBREPOEFF.`);
    const payload: unknown = await response.json();
    const record = isRecord(payload) ? payload : null;
    const nested = record && isRecord(record.data) ? record.data : null;
    const rows: unknown[] = Array.isArray(payload) ? payload
      : record && Array.isArray(record.observations) ? record.observations
        : nested && Array.isArray(nested.observations) ? nested.observations
          : record && (typeof record.date === 'string' || typeof record.Date === 'string') ? [record]
            : nested && (typeof nested.date === 'string' || typeof nested.Date === 'string') ? [nested] : [];
    const latest = rows.find((item) => isRecord(item)
      && (typeof item.date === 'string' || typeof item.Date === 'string')
      && (typeof item.value === 'number' || typeof item.value === 'string' || typeof item.Value === 'number' || typeof item.Value === 'string'));
    if (!isRecord(latest)) {
      throw new Error('Sveriges Riksbank returned no usable policy-rate observation.');
    }
    const date = typeof latest.date === 'string' ? latest.date : typeof latest.Date === 'string' ? latest.Date : '';
    const value = Number(latest.value ?? latest.Value);
    if (!Number.isFinite(value) || !Number.isFinite(Date.parse(date))) {
      throw new Error('Sveriges Riksbank policy-rate observation failed validation.');
    }
    return { value, date };
  }, 3_600);
}

export async function getNorgesBankPolicyRate(): Promise<OfficialPolicyRate> {
  return getCachedData('macro:norges-bank:policy-rate', async () => {
    const url = new URL('https://data.norges-bank.no/api/data/IR/B.KPRA.SD.R');
    url.searchParams.set('format', 'csv');
    url.searchParams.set('lastNObservations', '1');
    url.searchParams.set('locale', 'en');
    const response = await fetch(url, {
      cache: 'no-store',
      headers: { Accept: 'text/csv' },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw new Error(`Norges Bank returned ${response.status} for its key policy rate.`);
    const csv = (await response.text()).replace(/^\uFEFF/, '').trim();
    const lines = csv.split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) throw new Error('Norges Bank returned no policy-rate rows.');
    const delimiter = lines[0].includes(';') ? ';' : ',';
    const headers = parseProviderCsvRow(lines[0], delimiter).map((header) => header.toUpperCase());
    const dateIndex = headers.indexOf('TIME_PERIOD');
    const valueIndex = headers.indexOf('OBS_VALUE');
    if (dateIndex < 0 || valueIndex < 0) throw new Error('Norges Bank CSV is missing TIME_PERIOD or OBS_VALUE.');
    for (const line of lines.slice(1).reverse()) {
      const cells = parseProviderCsvRow(line, delimiter);
      const date = cells[dateIndex];
      const value = Number(cells[valueIndex]);
      if (date && Number.isFinite(Date.parse(date)) && Number.isFinite(value)) return { value, date };
    }
    throw new Error('Norges Bank returned no valid key policy-rate observation.');
  }, 3_600);
}
