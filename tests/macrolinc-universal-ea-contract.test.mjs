import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';\nimport { isValidEaIdentity, isValidResearchSymbol } from '../lib/eaIntegrationContract.ts';
import { isValidEaIdentity, isValidResearchSymbol } from '../lib/eaIntegrationContract.ts';

const source = readFileSync(new URL('../lib/eaIntegrationContract.ts', import.meta.url), 'utf8');
const docs = readFileSync(new URL('../docs/MACROLYNC_UNIVERSAL_EA_CONTRACT_V1.md', import.meta.url), 'utf8');

test('universal EA contract validates stable identity and rejects malformed metadata', () => {
  const identity = { ea_id: 'vendor.product', ea_version: '1.2.3', instance_id: 'install-01', platform: 'MT5' };
  assert.equal(isValidEaIdentity(identity), true);
  assert.equal(isValidEaIdentity({ ...identity, magic_number: 1.5 }), false);
  assert.equal(isValidEaIdentity({ ...identity, magic_number: -1 }), false);
  assert.equal(isValidEaIdentity({ ...identity, platform: '' }), false);
  assert.equal(isValidEaIdentity({ ...identity, vendor: 'x'.repeat(129) }), false);
  for (const field of ['ea_id', 'ea_version', 'instance_id', 'platform']) assert.match(source, new RegExp(field));
  assert.match(docs, /Do not use magic number as the sole EA identity/);
});

test('universal research contract preserves broker symbols and explicit freshness', () => {
  assert.match(source, /isValidResearchSymbol/);\n  assert.equal(isValidResearchSymbol('EURUSD.a'), true);\n  assert.equal(isValidResearchSymbol('XAUUSDm'), true);\n  assert.equal(isValidResearchSymbol('BTC/USD'), false);\n  assert.equal(isValidResearchSymbol(''), false);
  assert.equal(isValidResearchSymbol('EURUSD.a'), true);
  assert.equal(isValidResearchSymbol('XAUUSDm'), true);
  assert.equal(isValidResearchSymbol('BTC/USD'), false);
  assert.equal(isValidResearchSymbol(''), false);
  assert.match(source, /A-Za-z0-9/);
  for (const state of ['LIVE', 'DELAYED', 'LATEST_PUBLISHED', 'CACHED', 'STALE', 'DERIVED', 'UNAVAILABLE']) {
    assert.match(source, new RegExp(state));
  }
  assert.match(docs, /must be transmitted unchanged/);\n  assert.match(readFileSync(new URL('../app/api/v4/research-context/route.ts', import.meta.url), 'utf8'), /export async function POST/);\n  assert.match(readFileSync(new URL('../app/api/v4/research-context/route.ts', import.meta.url), 'utf8'), /NO_VERIFIED_RESEARCH_MAPPING_FOR_BROKER_SYMBOL/);
});

test('universal contract remains observational and documents incomplete adapters honestly', () => {
  assert.doesNotMatch(source, /OrderSend|PositionModify|PositionClose|allowedToTrade|risk_ceiling/);
  assert.match(docs, /do not yet constitute complete universal multi-platform telemetry ingestion/);
  assert.match(docs, /Governance, if ever exposed, must be a separate/);
});
