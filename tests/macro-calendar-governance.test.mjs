import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluatePairEventRisk } from '../lib/macro/calendarGovernance.ts';

function verifiedCalendar(now, eventOffsetMinutes) {
  const scheduledAt = new Date(now + eventOffsetMinutes * 60_000).toISOString();
  return {
    calendarSource: 'provider',
    calendarProvider: 'FAIRECONOMY_PUBLIC',
    calendarRetrievedAtUtc: new Date(now).toISOString(),
    calendarCoverageEndUtc: new Date(now + 4 * 24 * 60 * 60_000).toISOString(),
    calendarCoverageCurrencies: ['USD', 'EUR', 'JPY', 'GBP', 'CHF'],
    catalysts: [{
      id: 'release',
      region: 'US',
      title: 'High-impact release',
      scheduledAt,
      impact: 'High',
      consensus: '',
      actual: null,
    }],
  };
}

test('high-impact pair releases use asymmetric 45-minute pre and 30-minute post lockouts', () => {
  const previousPre = process.env.MACRO_EVENT_PRE_RELEASE_MINUTES;
  const previousPost = process.env.MACRO_EVENT_POST_RELEASE_MINUTES;
  process.env.MACRO_EVENT_PRE_RELEASE_MINUTES = '45';
  process.env.MACRO_EVENT_POST_RELEASE_MINUTES = '30';
  const now = Date.parse('2026-12-04T12:00:00.000Z');
  try {
    assert.equal(evaluatePairEventRisk(verifiedCalendar(now, 45), 'EURUSD', now).lockoutActive, true);
    assert.equal(evaluatePairEventRisk(verifiedCalendar(now, 46), 'EURUSD', now).lockoutActive, false);
    assert.equal(evaluatePairEventRisk(verifiedCalendar(now, -30), 'EURUSD', now).lockoutActive, true);
    assert.equal(evaluatePairEventRisk(verifiedCalendar(now, -31), 'EURUSD', now).lockoutActive, false);
  } finally {
    if (previousPre === undefined) delete process.env.MACRO_EVENT_PRE_RELEASE_MINUTES;
    else process.env.MACRO_EVENT_PRE_RELEASE_MINUTES = previousPre;
    if (previousPost === undefined) delete process.env.MACRO_EVENT_POST_RELEASE_MINUTES;
    else process.env.MACRO_EVENT_POST_RELEASE_MINUTES = previousPost;
  }
});

test('event lockout windows accept validated runtime overrides', () => {
  const previousPre = process.env.MACRO_EVENT_PRE_RELEASE_MINUTES;
  const previousPost = process.env.MACRO_EVENT_POST_RELEASE_MINUTES;
  process.env.MACRO_EVENT_PRE_RELEASE_MINUTES = '20';
  process.env.MACRO_EVENT_POST_RELEASE_MINUTES = '10';
  try {
    const now = Date.parse('2026-12-04T12:00:00.000Z');
    assert.equal(evaluatePairEventRisk(verifiedCalendar(now, 20), 'EURUSD', now).lockoutActive, true);
    assert.equal(evaluatePairEventRisk(verifiedCalendar(now, 21), 'EURUSD', now).lockoutActive, false);
    assert.equal(evaluatePairEventRisk(verifiedCalendar(now, -10), 'EURUSD', now).lockoutActive, true);
    assert.equal(evaluatePairEventRisk(verifiedCalendar(now, -11), 'EURUSD', now).lockoutActive, false);
  } finally {
    if (previousPre === undefined) delete process.env.MACRO_EVENT_PRE_RELEASE_MINUTES;
    else process.env.MACRO_EVENT_PRE_RELEASE_MINUTES = previousPre;
    if (previousPost === undefined) delete process.env.MACRO_EVENT_POST_RELEASE_MINUTES;
    else process.env.MACRO_EVENT_POST_RELEASE_MINUTES = previousPost;
  }
});
