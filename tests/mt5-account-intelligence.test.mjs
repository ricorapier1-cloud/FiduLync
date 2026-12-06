import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('MT5 ingestion and account-read routes use separate private bearer credentials', () => {
  const ingest = read('../app/api/v1/account-sync/route.ts');
  const readRoute = read('../app/api/v1/accounts/route.ts');
  const accountAccess = read('../lib/mt5AccountAccess.ts');
  const sessionRoute = read('../app/api/v1/account-session/route.ts');
  assert.match(ingest, /MT5_ACCOUNT_INGEST_TOKEN/);
  assert.match(readRoute, /isAuthorizedMt5AccountRead/);
  assert.match(accountAccess, /MT5_ACCOUNT_READ_TOKEN/);
  assert.match(accountAccess, /timingSafeEqual/);
  assert.match(accountAccess, /__Secure-macrolinc-account-read/);
  assert.match(sessionRoute, /HttpOnly; Secure; SameSite=Strict/);
  assert.match(sessionRoute, /validOrigin/);
  assert.match(ingest, /timingSafeEqual/);
  assert.match(ingest, /readBoundedJson/);
  assert.match(ingest, /consumeRequestRateLimit/);
  assert.match(ingest, /upsert\(snapshot/);
  assert.doesNotMatch(ingest, /ignoreDuplicates: true/);
  assert.match(ingest, /upsert\(deals, \{ onConflict: 'account_key,deal_ticket' \}\)/);
  assert.match(readRoute, /count: 'exact'/);
  assert.match(readRoute, /historyCoverage/);
  assert.doesNotMatch(ingest + readRoute, /searchParams\.get\(['"]token/);
  assert.doesNotMatch(ingest + readRoute, /brokerPassword|investorPassword|OrderSend|OrderModify|OrderClose/i);
});

test('MT5 account storage is private and service-role-only', () => {
  const migration = read('../supabase/migrations/20261126165443_mt5_account_intelligence.sql');
  assert.match(migration, /enable row level security/gi);
  assert.match(migration, /revoke all on public\.macrolinc_account_snapshots from anon, authenticated/i);
  assert.match(migration, /revoke all on public\.macrolinc_account_deals from anon, authenticated/i);
  assert.match(migration, /grant all on public\.macrolinc_account_snapshots to service_role/i);
  assert.match(migration, /grant all on public\.macrolinc_account_deals to service_role/i);
  assert.match(migration, /deal_time_server text not null/);
  const costMigration = read('../supabase/migrations/20261128174529_nullable_mt5_deal_cost_provenance.sql');
  assert.match(costMigration, /commission drop not null/i);
  assert.match(costMigration, /costs_verified boolean not null default false/i);
  assert.match(costMigration, /not costs_verified or \(commission is not null and swap is not null and fee is not null\)/i);
});

test('MT5 publisher is read-only and account dashboard uses session-scoped read access', () => {
  const publisher = read('../public/MacroLyncAccountPublisher.mq5');
  const page = read('../app/accounts/page.tsx');
  assert.match(publisher, /WebRequest\("POST"/);
  assert.match(publisher, /HistoryDealsTotal/);
  assert.match(publisher, /PositionsTotal/);
  assert.match(publisher, /TimeGMT/);
  assert.doesNotMatch(publisher, /OrderSend|OrderModify|OrderDelete|CTrade/i);
  assert.match(page, /api\\/v1\\/account-session/);
  assert.match(page, /MT5_ACCOUNT_READ_TOKEN/);
  assert.doesNotMatch(page, /macrolinc-account-read-token/);
  assert.match(page, /Never paste your IC Markets master or investor password/);
  assert.match(page, /Closed broker trade history/);
});


test('MT5 account currency is normalized and validated before Intl currency formatting', () => {
  const ingest = read('../app/api/v1/account-sync/route.ts');
  const dashboard = read('../app/accounts/page.tsx');
  assert.match(ingest, /currencyValue = str\(account\.currency, 12\)\?\.toUpperCase\(\)/);
  assert.match(ingest, /\^\[A-Z\]\{3\}\$/);
  assert.match(dashboard, /const normalized = currency\.trim\(\)\.toUpperCase\(\)/);
  assert.match(dashboard, /if \(\/\^\[A-Z\]\{3\}\$\/\.test\(normalized\)\)/);
});


test('MT5 timestamp validators accept ISO-8601 UTC offsets and reject over-escaped digit patterns', () => {
  const ingest = read('../app/api/v1/account-sync/route.ts');
  const heartbeat = read('../lib/quant/mt5Heartbeat.ts');
  const expected = String.raw`[+-]\d{2}:?\d{2}`;
  for (const source of [ingest, heartbeat]) {
    assert.ok(source.includes(expected), 'timestamp regex must match numeric timezone offsets');
    assert.ok(!source.includes(String.raw`[+-]\\d{2}`), 'regex must not match a literal backslash-d sequence');
  }
});

test('account deal ingestion rejects missing financial facts instead of coercing them to zero', () => {
  const ingest = read('../app/api/v1/account-sync/route.ts');
  assert.match(ingest, /const volume = num\(deal\.volume, null\)/);
  assert.match(ingest, /const price = num\(deal\.price, null\)/);
  assert.match(ingest, /const profit = num\(deal\.profit, null\)/);
  assert.match(ingest, /const commission = num\(deal\.commission, null\)/);
  assert.match(ingest, /const swap = num\(deal\.swap, null\)/);
  assert.match(ingest, /const fee = num\(deal\.fee, null\)/);
  assert.match(ingest, /costs_verified: commission !== null && swap !== null && fee !== null/);
});


test('EA macro context is independent of intraday research requests', () => {
  const context = read('../app/api/v1/macro-context/route.ts');
  assert.match(context, /decisionScope: 'MACRO_GATE_ONLY'/);
  assert.match(context, /macroAllowedDirection/);
  assert.doesNotMatch(context, /api\/v1\/intraday-signals|MT5_ACCOUNT_READ_TOKEN/);
});

test('MT5 macro bridge heartbeat sends authenticated governance and risk telemetry', () => {
  const bridgePaths = [
    '../mql5/MacroLyncBridge.mqh',
    '../public/MacroLyncBridge.mqh',
    '../public/mql5/MacroLyncBridge.mqh',
  ];
  const bridges = bridgePaths.map(read);
  for (const bridge of bridges) {
    assert.match(bridge, /MacroLyncApiRoot/);
    assert.match(bridge, /\/api\/v1\/mt5-heartbeat/);
    assert.match(bridge, /Authorization: Bearer/);
    assert.match(bridge, /TimeToStruct\(TimeGMT\(\), utc\)/);
    assert.match(bridge, /dailyStatsTimeBasis/);
    assert.match(bridge, /BROKER_SERVER_DAY/);
    assert.match(bridge, /accountEquity/);
    assert.match(bridge, /accountBalance/);
    assert.match(bridge, /dailyClosedTrades/);
    assert.match(bridge, /dailyLosses/);
    assert.match(bridge, /InpMt5IngestToken/);
    assert.match(bridge, /floatingPnl/);
    assert.match(bridge, /activeSpreadPoints/);
    assert.match(bridge, /exposureByCurrency/);
    assert.match(bridge, /MacroLyncHeartbeatDue/);
    assert.match(bridge, /IsMacroTradePermitted/);
    assert.match(bridge, /GetMacroRiskMultiplier/);
    assert.match(bridge, /ShouldEmergencyFlatten/);
    assert.doesNotMatch(bridge, /OrderSend|OrderModify|OrderClose|MacroLyncSignal|GetSignal/);
    assert.doesNotMatch(bridge, /TimeToString\(TimeGMT\(\)/);
  }
  assert.equal(bridges[0], bridges[1]);
  assert.equal(bridges[0], bridges[2]);
});

test('MT5 account dashboard requires broker-observed and server-received freshness', () => {
  const page = read('../app/accounts/page.tsx');
  assert.match(page, /observedAgeMs/);
  assert.match(page, /receivedAgeMs/);
  assert.match(page, /timestampFresh\(receivedAgeMs\) && timestampFresh\(observedAgeMs\)/);
});

test('MT5 performance analytics exclude trades with unverified or missing deal costs', () => {
  const page = read('../app/accounts/page.tsx');
  assert.match(page, /if \(!deal\.costs_verified \|\| deal\.commission === null \|\| deal\.swap === null \|\| deal\.fee === null\) return null/);
  assert.match(page, /trade\.net === null \? \[\] : \[trade\.net\]/);
  assert.match(page, /COSTS UNVERIFIED/);
});


test('private MT5 and kill-switch sessions use bounded inputs and HttpOnly cookies', () => {
  const accountSession = read('../app/api/v1/account-session/route.ts');
  const killSession = read('../app/api/v1/kill-switch-session/route.ts');
  const killRoute = read('../app/api/v1/macro-kill-switch/route.ts');
  const security = read('../lib/serverRequestSecurity.ts');
  const desk = read('../app/components/DeskTerminal.tsx');
  assert.match(accountSession, /__Secure-macrolinc-account-read/);
  assert.match(killSession, /__Secure-macrolinc-kill-switch/);
  assert.match(killRoute, /__Secure-macrolinc-kill-switch/);
  assert.match(security, /request\.body\.getReader\(\)/);
  assert.match(security, /totalBytes > maxBytes/);
  assert.match(security, /consume_api_rate_limit/);
  assert.doesNotMatch(desk, /macrolinc-kill-switch-token|macrolinc-account-read-token/);
  assert.doesNotMatch(desk, /Authorization: 'Bearer ' \+ killSwitchToken/);
});
