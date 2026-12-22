import { createHash } from 'node:crypto';
import type { EconomicCatalyst } from '@/types/macro';

const TIER_ONE_TITLE_PATTERN = /\b(?:CPI|consumer price index|HICP|PCE|personal consumption expenditures|nonfarm payrolls?|NFP|employment report|unemployment rate|GDP|gross domestic product|retail sales|PMI|purchasing managers(?:'|’) index|average earnings|wage growth|interest rate decision|policy rate decision|monetary policy decision|FOMC statement|Federal Reserve rate decision|Bank of England rate decision|ECB rate decision|Bank of Japan rate decision|Bank of Canada rate decision|RBA rate decision|RBNZ rate decision|SNB rate decision)\b/i;
const UNPUBLISHED_ACTUAL = /^(?:n\/?a|tbd|pending|not available|not released|[-–—]+)$/i;

export type TierOneEventCandidate = {
  eventId: string;
  snapshotKey: string;
  eventReleasedAtUtc: string;
  eventEvidence: Record<string, unknown>;
};

/**
 * A Tier-1 event is accepted only when the calendar marks it High impact,
 * its title belongs to a defined macro-release family, an actual value is
 * published, and the scheduled release is no more than one hour old.
 */
export function identifyTierOneReleasedEvent(
  event: EconomicCatalyst,
  snapshotAtUtc: string,
): TierOneEventCandidate | null {
  const snapshotTime = Date.parse(snapshotAtUtc);
  const scheduledTime = Date.parse(event.scheduledAt);
  const actual = typeof event.actual === 'string' ? event.actual.trim() : '';

  if (!Number.isFinite(snapshotTime) || !Number.isFinite(scheduledTime)
    || event.impact !== 'High' || !actual || UNPUBLISHED_ACTUAL.test(actual)
    || !TIER_ONE_TITLE_PATTERN.test(event.title)
    || scheduledTime > snapshotTime + 10_000
    || snapshotTime - scheduledTime > 60 * 60_000) return null;

  const scheduledAtUtc = new Date(scheduledTime).toISOString();
  const normalizedTitle = event.title.trim().replace(/\s+/g, ' ').toLowerCase();
  const identity = [event.region.trim().toUpperCase(), scheduledAtUtc, normalizedTitle].join('|');
  const identityHash = createHash('sha256').update(identity).digest('hex');
  const revisionHash = createHash('sha256')
    .update(JSON.stringify({ actual, revised: event.revised ?? null }))
    .digest('hex');
  const eventId = `TIER1-${identityHash.slice(0, 32)}`;
  const snapshotKey = `${eventId}-${revisionHash.slice(0, 16)}`;

  return {
    eventId,
    snapshotKey,
    eventReleasedAtUtc: scheduledAtUtc,
    eventEvidence: {
      eventId,
      region: event.region,
      title: event.title,
      impact: event.impact,
      scheduledAtUtc,
      eventObservedAtUtc: new Date(snapshotTime).toISOString(),
      releaseTimestampBasis: 'SCHEDULED_CALENDAR_TIME',
      releaseTimestampStatus: 'SCHEDULED_PROXY',
      actual,
      consensus: event.consensus,
      previous: event.previous ?? null,
      revised: event.revised ?? null,
      provenanceStatus: 'RETRIEVED_ONLY',
    },
  };
}
