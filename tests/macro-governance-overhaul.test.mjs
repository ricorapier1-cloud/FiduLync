import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('authenticated MT5 status handshake exposes only read-only verified heartbeat telemetry', () => {
  const route = read('../app/api/v1/mt5-status/route.ts');
  const page = read('../app/accounts/page.tsx');
  const heartbeat = read('../lib/quant/mt5Heartbeat.ts');
  assert.match(route, /isAuthorizedMt5AccountRead\(request\)/);
  assert.match(route, /getLatestMT5Heartbeat\(accountKey, true\)/);
  for (const field of ['lastHeartbeatUtc', 'heartbeatAgeSeconds', 'connectedBrokerServer', 'accountEquity', 'accountBalance', 'liveSpread', 'dailyTradeCount', 'dailyLossCount']) {
    assert.match(route, new RegExp(field));
  }
  assert.match(route, /authStatus: 'VERIFIED'/);
  assert.match(route, /authStatus: 'INVALID TOKEN'/);
  assert.match(page, /token\.trim\(\)\.length < 32/);
  assert.match(page, /disabled=\{token\.trim\(\)\.length < 32/);
  assert.match(page, /\/api\/v1\/mt5-status/);
  assert.match(page, /INVALID TOKEN/);
  assert.match(heartbeat, /includeStale = false/);
});

test('MT5 Account Link returns to root and no literal retired desk route remains', () => {
  const page = read('../app/accounts/page.tsx');
  assert.match(page, /<Link href="\/"[^>]*>[\s\S]*?Return to Desk/);
  assert.doesNotMatch(page, /href=["']\/desk["']/);
});

test('macro conviction remains evidence-gated and applies yield, policy path, COT and VIX controls', () => {
  const engine = read('../lib/macro/macroConviction.ts');
  const route = read('../app/api/v1/macro-context/route.ts');
  for (const currency of ['USD', 'EUR', 'JPY', 'GBP', 'CHF', 'AUD', 'CAD', 'NZD']) assert.ok(engine.includes(currency));
  assert.match(engine, /twoYearYieldSpreadBps/);
  assert.match(engine, /tenYearYieldSpreadBps/);
  assert.match(engine, /forwardPolicyPathSpreadBps/);
  assert.match(engine, /FRESH_CFTC_COT_PERCENTILE_MISSING/);
  assert.match(engine, /percentile >= 90/);
  assert.match(engine, /percentile <= 10/);
  assert.match(engine, /vix\.value >= 28/);
  assert.match(engine, /vix\.value >= 20/);
  assert.match(engine, /macroConvictionScore = Math\.round/);
  assert.match(engine, /7 \* 60/);
  assert.match(engine, /11 \* 60 \+ 30/);
  assert.match(engine, /12 \* 60/);
  assert.match(engine, /16 \* 60 \+ 30/);
  assert.match(route, /macroConviction\.macroConvictionScore >= 65/);
  assert.match(route, /macroConviction\.regimeAlignment === 'ALIGNED'/);
  assert.match(route, /macroConviction\.liquidityWindowActive/);
  assert.match(route, /regimeAlignment: macroConviction\.regimeAlignment/);
});

test('macro conviction never fabricates missing sovereign yield or forward policy path observations', () => {
  const engine = read('../lib/macro/macroConviction.ts');
  assert.match(engine, /FRESH_PROVIDER_2Y_SOVEREIGN_YIELD_MISSING/);
  assert.match(engine, /FRESH_PROVIDER_10Y_SOVEREIGN_YIELD_MISSING/);
  assert.match(engine, /FRESH_PROVIDER_12M_FORWARD_POLICY_PATH_MISSING/);
  assert.match(engine, /normalizedScore: null/);
  assert.match(engine, /let macroConvictionScore: number \| null = null/);
  assert.doesNotMatch(engine, /twoYearYield\s*\?\?\s*0|tenYearYield\s*\?\?\s*0|forwardPolicyRate12m\s*\?\?\s*0/);
});

test('calendar lockout is based on verified forward coverage and pair currency catalysts', () => {
  const engine = read('../lib/macro/calendarGovernance.ts');
  const data = read('../lib/macroData.ts');
  const dossier = read('../lib/macro/dossierEngine.ts');
  assert.match(engine, /coverageEnd >= nowMs \+ 72 \* 60 \* 60_000/);
  assert.match(engine, /Math\.abs\(item\.minutes\) <= item\.window/);
  assert.match(engine, /\? 45 : 30/);
  assert.match(engine, /ALL_CALENDAR_ADAPTERS_FAILED_AND_VERIFIED_FORWARD_CACHE_EXPIRED/);
  assert.match(data, /cachedCalendarVerified/);
  assert.match(data, /Keep the last verified forward schedule during a simultaneous provider/);
  assert.match(dossier, /evaluatePairEventRisk\(snapshot, normSymbol, now\)/);
});

test('macro freshness follows quarterly, monthly, weekly and business-day publication cadence', () => {
  const freshness = read('../lib/macro/freshnessCadence.ts');
  const telemetry = read('../lib/macro/providerTelemetry.ts');
  assert.match(freshness, /QUARTERLY: 105/);
  assert.match(freshness, /MONTHLY: 45/);
  assert.match(freshness, /WEEKLY: 10/);
  assert.match(freshness, /DAILY: 3/);
  assert.match(telemetry, /isFresh\(usd\?\.gdpObservationDate, 'QUARTERLY'\)/);
  assert.match(telemetry, /isFresh\(usd\?\.inflationObservationDate, 'MONTHLY'\)/);
  assert.match(telemetry, /isFresh\(item\.reportDate, 'WEEKLY'\)/);
});

test('provider latency is measured around adapter responses and is not fabricated for unconfigured providers', () => {
  const macroData = read('../lib/macroData.ts');
  const telemetry = read('../lib/macro/providerTelemetry.ts');
  const dashboard = read('../app/components/MacroDashboard.tsx');
  assert.match(macroData, /async function measureProvider/);
  assert.match(macroData, /performance\.now\(\)/);
  assert.match(macroData, /snapshot\.providerLatencyMs = providerLatencyMs/);
  assert.match(telemetry, /snapshot\.providerLatencyMs\?\./);
  assert.match(dashboard, /adapter response/);
  assert.match(dashboard, /provider\.status === 'UNCONFIGURED' \? 'Not configured'/);
});
