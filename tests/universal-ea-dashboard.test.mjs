import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('universal EA dashboard is private, rate-limited and never exposes cross-client filters', () => {
  const route = read('app/api/macrolync/universal-eas/route.ts');
  const page = read('app/bridge/page.tsx');
  assert.match(route, /isAuthorizedMt5AccountRead/);
  assert.match(route, /consumeRequestRateLimit/);
  assert.match(route, /p_client_id: null/);
  assert.match(read('supabase/migrations/20261222120000_macrolinc_universal_ea_telemetry.sql'), /p_client_id is null or i\.client_id = p_client_id/);
  assert.match(route, /macrolinc_get_universal_ea_telemetry/);
  assert.match(route, /EA_REPORTED_NOT_INDEPENDENTLY_VERIFIED/);
  assert.match(page, /Universal EA instances/);
  assert.match(page, /cTrader/);
  assert.match(page, /An unmodified EA will not connect automatically/);
  assert.doesNotMatch(route, /OrderSend|OrderModify|OrderClose|risk_ceiling|pause_entries/);
});
