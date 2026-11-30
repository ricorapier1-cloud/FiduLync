import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('strategy validation workbench uses imported closed outcomes and local-only calculations', () => {
  const page = readFileSync(new URL('../app/research/validation/page.tsx', import.meta.url), 'utf8');
  const component = readFileSync(new URL('../app/components/ValidationWorkbench.tsx', import.meta.url), 'utf8');
  const engine = readFileSync(new URL('../lib/validationEngine.ts', import.meta.url), 'utf8');
  assert.match(page, /ValidationWorkbench/);
  assert.match(component, /calculateTradeMetrics/);
  assert.match(component, /monteCarloBlockBootstrap/);
  assert.match(component, /evaluateWalkForward/);
  assert.match(component, /not uploaded or saved/);
  assert.doesNotMatch(component, /"netR": 1\.2|"netR": -1\.0/);
  assert.doesNotMatch(component, /fetch\(|OrderSend|requireOwner/);
  assert.match(engine, /tradesChronologicalWithin/);
  assert.match(engine, /OOS_SAMPLE_BELOW_300_TRADES/);
});
