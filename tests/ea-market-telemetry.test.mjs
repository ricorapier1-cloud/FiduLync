import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEAMarketTelemetry } from '../lib/quant/eaMarketTelemetry.ts';
import { readFileSync } from 'node:fs';

const healthy = (overrides = {}) => ({
  symbol: 'EURUSD',
  timestampUtc: '2026-12-10T12:00:00.000Z',
  metrics: {
    atrRatio: 1, realizedRangeRatio: 1, volatilityZ: 0, spreadRatio: 1,
    spreadRobustZ: 0, tickGapSeconds: 1, expectedTickGapSeconds: 1,
    usdImpulseZ: 0, crossPairDislocationBps: 0, crossPairDislocationZ: 0,
    trendSlopeInflection: false, dailyLossPct: 0, hwmDrawdownPct: 0,
    marginUsagePct: 5, fiveMinuteDrawdownVelocityPct: 0,
  },
  ...overrides,
});

test('EA telemetry accepts a complete UTC-stamped supported-symbol payload', () => {
  const result = parseEAMarketTelemetry(healthy(), Date.parse('2026-12-10T12:00:10.000Z'));
  assert.equal(result.ok, true);
  assert.equal(result.value.symbol, 'EURUSD');
  assert.equal(result.value.metrics.atrRatio, 1);
});

test('EA telemetry rejects unsupported symbols, stale timestamps and future clock skew', () => {
  assert.equal(parseEAMarketTelemetry(healthy({ symbol: 'BTCUSD' }), Date.parse('2026-12-10T12:00:10Z')).ok, false);
  assert.equal(parseEAMarketTelemetry(healthy(), Date.parse('2026-12-10T12:01:00Z')).ok, false);
  assert.equal(parseEAMarketTelemetry(healthy(), Date.parse('2026-12-10T11:59:00Z')).ok, false);
});

test('EA telemetry rejects incomplete, non-finite and out-of-range metrics', () => {
  const missing = healthy();
  delete missing.metrics.usdImpulseZ;
  assert.equal(parseEAMarketTelemetry(missing, Date.parse('2026-12-10T12:00:10Z')).ok, false);
  const infinite = healthy();
  infinite.metrics.spreadRatio = Number.POSITIVE_INFINITY;
  assert.equal(parseEAMarketTelemetry(infinite, Date.parse('2026-12-10T12:00:10Z')).ok, false);
  const impossible = healthy();
  impossible.metrics.marginUsagePct = -1;
  assert.equal(parseEAMarketTelemetry(impossible, Date.parse('2026-12-10T12:00:10Z')).ok, false);
});

test('telemetry API binds identity to server-side credentials and labels origin honestly', () => {
  const route = readFileSync(new URL('../app/api/v1/ea-market-telemetry/route.ts', import.meta.url), 'utf8');
  assert.match(route, /authenticateMacroApiClient/);
  assert.match(route, /identity\.accountKey/);
  assert.match(route, /identity\.clientId/);
  assert.match(route, /consumeRequestRateLimit/);
  assert.match(route, /EA_REPORTED_NOT_INDEPENDENTLY_VERIFIED/);
  assert.doesNotMatch(route, /body\.accountKey|body\.clientId/);
});
