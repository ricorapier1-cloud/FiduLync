import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

test('strategy validation workbench is active and processes imported outcomes locally', () => {
  const page = readFileSync(new URL('../app/research/validation/page.tsx', import.meta.url), 'utf8');
  const component = readFileSync(new URL('../app/components/ValidationWorkbench.tsx', import.meta.url), 'utf8');
  assert.match(page, /ValidationWorkbench/);
  assert.equal(existsSync(new URL('../app/components/ValidationWorkbench.tsx', import.meta.url)), true);
  assert.match(component, /calculateTradeMetrics/);
  assert.match(component, /monteCarloBlockBootstrap/);
  assert.match(component, /evaluateWalkForward/);
  assert.match(component, /not uploaded or saved/);
  assert.doesNotMatch(component, /requireOwner|OrderSend|fetch\(/);
  assert.equal(existsSync(new URL('../components/ManualRiskPlanner.tsx', import.meta.url)), false);
});

test('cross-asset research contains source-backed macro observations, not execution controls', () => {
  const crossAsset = readFileSync(new URL('../app/analytics/page.tsx', import.meta.url), 'utf8');
  assert.match(crossAsset, /Cross-asset observations/);
  assert.match(crossAsset, /snapshot\.cot/);
  assert.doesNotMatch(crossAsset, /calculateTradeMetrics|PositionClose|OrderSend|stop.loss|lot size/i);
  assert.doesNotMatch(crossAsset, /Economic catalysts/);
});
