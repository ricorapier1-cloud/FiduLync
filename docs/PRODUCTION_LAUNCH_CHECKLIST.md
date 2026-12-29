# FiduLync Personal Quant Edition — production and operations checklist

This runbook describes the private MacroLync research terminal. It is not a storefront or commercial launch checklist.

## Product boundary

- MacroLync researches macroeconomic releases, policy rates, inflation, growth, labour, yields, CFTC positioning, approved economic events and cross-asset regimes.
- Connected MT5 EAs own technical analysis, entry/exit logic, broker orders, position sizing, stops, targets and account-level risk enforcement.
- The web application does not execute orders, issue licenses, provision customer accounts or collect payments. The MQL5 bridge sends authenticated read-only governance heartbeats; it does not place, modify or close broker orders.
- No owner console, login portal, customer store, subscription or billing flow is part of the product.
- No data may be labelled live unless provider observation and freshness checks pass. Official macro releases are published at their own cadence; they are not intraday streams.

## Vercel Production environment

Configure these in Vercel → Project → Settings → Environment Variables. Never commit secret values or place server-side keys in NEXT_PUBLIC_ variables.

| Variable | Purpose |
| --- | --- |
| SUPABASE_URL or NEXT_PUBLIC_SUPABASE_URL | Supabase project URL |
| SUPABASE_SERVICE_ROLE_KEY or SUPABASE_SECRET_KEY | Server-only database persistence and rate limiting |
| CRON_SECRET | Authenticates /api/cron/sync-macro |
| NEXT_PUBLIC_APP_URL | Canonical app origin, https://fidulync.vercel.app |
| MACRO_API_TOKEN | Dedicated read-only EA macro-context credential; 32+ characters |\n| MT5_ACCOUNT_INGEST_TOKEN | Private MT5 publisher write-only ingestion credential; 32+ characters |\n| MT5_ACCOUNT_READ_TOKEN | Private Portfolio & Accounts read credential; separate 32+ character secret |
| EIA_API_KEY | EIA daily WTI/Brent observations |
| BEA_API_KEY | Optional BEA macro series |
| BLS_API_KEY | Optional BLS API v2 registration key; public v1 fallback is supported |
| FRED_API_KEY | Optional FRED series access; not used for active storage until permission is approved |
| FRED_DATA_STORAGE_PERMISSION_APPROVED | Set true only after confirming the exact FRED series storage/use rights |
| FINNHUB_API_KEY | Optional economic calendar provider key |
| FINNHUB_PERSONAL_PLAN_ACTIVE | Set true only while the personal-plan entitlement is active and terms allow this use |
| FMP_API_KEY / FMP_COMMERCIAL_USE_APPROVED | Optional calendar fallback, only with applicable data-use permission |
| UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN | Shared caching when configured |
| GEMINI_API_KEY / GEMINI_MACRO_BRIEF_ENABLED | Optional source-constrained narrative; model calls remain disabled unless explicitly enabled |

The service API also accepts MACROLYNC_API_SECRET or the legacy ALGO_PRIVATE_API_KEY as a compatibility secret. Prefer a dedicated MACRO_API_TOKEN; do not reuse CRON_SECRET.

## Data availability and provider permissions

- U.S. Treasury daily nominal/TIPS yields, Cboe daily VIX closes, CFTC weekly COT, BLS, BIS, ECB, BoE, BoC, Riksbank, Norges Bank and World Bank public data provide the no-paid-key research baseline.
- EIA requires the configured EIA API key for daily energy observations.
- FRED remains permission-gated. When disabled, the active macro snapshot strips cached FRED-derived values and the gold model uses validated Treasury history plus Cboe VIX and CFTC positioning. Treasury's 3-month constant-maturity yield is labelled as a proxy for the DTB3 input (not an exact series match); the optional ICE BofA high-yield credit-spread component remains unavailable.
- Calendar ingestion selects the first verified candidate in this order: no-key ShowMyTrades, permission-approved FMP, then permission-approved Finnhub. A candidate is accepted only when its response is schema-valid, its forward window covers at least 72 hours, and coverage includes USD/EUR/JPY/GBP/CHF. A valid empty event array is treated as a verified zero-event schedule; malformed or failed responses are not. The last verified schedule is retained in the private Supabase macro snapshot until its forward coverage falls below 72 hours. FairEconomy is not an active ingestion adapter; its provider identifier is retained only for legacy persisted-snapshot compatibility. Only simultaneous adapter failure plus expired cached coverage, or a verified high-impact event for the pair currencies inside its blackout, sets the calendar lockout. The default configurable window is 45 minutes pre-release / 30 minutes post-release.
- Do not set a provider approval flag merely because an API key exists. Confirm applicable personal-plan, caching, display and storage rights first.

## MT5 bridge setup (when a laptop is available)

1. Include public/mql5/MacroLyncBridge.mqh in the EA.
2. Set InpMacroEndpoint to https://fidulync.vercel.app/api/v1/macro-context.
3. Set InpMacroApiToken to the dedicated MACRO_API_TOKEN value. Never use CRON_SECRET.
4. In MT5, open Tools → Options → Expert Advisors and allow WebRequest to https://fidulync.vercel.app.
5. Call `MacroLyncGetMacroContext(symbol, context)` from a bounded timer, then use `IsMacroTradePermitted()`, `GetMacroRiskMultiplier()` and `ShouldEmergencyFlatten()`. Treat `INSUFFICIENT_EVIDENCE`, event lockout, active kill switch, invalid response or stale cached context as a stand-down. `macro_bias_score` is a deterministic signed factor score, not a win probability.
6. Call `MacroLyncHeartbeatDue()` and `MacroLyncPostBrokerHeartbeat()` from the timer, not from `OnTick`. The heartbeat includes broker-reported account equity/balance, floating PnL, active spread points, currency exposure and daily counts. Seven-day drawdown is calculated server-side from persisted equity history. Apply `20261204080000_macrolinc_institutional_heartbeat_telemetry.sql` before deploying this bridge.
7. Keep technical analysis, entries/exits, broker orders, stops, sizing and risk controls inside the EA. MacroLync supplies research and governance only; it is not an entry signal. `WebRequest` is synchronous, so the bridge uses bounded timeouts and must not run from a latency-sensitive tick handler.
8. Compile in MetaEditor, resolve every compiler warning/error and validate the authenticated HTTP 200 response on a demo account before connecting a live EA.

