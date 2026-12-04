import { isFreshByCadence } from './freshnessCadence.ts';

export type ObservationCadence = 'QUARTERLY' | 'MONTHLY' | 'WEEKLY' | 'DAILY' | 'INTRADAY' | 'EVENT_DRIVEN';

export const CADENCE_TTL_DAYS: Record<ObservationCadence, number> = {
  QUARTERLY: 105,
  MONTHLY: 45,
  WEEKLY: 12,
  DAILY: 3,
  INTRADAY: 1 / 24,
  EVENT_DRIVEN: 180,
};

export function observationAgeMs(date: string | undefined, nowMs = Date.now()): number | null {
  if (!date) return null;
  const timestamp = Date.parse(date);
  if (!Number.isFinite(timestamp)) return null;
  return nowMs - timestamp;
}

export function isObservationFresh(
  date: string | undefined,
  cadence: ObservationCadence,
  nowMs = Date.now(),
): boolean {
  const age = observationAgeMs(date, nowMs);
  if (age === null || age < -5 * 60_000) return false;
  if (cadence === 'DAILY' || cadence === 'MONTHLY' || cadence === 'WEEKLY' || cadence === 'QUARTERLY') {
    return isFreshByCadence(date, cadence, nowMs);
  }
  if (cadence === 'INTRADAY' || cadence === 'EVENT_DRIVEN') {
    return age <= CADENCE_TTL_DAYS[cadence] * 86_400_000;
  }
  return false;
}
