import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('Vercel macro jobs remain pinned to the documented UTC cadence', () => {
  const config = JSON.parse(read('../vercel.json'));
  const macro = config.crons.find((job) => job.path === '/api/cron/sync-macro');
  const events = config.schedules['macro-tier1-event-snapshots'];
  assert.deepEqual(macro, { path: '/api/cron/sync-macro', schedule: '0 6 * * *' });
  assert.deepEqual(events, {
    schedule: '*/15 * * * *',
    path: '/api/cron/sync-macro-events',
    requestMethod: 'GET',
  });
  const documentation = read('../docs/MACRO_SYNC_CADENCE.md');
  assert.match(documentation, /Daily at 06:00/);
  assert.match(documentation, /Every 15 minutes/);
});

test('both scheduled routes request forced full macro snapshots', () => {
  const daily = read('../app/api/cron/sync-macro/route.ts');
  const events = read('../app/api/cron/sync-macro-events/route.ts');
  assert.match(daily, /getMacroSnapshot\(true\)/);
  assert.match(events, /getMacroSnapshot\(true\)/);
  assert.match(daily, /persistMacroObservations/);
  assert.match(daily, /persistDailyMacroScores/);
  assert.match(daily, /persistMaturedScoreOutcomes/);
  assert.match(events, /persistTierOneEventSnapshots/);
});

test('15-minute calendar freshness threshold matches the recurring event schedule and fails closed', () => {
  const governance = read('../lib/macro/calendarGovernance.ts');
  const docs = read('../docs/MACRO_SYNC_CADENCE.md');
  assert.match(governance, /MAX_CALENDAR_AGE_MS = 15 \* 60_000/);
  assert.match(governance, /return \{[\s\S]*?calendarVerified: false,[\s\S]*?lockoutActive: true/);
  assert.match(docs, /at least 72 hours of forward coverage/);
  assert.match(docs, /does not create a designed calendar or rates refresh gap/);
});