## Private MT5 account connector

1. Apply migration `20261126165443_mt5_account_intelligence.sql` to the connected Supabase project.
2. Set separate random `MT5_ACCOUNT_INGEST_TOKEN` and `MT5_ACCOUNT_READ_TOKEN` values in Vercel Production (32+ characters each). Redeploy after setting them.
3. In MT5, allow `https://fidulync.vercel.app` in Tools → Options → Expert Advisors → Allow WebRequest.
4. Install `public/MacroLyncAccountPublisher.mq5` under MQL5/Experts, compile in MetaEditor, attach it to a chart, and set `InpAccountIngestToken` to the ingest token.
5. Open `/accounts`, enter the read token, and verify that account observation time, open positions, and deal history update.
6. Verify the account mode, deposit currency, broker server and P&L against the MT5 terminal before relying on analytics.

The publisher is read-only and has no order execution functions. It sends account-health snapshots every 15 seconds and up to 500 deal records every five minutes. Deal times are explicitly broker-server times; only the account observation timestamp is UTC. It does not publish quotes or candles. Revoke the relevant Vercel token to disable ingestion or dashboard reads.

## Release gates

- npm ci succeeds with zero reported vulnerabilities.
- npm run build passes lint, TypeScript, tests and Next.js production compilation.
- Web intraday quote, candle and setup APIs remain retired; technical analysis is performed inside each EA.
- /api/v1/top-pairs ranks only fresh, provider-backed macro candidates and does not claim calibrated win probabilities.
- /api/v1/macro-context?symbol=EURUSD returns HTTP 200 only with the configured read-only service credential.
- Calendar-unavailable and insufficient-evidence states remain fail-closed.
- The exact production deployment SHA matches the validated main commit. A successful build alone does not prove external providers are reachable.

## Security and data integrity

- Keep Supabase secret/service-role keys, provider API keys, MACRO_API_TOKEN and CRON_SECRET server-side.
- Never pass broker credentials to the app.
- Never label reference rates, delayed quotes, daily closes, weekly positioning or monthly/quarterly releases as tick-level live data.
- Missing, stale, revised, contradictory or malformed observations must be excluded from live research decisions.
- Historical validation remains unvalidated until reproducible point-in-time data vintages and out-of-sample calculations exist.

## Relative-value and cadence controls

- BEA quarterly GDP uses quarter-end period parsing and a 105-calendar-day freshness ceiling. BLS CPI/NFP, monthly PCE and central-bank policy rates use 45 calendar days. CFTC weekly COT uses a 12-calendar-day window to account for holiday-shifted report publication; EIA WTI/Brent use 9 calendar days. Daily Treasury nominal/TIPS yields and Cboe VIX require observations within three UTC business days, excluding weekends and U.S. market holidays.
- The scheduled macro sync persists observation date, fetch UTC timestamp and cadence metadata. Its response includes a freshness audit; G8 composite coverage is reported independently from the BIS provider's own supplemented coverage.
- Provider telemetry records adapter-response latency in milliseconds. An unconfigured provider is shown as not configured; a failed request still records its measured response time.
- The G8 composite coverage indicator reports verified policy and inflation counts independently. Pair directional scoring requires current provider-sourced policy-minus-inflation differentials and fresh 2Y/10Y sovereign yields; applicable COT inputs require a 52-report percentile. Missing required inputs produce `INSUFFICIENT_EVIDENCE`; no yield or COT value is imputed.
- VIX risk multiplier: below 20 = 1.0x; 20–27.99 = 0.5x; 28 or higher = 0.0x lockout. COT percentile at or above 90 or at or below 10 is flagged as extreme crowding and down-weighted.
- /api/v1/mt5-status requires the private MT5_ACCOUNT_READ_TOKEN bearer credential. The account-link page validates this token before connecting and reports the latest heartbeat and broker telemetry. The read token is never placed in the MT5 publisher.

## Universal sidecar V1.0 deployment checks

- Apply `20261219040000_macrolinc_universal_sidecar_v1.sql` to the connected Supabase project.
- Configure a unique `MACROLYNC_BRIDGE_TOKEN` (32+ random characters) in Vercel Production before connecting an unattended terminal. The unset-token bootstrap mode is unauthenticated and is not production-safe.
- Download the two credential-free files from `/bridge`, copy them into `MQL5/Experts/` and `MQL5/Include/`, and permit `https://fidulync.vercel.app` in MT5 WebRequest settings.
- Attach one bridge EA per terminal. Confirm telemetry POST and status GET succeed at the 60-second timer cadence.
- Verify account auto-upsert, multiple MagicNumber discovery, neutral defaults, override precedence, stale heartbeat display, and append-only macro-attributed snapshots.
- MetaEditor compilation and terminal/VPS forward testing are mandatory. The generic sidecar cannot introspect idle third-party EA instances or arbitrary EA-local cooldown/shield state; those fields require explicit EA publication.
