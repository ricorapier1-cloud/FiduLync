import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../lib/eaIntegrationContract.ts', import.meta.url), 'utf8');
const docs = readFileSync(new URL('../docs/MACROLYNC_UNIVERSAL_EA_CONTRACT_V1.md', import.meta.url), 'utf8');

test('universal EA contract uses stable EA and instance identity, not magic alone', () => {
  for (const field of ['ea_id', 'ea_version', 'instance_id', 'platform']) assert.match(source, new RegExp(field));
  assert.match(docs, /Do not use magic number as the sole EA identity/);
});

test('universal research contract preserves broker symbols and explicit freshness', () => {
  assert.match(source, /isValidResearchSymbol/);
  assert.match(source, /A-Za-z0-9/);
  for (const state of ['LIVE', 'DELAYED', 'LATEST_PUBLISHED', 'CACHED', 'STALE', 'DERIVED', 'UNAVAILABLE']) {
    assert.match(source, new RegExp(state));
  }
  assert.match(docs, /must be transmitted unchanged/);
});

test('universal contract remains observational and documents incomplete adapters honestly', () => {
  assert.doesNotMatch(source, /OrderSend|PositionModify|PositionClose|allowedToTrade|risk_ceiling/);
  assert.match(docs, /do not yet constitute complete universal multi-platform telemetry ingestion/);
  assert.match(docs, /Governance, if ever exposed, must be a separate/);
});
