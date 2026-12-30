import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isValidCooldownUntil, isValidSovereignLocked } from '../lib/macrolync/nullableTelemetry.mjs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('nullable shadow telemetry accepts null, zero and false while rejecting invalid types', () => {
  for (const value of [null, 0, 1, 1700000000]) assert.equal(isValidCooldownUntil(value), true);
  for (const value of [-1, 1.5, '0', false, undefined, NaN, Infinity]) assert.equal(isValidCooldownUntil(value), false);
  for (const value of [null, true, false]) assert.equal(isValidSovereignLocked(value), true);
  for (const value of [0, 1, 'false', undefined, {}, []]) assert.equal(isValidSovereignLocked(value), false);
});

test('telemetry API applies nullable validators and returns HTTP 422 for malformed EA values', () => {
  const route = read('app/api/macrolync/telemetry/route.ts');
  assert.match(route, /isValidCooldownUntil\(item\.cooldown_until\)/);
  assert.match(route, /isValidSovereignLocked\(item\.sovereign_locked\)/);
  assert.match(route, /return invalid\('One or more EA telemetry entries are malformed\.',422\)/);
});

test('nullable database migration preserves unknown values and explicit zero/false', () => {
  const sql = read('supabase/migrations/20261230010000_macrolinc_nullable_shadow_telemetry.sql');
  const ingest = read('supabase/migrations/20261219070000_macrolinc_atomic_sidecar_ingest.sql');
  assert.match(sql, /alter column cooldown_until drop not null/);
  assert.match(sql, /alter column cooldown_until drop default/);
  assert.match(sql, /alter column sovereign_locked drop not null/);
  assert.match(sql, /alter column sovereign_locked drop default/);
  assert.match(sql, /cooldown_until is null or cooldown_until >= 0/);
  assert.match(ingest, /v_ea->>'cooldown_until'\)::bigint/);
  assert.match(ingest, /v_ea->>'sovereign_locked'\)::boolean/);
});

test('dashboard renders null as UNAVAILABLE and distinguishes explicit zero and false', () => {
  const page = read('app/bridge/page.tsx');
  assert.match(page, /cooldown_until:number\|null;sovereign_locked:boolean\|null/);
  assert.match(page, /e\.cooldown_until===null\?'UNAVAILABLE'/);
  assert.match(page, /e\.sovereign_locked===null\?'UNAVAILABLE'/);
  assert.match(page, /e\.sovereign_locked\?'LOCKED':'NOT LOCKED'/);
});

test('macro context provides generation, expiry and point-in-time provenance', () => {
  const route = read('app/api/v1/macro-context/route.ts');
  assert.match(route, /generated_at_utc:\s*generatedAtUtc/);
  assert.match(route, /expires_at:\s*expiresAtUtc/);
  assert.match(route, /as_of_utc:\s*snapshot\.asOf/);
  assert.match(route, /MACRO_CONTEXT_RESPONSE_TTL_MS\s*=\s*60_000/);
});

