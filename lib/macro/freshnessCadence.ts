export type ObservationCadence = 'QUARTERLY' | 'MONTHLY' | 'WEEKLY' | 'DAILY' | 'POLICY' | 'ANNUAL';

export const CADENCE_MAX_AGE_DAYS: Record<ObservationCadence, number> = {
  QUARTERLY: 105,
  MONTHLY: 45,
  WEEKLY: 12,
  DAILY: 3,
  POLICY: 45,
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
    if (isBusinessDay(cursor)) count += 1;
    cursor = new Date(cursor.getTime() + 86_400_000);
  }
  return count;
}

function nthWeekdayOfMonth(year: number, month: number, weekday: number, occurrence: number): number {
  const firstDay = new Date(Date.UTC(year, month, 1)).getUTCDay();
  return 1 + (weekday - firstDay + 7) % 7 + (occurrence - 1) * 7;
}

function lastWeekdayOfMonth(year: number, month: number, weekday: number): number {
  const lastDate = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const lastDay = new Date(Date.UTC(year, month, lastDate)).getUTCDay();
  return lastDate - (lastDay - weekday + 7) % 7;
}

function observedFixedHoliday(year: number, month: number, day: number): number {
  const weekday = new Date(Date.UTC(year, month, day)).getUTCDay();
  if (weekday === 6) return day - 1;
  if (weekday === 0) return day + 1;
  return day;
}

function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function isBusinessDay(date: Date): boolean {
  const weekday = date.getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const easter = easterSunday(year);
  const goodFriday = new Date(easter.getTime() - 2 * 86_400_000);
  const fixedHolidays = [
    [0, observedFixedHoliday(year, 0, 1)],
    [0, nthWeekdayOfMonth(year, 0, 1, 3)],
    [1, nthWeekdayOfMonth(year, 1, 1, 3)],
    [4, lastWeekdayOfMonth(year, 4, 1)],
    [5, observedFixedHoliday(year, 5, 19)],
    [6, observedFixedHoliday(year, 6, 4)],
    [8, nthWeekdayOfMonth(year, 8, 1, 1)],
    [9, nthWeekdayOfMonth(year, 9, 1, 2)],
    [10, observedFixedHoliday(year, 10, 11)],
    [10, nthWeekdayOfMonth(year, 10, 4, 4)],
    [11, observedFixedHoliday(year, 11, 25)],
  ];
  const nextNewYearObserved = new Date(Date.UTC(year + 1, 0, observedFixedHoliday(year + 1, 0, 1)));
  return !fixedHolidays.some(([holidayMonth, holidayDay]) => month === holidayMonth && day === holidayDay)
    && date.getTime() !== nextNewYearObserved.getTime()
    && date.getTime() !== goodFriday.getTime();
}

function calendarDaysElapsed(observationTimestamp: number, nowTimestamp: number): number {
  const observation = new Date(observationTimestamp);
  const now = new Date(nowTimestamp);
  const observationDay = Date.UTC(observation.getUTCFullYear(), observation.getUTCMonth(), observation.getUTCDate());
  const currentDay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.floor((currentDay - observationDay) / 86_400_000);
}

export function isFreshByCadence(
  observationPeriod: string | undefined,
  cadence: ObservationCadence,
  nowTimestamp = Date.now(),
): boolean {
  if (!observationPeriod) return false;
  const observedAt = normalizeObservationPeriod(observationPeriod);
  if (observedAt === null || observedAt > nowTimestamp + 5 * 60_000) return false;
  if (cadence === 'DAILY') {
    const businessDays = businessDaysElapsed(observedAt, nowTimestamp);
    return businessDays !== null && businessDays <= CADENCE_MAX_AGE_DAYS[cadence];
  }
  const ageDays = calendarDaysElapsed(observedAt, nowTimestamp);
  return ageDays >= 0 && ageDays <= CADENCE_MAX_AGE_DAYS[cadence];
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
