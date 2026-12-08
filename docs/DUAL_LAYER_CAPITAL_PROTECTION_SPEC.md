# Dual-Layer Capital Protection Specification

Status: **DESIGN SPECIFICATION — NOT YET AN EXECUTABLE EA OR LIVE-TRADING APPROVAL**

## 1. Objective and non-negotiable boundary

This specification defines two independent exit protections for any compatible MQL5 Expert Advisor:

1. **Virtual intelligent exit (primary trade-management layer):** the EA monitors each position and closes or reduces it when its risk budget, trade thesis, market-state assumptions, or execution conditions are invalidated.
2. **Broker-side emergency stop (independent last-resort layer):** a server-held protective stop is attached to every position immediately after entry, or the entry is rejected/flattened if the broker does not confirm protection.

The system may avoid using a conventional fixed stop as its primary trade-management method. It must never interpret that as permission to hold unlimited losses. A broker-side stop is mandatory as an operational backstop. Neither layer guarantees the exact loss during gaps, slippage, market closure, rejected modifications, or broker/venue failure.

This module is EA-neutral. MacroLync remains read-only and returns governance decisions/risk ceilings; only the EA manages orders and positions.

## 2. Default development policy

These are conservative initial **demo-validation settings**, not claims of optimality or guaranteed safety:

| Control | Initial policy |
|---|---:|
| Per-position planned loss budget | 0.25% of current equity |
| Aggregate open-position planned loss budget | 0.50% of current equity |
| MacroLync risk ceiling | Always apply the lowest verified ceiling |
| Daily closed trades | Maximum 2 |
| Daily losing trades | Maximum 2 |
| Daily circuit breaker | 1.00% equity loss from broker-day start; lock new entries |
| Account high-water drawdown | 4.00% hard lock pending manual review |
| Margin usage | Maximum 25% of equity |
| Consecutive losses | Maximum 2, then lock new entries |
| Averaging down / martingale / grid | Prohibited |
| Automatic risk increase after profit | Prohibited |
| Automatic re-enable after hard lock | Prohibited |

The existing EA's 15% drawdown setting must not override this stricter initial 4% validation lock. A future change requires documented evidence, explicit review, and new tests.

## 3. Layer A — virtual intelligent exit

Evaluate open positions on every tick and on a timer. The timer must continue managing positions when ticks are sparse. All calculations use fresh broker quotes and verified symbol properties.

For each position, retain and validate:
- Position ticket, symbol, direction, volume, entry price and open time.
- Initial risk budget and initial broker-side emergency-stop price.
- Current stop price and the last successful modification result.
- Strategy/thesis identifier and the exact invalidation conditions supplied by that strategy.
- Current executable bid/ask, spread, tick size/value, contract size and trading state.
- Current floating P/L including commission/swap/fees when available; missing cost fields must not be represented as zero.

The virtual layer may:
- Close the position when thesis invalidation is confirmed.
- Reduce volume when the remaining risk budget or portfolio exposure requires it.
- Tighten the emergency stop when the strategy's approved trailing logic supports it.
- Exit before a scheduled high-risk event or abnormal spread/liquidity condition, where the strategy policy requires it.

The virtual layer must not:
- Widen the emergency stop.
- Increase volume to recover a loss.
- Treat missing/stale macro context as permission to open a new position.
- Infer a thesis is healthy merely because price has reverted temporarily.
- Repeatedly send unverified close/modify requests without reconciling broker state.

If critical quote, symbol, position, or execution evidence is unavailable, block new entries and attempt the safest broker-supported risk reduction. Do not assume a close succeeded: confirm the resulting position state from the trade server.

## 4. Layer B — broker-side emergency stop

Before entry, calculate a stop distance from the position's permitted monetary risk budget, not from an arbitrary fixed pip count.

Required sizing inputs:
- Current account equity and account currency.
- Symbol tick size and tick value in the account currency, verified by the terminal.
- Contract/volume constraints and volume step.
- Current executable bid/ask and a conservative spread/slippage allowance.
- Commission and expected financing costs where available.
- Broker stop level, freeze level, execution mode and trade permissions.

The EA must round volume **down** to the broker's permitted step. If the smallest permitted volume still exceeds the monetary risk budget, reject the trade.

The emergency stop must be placed with the opening order where the broker/execution mode permits. Otherwise, immediately attach it and verify server acknowledgement. If protection cannot be confirmed within the configured short retry window, attempt to close the unprotected position, verify closure, and lock new entries. Never silently leave an unprotected position open.

Stop placement rules:
- Respect tick size, digits, stop level and freeze level.
- Use the correct side of the market: below executable entry for a buy and above executable entry for a sell.
- Include a conservative execution-cost allowance in risk sizing.
- Never move the stop farther from the market.
- If the broker rejects a stop modification, preserve the last confirmed server-side stop, record the rejection, and escalate the position to the virtual risk manager.
- A stop that is accepted by the terminal but not confirmed by the trade server is not considered installed.

