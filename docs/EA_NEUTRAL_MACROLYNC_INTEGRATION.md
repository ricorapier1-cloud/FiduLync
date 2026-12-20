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


## Universal multi-EA API v3

The canonical proposal-aware endpoint is `GET /api/v3/macro-context`. It preserves the v1/v2 endpoints and returns the shared research context plus a proposal-specific macro governance verdict. It does not accept orders and does not inspect an EA's strategy.

Example request:

```http
GET /api/v3/macro-context?symbol=EURUSD&direction=BUY&requested_risk_pct=0.25
Authorization: Bearer <EA_CLIENT_TOKEN>
```

Required query fields:
- `symbol`: a currently supported instrument.
- `direction`: `BUY` or `SELL`, representing the EA's independently generated proposal.
- `requested_risk_pct`: positive risk percentage, e.g. `0.25` means 0.25% of equity.

The response includes:
- `research_context`: fundamental research, not an entry signal.
- `execution_clearance.decision`: `APPROVE`, `REDUCE`, `REJECT`, or `ABSTAIN`.
- `execution_clearance.risk_ceiling_pct`: never increases the EA's requested risk.
- `execution_clearance.reason_codes`: machine-readable explanation.
- `data_integrity`: explicit point-in-time and calendar verification state.
- `client_id`: the authenticated client identity, never its credential.

### Per-EA credentials and rate-limit isolation

For independent EA identity and rate limits, configure the Vercel server environment variable `MACRO_API_CLIENT_KEYS` as a JSON object mapping stable client IDs to unique random secrets of at least 32 characters:

```json
{
  "mt5-eurusd-system-a": {
    "token": "<unique-random-secret-at-least-32-characters>",
    "account_key": "<64-character-hex-account-key-returned-by-heartbeat>"
  },
  "mt5-usdjpy-system-b": {
    "token": "<different-unique-random-secret-at-least-32-characters>",
    "account_key": "<same-or-different-account-key>"
  }
}
```

For simpler setups, a value may remain a plain token string. The optional `account_key` binds that EA client to one linked MT5 account's governance history. The authenticated heartbeat response returns this opaque SHA-256 account key as `accountKey`; it is not the account login or a credential. Multiple EA clients can share one account key, while different accounts receive separate governance histories. Without an explicit account binding, the legacy/global lookup deliberately refuses to select between multiple simultaneously active accounts.

Keep this value in Vercel environment variables only; never commit real credentials, put them in browser code, or log them. Each request is authenticated by its bearer token or `x-macro-key` header. The server derives the client identity from the matched secret, hashes the credential for rate-limit identity, and never trusts a caller-supplied client ID. Duplicate credentials or malformed client-key configuration fail closed.

The existing `MACRO_API_TOKEN` remains supported as the backward-compatible `legacy` client. It should be rotated to a unique per-EA credential when practical. Configure credentials for each client separately and revoke a client by removing its mapping and redeploying the environment.

Each authenticated client receives its own 30-requests-per-minute identity limit; the shared IP protection limit remains in place. The v1 and v2 contracts remain available for existing integrations.

### EA-neutral market telemetry intake

Each authenticated EA client can publish its own normalized observations to `POST /api/v1/ea-market-telemetry`. The request uses the same bearer credential as its v3 macro request and is accepted only when the server-side client mapping includes an explicit `account_key` binding. The server derives both `client_id` and `account_key`; caller-supplied identity fields are ignored.

Example payload shape:

```json
{
  "symbol": "EURUSD",
  "timestampUtc": "2026-12-10T12:00:00.000Z",
  "metrics": {
    "atrRatio": 1.0,
    "realizedRangeRatio": 1.0,
    "volatilityZ": 0.0,
    "spreadRatio": 1.0,
    "spreadRobustZ": 0.0,
    "tickGapSeconds": 1.0,
    "expectedTickGapSeconds": 1.0,
    "usdImpulseZ": 0.0,
    "crossPairDislocationBps": 0.0,
    "crossPairDislocationZ": 0.0,
    "trendSlopeInflection": false,
    "dailyLossPct": 0.0,
    "hwmDrawdownPct": 0.0,
    "marginUsagePct": 5.0,
    "fiveMinuteDrawdownVelocityPct": 0.0
  }
}
```

All metrics are required, finite, bounded, and timestamped in UTC. Observations older than 30 seconds or more than 10 seconds in the future are rejected. Duplicate client/symbol/timestamp observations are rejected. Read the latest client-bound observation with `GET /api/v1/ea-market-telemetry?symbol=EURUSD`.

