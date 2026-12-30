import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('all macro schedulers remain pinned to the documented UTC cadence', () => {
  const config = JSON.parse(read('../vercel.json'));
  const macro = config.crons.find((job) => job.path === '/api/cron/sync-macro');
  const events = config.schedules['macro-tier1-event-snapshots'];
  assert.deepEqual(macro, { path: '/api/cron/sync-macro', schedule: '0 6 * * *' });
  assert.deepEqual(events, {
    schedule: '*/15 * * * *',
    path: '/api/cron/sync-macro-events',
    requestMethod: 'GET',
  });

  const workflow = read('../.github/workflows/hourly-macro-sync.yml');
  assert.match(workflow, /cron:\s*'0 \* \* \* \*'/);
  assert.match(workflow, /https:\/\/fidulync\.vercel\.app\/api\/cron\/sync-macro/);
  const documentation = read('../docs/MACRO_SYNC_CADENCE.md');
  assert.match(documentation, /Daily at 06:00/);
  assert.match(documentation, /Every 15 minutes/);
  assert.match(documentation, /Hourly at minute 0/);
  assert.match(documentation, /hourly GitHub workflow/);
});

test('all scheduled triggers reach the forced full-snapshot refresh path', () => {
  const daily = read('../app/api/cron/sync-macro/route.ts');
  const events = read('../app/api/cron/sync-macro-events/route.ts');
  const engine = read('../lib/macroEngine.ts');
  const macroData = read('../lib/macroData.ts');
  const workflow = read('../.github/workflows/hourly-macro-sync.yml');
  assert.match(daily, /getMacroSnapshot\(true\)/);
  assert.match(events, /getMacroSnapshot\(true\)/);
  assert.match(workflow, /\/api\/cron\/sync-macro/);
  assert.match(engine, /getCachedData\(cacheKey,[\s\S]*?900, forceRefresh\)/);
  assert.match(engine, /loadMacroSnapshot/);
  assert.match(macroData, /export async function loadMacroSnapshot/);
  assert.match(macroData, /getLiveProviderSnapshot\(baseline\)/);
  assert.match(daily, /persistMacroObservations/);
  assert.match(daily, /persistDailyMacroScores/);
  assert.match(daily, /persistMaturedScoreOutcomes/);
  assert.match(events, /persistTierOneEventSnapshots/);
});

test('15-minute calendar freshness threshold matches recurring event schedule and fails closed', () => {
  const governance = read('../lib/macro/calendarGovernance.ts');
  const docs = read('../docs/MACRO_SYNC_CADENCE.md');
  assert.match(governance, /MAX_CALENDAR_AGE_MS = 15 \* 60_000/);
  assert.match(governance, /return \{[\s\S]*?calendarVerified: false,[\s\S]*?lockoutActive: true/);
  assert.match(docs, /at least 72 hours of forward coverage/);
  assert.match(docs, /does not create a rates\/calendar refresh gap/);
});
