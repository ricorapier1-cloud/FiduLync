import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('V4 research endpoint exposes only the V2 research context', () => {
  const route = read('app/api/v4/research-context/route.ts');
  assert.match(route, /getMacroContextV2/);
  assert.match(route, /payload\.research_context/);
  assert.match(route, /schema_version: '4\.0\.0'/);
  assert.match(route, /generated_at_unix/);
  assert.doesNotMatch(route, /execution_clearance\s*:|risk_ceiling|allowedToTrade|kill_switch_active/);
});

test('research bridge performs HTTP only from its timer-polled path', () => {
  const bridge = read('public/mt5/MacroLync_ResearchBridge_V1_0.mq5');
  assert.match(bridge, /void OnTimer\(\)\s*\{\s*MLR_Poll\(\);\s*\}/);
  assert.match(bridge, /EventSetTimer\(pollSeconds\)/);
  assert.match(bridge, /WebRequest\("GET", url, headers, timeout, requestData, result, responseHeaders\)/);
  assert.doesNotMatch(bridge, /void OnTick\s*\(/);
  assert.doesNotMatch(bridge, /OrderSend|CTrade|PositionModify|PositionClose/);
  assert.match(bridge, /api\/v4\/research-context/);
});

test('research bridge preserves the previous cache unless a complete new snapshot is validated', () => {
  const bridge = read('public/mt5/MacroLync_ResearchBridge_V1_0.mq5');
  assert.match(bridge, /schema_version.*4\.0\.0/s);
  assert.match(bridge, /generated_at_unix/);
  assert.match(bridge, /FileMove\(tempName, FILE_COMMON, finalName, FILE_COMMON \| FILE_REWRITE\)/);
  assert.match(bridge, /previous cache retained/);
});

test('research cache is network-free and exposes freshness separately from source provenance', () => {
  const cache = read('public/mt5/MacroLync_ResearchCache.mqh');
  assert.doesNotMatch(cache, /WebRequest/);
  assert.match(cache, /MLR_ReadResearchSnapshot/);
  assert.match(cache, /MLR_IsResearchSnapshotFresh/);
  assert.match(cache, /generated_at_unix/);
  assert.match(cache, /FILE_COMMON/);
  assert.match(cache, /research_context/);
  assert.doesNotMatch(cache, /OrderSend|PositionModify|PositionClose|risk_ceiling|pause_entries/);
});

test('canonical and downloadable research bridge sources remain identical', () => {
  assert.equal(
    read('mql5/MacroLync_ResearchBridge_V1_0.mq5'),
    read('public/mt5/MacroLync_ResearchBridge_V1_0.mq5'),
  );
  assert.equal(
    read('mql5/MacroLync_ResearchCache.mqh'),
    read('public/mt5/MacroLync_ResearchCache.mqh'),
  );
});
