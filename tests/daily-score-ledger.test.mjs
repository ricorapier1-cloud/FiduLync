import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('daily MacroLync score ledger records versioned evidence for every supported symbol', () => {
  const ledger = read('../lib/macro/dailyScoreLedger.ts');
  const symbols = read('../lib/macro/supportedSymbols.ts');
  assert.match(ledger, /MACROLYNC_DAILY_SCORE_MODEL_VERSION/);
  assert.match(ledger, /G8_PAIRS\.map/);
  assert.match(ledger, /buildGoldRow/);
  assert.match(ledger, /buildFxRow/);
  assert.match(symbols, /'XAUUSD'/);
  assert.match(ledger, /evidence_hash/);
  assert.match(ledger, /snapshotAsOfUtc/);
  assert.match(ledger, /coverage_pct/);
  assert.match(ledger, /snapshot_at_utc/);
});

test('daily score snapshots are idempotent and never overwrite the original daily prediction', () => {
  const ledger = read('../lib/macro/dailyScoreLedger.ts');
  const migration = read('../supabase/migrations/20261222170000_macrolinc_point_in_time_ledger_v2.sql');
  assert.match(ledger, /onConflict: 'score_date,symbol,model_version,snapshot_kind,snapshot_key,record_type'/);
  assert.match(ledger, /ignoreDuplicates: true/);
  assert.match(migration, /unique \(score_date, symbol, model_version, snapshot_kind, snapshot_key\)/);
  assert.match(migration, /macrolinc_guard_daily_score_prediction_immutability/);
  assert.match(migration, /Daily score prediction evidence is immutable/);
  assert.match(migration, /macrolinc_score_outcomes_append_only/);
  assert.match(migration, /macrolinc_reject_score_outcome_mutation/);
});

test('daily score ledger excludes reference-only data and labels outcome status honestly', () => {
  const ledger = read('../lib/macro/dailyScoreLedger.ts');
  const migration = read('../supabase/migrations/20261222143000_macrolinc_daily_score_ledger.sql');
  const outcomesMigration = read('../supabase/migrations/20261222170000_macrolinc_point_in_time_ledger_v2.sql');
  assert.match(ledger, /REFERENCE_OR_FALLBACK_DATA_IS_NOT_ELIGIBLE/);
  assert.match(ledger, /PENDING_OUTCOME/);
  assert.match(ledger, /INSUFFICIENT_EVIDENCE/);
  assert.match(migration, /outcome_source/);
  assert.match(migration, /outcome_return_pct/);
  assert.match(migration, /outcome_status/);
  assert.match(outcomesMigration, /max_favorable_excursion_pct/);
  assert.match(outcomesMigration, /max_adverse_excursion_pct/);
});

test('daily macro synchronization persists the daily score ledger and reports its status', () => {
  const cron = read('../app/api/cron/sync-macro/route.ts');
  assert.match(cron, /persistDailyMacroScores/);
  assert.match(cron, /dailyScoreLedger/);
  const schedule = read('../vercel.json');
  assert.match(schedule, /"0 6 \* \* \*"/);
});

test('daily score ledger is server-only and browser roles have no table privileges', () => {
  const ledger = read('../lib/macro/dailyScoreLedger.ts');
  const migration = read('../supabase/migrations/20261222143000_macrolinc_daily_score_ledger.sql');
  assert.match(ledger, /import 'server-only'/);
  assert.match(migration, /enable row level security/);
  assert.match(migration, /revoke all on table public\.macrolinc_daily_score_ledger from anon, authenticated/);
  assert.match(migration, /grant all on table public\.macrolinc_daily_score_ledger to service_role/);
});

test('score ledger exposes safe CSV and JSON exports with date and symbol filters', () => {
  const route = read('../app/api/macro/score-ledger/route.ts');
  const panel = read('../app/components/DailyScoreLedgerPanel.tsx');
  assert.match(route, /format === 'csv'/);
  assert.match(route, /schema_version: '3.0'/);
  assert.match(route, /csvCell/);
  assert.match(route, /from_utc/);
  assert.match(panel, /Export CSV/);
  assert.match(panel, /Export JSON/);
});

