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
  for (const field of ['lastHeartbeatUtc', 'heartbeatAgeSeconds', 'connectedBrokerServer', 'accountEquity', 'accountBalance', 'dailyTradeCount', 'dailyLossCount']) {
    assert.match(route, new RegExp(field));
  }
  assert.match(route, /activeSpreadPoints/);
  assert.match(route, /exposureByCurrency/);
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

test('macro conviction remains evidence-gated and applies yield, policy, COT and VIX controls', () => {
  const engine = read('../lib/macro/macroConviction.ts');
  const route = read('../app/api/v1/macro-context/route.ts');
  for (const currency of ['USD', 'EUR', 'JPY', 'GBP', 'CHF', 'AUD', 'CAD', 'NZD']) assert.ok(engine.includes(currency));
  assert.match(engine, /twoYearYieldSpreadBps/);
  assert.match(engine, /tenYearYieldSpreadBps/);
  assert.doesNotMatch(engine, /forwardPolicyRateSource|forwardPolicyPathSpreadBps/);
  assert.match(engine, /PAIR_COT_PERCENTILE_CROWDING_INPUT_UNAVAILABLE/);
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
  assert.match(route, /macroBiasDirectionMatches/);
  assert.match(route, /regimeAlignment: effectiveRegimeAlignment/);
});

test('macro conviction never fabricates missing sovereign yield or policy observations', () => {
  const engine = read('../lib/macro/macroConviction.ts');
  assert.match(engine, /PAIR_2Y_SOVEREIGN_YIELD_SPREAD_UNAVAILABLE/);
  assert.match(engine, /PAIR_10Y_SOVEREIGN_YIELD_SPREAD_UNAVAILABLE/);
  assert.match(engine, /FRESH_PROVIDER_POLICY_RATE_MISSING/);
  assert.match(engine, /normalizedScore: evidence \? normalizedByCurrency\.get\(item\.currency\)! : null/);
  assert.match(engine, /let macroConvictionScore: number \| null = null/);
  assert.doesNotMatch(engine, /twoYearYield\s*\?\?\s*0|tenYearYield\s*\?\?\s*0|forwardPolicyRate12m\s*\?\?\s*0/);
});

test('calendar lockout is based on verified forward coverage and pair currency catalysts', () => {
  const engine = read('../lib/macro/calendarGovernance.ts');
  const data = read('../lib/macroData.ts');
  const dossier = read('../lib/macro/dossierEngine.ts');
  assert.match(engine, /coverageEnd >= nowMs \+ 72 \* 60 \* 60_000/);
  assert.match(engine, /item\.minutes <= preReleaseMinutes && item\.minutes >= -postReleaseMinutes/);
  assert.match(engine, /MACRO_EVENT_PRE_RELEASE_MINUTES/);
  assert.match(engine, /MACRO_EVENT_POST_RELEASE_MINUTES/);
  assert.match(engine, /ALL_CALENDAR_ADAPTERS_FAILED_AND_VERIFIED_FORWARD_CACHE_EXPIRED/);
  assert.match(data, /cachedCalendarVerified/);
  assert.match(data, /Keep the last verified forward schedule during a simultaneous provider/);
  assert.match(dossier, /evaluatePairEventRisk\(snapshot, normSymbol, now\)/);
});

test('macro freshness follows quarterly, monthly, weekly and business-day publication cadence', () => {
  const freshness = read('../lib/macro/freshnessCadence.ts');
  const legacyFreshness = read('../lib/macro/freshness.ts');
  const telemetry = read('../lib/macro/providerTelemetry.ts');
  assert.match(freshness, /QUARTERLY: 105/);
  assert.match(freshness, /MONTHLY: 45/);
  assert.match(freshness, /WEEKLY: 12/);
  assert.match(freshness, /DAILY: 3/);
  assert.match(freshness, /POLICY: 45/);
  assert.match(legacyFreshness, /DAILY: 3/);
  assert.match(telemetry, /isFresh\(usd\?\.gdpObservationDate, 'QUARTERLY'\)/);
  assert.match(telemetry, /isFreshInflationObservation\(usd\?\.inflationObservationDate, usd\?\.inflationProvider\)/);
  assert.match(telemetry, /getFreshCotPosition\(snapshot, market, nowTimestamp\)/);
  assert.match(telemetry, /latestDate\(\.\.\.snapshot\.cot\.map\(\(item\) => item\.reportDate\)\)/);
});

