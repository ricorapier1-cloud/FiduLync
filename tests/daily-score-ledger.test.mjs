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
  assert.match(route, /schema_version: '2.0'/);
  assert.match(route, /csvCell/);
  assert.match(route, /from_utc/);
  assert.match(panel, /Export CSV/);
  assert.match(panel, /Export JSON/);
});

test('Phase 1 separates TEST records, sequences snapshots, and protects all prediction evidence', () => {
  const ledger = read('../lib/macro/dailyScoreLedger.ts');
  const migration = read('../supabase/migrations/20261222210000_macrolinc_phase1_truth_ledger.sql');
  const cron = read('../app/api/cron/sync-macro/route.ts');
  assert.match(migration, /record_type in \\('REAL', 'TEST'\\)/);
  assert.match(migration, /macrolinc_assign_score_snapshot_sequence/);
  assert.match(migration, /new\\.source_manifest/);
  assert.match(migration, /new\\.total_score/);
  assert.match(ledger, /recordType: 'REAL' \\| 'TEST'/);
  assert.match(ledger, /createTestCorrectionLink/);
  assert.match(cron, /export async function POST/);
  assert.match(cron, /recordType: 'TEST'/);
  assert.match(cron, /correction_verification/);
});

test('ECB reference prices are point-in-time prior-date reference values, never executable quotes', () => {
  const ledger = read('../lib/macro/dailyScoreLedger.ts');
  assert.match(ledger, /deriveEcbReferencePairPrices/);
  assert.match(ledger, /referenceDate < snapshotDate/);
  assert.match(ledger, /retrievedTime <= snapshotTime/);
  assert.match(ledger, /DAILY_REFERENCE_NOT_EXECUTABLE/);
  assert.match(ledger, /FRANKFURTER_ECB_REFERENCE/);
});

test('score velocity and exports exclude TEST records by default', () => {
  const context = read('../app/api/v1/macro-context/route.ts');
  const exportRoute = read('../app/api/macro/score-ledger/route.ts');
  assert.match(context, /eq\\('record_type', 'REAL'\\)/);
  assert.match(context, /eq\\('model_version', 'MACROLYNC_DAILY_SCORE_V1'\\)/);
  assert.match(context, /ACCELERATING/);
  assert.match(exportRoute, /recordType = params\\.get\\('record_type'\\)\\?\\.toUpperCase\\(\\) \\?\\? 'REAL'/);
  assert.match(exportRoute, /record_type: recordType/);
  assert.match(exportRoute, /schema_version: '3.0'/);
});

test('macro observation provenance is explicit when official release or vintage timestamps are absent', () => {
  const persistence = read('../lib/macro/observationPersistence.ts');
  const migration = read('../supabase/migrations/20261222210000_macrolinc_phase1_truth_ledger.sql');
  assert.match(persistence, /provenance_status: 'RETRIEVED_ONLY'/);
  assert.match(migration, /provenance_status in \\('VERIFIED', 'RETRIEVED_ONLY', 'VINTAGE_UNKNOWN'\\)/);
  assert.match(migration, /Official provider release timestamp/);
  assert.match(migration, /Provider vintage timestamp/);
});
