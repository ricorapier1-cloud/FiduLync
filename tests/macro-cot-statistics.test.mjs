import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCotMarketFilter, getTrailingCotStatistics } from '../lib/macro/cotStatistics.ts';

test('CFTC market filter does not include similarly prefixed cross-rate contracts', () => {
  assert.equal(
    buildCotMarketFilter(['EURO FX - CHICAGO MERCANTILE EXCHANGE', 'EURO FX/BRITISH POUND XRATE - CHICAGO MERCANTILE EXCHANGE']),
    "market_and_exchange_names = 'EURO FX - CHICAGO MERCANTILE EXCHANGE' OR market_and_exchange_names = 'EURO FX/BRITISH POUND XRATE - CHICAGO MERCANTILE EXCHANGE'",
  );
});

test('CFTC percentile uses only the latest 52 distinct weekly reports', () => {
  const history = Array.from({ length: 60 }, (_, index) => ({
    date: new Date(Date.UTC(2025, 0, 7 + index * 7)).toISOString(),
    netContracts: index,
  }));
  const result = getTrailingCotStatistics(history);
  assert.equal(result.sampleSize, 52);
  assert.equal(result.percentile, 99);
});

test('CFTC percentile stays unavailable when fewer than 52 distinct reports exist', () => {
  const history = Array.from({ length: 51 }, (_, index) => ({
    date: new Date(Date.UTC(2025, 0, 7 + index * 7)).toISOString(),
    netContracts: index,
  }));
  assert.deepEqual(getTrailingCotStatistics(history), { sampleSize: 51, percentile: null });
});
