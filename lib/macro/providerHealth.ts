import type { MacroCurrency } from '@/types/macro';
import { isFreshByCadence } from './freshnessCadence.ts';

type BlsLaborObservations = Pick<
  MacroCurrency,
  'unemploymentProvider' | 'unemploymentObservationDate' | 'wageGrowthProvider' | 'wageGrowthObservationDate'
>;

export function getBlsLaborCoverage(
  currency: BlsLaborObservations | undefined,
  nowTimestamp = Date.now(),
): { available: boolean; fresh: boolean } {
  const available = currency?.unemploymentProvider === 'BLS'
    && currency.wageGrowthProvider === 'BLS';
  return {
    available,
    fresh: available
      && isFreshByCadence(currency.unemploymentObservationDate, 'MONTHLY', nowTimestamp)
      && isFreshByCadence(currency.wageGrowthObservationDate, 'MONTHLY', nowTimestamp),
  };
}