The v3 response exposes `market_telemetry.status` as `FRESH`, `STALE`, `UNAVAILABLE`, or `ACCOUNT_NOT_BOUND`. Its source quality is explicitly `EA_REPORTED_NOT_INDEPENDENTLY_VERIFIED`. These values are monitoring evidence only at this stage: they must not be represented as independent broker or exchange verification, and they do not independently authorize a trade. MacroLync must only promote this feed into a hard risk gate after an independent reference source and timestamp alignment have been established.

### Capital-preservation ceiling

The current platform-wide maximum per-trade macro risk ceiling is 0.25% of equity. A lower market/account governance ceiling takes precedence, and elevated-risk conditions may reduce it further. The API never raises an EA's requested risk. Each EA must independently enforce its own lower limit and aggregate open-risk ceiling (initial policy: 0.50% aggregate open risk); MacroLync cannot verify aggregate risk unless the EA supplies complete, trusted account telemetry.

### Decision semantics

- `APPROVE`: the macro gate permits the proposed direction within the returned ceiling.
- `REDUCE`: the direction is permitted, but requested risk exceeds the macro ceiling; the EA may reduce risk or skip.
- `REJECT`: a verified hard restriction or direction conflict blocks the proposal.
- `ABSTAIN`: evidence, calendar, point-in-time integrity, or execution governance is not sufficiently verified.

An EA must fail closed on HTTP errors, malformed responses, unknown schema versions, `REJECT`, and `ABSTAIN`. Even after `APPROVE`, its own technical and broker-safety checks remain mandatory.

## Fail-closed behaviour
A timeout, HTTP error, invalid schema, stale context, missing required calendar verification, invalid direction, unavailable risk cap, or unverified data must never result in approval. The EA should log the reason code and skip the proposed trade. The adapter never closes existing positions; emergency handling remains an explicit EA policy decision.

## Verification boundary
JavaScript/TypeScript CI can test the interface contract and API, but cannot compile MQL5. Actual compilation requires MetaEditor on Windows MT5 or a Windows VPS. Before live use, compile the adapter with each EA, run Strategy Tester validation, and complete demo forward testing. A successful web deployment does not certify MQL5 compilation or strategy profitability.

## MacroLync V1.0 universal 60-second sidecar

The universal sidecar distribution is available from the dashboard at `/bridge`:

- `/mt5/MacroLync_Bridge_V1_0.mq5` → MT5 `MQL5/Experts/`
- `/mt5/MacroLync_Client.mqh` → MT5 `MQL5/Include/`

The bridge posts a schema-versioned account snapshot to `POST /api/macrolync/telemetry` and reads `GET /api/macrolync/status?account=<login>&server=<server>` every 60 seconds. The status contract is `schema_version`, `updated_at`, `global`, and `overrides`. Rule precedence in the local client is magic+symbol, magic, symbol, then account global. Governance rules are entry-only; they do not carry orders, entry signals, stop-loss prices or take-profit prices.

The V1.0 tables are `macrolinc_accounts`, `macrolinc_ea_instances`, `macrolinc_telemetry_snapshots`, and `macrolinc_governance_rules`. The snapshot table is append-only and records the macro snapshot available at receipt time. Missing macro data is labelled unavailable, never replaced by synthetic values.

**Security:** `MACROLYNC_BRIDGE_TOKEN` (or the compatibility variable `MT5_ACCOUNT_INGEST_TOKEN`) is the terminal-to-server ingest/status credential. In production it must be configured before the bridge is used; the endpoint fails closed when neither exists. Enter this token only in the Bridge EA input on the MT5 terminal/VPS. It is never embedded in the downloadable `.mq5` or `.mqh` files and must never be pasted into the browser dashboard. The dashboard uses the separate `MT5_ACCOUNT_READ_TOKEN`, exchanged for the short-lived Secure/HttpOnly/SameSite=Strict browser session at `/api/v1/account-session`. Dashboard account reads and governance writes use that cookie. Bridge telemetry POST and bridge status GET continue to require the ingest bearer token. Never reuse the same random secret for both roles.

**Discovery limits:** the terminal sidecar can auto-discover magic numbers visible in current open positions and the seven-day closed-deal history. MT5 does not expose a supported API for enumerating every attached EA instance, so an idle EA that has never traded cannot be identified unless that EA explicitly publishes a local registration GlobalVariable. The generic bridge reports loss streak from recent closed deals; per-EA cooldown and Sovereign Shield state are not knowable for arbitrary third-party EAs unless they publish those values. Treat an absent lock report as unknown/not reported, not proof that the EA's local shield is clear.

