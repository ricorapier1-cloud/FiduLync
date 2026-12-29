# FiduLync — Macro Research and EA Integration Contract

## Product boundary

FiduLync is a sourced macro-fundamental research terminal with an optional private, read-only portfolio telemetry module. It does not execute trades, manage broker accounts, ingest MT5 candles, provide chart indicators, or replace an EA's risk controls. The portfolio module receives account snapshots, open positions and broker deal history solely for account analytics.

The connected MT5 EA remains responsible for:
- Broker-native bid/ask and executable prices.
- Candles, chart structure, technical indicators and entry timing.
- Broker-specific contract specifications, pip/tick value and account-currency conversion.
- Position sizing, exposure, margin, stop-loss, take-profit and order management.
- Daily loss limits, equity protection, drawdown controls and emergency shutdown.

FiduLync supplies macro context and read-only account telemetry only. Account analytics never authorize an order. An EA must never treat a macro bias as an entry instruction.

## Read-only MT5 bridge

- Endpoint: `GET /api/v1/macro-context?symbol=EURUSD` (or another supported instrument).
- Authentication: server-side `MACRO_API_TOKEN` bearer credential; `ALGO_PRIVATE_API_KEY` remains a server-side compatibility credential.
- The endpoint is read-only and returns schema version, macro regime, fundamental bias, decision status, confidence, event risk, invalidation triggers, macro-source provenance and generated timestamp.
- XAUUSD uses the dedicated gold macro engine; it is not scored as an ordinary FX currency pair.
- Missing, unverified, delayed or permission-gated inputs result in `INSUFFICIENT_EVIDENCE`; the EA must fail closed.

No browser login, owner console, customer account, licensing, or publisher registration is required.

## Private portfolio telemetry boundary

- MT5 account data is pushed by a separate read-only publisher to `POST /api/v1/account-sync` using `MT5_ACCOUNT_INGEST_TOKEN`.
- The dashboard exchanges the separate `MT5_ACCOUNT_READ_TOKEN` for a one-hour HttpOnly, Secure, SameSite=Strict cookie; the raw token is not retained in browser JavaScript storage. Session establishment is same-origin and rate-limited.
- Account and deal tables are RLS-enabled, have no browser-role policies or grants, and are accessed only by server routes using the Supabase service role after bearer-token or HttpOnly-session validation.
- The publisher does not collect broker passwords and contains no trade execution functions. Deal timestamps remain broker-server time. Quotes and candles are not sent to MacroLync.
- The initial publisher synchronizes at most 500 recent deal records per cycle. Partial history must be disclosed; incomplete position groups are excluded from trade-level performance metrics.

## Research and validation principles

- No simulated or fabricated market observations.
- Display source, observation timestamp, retrieval timestamp, freshness and latency.
- Do not label daily or weekly official macro observations as intraday streaming.
- COT is weekly futures positioning context, not real-time spot FX order flow.
- Historical research must use chronological, closed observations and avoid look-ahead bias.
- Report sample size, out-of-sample performance, costs, slippage, spread, drawdown and calibration. A raw score is not a probability.
- Never set production execution flags merely to make a status panel green. All trade permissions remain inside the EA and require independent validation.

## External prerequisites

Provider credentials do not automatically grant storage, redistribution or commercial-use rights. FRED and Finnhub adapters remain disabled unless the required permissions and approval flags are confirmed. The no-key ShowMyTrades public calendar is the first-choice adapter and is accepted only after schema, timestamp, freshness and forward-coverage validation. Permission-approved FMP and Finnhub are configured fallbacks, in that order. FairEconomy is not an active ingestion adapter; its provider identifier is retained only for legacy persisted-snapshot compatibility. Public official sources are used only within their applicable terms.

A Windows MT5 terminal or VPS is not required to run the FiduLync web application. EAs obtain broker prices and technical data directly from their own MT5 terminal.

## Remaining release checks

- CFTC market queries must use exact contract market names; broad prefix matches can consume the API row limit with cross-rate contracts and hide the required currency futures. The percentile is calculated from the latest 52 distinct weekly reports and remains null until all 52 are present.
- FRED and EIA freshness can only be verified in the deployed environment with approved credentials and storage/use permissions. Never copy those credentials into a terminal transcript, EA, or client bundle.
- Public macro observations do not provide a complete, verified G8 sovereign 2Y/10Y curve or a 12-month market-implied policy path. Those gates remain closed until authorized, point-in-time sources supply the required series for every currency; no policy-rate or yield proxy is substituted.
- The MQL5 bridge source is maintained as a read-only context client. MetaEditor compilation, authenticated demo-terminal testing, and live broker heartbeat verification remain pending local MT5/VPS access.
