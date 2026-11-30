import test from 'node:test';
import assert from 'node:assert/strict';
import { businessDaysElapsed, isFreshByCadence, normalizeObservationPeriod } from '../lib/macro/freshnessCadence.ts';

test('quarterly BEA periods are normalized to quarter-end and use the 105-day cadence', () => {
  const now = Date.parse('2026-11-30T12:00:00.000Z');
  assert.equal(new Date(normalizeObservationPeriod('2026Q3')).toISOString(), '2026-09-30T23:59:59.999Z');
  assert.equal(isFreshByCadence('2026Q3', 'QUARTERLY', now), true);
  assert.equal(isFreshByCadence('2026Q1', 'QUARTERLY', now), false);
});

test('monthly BLS and PCE observations use 45 days and weekly COT uses 10 days', () => {
  const now = Date.parse('2026-11-30T12:00:00.000Z');
  assert.equal(isFreshByCadence('2026-10', 'MONTHLY', now), true);
  assert.equal(isFreshByCadence('2026-09', 'MONTHLY', now), false);
  assert.equal(isFreshByCadence('2026-11-24', 'WEEKLY', now), true);
  assert.equal(isFreshByCadence('2026-11-15', 'WEEKLY', now), false);
});

test('daily and policy observations use business-day rather than weekend calendar age', () => {
  const fridayClose = Date.parse('2026-11-27T23:59:59.999Z');
  const monday = Date.parse('2026-11-30T12:00:00.000Z');
  assert.equal(businessDaysElapsed(fridayClose, monday), 1);
  assert.equal(isFreshByCadence('2026-11-27', 'DAILY', monday), true);
  assert.equal(isFreshByCadence('2026-11-16', 'POLICY', monday), true);
});

test('invalid and future observation periods fail freshness closed', () => {
  const now = Date.parse('2026-11-30T12:00:00.000Z');
  assert.equal(normalizeObservationPeriod('2026Q5'), null);
  assert.equal(isFreshByCadence('not-a-period', 'MONTHLY', now), false);
  assert.equal(isFreshByCadence('2026-12-01', 'DAILY', now), false);
});