**Cadence:** MQL5 `WebRequest()` is synchronous. The sidecar calls it only from `OnTimer()` at a minimum 60-second cadence with a bounded timeout. It does not use `OnTick()`, and trading EAs consume cached terminal GlobalVariables through the network-free client include. Local stops, trailing stops, watchdogs and other position protection remain autonomous. Compile and forward-test the files in MetaEditor on a demo terminal before live deployment.

### Network-free V1.0 trading-EA adapter

For the universal sidecar architecture, a trading EA should include only the network-free client:

```mql5
#include <MacroLync_Client.mqh>
```

After the EA has completed its own stop/watchdog/trailing maintenance and formed a technical proposal, read the cached rule locally:

```mql5
MacroLyncSidecarDecision macroRule;
if(!ML_EvaluateProposal((long)MagicNumber, _Symbol, signalDirection,
                        requestedRiskPct, macroRule))
   return; // malformed proposal: abstain

if(macroRule.verdict==ML_SIDECAR_REJECT ||
   macroRule.verdict==ML_SIDECAR_ABSTAIN)
   return; // blocks only a new entry

double permittedRiskPct=MathMin(requestedRiskPct,
                                macroRule.risk_ceiling_pct);
// Continue through the EA's own stricter risk, signal and execution checks.
```

The function reads terminal GlobalVariables only; it performs no HTTP, file or broker operations. Neutral/stale cache is pass-through (bias 0, risk multiplier 1, pause false), so an absent governance update does not double-filter a locally guarded strategy. A pause rule must be checked only in the new-entry path, never before open-position SL, watchdog or trailing-stop maintenance.

The older `MacroLyncEAAdapter.mqh` / `MacroLyncBridge.mqh` pair is the legacy direct-HTTP integration and is not the V1.0 sidecar path. The V1.0 client governs the explicit account/EA/symbol overrides in this specification; it does not reproduce every legacy macro-context field. Any existing EA source that still includes the legacy bridge must be migrated to the network-free client before that EA can be described as network-free. No standalone EA source was present in this repository to modify automatically.


## No-Windows preparation and terminal requirement

MacroLync's backend, database, dashboard, account discovery, governance UI and static MT5 file distribution can be configured and audited without a Windows computer. The Android MT5 mobile app cannot install or execute custom MQL5 Expert Advisors or include files. Therefore, without access to a Windows MT5 desktop terminal or compatible Windows VPS, no live MT5 sidecar heartbeat can be established and no MQL5 compilation or broker forward test can be claimed.

Until a terminal is available:
- Use the web dashboard for configuration and review only; it will correctly show no account or an awaiting-first-sync state when telemetry has not arrived.
- Do not enter broker master/investor passwords into MacroLync.
- Keep the bridge ingest token private and do not place it in browser storage, source control, screenshots, or chat.
- Do not treat a successful web build as proof that the MQL5 files compile.
- When a Windows MT5 terminal/VPS becomes available, compile the Bridge and Client in MetaEditor, run on a demo account first, confirm the first accepted telemetry and 60-second heartbeat, then test governance rules with a non-live EA before considering any live use.


## V1.0 operating policy — observational only

The Universal Sidecar V1.0 is an account and EA telemetry channel, not a trade or loss limiter. Its dashboard does not offer controls that impose maximum daily trades, maximum losses, lot-size ceilings, directional restrictions, risk multipliers, or entry pauses. The V1.0 status endpoint returns neutral values for compatibility and does not expose stored historical governance rules as active instructions. Governance writes through the V1.0 endpoint are disabled; historical rule rows are retained for audit and are not deleted.

The V1.0 downloadable MacroLync_Client.mqh is network-free and returns neutral observational values. ML_EvaluateProposal() reports APPROVE with the EA's unchanged requested risk; it does not cap risk or reject a proposal based on MacroLync governance. This is not a trade recommendation or profitability guarantee. The trading EA and broker remain responsible for order execution, sizing and any local safeguards the user has chosen. MacroLync does not close, modify, or manage open positions.

This policy applies to the V1.0 universal sidecar contract. Older proposal-aware /api/v1, /api/v2, and /api/v3 integrations are legacy contracts and must not be assumed to have the same observational-only semantics until separately migrated and verified. Do not connect a legacy enforcement adapter to an EA that is intended to operate without MacroLync restrictions.