test('Phase 1 separates TEST records, sequences snapshots, and protects all prediction evidence', () => {
  const ledger = read('../lib/macro/dailyScoreLedger.ts');
  const migration = read('../supabase/migrations/20261222212303_macrolinc_phase1_truth_ledger.sql');
  const cron = read('../app/api/cron/sync-macro/route.ts');
  assert.ok(migration.includes("record_type in ('REAL', 'TEST')"));
  assert.ok(migration.includes('macrolinc_assign_score_snapshot_sequence'));
  assert.ok(migration.includes('new.source_manifest'));
  assert.ok(migration.includes('new.total_score'));
  assert.ok(ledger.includes("recordType: 'REAL' | 'TEST'"));
  assert.ok(ledger.includes('createTestCorrectionLink'));
  assert.ok(cron.includes('export async function POST(req: Request)'));
  assert.ok(cron.includes("req.headers.get('authorization')"));
  assert.ok(cron.includes("recordType: 'TEST'"));
  assert.ok(cron.includes('correction_verification'));
});

test('ECB reference prices are point-in-time prior-date reference values, never executable quotes', () => {
  const ledger = read('../lib/macro/dailyScoreLedger.ts');
  const priceGuard = read('../lib/macro/ecbReferencePrice.ts');
  assert.ok(ledger.includes('deriveEcbReferencePairPrices'));
  assert.ok(ledger.includes('isAdmissibleEcbReferencePrice(referenceDate, retrievedAtUtc, snapshotAtUtc)'));
  assert.ok(priceGuard.includes('referenceDate < snapshotDate'));
  assert.ok(priceGuard.includes('retrievedTime <= snapshotTime'));
  assert.match(ledger, /pairPriceEvidence\[symbol\]\s*=\s*\{[\s\S]*?priceKind:\s*'REFERENCE_DAILY'[\s\S]*?executionEligibility:\s*'NOT_EXECUTABLE'/);
  assert.match(ledger, /priceEvidence:\s*priceEvidence\s*\?\?/);
  assert.ok(ledger.includes('FRANKFURTER_ECB_REFERENCE'));
});

test('score velocity and exports exclude TEST records by default', () => {
  const context = read('../app/api/v1/macro-context/route.ts');
  const exportRoute = read('../app/api/macro/score-ledger/route.ts');
  assert.ok(context.includes("eq('record_type', 'REAL')"));
  assert.ok(context.includes("eq('model_version', 'MACROLYNC_DAILY_SCORE_V1')"));
  assert.ok(context.includes('ACCELERATING'));
  assert.ok(exportRoute.includes("const recordType = params.get('record_type')?.toUpperCase() ?? 'REAL';"));
  assert.ok(exportRoute.includes('record_type: recordType'));
  assert.ok(exportRoute.includes("schema_version: '3.0'"));
});

test('macro observation provenance is explicit when official release or vintage timestamps are absent', () => {
  const persistence = read('../lib/macro/observationPersistence.ts');
  const migration = read('../supabase/migrations/20261222212303_macrolinc_phase1_truth_ledger.sql');
  assert.ok(persistence.includes("provenance_status: 'RETRIEVED_ONLY'"));
  assert.ok(migration.includes("provenance_status in ('VERIFIED', 'RETRIEVED_ONLY', 'VINTAGE_UNKNOWN')"));
  assert.ok(migration.includes('Official provider release timestamp'));
  assert.ok(migration.includes('Provider vintage timestamp'));
});

test('score ledger stores a separate component breakdown and auditable independent price source', () => {
  const ledger = read('../lib/macro/dailyScoreLedger.ts');
  const exportRoute = read('../app/api/macro/score-ledger/route.ts');
  const migration = read('../supabase/migrations/20261222212803_macrolinc_phase1_snapshot_manifest.sql');
  assert.ok(ledger.includes('component_breakdown: factors'));
  assert.ok(ledger.includes('price_source: identity.pairPrice !== null'));
  for (const field of ['component_breakdown', 'price_source', 'price_reference_date', 'price_retrieved_at_utc']) {
    assert.ok(exportRoute.includes(`'${field}'`), `CSV export is missing ${field}`);
  }
  assert.ok(migration.includes('macrolinc_score_price_provenance_check'));
});

test('source manifest captures score inputs and labels unreleased vintage data honestly', () => {
  const ledger = read('../lib/macro/dailyScoreLedger.ts');
  assert.ok(ledger.includes('function buildSourceManifest'));
  assert.ok(ledger.includes('officialReleaseTimestamp: null'));
  assert.ok(ledger.includes('vintageTimestamp: null'));
  assert.ok(ledger.includes("provenanceStatus: 'RETRIEVED_ONLY'"));
  assert.ok(ledger.includes('crossAsset: snapshot.crossAsset ?? null'));
});

test('Phase 1 computes only matured independent 1, 3, 5 and 20 trading-day close outcomes', () => {
  const outcomes = read('../lib/macro/scoreOutcomes.ts');
  const cron = read('../app/api/cron/sync-macro/route.ts');
  assert.ok(outcomes.includes('SCORE_OUTCOME_HORIZONS = [1, 3, 5, 20] as const'));
  assert.ok(outcomes.includes(".eq('record_type', 'REAL')"));
  assert.ok(outcomes.includes("max_favorable_excursion_pct: null"));
  assert.ok(outcomes.includes("max_adverse_excursion_pct: null"));
  assert.ok(outcomes.includes("completeness: 'PARTIAL'"));
  assert.ok(outcomes.includes('FRANKFURTER_ECB_REFERENCE'));
  assert.ok(cron.includes('persistMaturedScoreOutcomes'));
  assert.ok(cron.includes('scoreOutcomes'));
});

test('score ledger rejects every update and delete, including legacy outcome-field mutation', () => {
  const migration = read('../supabase/migrations/20261222213142_macrolinc_strict_ledger_append_only.sql');
  assert.ok(migration.includes("if tg_op = 'UPDATE' then"));
  assert.ok(migration.includes("if tg_op = 'DELETE' then"));
  assert.ok(migration.includes('Daily score ledger is append-only'));
});

test('legacy production daily writer remains compatible while TEST snapshots use a distinct identity', () => {
  const ledger = read('../lib/macro/dailyScoreLedger.ts');
  const migration = read('../supabase/migrations/20261222213327_macrolinc_legacy_writer_compatibility.sql');
  assert.ok(ledger.includes("(recordType === 'TEST' ? 'TEST-DAILY' : 'DAILY')"));
  assert.ok(migration.includes('macrolinc_daily_score_ledger_legacy_identity_unique'));
  assert.ok(migration.includes("(record_type = 'REAL' and snapshot_key = 'DAILY')"));
  assert.ok(migration.includes("(record_type = 'TEST' and snapshot_key = 'TEST-DAILY')"));
});


test('Tier-1 event snapshots use the authenticated 15-minute schedule and remain separate from daily rows', () => {
  const ledger = read('../lib/macro/dailyScoreLedger.ts');
  const route = read('../app/api/cron/sync-macro-events/route.ts');
  const schedule = read('../vercel.json');
  assert.match(ledger, /persistTierOneEventSnapshots/);
  assert.match(ledger, /eventEvidence/);
  assert.match(route, /isForwardCalendarVerified/);
  assert.match(route, /CRON_SECRET/);
  assert.ok(schedule.includes('"crons": ['));
  assert.ok(schedule.includes('"path": "/api/cron/sync-macro"'));
  assert.ok(schedule.includes('"schedules": {'));
  assert.ok(schedule.includes('"schedule": "*/15 * * * *"'));
  assert.ok(schedule.includes('"schedule": "0 6 * * *"'));
});

test('daily score history panel displays only real DAILY snapshots', () => {
  const panel = read('../app/components/DailyScoreLedgerPanel.tsx');
  assert.match(panel, /kind=DAILY&record_type=REAL/);
});


test('CSV export includes the complete point-in-time evidence and correction audit fields', () => {
  const route = read('../app/api/macro/score-ledger/route.ts');
  for (const field of [
    'total_score', 'component_breakdown', 'source_manifest', 'pair_price',
    'price_source', 'price_reference_date', 'price_retrieved_at_utc',
    'event_id', 'event_released_at_utc', 'supersedes_id', 'correction_reason',
    'record_type', 'snapshot_sequence', 'created_at',
  ]) assert.ok(route.includes(`'${field}'`), `CSV export is missing ${field}`);
});


test('normalized observations retain the snapshot capture timestamp and never refresh duplicate evidence hashes', () => {
  const persistence = read('../lib/macro/observationPersistence.ts');
  assert.ok(persistence.includes('Date.parse(snapshot.asOf)'));
  assert.ok(persistence.includes('new Date(snapshotRetrievedAt).toISOString()'));
  assert.ok(persistence.includes("onConflict: 'source_hash', ignoreDuplicates: true"));
  assert.ok(!persistence.includes('const retrievedAt = new Date().toISOString()'));
});

test('economic calendar uses the free ShowMyTrades feed and excludes the broken FairEconomy next-week request', () => {
  const macro = read('../lib/macroData.ts');
  assert.ok(macro.includes("new URL('https://showmytrades.com/api/public/calendar/v1')"));
  assert.ok(macro.includes("measureProvider(providerLatencyMs, 'SHOWMYTRADES', getShowMyTradesCatalysts())"));
  assert.ok(macro.includes("typeof payload.server_time_iso !== 'string'"));
  assert.ok(macro.includes("generatedAt > serverTime + 30_000"));
  assert.ok(macro.includes("coverageEnd < now + 72 * 60 * 60_000"));
  assert.ok(!macro.includes('ff_calendar_nextweek.json'));
  assert.ok(!macro.includes('getFairEconomyCatalysts'));
});


test('new score publications retain required advisory metadata and never write a legacy row without it', () => {
  const ledger = read('../lib/macro/dailyScoreLedger.ts');
  for (const field of ['risk_multiplier', 'lockout_until_utc', 'falsification', 'freshness_summary', 'confidence_penalties']) {
    assert.ok(ledger.includes(field), `score publisher is missing ${field}`);
  }
  assert.ok(ledger.includes('pairEventRisk.lockoutUntilUtc'));
  assert.ok(ledger.includes('pairEventRisk.lockoutActive ? 0 : policy.riskMultiplier'));
  assert.ok(!ledger.includes('metadataOmitted'));
  assert.ok(!ledger.includes('legacyRows'));
  assert.ok(!ledger.includes('STEP2_LEDGER_COLUMNS_NOT_MIGRATED_LEGACY_FIELDS_ONLY'));
});

test('score prices require explicit non-executable REFERENCE_DAILY ECB provenance; XAUUSD may remain null', () => {
  const ledger = read('../lib/macro/dailyScoreLedger.ts');
  assert.ok(ledger.includes("priceKind: 'REFERENCE_DAILY'"));
  assert.ok(ledger.includes("executionEligibility: 'NOT_EXECUTABLE'"));
  assert.ok(ledger.includes("priceEvidence.source === 'FRANKFURTER_ECB_REFERENCE'"));
  assert.ok(ledger.includes("symbol === 'XAUUSD'"));
  assert.ok(ledger.includes("identity.pairPrice !== null && typeof identity.priceEvidence?.referenceDate"));
});
