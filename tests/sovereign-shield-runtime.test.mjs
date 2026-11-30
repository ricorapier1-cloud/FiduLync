import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateMarketRiskShield, evaluateSovereignShield } from '../lib/quant/sovereignShield.ts';

test('VIX at or above 28 is a full black-swan lockout', () => {
  const result = evaluateMarketRiskShield({ vix: 28.29 });
  assert.equal(result.status, 'BLACK_SWAN_LOCKOUT');
  assert.equal(result.maxAllowedRiskPct, 0);
  assert.equal(result.marketConditionsClear, false);
});

test('VIX below 20 is normal, 20 to below 28 is half-risk, and 28 is a full lockout', () => {
  const normal = evaluateMarketRiskShield({ vix: 19.99 });
  const halfRisk = evaluateMarketRiskShield({ vix: 24.99 });
  const blackSwan = evaluateMarketRiskShield({ vix: 28 });
  assert.equal(normal.status, 'NORMAL');
  assert.equal(normal.maxAllowedRiskPct, 1);
  assert.equal(halfRisk.status, 'ELEVATED_VOLATILITY_HALF_RISK');
  assert.equal(halfRisk.maxAllowedRiskPct, 0.5);
  assert.equal(blackSwan.status, 'BLACK_SWAN_LOCKOUT');
  assert.equal(blackSwan.maxAllowedRiskPct, 0);
  assert.equal(blackSwan.marketConditionsClear, false);
});

test('acute 24-hour range expansion blocks the market shield', () => {
  const result = evaluateMarketRiskShield({ vix: 20, intradayRangeAtrMultiple: 2.51 });
  assert.equal(result.status, 'BLACK_SWAN_LOCKOUT');
  assert.equal(result.marketConditionsClear, false);
});

test('spread blowout and event windows independently block market conditions', () => {
  const spread = evaluateMarketRiskShield({ vix: 20, spreadMultipleOfSessionBaseline: 2.01 });
  const event = evaluateMarketRiskShield({ vix: 20, eventMinutesAway: 29 });
  const tierOne = evaluateMarketRiskShield({ vix: 20, eventMinutesAway: 44, eventLockoutWindowMinutes: 45 });
  const outsideTierOne = evaluateMarketRiskShield({ vix: 20, eventMinutesAway: 46, eventLockoutWindowMinutes: 45 });
  assert.equal(spread.marketConditionsClear, false);
  assert.equal(event.marketConditionsClear, false);
  assert.equal(tierOne.marketConditionsClear, false);
  assert.equal(outsideTierOne.marketConditionsClear, true);
});

test('crowded COT positioning reduces the market ceiling without converting a warning into a hard lockout', () => {
  const result = evaluateMarketRiskShield({
    vix: 20,
    cotPercentiles: [{ symbol: 'EUR', percentile: 95 }],
  });
  assert.equal(result.marketConditionsClear, true);
  assert.equal(result.maxAllowedRiskPct, 0.5);
  assert.ok(result.blockReasons.includes('CROWDED_UNWIND_RISK'));
});

test('missing VIX evidence fails closed', () => {
  const result = evaluateMarketRiskShield({ vix: null });
  assert.equal(result.status, 'DATA_UNAVAILABLE');
  assert.equal(result.maxAllowedRiskPct, 0);
  assert.equal(result.marketConditionsClear, false);
});

test('account governance remains fail-closed while market-only ceiling remains separately observable', () => {
  const result = evaluateSovereignShield({
    vix: 20.5,
    governance: {
      tradesToday: null,
      lossesToday: null,
      rollingSevenDayDrawdownPct: null,
      ledgerVerified: false,
    },
  });
  assert.equal(result.status, 'ELEVATED_VOLATILITY_HALF_RISK');
  assert.equal(result.marketConditionsClear, true);
  assert.equal(result.allowedToTrade, false);
  assert.equal(result.maxAllowedRiskPct, 0);
  assert.ok(result.blockReasons.includes('TRADE_GOVERNANCE_LEDGER_UNVERIFIED'));
});

test('verified account governance has no trade-count quota but enforces loss and drawdown limits', () => {
  const allowed = evaluateSovereignShield({
    vix: 20.5,
    governance: { tradesToday: 0, lossesToday: 0, rollingSevenDayDrawdownPct: 0, ledgerVerified: true },
  });
  const noTradeQuota = evaluateSovereignShield({
    vix: 19.99,
    governance: { tradesToday: 25, lossesToday: 0, rollingSevenDayDrawdownPct: 0, ledgerVerified: true },
  });
  const dailyLossLimit = evaluateSovereignShield({
    vix: 20,
    governance: { tradesToday: 25, lossesToday: 2, rollingSevenDayDrawdownPct: 0, ledgerVerified: true },
  });
  const drawdownLimit = evaluateSovereignShield({
    vix: 20,
    governance: { tradesToday: 25, lossesToday: 0, rollingSevenDayDrawdownPct: -4, ledgerVerified: true },
  });
  assert.equal(allowed.allowedToTrade, true);
  assert.equal(allowed.maxAllowedRiskPct, 0.5);
  assert.equal(noTradeQuota.allowedToTrade, true);
  assert.equal(noTradeQuota.maxAllowedRiskPct, 1);
  assert.equal(dailyLossLimit.allowedToTrade, false);
  assert.equal(dailyLossLimit.maxAllowedRiskPct, 0);
  assert.equal(drawdownLimit.allowedToTrade, false);
  assert.equal(drawdownLimit.maxAllowedRiskPct, 0);
});
