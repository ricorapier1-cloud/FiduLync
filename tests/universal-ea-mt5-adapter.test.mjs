import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('MQL5 universal telemetry adapter implements the shared HTTPS contract without execution code', () => {
  const include = read('mql5/MacroLyncUniversalTelemetry.mqh');
  const bridge = read('mql5/MacroLync_UniversalTelemetryBridge_V1_0.mq5');
  assert.match(include, /\/api\/v4\/ea-telemetry/);
  assert.match(include, /Authorization: Bearer/);
  assert.match(include, /"contract_version"/);
  assert.match(include, /"client_timestamp_utc"/);
  assert.match(include, /"account"/);
  assert.match(include, /"portfolio"/);
  assert.match(include, /PositionsTotal/);
  assert.match(include, /ch == '#'/);
  assert.match(include, /TERMINAL_CONNECTED/);
  assert.match(bridge, /EventSetTimer/);
  assert.doesNotMatch(include + bridge, /OrderSend|OrderModify|OrderClose|CTrade|OnTick/);
});
