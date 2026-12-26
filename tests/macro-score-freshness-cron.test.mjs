import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const vercelConfig = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const cronRoute = readFileSync(new URL('../app/api/cron/sync-macro/route.ts', import.meta.url), 'utf8');

test('daily macro score publication remains scheduled at 06:00 UTC', () => {
  const job = vercelConfig.crons.find((item) => item.path === '/api/cron/sync-macro');
  assert.ok(job, 'daily macro score cron must remain configured');
  assert.equal(job.schedule, '0 6 * * *');
});

test('cron response identifies the invocation source, UTC time and schedule header', () => {
  assert.match(cronRoute, /userAgent\.includes\('vercel-cron\/1\.0'\)/);
  assert.match(cronRoute, /req\.headers\.get\('x-vercel-cron-schedule'\)/);
  assert.match(cronRoute, /invoked_at_utc: invokedAtUtc/);
  assert.match(cronRoute, /cron_invocation: cronInvocation/);
  assert.match(cronRoute, /Macro telemetry cron invocation:/);
});

test('score publication outcome is logged with row counts and failure reason', () => {
  assert.match(cronRoute, /Macro score publication result:/);
  assert.match(cronRoute, /publication_status: dailyScoreLedger\.status/);
  assert.match(cronRoute, /attempted_rows: dailyScoreLedger\.attemptedRows/);
  assert.match(cronRoute, /inserted_rows: dailyScoreLedger\.insertedRows/);
  assert.match(cronRoute, /reason: dailyScoreLedger\.reason \?\? null/);
});
