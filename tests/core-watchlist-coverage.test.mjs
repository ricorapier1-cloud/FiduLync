import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const desk = readFileSync(new URL('../app/components/DeskTerminal.tsx', import.meta.url), 'utf8');
const signals = readFileSync(new URL('../app/api/v1/intraday-signals/route.ts', import.meta.url), 'utf8');
const quotes = readFileSync(new URL('../app/api/v1/live-quotes/route.ts', import.meta.url), 'utf8');

test('primary user watchlist has EURUSD, GBPUSD, XAUUSD and USDJPY across quotes and intraday signals', () => {
  for (const symbol of ['EURUSD', 'GBPUSD', 'XAUUSD', 'USDJPY']) {
    assert.match(desk, new RegExp(symbol));
    assert.match(signals, new RegExp(symbol));
    assert.match(quotes, new RegExp(symbol));
  }
  assert.match(desk, /const symbols: string\[\] = \['EURUSD', 'GBPUSD', 'XAUUSD', 'USDJPY'\]/);
  assert.match(desk, /const activeSatelliteSymbol = satelliteSymbol;/);
  assert.match(signals, /const symbols = \['EURUSD', 'GBPUSD', 'XAUUSD', 'USDJPY'/);
});


test('primary opportunity shortlist is restricted to the configured core FX watchlist plus dedicated gold', () => {
  const route = readFileSync(new URL('../app/api/v1/top-pairs/route.ts', import.meta.url), 'utf8');
  assert.match(route, /PRIMARY_FX_WATCHLIST = \['EURUSD', 'GBPUSD', 'USDJPY'\]/);
  assert.match(route, /PRIMARY_FX_WATCHLIST\.filter/);
  assert.match(route, /symbol: 'XAUUSD'/);
  assert.match(route, /confidenceBasis: 'EVIDENCE_COMPLETENESS_NOT_WIN_PROBABILITY'/);
  assert.doesNotMatch(route, /G8_PAIRS\.filter\(\(symbol\) => symbol !== 'XAUUSD'\)/);
});
