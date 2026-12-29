# MacroLync Quantitative Governance Overhaul

## Governance boundaries

MacroLync publishes read-only macro context and risk governance. It never places, modifies, or closes broker orders. The MT5 EA remains responsible for broker quotes, technical entries/exits, order handling, account-side risk limits, and an independent native economic-calendar check. Quotes and technical calculations remain in the EA and are not ingested by the web research terminal.

The v1 macro-context contract remains `schema_version: "1.0.0"`. Its permission field is a composite governance state, not a trade signal. It requires strategy validation, point-in-time provenance, account governance, market-risk clearance, a verified forward calendar, macro conviction of at least 65/100, aligned regime, and the configured UTC liquidity window. Missing MT5 heartbeat data may lock execution clearance, but does not suppress the independent research fields.

The v1 response also exposes `macro_bias_score` (-100 to +100), `directional_regime`, `event_lockout`, `lockout_reason`, `next_catalyst_utc`, signed `minutes_to_release`, `global_kill_switch` (`active`, `reason`, `updated_at_utc`) and `risk_multiplier` (0, 0.5 or 1). The signed macro score is generated only when fresh provider policy-minus-inflation rates, 2Y/10Y sovereign yields and required COT observations are available. XAUUSD remains `INSUFFICIENT_EVIDENCE` for this G8 FX differential score. Event lockouts apply to high-impact base/quote events with a default 45-minute pre-release and 30-minute post-release window. `MACRO_EVENT_PRE_RELEASE_MINUTES` and `MACRO_EVENT_POST_RELEASE_MINUTES` can override each bound using an integer from zero through 240.

## Economic calendar

ShowMyTrades is the preferred no-key public adapter and is queried for USD, EUR, GBP, JPY and CHF across a 30-day horizon. It is accepted only when its server clock, generated timestamp, event timestamps and at least 72 hours of forward coverage validate. It is a third-party public feed with no SLA; use it as a calendar schedule source, not as an authoritative release-vintage archive. Permission-approved FMP is the next candidate and permission-approved Finnhub follows it. FairEconomy is not queried by the current ingestion path; its provider identifier remains supported only when restoring older persisted snapshots. Successful snapshots are cached using Upstash Redis; cached schedules remain eligible only while their verified forward coverage extends at least 72 hours into the future.

Calendar verification requires:
- Successful JSON payload validation from the selected provider.
- Explicit timezone-bearing timestamps for high-impact releases.
- A valid retrieval timestamp no more than six days old.
- Forward coverage ending at least 72 hours after the current time.

A verified quiet calendar may contain zero high-impact catalysts. A feed error, malformed payload, insufficient horizon, expired cached schedule, or missing provenance is not interpreted as a quiet calendar.

Pair currency mapping:
- EURUSD: EUR / USD
- USDJPY: USD / JPY
- GBPUSD: GBP / USD
- XAUUSD: USD

High-impact events create pair-specific lockouts within 45 minutes before and 30 minutes after scheduled release by default. The MT5 native calendar remains a second independent control and uses broker-server time.

Provider entitlement is explicit:
- ShowMyTrades is the preferred public adapter; FMP and Finnhub are approval-gated fallback candidates, in that order. FairEconomy is not an active ingestion adapter.
- Finnhub requires both FINNHUB_API_KEY and an authorized FINNHUB_PERSONAL_PLAN_ACTIVE=true setting.
- FMP requires FMP_API_KEY and FMP_COMMERCIAL_USE_APPROVED=true.
- FRED release-date schedules do not provide a sufficiently authoritative intraday event time for a ±minute trading lockout; they are not treated as a substitute for a timed calendar event.

Production currently has Upstash Redis and a Finnhub API key. The Finnhub plan-authorization flag is not configured. Do not enable it until the account's plan and permitted usage have been confirmed. FMP credentials/approval are not configured.

## Freshness policy

