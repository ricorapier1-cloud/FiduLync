import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const desk = readFileSync(new URL('../app/components/DeskTerminal.tsx', import.meta.url), 'utf8');
const opportunities = readFileSync(new URL('../app/api/v1/top-pairs/route.ts', import.meta.url), 'utf8');

test('primary research watchlist is macro-only and the terminal contains no quote or intraday setup UI', () => {
  for (const symbol of ['EURUSD', 'GBPUSD', 'XAUUSD', 'USDJPY']) {
    assert.match(opportunities, new RegExp(symbol));
  }
  assert.match(desk, /Institutional monitoring and governance/);
  assert.doesNotMatch(desk, /Swissquote|Yahoo Finance|intradaySignals|zScore|hurstExponent|takeProfit/);
  assert.doesNotMatch(desk, /api\/v1\/live-quotes|api\/v1\/intraday-candles/);
});


test('primary opportunity shortlist is restricted to the configured core FX watchlist plus dedicated gold', () => {
  const route = readFileSync(new URL('../app/api/v1/top-pairs/route.ts', import.meta.url), 'utf8');
  assert.match(route, /PRIMARY_FX_WATCHLIST = \['EURUSD', 'GBPUSD', 'USDJPY'\]/);
  assert.match(route, /PRIMARY_FX_WATCHLIST\.filter/);
  assert.match(route, /symbol: 'XAUUSD'/);
  assert.match(route, /confidenceBasis: 'EVIDENCE_COMPLETENESS_NOT_WIN_PROBABILITY'/);
  assert.doesNotMatch(route, /G8_PAIRS\.filter\(\(symbol\) => symbol !== 'XAUUSD'\)/);
});
