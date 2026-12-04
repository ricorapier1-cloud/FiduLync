import type { EnergyMarketObservation } from '@/types/macro';
import { isFreshByCadence } from './freshnessCadence.ts';

export function isFreshEnergyObservation(
  observation: EnergyMarketObservation | undefined,
  nowTimestamp = Date.now(),
): observation is EnergyMarketObservation & { valueUsdPerBarrel: number; observationDate: string } {
  return Boolean(observation
    && typeof observation.observationDate === 'string'
    && typeof observation.valueUsdPerBarrel === 'number'
    && Number.isFinite(observation.valueUsdPerBarrel)
    && isFreshByCadence(observation.observationDate, 'WEEKLY', nowTimestamp));
}

export function getSynchronizedBrentWtiSpread(
  wti: EnergyMarketObservation | undefined,
  brent: EnergyMarketObservation | undefined,
  nowTimestamp = Date.now(),
): number | null {
  if (!isFreshEnergyObservation(wti, nowTimestamp)
    || !isFreshEnergyObservation(brent, nowTimestamp)
    || wti.observationDate !== brent.observationDate) return null;
  return Number((brent.valueUsdPerBarrel - wti.valueUsdPerBarrel).toFixed(2));
}