| Series cadence | Healthy boundary |
|---|---:|
| Quarterly BEA GDP | 105 calendar days after the quarter-end observation period |
| Monthly CPI / labour and PCE | 45 calendar days after the observation period |
| Weekly EIA petroleum | 9 calendar days |
| Weekly CFTC COT | 12 calendar days to allow holiday-shifted report publication |
| Daily Treasury yields, VIX and central-bank reference observations | 3 U.S. business days |
| Policy-rate observations | 45 calendar days; official release dates are preserved independently when supplied |

Policy rates are event-driven state observations, not daily market prices. Their effective date alone must not make a rate appear stale every day; freshness is separately constrained by the official observation provenance. Quarterly BEA periods such as 2026Q3 are parsed as period labels, not passed to Date.parse.

Provider telemetry displays measured adapter response latency in milliseconds. Cached calendar feeds retain the upstream fetch latency from the successful fetch that populated the cache. Treasury/VIX card badges and footnotes use the same cadence helper as provider health; EIA WTI and Brent freshness is assessed independently and the official observation date remains visible for each fresh leg.

## Eight-currency conviction model

The model enumerates USD, EUR, JPY, GBP, CHF, AUD, CAD and NZD. It requires provider-sourced, fresh:
- 2-year sovereign yields
- 10-year sovereign yields
- Current central-bank policy rates
- Forward policy-path observations
- CFTC non-commercial percentile positioning
- CBOE VIX

COT crowding at or above the 90th percentile, or at or below the 10th percentile, down-weights the positioning contribution by 50%. VIX risk multiplier is 1.0 below 20, 0.5 from 20 to below 28, and 0.0 at or above 28.

Currency and pair scores are not computed when required evidence is missing. The API returns all eight currencies with INSUFFICIENT_EVIDENCE status and field-level blockers instead of inventing neutral values. A macro conviction score is a deterministic 0–100 evidence score, not a win probability.

The present provider set does not yet supply a complete verified 2Y/10Y yield curve and market-implied forward policy path for every one of the eight currencies, and the direct USD COT series is not available in the current CFTC adapter. Consequently, the complete eight-currency score must remain unavailable until those real inputs are connected. This is an intentional fail-safe, not a hidden default.

## MT5 Account Link

`/api/v1/mt5-status` is protected by the production-only `MT5_ACCOUNT_READ_TOKEN`. It returns token-auth status, the latest heartbeat UTC timestamp and age, broker/server, equity, balance, server-calculated seven-day drawdown, floating PnL, active-symbol spread and signed lot exposure by currency, plus daily trade/loss counters. The token is never returned by the API.

`MacroLyncBridge.mqh` authenticates macro reads with `Authorization: Bearer <MACRO_API_TOKEN>` and exposes `IsMacroTradePermitted()`, `GetMacroRiskMultiplier()` and `ShouldEmergencyFlatten()`. API errors and invalid evidence clear the in-memory permission state. Call macro refresh and `MacroLyncPostBrokerHeartbeat()` from a timer at the configured interval, never from `OnTick`; `WebRequest` is synchronous and has a bounded timeout. Active spread and exposure are sent with the heartbeat. The server derives seven-day drawdown from persisted equity observations rather than accepting an EA-calculated estimate. Apply `supabase/migrations/20261204080000_macrolinc_institutional_heartbeat_telemetry.sql` before deployment.

The Account Link page refuses to send a token shorter than 32 characters and only stores it in session storage after the protected handshake succeeds. A verified token with no heartbeat is displayed as AWAITING_HEARTBEAT, not as a live EA connection.

## Validation and manual release conditions

The repository pull-request and main-branch quality workflow runs:
1. npx tsc --noEmit
2. npm run lint
3. npm test
4. npm run build

The native MQL5 include must still be compiled in MetaEditor and tested in a connected MT5 terminal. MT5 Strategy Tester does not support native calendar functions; historical event validation requires sourced historical event replay data.
