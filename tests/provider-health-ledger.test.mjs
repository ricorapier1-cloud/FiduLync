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
  assert.equal(classifyProviderFreshness('EVENT', new Date(now.getTime() - 3 * 3600000).toISOString(), now), 'fresh');
  assert.equal(classifyProviderFreshness('EVENT', new Date(now.getTime() - 12 * 3600000).toISOString(), now), 'stale');
  assert.equal(classifyProviderFreshness('EVENT', new Date(now.getTime() + 60000).toISOString(), now), 'down');
});

test('outcome V2 adds 3-day horizon without rewriting prior version rows', () => {
  const source = read('../lib/macro/scoreOutcomes.ts');
  assert.ok(source.includes("OUTCOME_MODEL_VERSION = 'ECB_REFERENCE_OUTCOME_V2'"));
  assert.ok(source.includes('SCORE_OUTCOME_HORIZONS = [1, 3, 5, 20]'));
  assert.ok(source.includes('ignoreDuplicates: true'));
});

test('ledger prediction fields, including Step 2 metadata, are immutable in SQL', () => {
  const sql = read('../supabase/migrations/20261225090000_macrolinc_step2_provider_health_ledger.sql');
  for (const field of ['risk_multiplier','lockout_until_utc','falsification','freshness_summary','confidence_penalties']) {
    assert.ok(sql.includes(`add column if not exists ${field}`));
  }
  assert.ok(sql.includes("tg_op = 'DELETE'"));
  assert.ok(sql.includes('cannot be deleted'));
  assert.ok(sql.includes('insert a linked correction'));
  assert.ok(sql.includes("if tg_op = 'UPDATE' then"));
  assert.ok(sql.includes('if tg_op = \'DELETE\' then'));
  assert.ok(sql.toLowerCase().includes('enable row level security'));
});

test('priority live adapters record provider health telemetry', () => {
  const source = read('../lib/macroData.ts');
  assert.ok(source.includes('recordProviderHealth({'));
  for (const provider of ['FRED','ECB','BLS','CFTC','CALENDAR','SHOWMYTRADES']) {
    assert.ok(source.includes(`${provider}: { domain:`));
  }
});

test('retrieval-only manifest provenance cannot retain high confidence', () => {
  const ledger = read('../lib/macro/dailyScoreLedger.ts');
  assert.ok(ledger.includes("provenanceStatus: 'RETRIEVED_ONLY'"));
  assert.ok(ledger.includes('officialReleaseTimestamp == null || item.vintageTimestamp == null'));
  assert.ok(ledger.includes('evaluateScoreConfidencePolicy'));
  assert.ok(ledger.includes('classifyScoreComponentFreshness'));
  assert.ok(ledger.includes("confidence === 'HIGH' ? 'VERIFIED' : 'PARTIAL'"));
  assert.ok(ledger.includes('confidence_penalties: policy.penalties'));
});

test('execution governance is documented as advisory and EA-enforced', () => {
  assert.ok(read('../docs/MACROLYNC_STEP2_PROVIDER_HEALTH_AND_LEDGER.md').includes('Each EA decides locally'));
});

test('cache boundary records CACHE_HIT without advancing upstream success timestamp', () => {
  const cache = read('../lib/redisCache.ts');
  const monitor = read('../lib/macro/providerHealthMonitor.ts');
  const adapters = read('../lib/macroData.ts');
  assert.ok(cache.includes("dataOrigin: 'CACHE'"));
  assert.ok(cache.includes("dataOrigin: 'UPSTREAM'"));
  assert.ok(cache.includes('upstreamFetchedAt'));
  assert.ok(cache.includes('cacheHitAt'));
  assert.ok(monitor.includes("dataOrigin === 'UPSTREAM'"));
  assert.ok(monitor.includes("dataOrigin === 'CACHE'"));
  assert.ok(monitor.includes('last_upstream_success_at: upstreamSuccessAt'));
  assert.ok(monitor.includes('last_cache_hit_at: cacheHitAt'));
  assert.ok(adapters.includes('getCachedDataWithMetadata'));
});
test('all six confidence and risk-multiplier policy cases are exact; unknown fails conservative', async () => {
  const { evaluateScoreConfidencePolicy: evaluate } = await import('../lib/macro/scoreConfidencePolicy.ts');
  const run = (score, componentFreshness, extra = {}) => evaluate({ score, componentFreshness, baseStrong: true, providerDown: false, scoreExpired: false, ...extra });
  assert.deepEqual(run(70, ['FRESH_OFFICIAL']), { confidence: 'HIGH', riskMultiplier: 1, penalties: [] });
  assert.deepEqual(run(70, ['RETRIEVED_ONLY']), { confidence: 'LOW', riskMultiplier: 0.5, penalties: ['RETRIEVED_ONLY'] });
  assert.deepEqual(run(70, ['STALE']), { confidence: 'LOW', riskMultiplier: 0.5, penalties: ['STALE_DAILY_SOURCE'] });
  assert.deepEqual(run(70, ['STALE','RETRIEVED_ONLY']), { confidence: 'VERY_LOW', riskMultiplier: 0.25, penalties: ['STALE_AND_RETRIEVED_ONLY'] });
  assert.deepEqual(run(70, ['FRESH_OFFICIAL'], { providerDown: true }), { confidence: 'STALE', riskMultiplier: 0, penalties: ['PROVIDER_DOWN_OR_SCORE_EXPIRED'] });
  assert.deepEqual(run(20, ['FRESH_OFFICIAL']), { confidence: 'NEUTRAL', riskMultiplier: 0.25, penalties: ['ABSOLUTE_SCORE_BELOW_25'] });
  assert.equal(run(70, ['UNKNOWN']).confidence, 'LOW');
  assert.equal(run(70, ['UNKNOWN']).riskMultiplier, 0.5);
});
