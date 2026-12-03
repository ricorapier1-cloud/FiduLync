# MacroLync Quantitative Governance Overhaul

## Governance boundaries

MacroLync publishes read-only macro context and risk governance. It never places, modifies, or closes broker orders. The MT5 EA remains responsible for broker quotes, technical entries/exits, order handling, account-side risk limits, and an independent native economic-calendar check. Quotes and technical calculations remain in the EA and are not ingested by the web research terminal.

The macro-context contract is version 1.1.0. Its permission field is a composite governance state, not a trade signal. It requires strategy validation, point-in-time provenance, account governance, market-risk clearance, a verified forward calendar, macro conviction of at least 65/100, aligned regime, and the configured UTC liquidity window.

## Economic calendar

The primary adapter fetches both FairEconomy current-week and next-week feeds. Configured Finnhub and FMP adapters are fallback candidates. Successful adapter responses are cached using Upstash Redis; its stale-value window is used only while the cached schedule still extends at least 72 hours into the future.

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

High-impact events create pair-specific lockouts within ±30 minutes. FOMC, NFP and CPI use ±45 minutes. The MT5 native calendar remains a second independent control and uses broker-server time.

Provider entitlement is explicit:
- FairEconomy is the public primary adapter.
- Finnhub requires both FINNHUB_API_KEY and an authorized FINNHUB_PERSONAL_PLAN_ACTIVE=true setting.
- FMP requires FMP_API_KEY and FMP_COMMERCIAL_USE_APPROVED=true.
- FRED release-date schedules do not provide a sufficiently authoritative intraday event time for a ±minute trading lockout; they are not treated as a substitute for a timed calendar event.

Production currently has Upstash Redis and a Finnhub API key. The Finnhub plan-authorization flag is not configured. Do not enable it until the account's plan and permitted usage have been confirmed. FMP credentials/approval are not configured.

## Freshness policy

| Series cadence | Healthy boundary |
|---|---:|
| Quarterly BEA GDP | 105 days after quarter end |
| Monthly BLS CPI / labour and PCE | 45 days |
| Weekly CFTC COT | 10 days |
| Daily yields and VIX | 2 business days |
| Event-driven policy-rate observations | 180 days unless a newer official decision is published |

Policy rates are event-driven state observations, not daily market prices. Their effective date alone must not make a rate appear stale every day; freshness is separately constrained by the official observation provenance. Quarterly BEA periods such as 2026Q3 are parsed as period labels, not passed to Date.parse.

Provider telemetry displays measured adapter response latency in milliseconds. Cached calendar feeds retain the upstream fetch latency from the successful fetch that populated the cache.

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

/api/v1/mt5-status is protected by the production-only MT5_ACCOUNT_READ_TOKEN. It returns token-auth status, the latest heartbeat UTC timestamp and age, broker/server, equity, balance, spread, and daily trade/loss counters. The token is never returned by the API.

The Account Link page refuses to send a token shorter than 32 characters and only stores it in session storage after the protected handshake succeeds. A verified token with no heartbeat is displayed as AWAITING_HEARTBEAT, not as a live EA connection.

## Validation and manual release conditions

The repository pull-request and main-branch quality workflow runs:
1. npx tsc --noEmit
2. npm run lint
3. npm test
4. npm run build

The native MQL5 include must still be compiled in MetaEditor and tested in a connected MT5 terminal. MT5 Strategy Tester does not support native calendar functions; historical event validation requires sourced historical event replay data.
