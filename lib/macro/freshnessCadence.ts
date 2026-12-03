export type ObservationCadence = 'QUARTERLY' | 'MONTHLY' | 'WEEKLY' | 'DAILY' | 'POLICY' | 'ANNUAL';

export const CADENCE_MAX_AGE_DAYS: Record<ObservationCadence, number> = {
  QUARTERLY: 105,
  MONTHLY: 45,
  WEEKLY: 10,
  DAILY: 4,
  POLICY: 10,
  ANNUAL: 400,
};

export function normalizeObservationPeriod(value: string): number | null {
  const raw = value.trim();
  let year: number;
  let month: number;
  let day: number;
  let dailyObservation = false;
  const quarter = raw.match(/^(\d{4})Q([1-4])$/i);
  const monthly = raw.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  const daily = raw.match(/^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
  if (quarter) {
    year = Number(quarter[1]);
    month = Number(quarter[2]) * 3;
    day = new Date(Date.UTC(year, month, 0)).getUTCDate();
  } else if (monthly) {
    year = Number(monthly[1]);
    month = Number(monthly[2]);
    day = new Date(Date.UTC(year, month, 0)).getUTCDate();
  } else if (daily) {
    year = Number(daily[1]);
    month = Number(daily[2]);
    day = Number(daily[3]);
    dailyObservation = true;
  } else {
    if (raw.includes('T') && !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) return null;
    const timestamp = Date.parse(raw);
    return Number.isFinite(timestamp) ? timestamp : null;
  }
  const timestamp = dailyObservation
    ? Date.UTC(year, month - 1, day, 0, 0, 0, 0)
    : Date.UTC(year, month - 1, day, 23, 59, 59, 999);
  const date = new Date(timestamp);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? timestamp : null;
}

export function businessDaysElapsed(observationTimestamp: number, nowTimestamp = Date.now()): number | null {
  if (!Number.isFinite(observationTimestamp) || !Number.isFinite(nowTimestamp) || observationTimestamp > nowTimestamp + 5 * 60_000) return null;
  let cursor = new Date(observationTimestamp);
  cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate() + 1));
  const end = new Date(nowTimestamp);
  const endDay = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());
  let count = 0;
  while (cursor.getTime() <= endDay && count < 370) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) count += 1;
    cursor = new Date(cursor.getTime() + 86_400_000);
  }
  return count;
}

export function isFreshByCadence(
  observationPeriod: string | undefined,
  cadence: ObservationCadence,
  nowTimestamp = Date.now(),
): boolean {
  if (!observationPeriod) return false;
  const observedAt = normalizeObservationPeriod(observationPeriod);
  if (observedAt === null || observedAt > nowTimestamp + 5 * 60_000) return false;
  if (cadence === 'DAILY' || cadence === 'POLICY') {
    const businessDays = businessDaysElapsed(observedAt, nowTimestamp);
    return businessDays !== null && businessDays <= CADENCE_MAX_AGE_DAYS[cadence];
  }
  const ageMs = nowTimestamp - observedAt;
  return ageMs >= -5 * 60_000 && ageMs <= CADENCE_MAX_AGE_DAYS[cadence] * 86_400_000;
}

export function isFreshInflationObservation(
  observationPeriod: string | undefined,
  provider: string | undefined,
  nowTimestamp = Date.now(),
): boolean {
  if (!observationPeriod) return false;
  const normalizedPeriod = normalizeInflationObservationPeriod(observationPeriod, provider);
  return isFreshByCadence(normalizedPeriod, provider === 'World Bank' ? 'ANNUAL' : 'MONTHLY', nowTimestamp);
}

export function normalizeInflationObservationPeriod(
  observationPeriod: string,
  provider: string | undefined,
): string {
  const raw = observationPeriod.trim();
  if (provider === 'World Bank') {
    const annualPeriod = /^(\d{4})$/.exec(raw);
    if (annualPeriod) return `${annualPeriod[1]}-12`;
  }
  const monthlyPeriod = /^(\d{4})-(\d{2})-01$/.exec(raw);
  return monthlyPeriod ? `${monthlyPeriod[1]}-${monthlyPeriod[2]}` : raw;
}

export function shouldReplaceInflationObservation(
  currentPeriod: string | undefined,
  currentProvider: string | undefined,
  incomingPeriod: string,
  incomingProvider: string,
  nowTimestamp = Date.now(),
): boolean {
  if (!isFreshInflationObservation(incomingPeriod, incomingProvider, nowTimestamp)) return false;
  if (!currentPeriod || !isFreshInflationObservation(currentPeriod, currentProvider, nowTimestamp)) return true;
  if (currentProvider !== 'BIS' && currentProvider !== 'World Bank') return false;
  const currentTimestamp = normalizeObservationPeriod(normalizeInflationObservationPeriod(currentPeriod, currentProvider));
  const incomingTimestamp = normalizeObservationPeriod(normalizeInflationObservationPeriod(incomingPeriod, incomingProvider));
  return currentTimestamp !== null && incomingTimestamp !== null && incomingTimestamp > currentTimestamp;
}
