import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isValidEaIdentity, isValidResearchSymbol } from '../lib/eaIntegrationContract.ts';

const source = readFileSync(new URL('../lib/eaIntegrationContract.ts', import.meta.url), 'utf8');
const docs = readFileSync(new URL('../docs/MACROLYNC_UNIVERSAL_EA_CONTRACT_V1.md', import.meta.url), 'utf8');
const route = readFileSync(new URL('../app/api/v4/research-context/route.ts', import.meta.url), 'utf8');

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
  assert.equal(isValidResearchSymbol('EURUSD.a'), true);
  assert.equal(isValidResearchSymbol('XAUUSDm'), true);\n  assert.equal(isValidResearchSymbol('EURUSD#'), true);
  assert.equal(isValidResearchSymbol('BTC/USD'), false);
  assert.equal(isValidResearchSymbol(''), false);
  assert.match(source, /A-Za-z0-9/);
  for (const state of ['LIVE', 'DELAYED', 'LATEST_PUBLISHED', 'CACHED', 'STALE', 'DERIVED', 'UNAVAILABLE']) {
    assert.match(source, new RegExp(state));
  }
  assert.match(docs, /must be transmitted unchanged/);
  const legacyMqlAdapter = readFileSync(new URL('../mql5/MacroLyncEAAdapter.mqh', import.meta.url), 'utf8');
  assert.doesNotMatch(legacyMqlAdapter, /StringSubstr\(value, 0, 6\)/);
  assert.match(legacyMqlAdapter, /explicit_research_symbol/);
});

test('universal research endpoint is authenticated, bounded and explicit about unsupported mappings', () => {
  assert.match(route, /export async function POST/);
  assert.match(route, /authenticateMacroApiClient/);
  assert.match(route, /readBoundedJson\(request, 8_192\)/);
  assert.match(route, /consumeRequestRateLimit/);
  assert.match(route, /NO_VERIFIED_RESEARCH_MAPPING_FOR_BROKER_SYMBOL/);
  assert.match(route, /research_symbol/);
  assert.doesNotMatch(route, /OrderSend|OrderModify|OrderClose|execution_clearance/);
});

test('existing MT5 GET research bridge remains backward compatible and read-only', () => {
  assert.match(route, /export async function GET/);
  assert.match(route, /schema_version: '4\.0\.0'/);
  assert.match(route, /research_context: payload\.research_context/);
  assert.doesNotMatch(route, /execution_clearance/);
});

test('universal contract remains observational and documents incomplete platform qualification honestly', () => {
  assert.doesNotMatch(source, /OrderSend|PositionModify|PositionClose|allowedToTrade|risk_ceiling/);
  assert.match(docs, /MT4, cTrader, FIX and other vendor\/platform-specific client adapters/);
  assert.match(docs, /Governance, if ever exposed, must be a separate/);
});
