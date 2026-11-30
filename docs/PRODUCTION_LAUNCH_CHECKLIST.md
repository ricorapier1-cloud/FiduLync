# FiduLync Personal Quant Edition — production and operations checklist

This runbook describes the private MacroLync research terminal. It is not a storefront or commercial launch checklist.

## Product boundary

- MacroLync researches official macroeconomic releases, policy rates, inflation, growth, labour, yields, CFTC positioning and cross-asset regimes. Any calendar feed shown by the web terminal is informational only and is not an execution authority.
- Connected MT5 EAs own technical analysis, entry/exit logic, broker orders, position sizing, stops, targets, native MT5 economic-calendar checks and event blackout enforcement, plus account-level risk enforcement.
- The web application does not execute orders, issue licenses, provision customer accounts, collect payments or send EA heartbeats. Its optional private Portfolio & Accounts module ingests read-only account snapshots and deal history only.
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

- Swissquote supplies the terminal's four-symbol bid/ask feed without a user API key. It is a quote source, not a complete FX candle history feed.
- U.S. Treasury daily nominal/TIPS yields, Cboe daily VIX closes, CFTC weekly COT, BLS, BIS, ECB, BoE, BoC, Riksbank, Norges Bank and World Bank public data provide the no-paid-key research baseline.
- EIA requires the configured EIA API key for daily energy observations.
- FRED remains permission-gated. When disabled, the active macro snapshot strips cached FRED-derived values and the gold model uses validated Treasury history plus Cboe VIX, CFTC positioning and the available Swissquote quote. Treasury's 3-month constant-maturity yield is labelled as a proxy for the DTB3 input (not an exact series match); the optional ICE BofA high-yield credit-spread component remains unavailable.
- Economic-event execution risk is delegated to the MT5 terminal's native economic calendar. Each EA must query the currencies relevant to its symbol, refresh on a timer (not on every tick), use broker-server calendar timestamps, apply configurable pre/post-event blackout windows, and fail closed when the native calendar cannot be verified. MacroLync's external calendar feed is non-authoritative and must never clear an EA event gate.
- Do not set a provider approval flag merely because an API key exists. Confirm applicable personal-plan, caching, display and storage rights first.

## MT5 bridge setup (when a laptop is available)

1. Include public/mql5/MacroLyncBridge.mqh in the EA.
2. Set InpMacroEndpoint to https://fidulync.vercel.app/api/v1/macro-context.
3. Set InpMacroApiToken to the dedicated MACRO_API_TOKEN value. Never use CRON_SECRET.
4. In MT5, open Tools → Options → Expert Advisors and allow WebRequest to https://fidulync.vercel.app.
5. The updated `MacroLyncBridge.mqh` automatically includes `QuantCoreEconomicCalendar.mqh` and runs `QCIsEconomicEventLocked(symbol)` before returning macro context from `MacroLyncGetMacroContext` or `MacroLyncGetSignal`. Use those public bridge functions before every entry decision; do not call the internal fetch helper directly. If the native calendar is unavailable, stale or invalid, the bridge sets `news_lockout=true` and `allowed_to_trade=false`. The module uses broker-server calendar time, not Lagos wall-clock time. Configure pre/post windows deliberately for the EA strategy; high-impact releases default to 30 minutes before/after; FOMC, NFP and CPI use 45 minutes before/after. The native MT5 module queries a 72-hour forward window. An EA may also call `QCEconomicCalendarRefresh(_Symbol)` from its existing `OnInit` / `OnTimer` handlers for explicit diagnostics, but do not create duplicate event handlers.
6. Treat MacroLync as read-only research context. Keep technical analysis, entries/exits, broker orders, stops, sizing, native-calendar blackout enforcement and risk controls inside the EA. The compatibility MacroLyncGetSignal wrapper always sets safe_to_trade=false; it never authorizes a trade.
7. Compile in MetaEditor, resolve every compiler warning/error and validate the authenticated HTTP 200 response on a demo account before connecting a live EA.

## Private MT5 account connector

1. Apply migration `20261126165443_mt5_account_intelligence.sql` to the connected Supabase project.
2. Set separate random `MT5_ACCOUNT_INGEST_TOKEN` and `MT5_ACCOUNT_READ_TOKEN` values in Vercel Production (32+ characters each). Redeploy after setting them.
3. In MT5, allow `https://fidulync.vercel.app` in Tools → Options → Expert Advisors → Allow WebRequest.
4. Install `public/MacroLyncAccountPublisher.mq5` under MQL5/Experts, compile in MetaEditor, attach it to a chart, and set `InpAccountIngestToken` to the ingest token.
5. Open `/accounts`, enter the read token, and verify that account observation time, positions, deal history, authenticated broker quotes and closed M5/D1 candle timestamps update.
6. Verify the account mode, deposit currency, broker server and P&L against the MT5 terminal before relying on analytics.

The publisher is read-only and has no order execution functions. It sends broker quotes every 15 seconds, closed M5/D1 bars and up to 500 deal records every five minutes. Deal times are explicitly broker-server times; only the observation timestamp is UTC. Revoke the relevant Vercel token to disable ingestion or dashboard reads.

## Release gates

- npm ci succeeds with zero reported vulnerabilities.
- npm run build passes lint, TypeScript, tests and Next.js production compilation.
- /api/v1/live-quotes returns valid, timestamped bid/ask/spread observations for EURUSD, GBPUSD, XAUUSD and USDJPY.
- /api/v1/top-pairs ranks only fresh, provider-backed macro candidates and does not claim calibrated win probabilities.
- /api/v1/macro-context?symbol=EURUSD returns HTTP 200 only with the configured read-only service credential.
- MacroLync event-risk status is `DELEGATED_TO_MT5_EA`; it must never claim event risk is verified or clear. Each EA must fail closed if its native calendar query is unavailable, stale or invalid. Until the EA is rebuilt with this contract and the native module, the legacy API lockout intentionally remains active. The bridge's native-calendar check is automatic only when the updated bridge include is used; an EA that does not call the bridge before entries must call `QCIsEconomicEventLocked` itself. MT5 Strategy Tester does not support native calendar calls; historical validation requires a separately sourced, timestamped event-history replay dataset.
- The exact production deployment SHA matches the validated main commit. A successful build alone does not prove external providers are reachable.

## Security and data integrity

- Keep Supabase secret/service-role keys, provider API keys, MACRO_API_TOKEN and CRON_SECRET server-side.
- Never pass broker credentials to the app.
- Never label reference rates, delayed quotes, daily closes, weekly positioning or monthly/quarterly releases as tick-level live data.
- Missing, stale, revised, contradictory or malformed observations must be excluded from live research decisions.
- Historical validation remains unvalidated until reproducible point-in-time data vintages and out-of-sample calculations exist.
