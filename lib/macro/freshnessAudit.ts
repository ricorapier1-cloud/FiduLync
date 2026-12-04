import type { MacroSnapshot } from '@/types/macro';
import { isFreshByCadence } from './freshnessCadence.ts';

export type MacroFreshnessAudit = {
  checkedObservations: number;
  staleFalsePositives: number;
  staleFalseNegatives: number;
  mismatches: string[];
};

export function auditMacroFreshness(snapshot: MacroSnapshot, nowTimestamp = Date.now()): MacroFreshnessAudit {
  const mismatches: string[] = [];
  let checkedObservations = 0;
  let staleFalsePositives = 0;
  let staleFalseNegatives = 0;

  const check = (name: string, observationDate: string | null | undefined, freshness: string | undefined, cadence: 'DAILY' | 'WEEKLY') => {
    if (!observationDate) return;
    checkedObservations += 1;
    const shouldBeLatest = isFreshByCadence(observationDate, cadence, nowTimestamp);
    if (freshness === 'STALE' && shouldBeLatest) {
      staleFalsePositives += 1;
      mismatches.push(`${name}: marked STALE within ${cadence} SLA`);
    } else if (freshness === 'LATEST PUBLISHED' && !shouldBeLatest) {
      staleFalseNegatives += 1;
      mismatches.push(`${name}: marked LATEST PUBLISHED outside ${cadence} SLA`);
    }
  };

  check('U.S. Treasury', snapshot.usTreasury?.observationDate, snapshot.usTreasury?.freshness, 'DAILY');
  check('Cboe VIX', snapshot.vix?.observationDate, snapshot.vix?.freshness, 'DAILY');
  check('EIA WTI', snapshot.energyMarkets?.wti.observationDate, snapshot.energyMarkets?.wti.freshness, 'WEEKLY');
  check('EIA Brent', snapshot.energyMarkets?.brent.observationDate, snapshot.energyMarkets?.brent.freshness, 'WEEKLY');

  return { checkedObservations, staleFalsePositives, staleFalseNegatives, mismatches };
}
