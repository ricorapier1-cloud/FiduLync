import type { MacroCurrency } from '@/types/macro';
import { isFreshByCadence, isFreshInflationObservation } from './freshnessCadence.ts';

type BankOfCanadaCurrency = Pick<
  MacroCurrency,
  | 'policyRateProvider'
  | 'policyRateObservationDate'
  | 'inflationProvider'
  | 'inflationObservationDate'
  | 'twoYearYield'
  | 'twoYearYieldProvider'
  | 'twoYearYieldObservationDate'
  | 'tenYearYield'
  | 'tenYearYieldProvider'
  | 'tenYearYieldObservationDate'
>;

type FeedHealth = {
  available: boolean;
  fresh: boolean;
  status: 'HEALTHY' | 'DEGRADED';
  freshness: 'LATEST PUBLISHED' | 'STALE' | 'UNAVAILABLE';
};

function feedHealth(available: boolean, fresh: boolean): FeedHealth {
  if (available && fresh) return { available, fresh, status: 'HEALTHY', freshness: 'LATEST PUBLISHED' };
  if (available) return { available, fresh, status: 'DEGRADED', freshness: 'STALE' };
  return { available, fresh, status: 'DEGRADED', freshness: 'UNAVAILABLE' };
}

function latestDate(...dates: Array<string | undefined>): string | null {
  return dates.filter((date): date is string => Boolean(date) && Number.isFinite(Date.parse(date!)))
    .sort()
    .at(-1) ?? null;
}

export function getBankOfCanadaHealth(currency: BankOfCanadaCurrency | undefined, nowTimestamp = Date.now()) {
  const coreAvailable = currency?.policyRateProvider === 'Bank of Canada'
    && currency.inflationProvider === 'Bank of Canada';
  const coreFresh = isFreshByCadence(currency?.policyRateObservationDate, 'POLICY', nowTimestamp)
    && isFreshInflationObservation(currency?.inflationObservationDate, currency?.inflationProvider, nowTimestamp);
  const yieldsAvailable = currency?.twoYearYieldProvider === 'Bank of Canada'
    && currency.tenYearYieldProvider === 'Bank of Canada'
    && Number.isFinite(currency.twoYearYield) && Number.isFinite(currency.tenYearYield);
  const yieldsFresh = isFreshByCadence(currency?.twoYearYieldObservationDate, 'DAILY', nowTimestamp)
    && isFreshByCadence(currency?.tenYearYieldObservationDate, 'DAILY', nowTimestamp);

  return {
    core: {
      ...feedHealth(coreAvailable, coreFresh),
      latestObservationDate: latestDate(currency?.policyRateObservationDate, currency?.inflationObservationDate),
    },
    yields: {
      ...feedHealth(yieldsAvailable, yieldsFresh),
      latestObservationDate: latestDate(currency?.twoYearYieldObservationDate, currency?.tenYearYieldObservationDate),
    },
  };
}