A stop order is not a guaranteed fill price. Gaps and abnormal liquidity can produce losses larger than the planned risk budget.

## 5. Entry permission and fail-closed gates

A new position is permitted only if **all** of the following are true:
1. MacroLync returns a fresh, authenticated, valid APPROVE decision or a valid REDUCE decision that the EA can satisfy.
2. The EA's independent strategy validation permits the setup.
3. Quote, spread, tick-value, contract-size and volume-step inputs are valid.
4. The calculated volume is positive and does not exceed the per-trade or aggregate risk budget.
5. A valid emergency stop can be attached and its placement verified.
6. The daily and account-level circuit breakers are clear.
7. Currency concentration and correlated exposure remain within limits.
8. The broker is open and trading permissions are confirmed.

Any unknown, stale, contradictory, or unavailable required input means **ABSTAIN / NO NEW TRADE**.

MacroLync's APPROVE is not an order instruction and never overrides EA-side protections.

## 6. Portfolio and account protection

Risk must be aggregated across positions by underlying currency exposure, not merely by the number of open tickets. EURUSD and USDJPY, for example, can create overlapping USD exposure.

The account guardian must:
- Reconcile open positions and pending orders against broker state.
- Calculate total planned loss to all confirmed emergency stops.
- Calculate signed base/quote currency exposures.
- Enforce the aggregate planned-risk ceiling.
- Track daily equity relative to the broker-day opening equity.
- Track account equity high-water mark and drawdown.
- Enforce daily trade/loss limits, margin ceiling and session/event lockouts.
- Lock new entries after a hard breach and require a deliberate manual reset after reconciliation.

A hedge is not automatically a reduction in risk. Netting, hedging-account behaviour, margin rules and correlated gap risk must be accounted for.

## 7. Failure-state policy

| Failure | Required response |
|---|---|
| MacroLync unavailable/stale | No new entries; continue managing existing positions locally |
| MT5 native calendar unavailable | No new entries where calendar verification is required |
| Quote or symbol properties invalid | No new entries; escalate existing position |
| Emergency stop not confirmed | Attempt verified close; lock new entries |
| Virtual close request rejected | Reconcile broker state, retry only under bounded policy, alert |
| Terminal/VPS/network outage | Broker-side emergency stop remains the independent backstop |
| Broker stop rejected or removed | Alert, attempt restoration; if not confirmed, attempt close |
| Risk telemetry incomplete | No new entries; do not report risk as verified |
| Daily/account circuit breaker breached | Lock new entries; manual review required |

No client-side EA can guarantee active virtual management while the terminal is disconnected. This is the central reason the broker-side emergency stop is mandatory.

## 8. Audit record

For every entry, reduction, stop modification, close attempt and circuit-breaker event, record:
- UTC timestamp and broker server timestamp.
- Account/server identifier (never credentials).
- Symbol, ticket, direction, volume and strategy version.
- MacroLync verdict, reason code, context timestamp and risk ceiling.
- Planned monetary risk, emergency-stop price and verified broker response.
- Virtual-exit trigger, observed quote/spread and close/modify result.
- Commission, swap, fees and realized P/L only when verified.
- Final broker position state and any discrepancy.

Never substitute missing costs with zero or infer successful execution from a local function return.

## 9. Required validation before live use

1. Compile the include and each consuming EA in MetaEditor under strict mode.
2. Unit-test pip/tick conversion, account-currency tick value, volume rounding, stop-level/freeze-level handling, buy/sell stop direction and risk-budget calculations across 3/5-digit FX symbols and JPY pairs.
3. Strategy Tester tests with real ticks where available, variable spread, commission, swap, slippage and gaps.
4. Fault injection: rejected stops, rejected closes, partial fills, disconnections, stale macro context, missing quotes, invalid tick values and terminal restarts.
5. Verify every entry has a confirmed server-side emergency stop.
6. Demo forward test with the user's IC Markets demo account and preserve the full audit trail.
7. Independent review of drawdown, tail loss, expectancy, profit factor, recovery time and risk-adjusted performance.
8. No live deployment until compilation, tests, demo execution and manual review all pass.

A passing software test does not prove profitability. A profitable backtest does not prove future profitability. This specification does not certify an EA as safe or production-ready.

## 10. Integration boundary and current implementation status

The repository currently contains the EA-neutral MacroLync read-only adapter and macro bridge. The user's named Integrated Quant_Core V1.00_MacroLync.mq5 source has not been located in this repository. Therefore this document establishes the mandatory contract and design but does not claim that the dual-layer logic has been wired into that EA, compiled, backtested or forward-tested.

When the actual EA source is added, implement the two layers as an independent reusable MQL5 include and integrate it into the EA's entry, OnTick, OnTimer, trade-transaction and restart-reconciliation paths. Keep MacroLync separate from broker order execution.
