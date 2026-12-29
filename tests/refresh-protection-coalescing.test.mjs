import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequestCoalescer } from '../lib/requestCoalescer.ts';
import { consumeGlobalManualRefreshSlot } from '../lib/macro/manualRefreshThrottle.ts';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function sharedThrottleStore(clock) {
  const expiries = new Map();
  return {
    async set(key, value, options) {
      const expiry = expiries.get(key) ?? 0;
      if (expiry > clock.now) return null;
      expiries.set(key, clock.now + options.ex * 1000);
      return 'OK';
    },
  };
}

test('Redis unavailable across simulated instances denies every forced refresh without upstream work', async () => {
  let upstreamFetches = 0;
  const instances = [null, null, null];
  const results = await Promise.all(instances.map(async (store) => {
    const permission = await consumeGlobalManualRefreshSlot(store);
    if (permission === 'allowed') upstreamFetches += 1;
    return permission;
  }));
  assert.deepEqual(results, ['unavailable', 'unavailable', 'unavailable']);
  assert.equal(upstreamFetches, 0);
});

test('ordinary in-flight request cannot satisfy a later forced refresh', async () => {
  const coalescer = createRequestCoalescer();
  const ordinaryGate = deferred();
  const forcedGate = deferred();
  let ordinaryFetches = 0;
  let forcedFetches = 0;

  const ordinary = coalescer.run('macro', false, () => {
    ordinaryFetches += 1;
    return ordinaryGate.promise;
  });
  await Promise.resolve();
  const forced = coalescer.run('macro', true, () => {
    forcedFetches += 1;
    return forcedGate.promise;
  });
  await Promise.resolve();

  assert.equal(ordinaryFetches, 1);
  assert.equal(forcedFetches, 1);
  ordinaryGate.resolve('ordinary-snapshot');
  forcedGate.resolve('forced-snapshot');
  assert.equal(await ordinary, 'ordinary-snapshot');
  assert.equal(await forced, 'forced-snapshot');
});

test('ordinary request arriving during a forced fetch joins it without duplicate upstream work', async () => {
  const coalescer = createRequestCoalescer();
  const gate = deferred();
  let fetches = 0;
  const forced = coalescer.run('macro', true, () => {
    fetches += 1;
    return gate.promise;
  });
  await Promise.resolve();
  const ordinary = coalescer.run('macro', false, () => {
    fetches += 1;
    return Promise.resolve('unexpected-duplicate');
  });
  assert.equal(ordinary, forced);
  assert.equal(fetches, 1);
  gate.resolve('fresh-snapshot');
  assert.equal(await ordinary, 'fresh-snapshot');
  assert.equal(await forced, 'fresh-snapshot');
});

test('two forced refreshes within the global 60-second window allow only the first', async () => {
  const clock = { now: 1_000 };
  const store = sharedThrottleStore(clock);
  assert.equal(await consumeGlobalManualRefreshSlot(store), 'allowed');
  assert.equal(await consumeGlobalManualRefreshSlot(store), 'throttled');
  clock.now += 60_001;
  assert.equal(await consumeGlobalManualRefreshSlot(store), 'allowed');
});

test('ordinary snapshot reads remain available while forced refresh protection is unavailable', async () => {
  const permission = await consumeGlobalManualRefreshSlot(null);
  assert.equal(permission, 'unavailable');
  const coalescer = createRequestCoalescer();
  const snapshot = { source: 'provider', calendarProvider: 'SHOWMYTRADES_PUBLIC' };
  const result = await coalescer.run('macro', false, async () => snapshot);
  assert.deepEqual(result, snapshot);
});

test('scheduled macro synchronization explicitly requests a forced snapshot refresh', () => {
  const cron = readFileSync(new URL('../app/api/cron/sync-macro/route.ts', import.meta.url), 'utf8');
  assert.match(cron, /snapshot = await getMacroSnapshot\(true\)/);
  const cache = readFileSync(new URL('../lib/redisCache.ts', import.meta.url), 'utf8');
  assert.match(cache, /requestCoalescer\.run\([\s\S]*?forceRefresh/);
  const route = readFileSync(new URL('../app/api/macro/snapshot/route.ts', import.meta.url), 'utf8');
  assert.match(route, /if \(forceRefresh\)[\s\S]*?consumeManualForceRefreshSlot/);
  assert.match(route, /const snapshot = await getMacroSnapshot\(forceRefresh\)/);
  assert.match(route, /forcedRefreshDeferred: true/);
});
