import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('universal EA v3 is authenticated, proposal-aware, read-only and versioned', () => {
  const route = read('../app/api/v3/macro-context/route.ts');
  assert.match(route, /export async function GET/);
  assert.doesNotMatch(route, /export async function POST|OrderSend|OrderModify|OrderClose/);
  assert.match(route, /schema_version: '3\.0\.0'/);
  assert.match(route, /authenticateMacroApiClient/);
  assert.match(route, /resolveMacroDecision/);
  assert.match(route, /decision_scope: 'MACRO_GATE_ONLY'/);
  assert.match(route, /requested_risk_pct/);
  assert.match(route, /client_id: identity\.clientId/);
});

test('multi-EA identity is credential-derived, hashed for rate limits and fails closed on ambiguity', () => {
  const auth = read('../lib/macroApiAuth.ts');
  assert.match(auth, /timingSafeEqual/);
  assert.match(read('../app/api/v1/macro-context/route.ts'), /MACRO_API_CLIENT_KEYS/);
  assert.match(auth, /rateLimitKey/);
  assert.match(auth, /matches\.length !== 1/);
  assert.doesNotMatch(auth, /request\.headers\.get\(['"]x-macro-client-id/);
});

test('proposal decision engine has explicit APPROVE REDUCE REJECT and ABSTAIN semantics', () => {
  const engine = read('../lib/macroDecision.ts');
  for (const verdict of ['APPROVE', 'REDUCE', 'REJECT', 'ABSTAIN']) assert.ok(engine.includes(verdict));
  assert.match(engine, /requestedRiskPct > effectiveRiskCeilingPct/);
  assert.match(engine, /riskCeilingPct: effectiveRiskCeilingPct/);
});

test('macro context binds account governance to the authenticated EA client when configured', () => {
  const route = read('../app/api/v1/macro-context/route.ts');
  const auth = read('../lib/macroApiAuth.ts');
  const heartbeat = read('../app/api/v1/mt5-heartbeat/route.ts');
  assert.match(route, /getLatestMT5Heartbeat\(identity\.accountKey\s*\?\?\s*undefined\)/);
  assert.match(auth, /account_key/);
  assert.match(auth, /accountKey: match\.accountKey/);
  assert.match(heartbeat, /accountKey: stored\.accountKey/);
});

test('platform per-trade risk ceiling is centrally defined and enforced by v1 and v3', () => {
  const policy = read('../lib/quant/riskPolicy.ts');
  const route = read('../app/api/v1/macro-context/route.ts');
  const decision = read('../lib/macroDecision.ts');
  assert.match(policy, /MACROLYNC_MAX_RISK_PER_TRADE_PCT = 0\.25/);
  assert.match(route, /MACROLYNC_MAX_RISK_PER_TRADE_PCT/);
  assert.match(decision, /Math\.min\([\s\S]*MACROLYNC_MAX_RISK_PER_TRADE_PCT/);
});

test('universal v3 contract surfaces account-bound EA telemetry with explicit source quality', () => {
  const route = read('../app/api/v3/macro-context/route.ts');
  const intake = read('../app/api/v1/ea-market-telemetry/route.ts');
  const store = read('../lib/quant/eaMarketTelemetryStore.ts');
  assert.match(route, /getLatestEAMarketTelemetry/);
  assert.match(route, /market_telemetry:/);
  assert.match(route, /ACCOUNT_NOT_BOUND/);
  assert.match(route, /MONITORING_ONLY_UNTIL_INDEPENDENT_SOURCE_VERIFICATION/);
  assert.match(intake, /identity\.accountKey/);
  assert.match(store, /eq\('client_id', clientId\)/);
  assert.match(store, /eq\('account_key', accountKey\)/);
});
