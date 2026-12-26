import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const route = readFileSync(new URL('../app/api/v1/macro-context/route.ts', import.meta.url), 'utf8');
const deskTypes = readFileSync(new URL('../types/desk.ts', import.meta.url), 'utf8');

test('v1 EA macro-context contract publishes an explicit UTC response expiry', () => {
  assert.match(deskTypes, /expires_at: string;/);
  assert.match(route, /const MACRO_CONTEXT_RESPONSE_TTL_MS = 60_000;/);
  assert.match(route, /const generatedAtUtc = new Date\(\)\.toISOString\(\);/);
  assert.match(route, /new Date\(Date\.parse\(generatedAtUtc\) \+ MACRO_CONTEXT_RESPONSE_TTL_MS\)\.toISOString\(\)/);
  assert.match(route, /expires_at: expiresAtUtc,/);
});

test('v1 EA macro-context contract publishes only the verified event-lockout expiry', () => {
  assert.match(deskTypes, /lockout_until: string \| null;/);
  assert.match(route, /lockout_until: pairEventRisk\.lockoutUntilUtc,/);
  assert.doesNotMatch(route, /lockout_until:\s*new Date\(/);
});
