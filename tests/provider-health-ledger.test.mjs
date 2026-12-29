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

test('Step 2 metadata remains protected by the pre-existing unconditional append-only guard', () => {
  const migration = read('../supabase/migrations/20261225090000_macrolinc_step2_provider_health_ledger.sql');
  const runtime = read('../tests/sql/macrolinc_step2_runtime_verification.sql');
  for (const field of ['risk_multiplier','lockout_until_utc','falsification','freshness_summary','confidence_penalties']) {
    assert.ok(migration.includes('add column if not exists ' + field), 'migration is missing ' + field);
  }

  // Step 2 must not replace the live guard definition: the production function
  // is already installed and its checksum/trigger binding are verified at runtime.
  assert.doesNotMatch(
    migration,
    /create\s+or\s+replace\s+function\s+public\.macrolinc_guard_daily_score_prediction_immutability\s*\(/i,
    'Step 2 migration must preserve, not redefine, the existing production guard',
  );

  // The isolated PostgreSQL fixture models the exact unconditional guard contract.
  const guard = runtime.match(/create\s+or\s+replace\s+function\s+public\.macrolinc_guard_daily_score_prediction_immutability\s*\([\s\S]*?\$function\$([\s\S]*?)\$function\$/i);
  assert.ok(guard, 'runtime fixture must define the pre-existing guard before applying Step 2');
  assert.match(guard[1], /if\s+tg_op\s*=\s*'DELETE'\s+then[\s\S]*?raise\s+exception\s+'Daily score ledger rows cannot be deleted'/i);
  assert.match(guard[1], /if\s+tg_op\s*=\s*'UPDATE'\s+then[\s\S]*?raise\s+exception\s+'Daily score ledger is append-only/i);
  assert.match(
    runtime,
    /create\s+trigger\s+macrolinc_daily_score_prediction_immutable\s+before\s+delete\s+or\s+update\s+on\s+public\.macrolinc_daily_score_ledger\s+for\s+each\s+row\s+execute\s+function\s+public\.macrolinc_guard_daily_score_prediction_immutability/i,
  );

  // Runtime verification checks the guard checksum and trigger state after
  // migration, then attempts UPDATE/DELETE of existing rows and UPDATE of a
  // newly published row containing Step 2 metadata.
  assert.match(runtime, /md5\(pg_get_functiondef\('public\.macrolinc_guard_daily_score_prediction_immutability\(\)'::regprocedure\)\)[\s\S]*?guard_md5/i);
  assert.match(runtime, /set\s+risk_multiplier\s*=\s*0\.5[\s\S]*?where\s+symbol\s*=\s*'GBPUSD'/i);
  assert.match(runtime, /delete\s+from\s+public\.macrolinc_daily_score_ledger\s+where\s+symbol\s*=\s*'EURUSD'/i);
  assert.ok(migration.toLowerCase().includes('enable row level security'));
});

test('priority live adapters record provider health telemetry', () => {
  const source = read('../lib/macroData.ts');
  assert.ok(source.includes('recordProviderHealth({'));
  for (const provider of ['FRED','ECB','BLS','CFTC','SHOWMYTRADES']) {
    assert.ok(source.includes(`${provider}: { domain:`));
  }
  assert.doesNotMatch(source, /^\s*CALENDAR:\s*\{/m, 'calendar health is registered under SHOWMYTRADES, not CALENDAR');
  assert.doesNotMatch(source, /getFairEconomyCatalysts|ff_calendar_nextweek\.json/, 'FairEconomy next-week is not a registered adapter');
});

test('calendar provider documentation matches the live adapter registry and priority order', () => {
  const macro = read('../lib/macroData.ts');
  const types = read('../types/macro.ts');
  const candidatesStart = macro.indexOf('const calendarCandidates = [');
  const candidatesEnd = macro.indexOf('const requiredCalendarCurrencies', candidatesStart);
  assert.ok(candidatesStart >= 0 && candidatesEnd > candidatesStart, 'calendar candidate selection must remain discoverable');
  const candidates = macro.slice(candidatesStart, candidatesEnd);
  const showMyTrades = candidates.indexOf("provider: 'SHOWMYTRADES_PUBLIC'");
  const fmp = candidates.indexOf("provider: 'FMP'");
  const finnhub = candidates.indexOf("provider: 'FINNHUB'");
  assert.ok(showMyTrades >= 0 && fmp > showMyTrades && finnhub > fmp, 'selection priority must be ShowMyTrades, FMP, then Finnhub');
  assert.doesNotMatch(candidates, /FAIRECONOMY_PUBLIC|FairEconomy/, 'FairEconomy must not be described as an active ingestion candidate');
  assert.match(macro, /SHOWMYTRADES: \\{ domain: 'showmytrades\\.com', tier: 'B', frequency: 'EVENT' \\}/);
  assert.match(types, /FAIRECONOMY_PUBLIC/, 'legacy persisted provider provenance remains backward-compatible');

  const readme = read('../README.md');
  const licensing = read('../docs/data-licensing-and-attribution.md');
  const governance = read('../docs/MACROLINC_QUANTITATIVE_GOVERNANCE.md');
  const launch = read('../docs/PRODUCTION_LAUNCH_CHECKLIST.md');
  const readiness = read('../docs/quant-engine-readiness.md');
  const shift = read('../docs/MACROLYNC_MARKET_SHIFT_GOVERNANCE.md');
  const providerHealth = read('../docs/MACROLYNC_STEP2_PROVIDER_HEALTH_AND_LEDGER.md');
  const env = read('../.env.example');
  const faq = read('../app/faq/page.tsx');
  const dashboard = read('../app/components/MacroDashboard.tsx');
  const telemetry = read('../lib/macro/providerTelemetry.ts');

  for (const [name, content] of [
    ['README', readme], ['licensing', licensing], ['governance', governance],
    ['production checklist', launch], ['readiness', readiness], ['market-shift governance', shift],
    ['provider-health documentation', providerHealth], ['environment example', env],
    ['FAQ', faq], ['dashboard', dashboard], ['provider telemetry', telemetry],
  ]) {
    assert.doesNotMatch(content, /FairEconomy is the public primary adapter|FairEconomy weekly calendar feed|FairEconomy supplies the public|weekly FairEconomy public calendar is the no-key fallback|public FairEconomy weekly feeds|FairEconomy current-week\\/next-week remains an independent no-key fallback|The FairEconomy calendar is used only/,`stale calendar provider claim remains in ${name}`);
  }
  assert.match(licensing, /Legacy FairEconomy calendar provenance \\(not an active adapter\\)/);
  assert.match(dashboard, /Active scheduled-event window · UTC/);
  assert.doesNotMatch(dashboard, /Active weekly event window · UTC/);
  assert.match(telemetry, /selected adapter's observed retrieval/);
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
  const run = (score, componentFreshness, extra = {}) => evaluate({ score, componentFreshness, providerDown: false, scoreExpired: false, ...extra });
  assert.deepEqual(run(70, ['FRESH_OFFICIAL']), { confidence: 'HIGH', riskMultiplier: 1, penalties: [] });
  assert.deepEqual(run(70, ['RETRIEVED_ONLY']), { confidence: 'LOW', riskMultiplier: 0.5, penalties: ['RETRIEVED_ONLY'] });
  assert.deepEqual(run(70, ['STALE']), { confidence: 'LOW', riskMultiplier: 0.5, penalties: ['STALE_DAILY_SOURCE'] });
  assert.deepEqual(run(70, ['STALE','RETRIEVED_ONLY']), { confidence: 'VERY_LOW', riskMultiplier: 0.25, penalties: ['STALE_AND_RETRIEVED_ONLY'] });
  assert.deepEqual(run(70, ['FRESH_OFFICIAL'], { providerDown: true }), { confidence: 'STALE', riskMultiplier: 0, penalties: ['PROVIDER_DOWN_OR_SCORE_EXPIRED'] });
  assert.deepEqual(run(20, ['FRESH_OFFICIAL']), { confidence: 'NEUTRAL', riskMultiplier: 0.25, penalties: ['ABSOLUTE_SCORE_BELOW_25'] });
  assert.equal(run(70, ['UNKNOWN']).confidence, 'LOW');
  assert.equal(run(70, ['UNKNOWN']).riskMultiplier, 0.5);
});

test('a recent successful cache retrieval is not classified down and does not imply an upstream refresh', async () => {
  const { resolveProviderLastSuccessAt } = await import('../lib/macro/providerHealthPolicy.ts');
  const now = new Date('2026-12-26T18:00:00.000Z');
  const retrievedAt = now.toISOString();
  const lastSuccessAt = resolveProviderLastSuccessAt({
    dataOrigin: 'CACHE',
    attemptedAt: retrievedAt,
    cacheHitAt: retrievedAt,
    upstreamFetchedAt: '2026-12-20T18:00:00.000Z',
    previousLastSuccessAt: null,
  });

  assert.equal(lastSuccessAt, retrievedAt);
  assert.equal(classifyProviderFreshness('EVENT', lastSuccessAt, now), 'fresh');
  assert.equal(resolveProviderLastSuccessAt({
    dataOrigin: 'CACHE',
    attemptedAt: retrievedAt,
    cacheHitAt: retrievedAt,
    previousLastSuccessAt: null,
  }), retrievedAt);
  assert.equal(resolveProviderLastSuccessAt({
    dataOrigin: 'UNKNOWN',
    attemptedAt: retrievedAt,
    previousLastSuccessAt: null,
  }), null);
});

test('provider observation extraction uses explicit native fields and does not treat calendar event dates as observations', () => {
  const source = read('../lib/macroData.ts');
  assert.ok(source.includes("FRED: ['date']"));
  assert.ok(source.includes("ECB: ['TIME_PERIOD', 'timePeriod']"));
  assert.ok(source.includes("CFTC: ['report_date_as_yyyy_mm_dd'"));
  assert.ok(source.includes("provider === 'BLS'"));
  assert.ok(source.includes('lastObservationDate: measurement.date'));
  assert.ok(source.includes('latestProviderObservationDate(value, name)'));
  assert.doesNotMatch(source, /SHOWMYTRADES: \['date'\]|FINNHUB: \['date'\]|FMP: \['date'\]/);
});