test('Bridge V1.10 uses account/server lease, separate credentials and immediate 60-second minimum polling', () => {
  const bridge = read('public/mt5/MacroLync_Bridge_V1_0.mq5');
  assert.match(bridge, /#property version "1\.10"/);
  assert.match(bridge, /ML_BRIDGE_/);
  assert.match(bridge, /GlobalVariableSetOnCondition/);
  assert.match(bridge, /ML_ServerHash/);
  assert.match(bridge, /now-previous<=180\.0/);
  assert.match(bridge, /InpMacroLyncBridgeToken/);
  assert.match(bridge, /InpMacroLyncMacroKey/);
  assert.match(bridge, /Authorization: Bearer/);
  assert.match(bridge, /x-macro-key:/);
  assert.match(bridge, /EventSetTimer\(\(int\)MathMax\(60,InpPollSeconds\)\)/);
  assert.match(bridge, /ML_Poll\(\);\s*return INIT_SUCCEEDED/);
  for (const magic of ['900260', '900240', '20261222']) assert.ok(bridge.includes(magic));
  assert.doesNotMatch(bridge, /\\nlong closedPositionIds/);
});

test('Bridge emits point-in-time macro fields and ISO-8601 UTC CSV observations', () => {
  const bridge = read('public/mt5/MacroLync_Bridge_V1_0.mq5');
  for (const field of ['macro_bias_score', 'directional_regime', 'event_lockout', 'next_catalyst_utc', 'generated_at_utc', 'expires_at', 'as_of_utc']) {
    assert.ok(bridge.includes(field), 'missing ' + field);
  }
  assert.match(bridge, /macroLastPoll\[index\]==0\|\|now-macroLastPoll\[index\]>=55/);
  assert.match(bridge, /api\/v1\/macro-context\?symbol=/);
  assert.match(bridge, /MacroLync_Observations\.csv/);
  assert.match(bridge, /provenance_as_of_utc/);
  assert.match(bridge, /StringReplace\(out," ","T"\);return out\+"Z"/);
  assert.match(bridge, /StringCompare\(expires,nowUtc,true\)/);
  assert.match(bridge, /historyEnd-90\*86400/);
});

test('Bridge only logs macro observations for currently open watchlist symbols', () => {
  const bridge = read('public/mt5/MacroLync_Bridge_V1_0.mq5');
  assert.match(bridge, /void ML_RebuildMacroSymbols\(\)/);
  assert.match(bridge, /if\(rows\[r\]\.positions<=0\|\|rows\[r\]\.symbols==""\)continue/);
  assert.match(bridge, /if\(macroWatchlistSymbols\[w\]==symbol\)\{watchlistMatch=true;break;\}/);
  assert.match(bridge, /activePolls\[n\]=previousPolls\[old\]/);
  assert.match(bridge, /ML_RebuildMacroSymbols\(\);/);
  assert.doesNotMatch(bridge, /ML_AddSymbol\(row,cp\.symbol\)/);
  assert.doesNotMatch(bridge, /ML_AddMacroSymbol\(symbol\);\s*for\(int m=0/);
});

test('Bridge remains observational and has no trade calls or governance-global writes', () => {
  const bridge = read('public/mt5/MacroLync_Bridge_V1_0.mq5');
  assert.doesNotMatch(bridge, /OrderSend|CTrade|PositionClose|PositionModify|OrderModify/);
  assert.doesNotMatch(bridge, /ML_[BRP]_/);
  assert.match(bridge, /MacroLync telemetry unavailable/);
});

test('Client is network-free, neutral by default and abstains on malformed proposals', () => {
  const client = read('public/mt5/MacroLync_Client.mqh');
  assert.doesNotMatch(client, /WebRequest|OrderSend|CTrade|PositionClose|PositionModify|OrderModify/);
  assert.match(client, /bias=0;risk_mult=1\.0;pause_entries=false/);
  assert.match(client, /ML_SIDECAR_ABSTAIN/);
  assert.match(client, /INVALID_PROPOSAL/);
  assert.match(client, /OBSERVATIONAL_ONLY_NO_APP_RESTRICTION/);
  assert.match(client, /GlobalVariableSet\("ML_STATUS_TS_GMT"/);
  assert.doesNotMatch(client, /GlobalVariableSet\("ML_[BRP]_/);
});

test('MT5 distribution files contain no embedded credentials or raw provider URLs', () => {
  const sources = [
    read('public/mt5/MacroLync_Bridge_V1_0.mq5'),
    read('public/mt5/MacroLync_Client.mqh'),
  ];
  for (const source of sources) {
    assert.doesNotMatch(source, /Bearer [A-Za-z0-9_-]{24,}/);
    assert.doesNotMatch(source, /SUPABASE_SERVICE_ROLE_KEY|MT5_ACCOUNT_INGEST_TOKEN/);
    assert.doesNotMatch(source, /fredapi|bankofcanada\.ca|ecb\.europa\.eu/);
  }
});

test('dashboard and API preserve observational-only behavior', () => {
  const route = read('app/api/macrolync/telemetry/route.ts');
  const page = read('app/bridge/page.tsx');
  assert.match(route, /mode:'OBSERVATIONAL_ONLY'/);
  assert.match(page, /Observational-only operating mode/);
  assert.match(page, /InpMacroLyncMacroKey/);
  assert.match(page, /observational macro research/);
  assert.doesNotMatch(page, /Save governance rule|Pause new entries|risk multiplier control/i);
});

test('Client validates top-level status schema, maintains GMT heartbeat and freshness',()=>{
 const c=read('public/mt5/MacroLync_Client.mqh');
 assert.match(c,/ML_ReadTopLevelScalar\(json,"schema_version"\)/);
 assert.match(c,/GlobalVariableSet\("ML_STATUS_TS_GMT",now\)/);
 assert.match(c,/GlobalVariableSet\("ML_STATUS_LAST_HTTP_OK_GMT",now\)/);
 assert.match(c,/GlobalVariableSet\("ML_STATUS_OK",1\.0\)/);
 assert.match(c,/GlobalVariableSet\("ML_STATUS_OK",0\.0\)/);
 assert.match(c,/bool ML_IsStatusFresh\(int max_age_seconds\)/);
 assert.match(c,/stamp>now/);
});
test('Client proposal validation trims fields and enforces the finite 0-5 percent ceiling',()=>{
 const c=read('public/mt5/MacroLync_Client.mqh');
 assert.match(c,/StringTrimLeft\(normalizedDirection\)/);
 assert.match(c,/StringTrimRight\(normalizedSymbol\)/);
 assert.match(c,/normalizedSymbol==""/);
 assert.match(c,/requested_risk_pct>5\.0/);
 assert.match(c,/return false/);
 assert.match(c,/risk_ceiling_pct=requested_risk_pct/);
});
test('Bridge preserves per-symbol poll clocks and supports suffix-normalized watchlist matching',()=>{
 const b=read('public/mt5/MacroLync_Bridge_V1_0.mq5');
 assert.doesNotMatch(b,/ArrayResize\(macroSymbols,0\)/);
 assert.doesNotMatch(b,/ArrayResize\(macroLastPoll,0\)/);
 assert.match(b,/ML_NormalizeSymbol/);
 assert.match(b,/StringSubstr\(symbol,0,StringLen\(base\)\)==base/);
 assert.match(b,/now-macroLastPoll\[index\]>=55/);
 assert.match(b,/ML_RebuildMacroSymbols/);
});
test('Bridge permits telemetry without macro key and rejects empty bearer credentials',()=>{
 const b=read('public/mt5/MacroLync_Bridge_V1_0.mq5');
 assert.match(b,/BRIDGE_TOKEN_MISSING/);
 assert.match(b,/MACRO_KEY_MISSING/);
 assert.match(b,/if\(g_macroKey!=""\)for/);
 assert.match(b,/Authorization: Bearer \"\+g_bridgeToken/);
});
test('Bridge CSV is escaped, query encoded, errors sanitized, and lease renewed between macro polls',()=>{
 const b=read('public/mt5/MacroLync_Bridge_V1_0.mq5');
 assert.match(b,/MacroLync_Observations\.csv/);
 assert.match(b,/ML_CsvEscape/);
 assert.match(b,/ML_UrlEncode\(macroSymbols\[index\]\)/);
 assert.match(b,/ML_SanitizeBody/);
 assert.match(b,/method=POST status=/);
 assert.match(b,/method=GET symbol=/);
 assert.match(b,/if\(s>0&&!ML_RenewLease\(\)\)/);
 assert.match(b,/DEAL_ENTRY_INOUT is excluded/);
});

// Final MQL5 hardening regression assertions are part of this PR validation run.
