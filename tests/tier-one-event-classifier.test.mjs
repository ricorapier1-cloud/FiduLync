import test from 'node:test';
import assert from 'node:assert/strict';
import { identifyTierOneReleasedEvent } from '../lib/macro/tierOneEventClassifier.ts';

const baseEvent = {
  id: 'calendar-event-1',
  region: 'US',
  title: 'Consumer Price Index (CPI) y/y',
  scheduledAt: '2026-12-22T12:00:00.000Z',
  impact: 'High',
  consensus: '3.1%',
  actual: '3.2%',
  previous: '3.0%',
};

test('accepts a recent high-impact CPI release with an actual value', () => {
  const candidate = identifyTierOneReleasedEvent(baseEvent, '2026-12-22T12:05:00.000Z');
  assert.ok(candidate);
  assert.match(candidate.eventId, /^TIER1-[a-f0-9]{32}$/);
  assert.match(candidate.snapshotKey, /^TIER1-[a-f0-9]{32}-[a-f0-9]{16}$/);
  assert.equal(candidate.eventReleasedAtUtc, baseEvent.scheduledAt);
  assert.equal(candidate.eventEvidence.eventObservedAtUtc, '2026-12-22T12:05:00.000Z');
  assert.equal(candidate.eventEvidence.releaseTimestampStatus, 'SCHEDULED_PROXY');
});

test('rejects medium-impact, unreleased, unrelated and stale events', () => {
  assert.equal(identifyTierOneReleasedEvent({ ...baseEvent, impact: 'Medium' }, '2026-12-22T12:05:00.000Z'), null);
  assert.equal(identifyTierOneReleasedEvent({ ...baseEvent, actual: null }, '2026-12-22T12:05:00.000Z'), null);
  assert.equal(identifyTierOneReleasedEvent({ ...baseEvent, actual: 'TBD' }, '2026-12-22T12:05:00.000Z'), null);
  assert.equal(identifyTierOneReleasedEvent({ ...baseEvent, title: 'Regional business sentiment survey' }, '2026-12-22T12:05:00.000Z'), null);
  assert.equal(identifyTierOneReleasedEvent({ ...baseEvent, scheduledAt: '2026-12-22T10:00:00.000Z' }, '2026-12-22T12:05:00.000Z'), null);
});

test('Tier-1 release title registry accepts every configured macro-release family', () => {
  const titles = [
    'CPI',
    'Consumer Price Index',
    'HICP',
    'PCE',
    'Personal Consumption Expenditures',
    'Nonfarm Payrolls',
    'NFP',
    'Employment Report',
    'Unemployment Rate',
    'GDP',
    'Gross Domestic Product',
    'Retail Sales',
    'PMI',
    "Purchasing Managers' Index",
    'Average Earnings',
    'Wage Growth',
    'Interest Rate Decision',
    'Policy Rate Decision',
    'Monetary Policy Decision',
    'FOMC Statement',
    'Federal Reserve Rate Decision',
    'Bank of England Rate Decision',
    'ECB Rate Decision',
    'Bank of Japan Rate Decision',
    'Bank of Canada Rate Decision',
    'RBA Rate Decision',
    'RBNZ Rate Decision',
    'SNB Rate Decision',
  ];

  for (const title of titles) {
    const candidate = identifyTierOneReleasedEvent(
      { ...baseEvent, title },
      '2026-12-22T12:05:00.000Z',
    );
    assert.ok(candidate, `Tier-1 title registry rejected: ${title}`);
    assert.equal(candidate.eventEvidence.title, title);
  }
});

test('uses stable event identity and a revision-specific snapshot key', () => {
  const first = identifyTierOneReleasedEvent(baseEvent, '2026-12-22T12:05:00.000Z');
  const repeated = identifyTierOneReleasedEvent(baseEvent, '2026-12-22T12:10:00.000Z');
  const revised = identifyTierOneReleasedEvent({ ...baseEvent, actual: '3.3%', revised: '3.3%' }, '2026-12-22T12:10:00.000Z');
  assert.equal(first.eventId, repeated.eventId);
  assert.equal(first.snapshotKey, repeated.snapshotKey);
  assert.equal(first.eventId, revised.eventId);
  assert.notEqual(first.snapshotKey, revised.snapshotKey);
});
