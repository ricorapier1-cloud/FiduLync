# FiduLync Personal Quant Edition — production and operations checklist

This runbook describes the private MacroLync research terminal. It is not a storefront or commercial launch checklist.

## Product boundary

- MacroLync researches macroeconomic releases, policy rates, inflation, growth, labour, yields, CFTC positioning, approved economic events and cross-asset regimes.
- Connected MT5 EAs own technical analysis, entry/exit logic, broker orders, position sizing, stops, targets and account-level risk enforcement.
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
- Calendar ingestion tries permission-approved FMP and Finnhub adapters before the public FairEconomy weekly feeds. A schedule is verified only when the provider response is schema-valid, its forward window covers at least 72 hours, and the coverage scope includes USD/EUR/JPY/GBP/CHF. A valid empty event array is treated as a verified zero-event schedule; malformed or failed responses are not. The last verified schedule is retained in the private Supabase macro snapshot until its forward coverage falls below 72 hours. Only simultaneous adapter failure plus expired cached coverage, or a verified high-impact event for the pair currencies inside its blackout, sets the calendar lockout. FOMC/NFP/CPI use ±45 minutes; other Tier-1 events use ±30 minutes.
- Do not set a provider approval flag merely because an API key exists. Confirm applicable personal-plan, caching, display and storage rights first.

## MT5 bridge setup (when a laptop is available)

1. Include public/mql5/MacroLyncBridge.mqh in the EA.
2. Set InpMacroEndpoint to https://fidulync.vercel.app/api/v1/macro-context.
3. Set InpMacroApiToken to the dedicated MACRO_API_TOKEN value. Never use CRON_SECRET.
4. In MT5, open Tools → Options → Expert Advisors and allow WebRequest to https://fidulync.vercel.app.
5. Call MacroLyncGetMacroContext(symbol, context). Require macroConvictionScore >= 65, liquidityWindowActive=true (07:00–11:30 UTC London or 12:00–16:30 UTC New York), regimeAlignment=ALIGNED, fresh pair-specific calendar verification, and the existing point-in-time / strategy-validation gates. Treat a null conviction score, missing required factor, VIX multiplier 0, unverified calendar, or news_lockout=true as ABSTAIN. Macro conviction is a deterministic factor score, not a win probability.
6. Keep technical analysis, entries/exits, broker orders, stops, sizing and risk controls inside the EA. The compatibility MacroLyncGetSignal wrapper always sets safe_to_trade=false; it never authorizes a trade.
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
- Calendar-unavailable and insufficient-evidence states remain fail-closed.
- The exact production deployment SHA matches the validated main commit. A successful build alone does not prove external providers are reachable.

## Security and data integrity

- Keep Supabase secret/service-role keys, provider API keys, MACRO_API_TOKEN and CRON_SECRET server-side.
- Never pass broker credentials to the app.
- Never label reference rates, delayed quotes, daily closes, weekly positioning or monthly/quarterly releases as tick-level live data.
- Missing, stale, revised, contradictory or malformed observations must be excluded from live research decisions.
- Historical validation remains unvalidated until reproducible point-in-time data vintages and out-of-sample calculations exist.

## Relative-value and cadence controls

- BEA quarterly GDP uses quarter-end period parsing and a 105-calendar-day freshness ceiling. BLS CPI/NFP and monthly PCE use 45 days. CFTC weekly COT uses 10 days. Daily Treasury nominal/TIPS yields and Cboe VIX require observations within three business days; policy-rate observations use a ten-business-day bound.
- Provider telemetry records adapter-response latency in milliseconds. An unconfigured provider is shown as not configured; a failed request still records its measured response time.
- The G8 relative-value matrix is evidence-gated. A currency score is withheld unless provider-sourced 2Y and 10Y yields, policy rate, 12-month forward policy path and a current CFTC percentile (at least 52 observations) are all present. No policy-path or sovereign-yield proxy is silently substituted. Until these feeds are connected, macroConvictionScore remains null and the EA must abstain.
- VIX risk multiplier: below 20 = 1.0x; 20–27.99 = 0.5x; 28 or higher = 0.0x lockout. COT percentile at or above 90 or at or below 10 is flagged as extreme crowding and down-weighted.
- /api/v1/mt5-status requires the private MT5_ACCOUNT_READ_TOKEN bearer credential. The account-link page validates this token before connecting and reports the latest heartbeat and broker telemetry. The read token is never placed in the MT5 publisher.