test('CFTC queries isolate exact markets and percentiles use a trailing 52-report window', () => {
  const cot = read('../lib/macro/cotStatistics.ts');
  const source = read('../lib/macroData.ts');
  assert.match(cot, /market_and_exchange_names =/);
  assert.doesNotMatch(source, /market_and_exchange_names like/);
  assert.match(cot, /\.slice\(0, 52\)/);
  assert.match(source, /getTrailingCotStatistics\(history\)/);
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

test('EA contract exposes volatility regime and XAUUSD requires verified hedge alignment', () => {
  const route = read('../app/api/v1/macro-context/route.ts');
  const contract = read('../types/desk.ts');
  const bridge = read('../mql5/MacroLyncBridge.mqh');
  assert.match(contract, /volatilityRegime: 'NORMAL' \| 'ELEVATED' \| 'CRISIS' \| 'UNAVAILABLE'/);
  assert.match(route, /goldVerdict === 'BULLISH'/);
  assert.match(route, /goldRealYield <= 2\.25/);
  assert.match(route, /goldVix >= 20 && goldVix < 28/);
  assert.match(route, /snapshot\.vix && isFreshByCadence\(snapshot\.vix\.observationDate, 'DAILY'\)/);
  assert.match(route, /volatilityRegime,/);
  assert.match(bridge, /ML_JsonString\(response, "volatilityRegime"\)/);
  assert.match(bridge, /ML_JsonString\(response, "generated_at_utc"\)/);
  assert.match(bridge, /context\.allowed_direction == "NONE"/);
});

test('MT5 heartbeat freshness is 180 seconds and guardian fails closed on missing telemetry', () => {
  const heartbeat = read('../lib/quant/mt5Heartbeat.ts');
  const bridges = [
    read('../mql5/MacroLyncBridge.mqh'),
    read('../public/MacroLyncBridge.mqh'),
    read('../public/mql5/MacroLyncBridge.mqh'),
  ];
  assert.match(heartbeat, /HEARTBEAT_FRESH_MS = 180_000/);
  for (const bridge of bridges) {
    assert.match(bridge, /guardian\.daily_closed_trades = -1/);
    assert.match(bridge, /startOfDay <= 0 \|\| !HistorySelect/);
    assert.match(bridge, /current_vix >= 28\.0/);
    assert.match(bridge, /current_vix = -1\.0/);
  }
});

test('global kill switch is server-authenticated, persisted, and fail-closed in the EA contract', () => {
  const controlRoute = read('../app/api/v1/macro-kill-switch/route.ts');
  const state = read('../lib/quant/globalKillSwitch.ts');
  const migration = read('../supabase/migrations/20261202090000_macrolinc_global_kill_switch.sql');
  const context = read('../app/api/v1/macro-context/route.ts');
  const heartbeat = read('../app/api/v1/mt5-heartbeat/route.ts');
  assert.match(controlRoute, /MACRO_KILL_SWITCH_TOKEN/);
  assert.match(controlRoute, /timingSafeEqual/);
  assert.match(controlRoute, /export async function GET/);
  assert.match(controlRoute, /export async function POST/);
  assert.match(state, /Global kill-switch state is missing or invalid/);
  assert.match(migration, /values \('global_kill_switch', true, 'LOCKED_BY_DEFAULT'\)/);
  assert.match(migration, /to service_role/);
  assert.match(migration, /using \(false\) with check \(false\)/);
  assert.match(context, /getGlobalKillSwitchState\(\)/);
  assert.match(context, /&& !globalKillSwitch\.active/);
  assert.match(context, /killSwitchActive: globalKillSwitch\.active/);
  assert.match(heartbeat, /globalKillSwitch\.active/);
  for (const bridgePath of [
    '../mql5/MacroLyncBridge.mqh',
    '../public/MacroLyncBridge.mqh',
    '../public/mql5/MacroLyncBridge.mqh',
  ]) {
    const bridge = read(bridgePath);
    assert.match(bridge, /ML_JsonScalar\(response, "killSwitchActive"\)/);
    assert.match(bridge, /context\.global_kill_switch_active = context\.global_kill_switch_active \|\| global_kill_switch == "true"/);
  }
});

test('heartbeat writes use a dedicated credential and retain broker spread only as explicit heartbeat telemetry', () => {
  const heartbeatRoute = read('../app/api/v1/mt5-heartbeat/route.ts');
  const accountSync = read('../app/api/v1/account-sync/route.ts');
  const heartbeat = read('../lib/quant/mt5Heartbeat.ts');
  const status = read('../app/api/v1/mt5-status/route.ts');
  assert.match(heartbeatRoute, /const validTokens = dedicatedIngestToken\s*\n\s*\? \[dedicatedIngestToken\]/);
  assert.match(accountSync, /ignoredLegacyFields/);
  assert.match(heartbeatRoute, /activeSpreadPoints/);
  assert.match(heartbeatRoute, /exposureByCurrency/);
  assert.match(heartbeat, /live_broker_spread_unit: payload\.activeSpreadPoints/);
  assert.match(status, /activeSpreadPoints: heartbeat\.activeSpreadPoints/);
  assert.match(accountSync, /ignoredLegacyFields = \['quotes', 'candles', 'liveBrokerSpread'/);
});
