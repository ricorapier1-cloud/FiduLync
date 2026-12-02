export type ObservationCadence = 'QUARTERLY' | 'MONTHLY' | 'WEEKLY' | 'DAILY' | 'INTRADAY' | 'EVENT_DRIVEN';

export const CADENCE_TTL_DAYS: Record<ObservationCadence, number> = {
  QUARTERLY: 105,
  MONTHLY: 45,
  WEEKLY: 10,
  DAILY: 4,
  INTRADAY: 1 / 24,
  EVENT_DRIVEN: 180,
};

export function observationAgeMs(date: string | undefined, nowMs = Date.now()): number | null {
  if (!date) return null;
  const timestamp = Date.parse(date);
  if (!Number.isFinite(timestamp)) return null;
  return nowMs - timestamp;
}

function elapsedBusinessDays(timestamp: number, nowMs: number): number {
  const start = new Date(timestamp);
  const end = new Date(nowMs);
  let cursor = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  const endDay = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());
  let days = 0;
  while (cursor < endDay) {
    cursor += 86_400_000;
    const weekday = new Date(cursor).getUTCDay();
    if (weekday !== 0 && weekday !== 6) days += 1;
  }
  return days;
}

export function isObservationFresh(
  date: string | undefined,
  cadence: ObservationCadence,
  nowMs = Date.now(),
): boolean {
  const age = observationAgeMs(date, nowMs);
  if (age === null || age < -5 * 60_000) return false;
  if (cadence === 'DAILY') {
    const timestamp = Date.parse(date!);
    return elapsedBusinessDays(timestamp, nowMs) <= CADENCE_TTL_DAYS.DAILY;
  }
  return age <= CADENCE_TTL_DAYS[cadence] * 86_400_000;
}
