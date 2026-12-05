# EA-Neutral MacroLync Integration Contract

## Purpose
MacroLync is the macro/fundamental intelligence and governance service. It does not own an EA's technical strategy and never places, modifies, or closes orders. The same include contract is intended for current and future MQL5 Expert Advisors. The existing Integrated Quant_Core can adopt it, but the contract is not named or coupled to that EA.

## Stable decision contract
`MacroLyncEvaluateEA(broker_symbol, proposed_direction, requested_risk_pct, decision)` returns whether a decision could be produced. Inspect `decision.verdict`:

| Verdict | Meaning | EA response |
|---|---|---|
| `APPROVE` | Macro governance permits the proposed direction within the returned ceiling | Continue only if the EA's own technical and execution checks pass |
| `REDUCE` | Macro governance permits the direction but requested risk exceeds the ceiling | Reduce risk to at most `risk_ceiling_pct`, or skip |
| `REJECT` | Verified governance, direction, event, or risk gate prohibits the proposal | Do not open the proposed trade |
| `ABSTAIN` | Context, authentication, freshness, parsing, or required evidence is not verified | Do not open the trade |

A false function return means no trustworthy decision was produced; the initialized verdict remains `ABSTAIN`. A true return may still contain `ABSTAIN` where the server responded but required evidence was unavailable.

Risk is expressed in percentage points: `0.25` means 0.25% of equity. The adapter applies the lower of the server and Sovereign Shield caps, then applies the explicit macro risk multiplier. It never increases requested EA risk.

## Files to install on Windows MT5
Copy these repository files into one folder:

- `mql5/MacroLyncEAAdapter.mqh`
- `mql5/MacroLyncBridge.mqh`
- `mql5/QuantCoreEconomicCalendar.mqh`

Destination: `<MT5 data folder>/MQL5/Include/MacroLync/`

Keep all three files together because the adapter includes the bridge and the bridge includes the calendar helper. In MetaEditor, every EA includes:

```mql5
#include <MacroLync/MacroLyncEAAdapter.mqh>
```

Call `MacroLyncEvaluateEA(_Symbol, signalDirection, intendedRiskPct, macroDecision)` after the EA independently forms a BUY/SELL technical proposal. Handle all four verdicts explicitly. Never interpret a failed call or unknown verdict as approval.

## MT5 terminal setup
1. In MT5 Desktop, open **File → Open Data Folder**.
2. Open `MQL5/Include`, create `MacroLync`, and copy the three files above into it.
3. In **Tools → Options → Expert Advisors**, add `https://fidulync.vercel.app` to permitted WebRequest URLs.
4. Set the MacroLync API token in the EA input `InpMacroApiToken`. Keep secrets out of source control, screenshots, chat, and logs. The server token must be at least 32 characters and match `MACRO_API_TOKEN`.
5. Compile in MetaEditor. The include supplies only the macro decision contract; every EA still requires its own code review, compilation, strategy tests and demo forward testing.

## Separation of responsibilities
**MacroLync:** macro evidence, regime/bias context, calendar/event lockouts, global kill switch, strategy-validation gate, Sovereign Shield and maximum risk ceiling.

**EA:** technical analysis, signal generation, entry/exit logic, stop-loss placement, lot sizing, order submission, trade modification, trade closure, broker-specific symbol handling and execution safeguards.

The adapter does not replace an EA's risk controls. The EA must apply its own stricter ceiling whenever lower.

## Account and deployment boundaries
- Demo telemetry and forward-test evidence remain research-only.
- Macro context is a governance response, not proof of profitable strategy performance.
- The live heartbeat endpoint requires a linked REAL account and independently verified governance. DEMO and CONTEST accounts cannot satisfy it.
- Never enter an investor password into MacroLync. Use the official MT5 terminal login and separate account publisher where required.
- Do not commit API secrets to source control. Rotate any secret exposed in source control.

## Fail-closed behaviour
A timeout, HTTP error, invalid schema, stale context, missing required calendar verification, invalid direction, unavailable risk cap, or unverified data must never result in approval. The EA should log the reason code and skip the proposed trade. The adapter never closes existing positions; emergency handling remains an explicit EA policy decision.

## Verification boundary
JavaScript/TypeScript CI can test the interface contract and API, but cannot compile MQL5. Actual compilation requires MetaEditor on Windows MT5 or a Windows VPS. Before live use, compile the adapter with each EA, run Strategy Tester validation, and complete demo forward testing. A successful web deployment does not certify MQL5 compilation or strategy profitability.
