import test from 'node:test';
import assert from 'node:assert/strict';
import { getSynchronizedBrentWtiSpread, isFreshEnergyObservation } from '../lib/macro/energyMarkets.ts';
import { parseProviderNumber } from '../lib/macro/observationParsing.ts';
import { getTrailingCotStatistics, parseCotNumber } from '../lib/macro/cotStatistics.ts';
import { auditMacroFreshness } from '../lib/macro/freshnessAudit.ts';

test('provider parsers preserve legitimate zeroes but reject missing and invalid observations', () => {
  for (const parse of [parseProviderNumber, parseCotNumber]) {
    assert.equal(parse('0'), 0);
    assert.equal(parse(0), 0);
    assert.equal(parse(null), undefined);
    assert.equal(parse(''), undefined);
    assert.equal(parse('   '), undefined);
    assert.equal(parse('NaN'), undefined);
  }
});

test('WTI and Brent freshness is independent and spread requires synchronized fresh dates', () => {
  const now = Date.parse('2026-12-03T12:00:00.000Z');
  const wti = {
    valueUsdPerBarrel: 58,
    observationDate: '2026-11-24',
    retrievedAtUtc: '2026-12-03T12:00:00.000Z',
    source: 'EIA',
    freshness: 'STALE',
  };
  const freshBrent = {
    valueUsdPerBarrel: 62,
    observationDate: '2026-12-01',
    retrievedAtUtc: '2026-12-03T12:00:00.000Z',
    source: 'EIA',
    freshness: 'LATEST PUBLISHED',
  };
  assert.equal(isFreshEnergyObservation(wti, now), true);
  assert.equal(isFreshEnergyObservation(freshBrent, now), true);
  assert.equal(getSynchronizedBrentWtiSpread(wti, freshBrent, now), null);
  const audit = auditMacroFreshness({
    ...{
      source: 'provider', cotSource: 'provider', calendarSource: 'unavailable',
      asOf: '2026-12-03T12:00:00.000Z', currencies: [], cot: [], catalysts: [],
    },
    energyMarkets: { wti, brent: freshBrent, brentWtiSpreadUsd: null },
  }, now);
  assert.equal(audit.staleFalsePositives, 1);
  assert.deepEqual(audit.mismatches, ['EIA WTI: marked STALE within WEEKLY SLA']);
  assert.equal(getSynchronizedBrentWtiSpread(
    { ...wti, observationDate: '2026-12-01', freshness: 'LATEST PUBLISHED' },
    freshBrent,
    now,
  ), 4);
});

test('COT trailing history requires 52 distinct valid weekly observations', () => {
  const history = Array.from({ length: 52 }, (_, index) => ({
    date: new Date(Date.UTC(2026, 10, 24 - index * 7)).toISOString().slice(0, 10),
    netContracts: index,
  }));
  assert.deepEqual(getTrailingCotStatistics(history), { sampleSize: 52, percentile: 1 });
  assert.deepEqual(getTrailingCotStatistics(history.slice(0, 51)), { sampleSize: 51, percentile: null });
  assert.equal(getTrailingCotStatistics([...history, history[0]]).sampleSize, 52);
});
