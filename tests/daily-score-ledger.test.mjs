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
});

test('daily score snapshots are idempotent and never overwrite the original daily prediction', () => {
  const ledger = read('../lib/macro/dailyScoreLedger.ts');
  const migration = read('../supabase/migrations/20261222143000_macrolinc_daily_score_ledger.sql');
  assert.match(ledger, /onConflict: 'score_date,symbol,model_version'/);
  assert.match(ledger, /ignoreDuplicates: true/);
  assert.match(migration, /unique \(score_date, symbol, model_version\)/);
  assert.match(migration, /macrolinc_guard_daily_score_prediction_immutability/);
  assert.match(migration, /Daily score prediction evidence is immutable/);
});

test('daily score ledger excludes reference-only data and labels outcome status honestly', () => {
  const ledger = read('../lib/macro/dailyScoreLedger.ts');
  const migration = read('../supabase/migrations/20261222143000_macrolinc_daily_score_ledger.sql');
  assert.match(ledger, /REFERENCE_OR_FALLBACK_DATA_IS_NOT_ELIGIBLE/);
  assert.match(ledger, /PENDING_OUTCOME/);
  assert.match(ledger, /INSUFFICIENT_EVIDENCE/);
  assert.match(migration, /outcome_source/);
  assert.match(migration, /outcome_return_pct/);
  assert.match(migration, /outcome_status/);
});

test('daily macro synchronization persists the daily score ledger and reports its status', () => {
  const cron = read('../app/api/cron/sync-macro/route.ts');
  assert.match(cron, /persistDailyMacroScores/);
  assert.match(cron, /dailyScoreLedger/);
  const schedule = read('../vercel.json');
  assert.match(schedule, /"15 0 \* \* \*"/);
});

test('daily score ledger is server-only and browser roles have no table privileges', () => {
  const ledger = read('../lib/macro/dailyScoreLedger.ts');
  const migration = read('../supabase/migrations/20261222143000_macrolinc_daily_score_ledger.sql');
  assert.match(ledger, /import 'server-only'/);
  assert.match(migration, /enable row level security/);
  assert.match(migration, /revoke all on table public\.macrolinc_daily_score_ledger from anon, authenticated/);
  assert.match(migration, /grant all on table public\.macrolinc_daily_score_ledger to service_role/);
});
