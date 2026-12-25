import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyProviderFreshness } from '../lib/macro/providerHealthPolicy.ts';
import { readFileSync } from 'node:fs';
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('provider freshness thresholds are cadence-specific and future data fails closed', () => {
  const now = new Date('2026-12-25T12:00:00.000Z');
  const at = (days) => new Date(now.getTime() - days * 86_400_000).toISOString();
  assert.equal(classifyProviderFreshness('DAILY', at(2), now), 'fresh');
  assert.equal(classifyProviderFreshness('DAILY', at(4), now), 'stale');
  assert.equal(classifyProviderFreshness('DAILY', at(7), now), 'down');
  assert.equal(classifyProviderFreshness('WEEKLY', at(10), now), 'fresh');
  assert.equal(classifyProviderFreshness('WEEKLY', at(18), now), 'stale');
  assert.equal(classifyProviderFreshness('MONTHLY', at(40), now), 'fresh');
  assert.equal(classifyProviderFreshness('MONTHLY', at(70), now), 'stale');
  assert.equal(classifyProviderFreshness('EVENT', new Date(now.getTime()-3*3600000).toISOString(), now), 'fresh');
  assert.equal(classifyProviderFreshness('EVENT', new Date(now.getTime()-12*3600000).toISOString(), now), 'stale');
  assert.equal(classifyProviderFreshness('EVENT', new Date(now.getTime()+60000).toISOString(), now), 'down');
});

test('outcome V2 adds 3-day horizon without rewriting prior version rows', () => {
  const source = read('../lib/macro/scoreOutcomes.ts');
  assert.match(source, /OUTCOME_MODEL_VERSION = 'ECB_REFERENCE_OUTCOME_V2'/);
  assert.ok(source.includes('SCORE_OUTCOME_HORIZONS = [1, 3, 5, 20]'));
  assert.match(source, /ignoreDuplicates: true/);
});

test('ledger prediction fields, including Step 2 metadata, are immutable in SQL', () => {
  const sql = read('../supabase/migrations/20261225090000_macrolinc_step2_provider_health_ledger.sql');
  for (const field of ['risk_multiplier','lockout_until_utc','falsification','freshness_summary','confidence_penalties']) {
    assert.match(sql, new RegExp(`new\\.${field}`));
    assert.match(sql, new RegExp(`old\\.${field}`));
  }
  assert.ok(sql.includes("tg_op = 'DELETE'"));
  assert.ok(sql.includes('cannot be deleted'));
  assert.ok(sql.includes('append a linked correction'));
  assert.match(sql, /enable row level security/i);
});

test('retrieval-only manifest provenance cannot retain high confidence', () => {
  const ledger = read('../lib/macro/dailyScoreLedger.ts');
  assert.match(ledger, /provenanceStatus: 'RETRIEVED_ONLY'/);
  assert.match(ledger, /officialReleaseTimestamp == null \|\| item\.vintageTimestamp == null/);
  assert.match(ledger, /retrievedOnlyCount > 0[\\s\\S]*?\? 'LOW'/);
  assert.match(ledger, /evidenceStatus[\\s\\S]*?confidence === 'HIGH'/);
});

test('execution governance is documented as advisory and EA-enforced', () => {
  assert.match(read('../docs/MACROLYNC_STEP2_PROVIDER_HEALTH_AND_LEDGER.md'), /advisory research\/monitoring semantics/i);
});
