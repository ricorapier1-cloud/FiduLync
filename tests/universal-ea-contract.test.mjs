import assert from 'node:assert/strict';
import test from 'node:test';
import { authenticateMacroApiClient } from '../lib/macroApiAuth.ts';
import { resolveMacroDecision } from '../lib/macroDecision.ts';

const tokenA = 'ea-client-a-secret-0123456789-abcdef';
const tokenB = 'ea-client-b-secret-0123456789-abcdef';
const base = {
  researchAvailable: true,
  pointInTimeVerified: true,
  calendarVerified: true,
  killSwitchActive: false,
  eventLockoutActive: false,
  sovereignLockout: false,
  executionAuthorized: true,
  proposedDirection: 'BUY',
  permittedDirection: 'BUY',
  requestedRiskPct: 0.25,
  riskCeilingPct: 0.5,
};

test('EA credentials derive isolated identities from server-side token matches', () => {
  const config = JSON.stringify({ 'ea-alpha': tokenA, 'ea-beta': tokenB });
  const alpha = authenticateMacroApiClient(tokenA, config, undefined);
  const beta = authenticateMacroApiClient(tokenB, config, undefined);
  assert.equal(alpha?.clientId, 'ea-alpha');
  assert.equal(beta?.clientId, 'ea-beta');
  assert.equal(alpha?.accountKey, null);
  assert.notEqual(alpha?.rateLimitKey, beta?.rateLimitKey);
  assert.equal(authenticateMacroApiClient('wrong-secret-0123456789-abcdef012345', config, undefined), null);
});

test('legacy single-token integration remains available without a multi-client map', () => {
  const identity = authenticateMacroApiClient(tokenA, undefined, tokenA);
  assert.equal(identity?.clientId, 'legacy');
  assert.ok(identity?.rateLimitKey.startsWith('macro-ea:legacy:'));
});

test('malformed, duplicate, short and ambiguous EA credentials fail closed', () => {
  assert.equal(authenticateMacroApiClient(tokenA, '{broken', tokenA), null);
  assert.equal(authenticateMacroApiClient(tokenA, JSON.stringify({ 'ea-alpha': 'too-short' }), tokenA), null);
  assert.equal(authenticateMacroApiClient(tokenA, JSON.stringify({ 'ea-alpha': tokenA, 'ea-beta': tokenA }), undefined), null);
  assert.equal(authenticateMacroApiClient(tokenA, JSON.stringify({ 'ea-alpha': tokenA }), tokenA), null);
  assert.equal(authenticateMacroApiClient(tokenA, JSON.stringify({ legacy: tokenB }), undefined), null);
});

test('proposal decision approves only a verified aligned proposal within its ceiling', () => {
  const result = resolveMacroDecision(base);
  assert.equal(result.decision, 'APPROVE');
  assert.equal(result.riskCeilingPct, 0.25);
});

test('proposal decision reduces risk without ever increasing the ceiling', () => {
  const result = resolveMacroDecision({ ...base, requestedRiskPct: 0.75 });
  assert.equal(result.decision, 'REDUCE');
  assert.equal(result.riskCeilingPct, 0.25);
});

test('proposal decision rejects verified kill switches, event lockouts and direction conflicts', () => {
  assert.equal(resolveMacroDecision({ ...base, killSwitchActive: true }).decision, 'REJECT');
  assert.equal(resolveMacroDecision({ ...base, eventLockoutActive: true }).decision, 'REJECT');
  assert.equal(resolveMacroDecision({ ...base, permittedDirection: 'SELL' }).decision, 'REJECT');
});

test('proposal decision abstains when evidence, calendar or account governance is unverified', () => {
  assert.equal(resolveMacroDecision({ ...base, researchAvailable: false }).decision, 'ABSTAIN');
  assert.equal(resolveMacroDecision({ ...base, pointInTimeVerified: false }).decision, 'ABSTAIN');
  assert.equal(resolveMacroDecision({ ...base, calendarVerified: false }).decision, 'ABSTAIN');
  assert.equal(resolveMacroDecision({ ...base, executionAuthorized: false }).decision, 'ABSTAIN');
});

test('proposal decision rejects sovereign shield lockout and zero risk ceiling', () => {
  assert.equal(resolveMacroDecision({ ...base, sovereignLockout: true }).decision, 'REJECT');
  assert.equal(resolveMacroDecision({ ...base, riskCeilingPct: 0 }).decision, 'REJECT');
});

test('EA client credentials can be bound to one opaque MT5 account key', () => {
  const accountKey = 'a'.repeat(64);
  const config = JSON.stringify({
    'ea-alpha': { token: tokenA, account_key: accountKey },
    'ea-beta': { token: tokenB, account_key: 'b'.repeat(64) },
  });
  assert.equal(authenticateMacroApiClient(tokenA, config, undefined)?.accountKey, accountKey);
  assert.equal(authenticateMacroApiClient(tokenB, config, undefined)?.accountKey, 'b'.repeat(64));
  assert.equal(authenticateMacroApiClient(tokenA, JSON.stringify({
    'ea-alpha': { token: tokenA, account_key: 'not-a-hash' },
  }), undefined), null);
});

test('the universal contract never raises the platform per-trade risk ceiling', () => {
  const result = resolveMacroDecision({ ...base, requestedRiskPct: 0.5, riskCeilingPct: 1 });
  assert.equal(result.decision, 'REDUCE');
  assert.equal(result.riskCeilingPct, 0.25);
});
