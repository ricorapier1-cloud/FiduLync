import assert from 'node:assert/strict';
import test from 'node:test';
import { BANK_OF_CANADA_FEEDS, transitionBankOfCanadaFeedHealth } from '../lib/macro/bankOfCanadaFeedHealth.ts';
import { readFileSync } from 'node:fs';

const blank = (feed) => ({
  feed,
  lastAttemptedAtUtc: null,
  lastSucceededAtUtc: null,
  consecutiveFailures: 0,
  staleThresholdExceeded: true,
  latestObservationDate: null,
  lastError: null,
});
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('BoC feeds fail independently when another provider/feed succeeds', () => {
  const policy = transitionBankOfCanadaFeedHealth(blank(BANK_OF_CANADA_FEEDS.POLICY_RATE), {
    attemptedAtUtc: '2026-12-29T20:00:00.000Z', succeeded: true,
    observationDate: '2026-12-29', staleThresholdExceeded: false,
  });
  const cpi = transitionBankOfCanadaFeedHealth(blank(BANK_OF_CANADA_FEEDS.CPI), {
    attemptedAtUtc: '2026-12-29T20:00:01.000Z', succeeded: false,
    staleThresholdExceeded: true, error: 'upstream unavailable',
  });
  const yields = transitionBankOfCanadaFeedHealth(blank(BANK_OF_CANADA_FEEDS.BENCHMARK_YIELDS), {
    attemptedAtUtc: '2026-12-29T20:00:02.000Z', succeeded: true,
    observationDate: '2026-12-28', staleThresholdExceeded: false,
  });
  assert.equal(policy.consecutiveFailures, 0);
  assert.equal(yields.consecutiveFailures, 0);
  assert.equal(cpi.consecutiveFailures, 1);
  assert.equal(cpi.staleThresholdExceeded, true);
  assert.equal(cpi.lastSucceededAtUtc, null);
});

test('failed attempt never advances upstream-success timestamp', () => {
  const previous = {
    ...blank(BANK_OF_CANADA_FEEDS.CPI),
    lastSucceededAtUtc: '2026-12-28T10:00:00.000Z',
    consecutiveFailures: 2,
  };
  const failed = transitionBankOfCanadaFeedHealth(previous, {
    attemptedAtUtc: '2026-12-29T10:00:00.000Z', succeeded: false,
    staleThresholdExceeded: true, error: 'timeout',
  });
  assert.equal(failed.lastAttemptedAtUtc, '2026-12-29T10:00:00.000Z');
  assert.equal(failed.lastSucceededAtUtc, previous.lastSucceededAtUtc);
  assert.equal(failed.consecutiveFailures, 3);
});

test('recovery clears only the recovered feed failure state', () => {
  const cpiBefore = {
    ...blank(BANK_OF_CANADA_FEEDS.CPI),
    lastSucceededAtUtc: '2026-12-27T10:00:00.000Z',
    consecutiveFailures: 4,
    staleThresholdExceeded: true,
    lastError: 'timeout',
  };
  const yieldsBefore = {
    ...blank(BANK_OF_CANADA_FEEDS.BENCHMARK_YIELDS),
    consecutiveFailures: 2,
    staleThresholdExceeded: true,
  };
  const cpiAfter = transitionBankOfCanadaFeedHealth(cpiBefore, {
    attemptedAtUtc: '2026-12-29T10:00:00.000Z', succeeded: true,
    observationDate: '2026-12-29', staleThresholdExceeded: false,
  });
  assert.equal(cpiAfter.consecutiveFailures, 0);
  assert.equal(cpiAfter.lastSucceededAtUtc, '2026-12-29T10:00:00.000Z');
  assert.equal(cpiAfter.staleThresholdExceeded, false);
  assert.equal(cpiAfter.lastError, null);
  assert.equal(yieldsBefore.consecutiveFailures, 2);
  assert.equal(yieldsBefore.staleThresholdExceeded, true);
});

test('macro refresh measures policy, CPI and benchmark yields as separate upstream feeds', () => {
  const macroData = read('../lib/macroData.ts');
  const telemetry = read('../lib/macro/providerTelemetry.ts');
  const monitor = read('../lib/macro/providerHealthMonitor.ts');
  for (const feed of ['BOC_POLICY_RATE', 'BOC_CPI', 'BOC_BENCHMARK_YIELDS']) {
    assert.ok(macroData.includes(feed), 'missing independent measurement for ' + feed);
    assert.ok(telemetry.includes(feed), 'missing health response for ' + feed);
  }
  assert.match(macroData, /getBankOfCanadaPolicyRateObservation/);
  assert.match(macroData, /getBankOfCanadaCpiObservation/);
  assert.match(macroData, /recordBankOfCanadaFeedHealth/);
  assert.match(monitor, /last_attempt_at/);
  assert.match(monitor, /last_success_at/);
  assert.match(monitor, /consecutive_failures/);
  assert.match(monitor, /stale_threshold_exceeded/);
});

test('provider health response exposes per-feed attempt, success, failures and stale state', () => {
  const telemetry = read('../lib/macro/providerTelemetry.ts');
  const types = read('../types/macro.ts');
  for (const field of ['lastAttemptedAtUtc', 'lastSuccessfulSyncUtc', 'consecutiveFailures', 'staleThresholdExceeded', 'feedId']) {
    assert.ok(telemetry.includes(field), 'telemetry missing ' + field);
    assert.ok(types.includes(field), 'ProviderStatus missing ' + field);
  }
});

test('BoC date-only observations persist their actual upstream observation dates', () => {
  const macroData = read('../lib/macroData.ts');
  assert.match(macroData, /BOC:\s*\['date'\]/);
  assert.match(macroData, /latestProviderObservationDate\(value, 'BOC'\)/);
});


test('cached snapshot telemetry reads feed health without advancing upstream-success state', () => {
  const telemetry = read('../lib/macro/providerTelemetry.ts');
  const monitor = read('../lib/macro/providerHealthMonitor.ts');
  const international = read('../lib/internationalMacro.ts');
  const macroData = read('../lib/macroData.ts');

  const telemetryReadPath = telemetry.slice(telemetry.indexOf('export async function getProviderTelemetry'));
  assert.match(telemetryReadPath, /getBankOfCanadaFeedHealthRecords\(\)/);
  assert.doesNotMatch(telemetryReadPath, /recordBankOfCanadaFeedHealth/);

  const healthRead = monitor.slice(monitor.indexOf('export async function getBankOfCanadaFeedHealthRecords'));
  assert.match(healthRead, /\.select\(/);
  assert.doesNotMatch(healthRead, /\.upsert\(|\.insert\(|\.update\(/);

  const upstreamRead = international.slice(international.indexOf('async function getBankOfCanadaObservations'));
  assert.match(upstreamRead, /fetch\(url,\s*\{\s*cache:\s*'no-store'/);

  const measurement = macroData.slice(
    macroData.indexOf('async function measureBankOfCanadaFeed'),
    macroData.indexOf('async function measureBankOfCanadaCoreFeeds'),
  );
  assert.match(measurement, /const value = await request/);
  assert.match(measurement, /recordBankOfCanadaFeedHealth/);
});
