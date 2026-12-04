import test from 'node:test';
import assert from 'node:assert/strict';
import {
  businessDaysElapsed,
  isFreshByCadence,
  isFreshInflationObservation,
  normalizeObservationPeriod,
  shouldReplaceInflationObservation,
} from '../lib/macro/freshnessCadence.ts';
import { isObservationFresh } from '../lib/macro/freshness.ts';

test('quarterly BEA periods are normalized to quarter-end and use the 105-day cadence', () => {
  const now = Date.parse('2026-11-30T12:00:00.000Z');
  assert.equal(new Date(normalizeObservationPeriod('2026Q3')).toISOString(), '2026-09-30T23:59:59.999Z');
  assert.equal(isFreshByCadence('2026Q3', 'QUARTERLY', now), true);
  assert.equal(isFreshByCadence('2026Q1', 'QUARTERLY', now), false);
});

test('monthly BLS and PCE observations use 45 days and weekly COT allows a 12-day publication window', () => {
  const now = Date.parse('2026-11-30T12:00:00.000Z');
  assert.equal(isFreshByCadence('2026-10', 'MONTHLY', now), true);
  assert.equal(isFreshByCadence('2026-09', 'MONTHLY', now), false);
  assert.equal(isFreshByCadence('2026-11-24', 'WEEKLY', now), true);
  assert.equal(isFreshByCadence('2026-11-15', 'WEEKLY', now), false);
  assert.equal(isFreshByCadence('2026-11-24', 'WEEKLY', Date.parse('2026-12-06T12:00:00.000Z')), true);
  assert.equal(isFreshByCadence('2026-11-24', 'WEEKLY', Date.parse('2026-12-07T12:00:00.000Z')), false);
});

test('inflation freshness treats monthly start dates as period-end and annual World Bank dates as year-end', () => {
  const now = Date.parse('2026-12-03T12:00:00.000Z');
  assert.equal(isFreshInflationObservation('2026-10-01', 'FRED', now), true);
  assert.equal(isFreshInflationObservation('2026-09-01', 'BIS', now), false);
  assert.equal(isFreshInflationObservation('2025', 'World Bank', now), true);
  assert.equal(isFreshInflationObservation('2024', 'World Bank', now), false);
});

test('World Bank fallback replaces stale BIS CPI while fresh direct-source CPI keeps precedence', () => {
  const now = Date.parse('2026-12-03T12:00:00.000Z');
  assert.equal(shouldReplaceInflationObservation('2026-09-01', 'BIS', '2025', 'World Bank', now), true);
  assert.equal(shouldReplaceInflationObservation('2025', 'World Bank', '2026-09-01', 'BIS', now), false);
  assert.equal(shouldReplaceInflationObservation('2025', 'World Bank', '2026-10-01', 'BIS', now), true);
  assert.equal(shouldReplaceInflationObservation('2026-10-01', 'ECB', '2026-11-01', 'BIS', now), false);
});

test('daily observations use business days while policy observations use a 45-calendar-day window', () => {
  const fridayClose = Date.parse('2026-11-27T23:59:59.999Z');
  const monday = Date.parse('2026-11-30T12:00:00.000Z');
  assert.equal(businessDaysElapsed(fridayClose, monday), 1);
  assert.equal(isFreshByCadence('2026-11-27', 'DAILY', monday), true);
  assert.equal(isFreshByCadence('2026-11-16', 'POLICY', monday), true);
  const december = Date.parse('2026-12-03T12:00:00.000Z');
  assert.equal(isFreshByCadence('2026-10-19', 'POLICY', december), true);
  assert.equal(isFreshByCadence('2026-10-18', 'POLICY', december), false);
});

test('daily observations allow three business days, excluding weekends and market holidays', () => {
  const observation = Date.parse('2026-11-16T00:00:00.000Z');
  const thirdBusinessDay = Date.parse('2026-11-19T12:00:00.000Z');
  const fourthBusinessDay = Date.parse('2026-11-20T12:00:00.000Z');
  assert.equal(businessDaysElapsed(observation, thirdBusinessDay), 3);
  assert.equal(isFreshByCadence('2026-11-16', 'DAILY', thirdBusinessDay), true);
  assert.equal(isFreshByCadence('2026-11-16', 'DAILY', fourthBusinessDay), false);
  assert.equal(isObservationFresh('2026-11-16', 'DAILY', thirdBusinessDay), true);
  assert.equal(isObservationFresh('2026-11-16', 'DAILY', fourthBusinessDay), false);

  const thanksgivingClose = Date.parse('2026-11-25T00:00:00.000Z');
  const thirdBusinessDayAfterThanksgiving = Date.parse('2026-12-01T12:00:00.000Z');
  assert.equal(businessDaysElapsed(thanksgivingClose, thirdBusinessDayAfterThanksgiving), 3);
  assert.equal(isFreshByCadence('2026-11-25', 'DAILY', thirdBusinessDayAfterThanksgiving), true);
});

test('weekly observations use inclusive UTC calendar dates for the 12-day SLA', () => {
  const now = Date.parse('2026-12-03T12:00:00.000Z');
  assert.equal(isFreshByCadence('2026-11-24', 'WEEKLY', now), true);
  assert.equal(isFreshByCadence('2026-11-21', 'WEEKLY', now), true);
  assert.equal(isFreshByCadence('2026-11-20', 'WEEKLY', now), false);
});

test('daily Treasury and Cboe observations meet the three-business-day freshness window', () => {
  const now = Date.parse('2026-12-03T12:00:00.000Z');
  assert.equal(isFreshByCadence('2026-11-30', 'DAILY', now), true);
  assert.equal(isFreshByCadence('2026-12-02', 'DAILY', now), true);
});

test('invalid and future observation periods fail freshness closed', () => {
  const now = Date.parse('2026-11-30T12:00:00.000Z');
  assert.equal(normalizeObservationPeriod('2026Q5'), null);
  assert.equal(isFreshByCadence('not-a-period', 'MONTHLY', now), false);
  assert.equal(isFreshByCadence('2026-12-01', 'DAILY', now), false);
});
