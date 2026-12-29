# FiduLync — MacroLync Institutional Macro Research

FiduLync is a private, single-operator quantitative macro-fundamental research platform. It researches the economic, monetary-policy, positioning and cross-asset forces that influence FX and precious-metals markets.

## Governing constitution

The binding engineering and operating standard is [MacroLync Quantitative Trading Constitution V1.00](docs/MACROLYNC_QUANTITATIVE_TRADING_CONSTITUTION_V1.md). It governs all current and future compatible EAs, data integrity, fail-closed decisions, independent portfolio risk controls, validation, security and production releases.

## Product boundary

**FiduLync owns macro-fundamental research and research context. Connected EAs own trading.**

FiduLync is responsible for:
- Central-bank policy rates, policy divergence and real-policy-rate comparisons.
- Inflation, growth, labour, wages, sovereign yields and macroeconomic releases.
- CFTC Commitments of Traders positioning and crowding context.
- Economic catalysts, release timestamps, consensus/actual values where licensed and available.
- Cross-asset regime context only when source-verified observations exist.
- Currency strength, pair dossiers, macro regimes, evidence, scenario analysis and invalidation conditions.
- Read-only macro context for EAs through the protected API.

The EAs remain responsible for technical analysis, chart patterns, indicators, entry timing, order placement, stop-losses, take-profits, position sizing, exposure limits and all trade management. FiduLync does not execute orders.

The application is not a public EA storefront, customer account portal, owner console, subscription service or payment processor. Retired commercial routes remain blocked.

## Data providers

The ingestion layer prioritizes official public sources and preserves source attribution and observation dates.

| Source | Research coverage | Access |
| --- | --- | --- |
| European Central Bank (ECB) | Euro-area policy, HICP, sovereign yields and reference rates | Public API |
| Bank of England | Official Bank Rate | Public data |
| Bank of Canada | Policy rate and CPI | Public Valet API |
| Bank for International Settlements (BIS) | Cross-country central-bank rates and CPI series | Public SDMX API |
| Sveriges Riksbank | Swedish policy rate and other interest-rate series | Public REST API |
| Norges Bank | Norwegian policy rate and other interest-rate series | Public SDMX API |
| World Bank | Annual CPI fallback where higher-frequency official coverage is absent | Public API |
| CFTC | Futures-only COT positioning | Public Socrata API |
| US BLS | US CPI, unemployment and average hourly earnings | API key may be required for higher limits |
| US BEA | US national-accounts and real GDP observations | Registered API key |
| FRED / ALFRED | US macro series and historical vintages | API key; storage permission gate applies |
| ShowMyTrades public calendar | High- and medium-impact scheduled events with UTC/WAT display and validated forward coverage | Preferred no-key public adapter; third-party schedule feed with no SLA |
| FMP / Finnhub | Optional calendar fallbacks | Queried only when the corresponding key and approval gate are active; lower priority than ShowMyTrades |

Public central-bank and statistical APIs provide published economic observations, not tick-by-tick executable FX quotes. Frankfurter/ECB reference exchange rates are indicative reference rates and must never be labelled as broker bid/ask prices.

Provider health is based on observations actually present in the snapshot, not simply on the existence of an environment variable. Missing, delayed, stale, annual, reference-only and unavailable data must remain visibly distinct. The engine must not promote a partial G10 snapshot to fully verified coverage.

## Quantitative research controls

- Pair scoring requires current, provider-sourced policy and inflation observations for both currencies.
- A missing or stale essential input produces `INSUFFICIENT_EVIDENCE`, not a fabricated neutral trade signal.
- COT observations are weekly positioning context, not an entry trigger.
- Economic calendar lockouts are research context for connected EAs; EAs retain their own independent risk controls.
- Cross-asset values remain unavailable until their source, observation date and freshness can be validated.
- EIA WTI and Brent observations are assessed independently; the Brent-WTI spread is available only when both legs are fresh and share the same observation date.
- Historical regime validation remains `NOT_VALIDATED` until point-in-time data vintages, synchronized market returns and out-of-sample calculations are reproducible. No synthetic win rate, return or drawdown is published.

## Storage and refresh

The server persists:
- The latest validated global snapshot in `macro_snapshot_payloads`.
- Individual provider observations in `macro_observations`, including provider, series, region/currency, observation period/date, value, unit, retrieval/fetch UTC timestamps, cadence, source URL and deterministic source hash. Daily Treasury/Cboe, weekly EIA/CFTC, monthly releases/policy rates and quarterly GDP are assigned their release cadence.

Official release timestamps and vintage dates are stored only when actually supplied. Unknown release timestamps remain NULL; retrieval time is not substituted for release time. The source hash makes repeated ingestion idempotent while allowing revised values to be retained as new observations.
Apply `supabase/migrations/20261203120000_macro_observation_cadence_metadata.sql` to existing Supabase projects before deploying the cadence-aware persistence update.

Supabase remains private. Server-only Supabase secret/service-role credentials must never be exposed in browser code, source control or EA files. Row-level security remains enabled.

The scheduled `/api/cron/sync-macro` route requires the server-side `CRON_SECRET` bearer value. Configure the same secret independently in the Vercel Production environment and GitHub Actions secrets. The hourly GitHub workflow calls the protected route and fails visibly on non-2xx responses; sync responses include a failure stage, sanitized error code/message, and per-provider fetch/persistence status. Observation persistence is isolated by provider, and deployments made before cadence columns exist retry using the legacy observation schema and report that fallback. Daily and weekly observations use UTC business/calendar-day cadence SLAs rather than one wall-clock TTL. Macro snapshot caching is shared through Upstash when configured, with a safe process-local fallback.

Production deployment is enabled only when the GitHub Actions repository variable `DEPLOY_VERCEL` is exactly `true`. Configure `VERCEL_TOKEN` and `CRON_SECRET` as GitHub Actions secrets, and `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` as repository variables. Also configure the application's runtime secrets (including `CRON_SECRET` and Supabase credentials) in the Vercel Production environment; GitHub configuration does not populate Vercel runtime variables. The deployment workflow validates required names without printing values and targets the configured Vercel project explicitly.

## EA research-context interface

`GET /api/v2/macro-context` is the recommended read-only, authenticated EA contract. It separates `research_context` (fundamental bias, evidence status, provenance and validation state) from `execution_clearance` (authorization, account governance, kill switch and risk limit). A research direction is a fundamental bias, not a trade signal or profitability claim; MT5/account telemetry can change execution clearance but cannot rewrite research values. `GET /api/v1/macro-context` retains `schema_version: "1.0.0"` and adds deterministic `macro_bias_score`, `directional_regime`, event-lockout, kill-switch and risk-multiplier fields for existing MQL clients.

Use the dedicated `MACRO_API_TOKEN` service secret through Bearer authorization. The public MT5 include defaults to the v1 governance contract and exposes `IsMacroTradePermitted()`, `GetMacroRiskMultiplier()` and `ShouldEmergencyFlatten()`. API failures and insufficient evidence fail closed. Never reuse `CRON_SECRET` as the EA token. Do not send broker master/investor passwords or provider API keys to FiduLync or embed them in an EA.

The bridge heartbeat is designed to be called on a timer, not from `OnTick`. It sends broker-reported equity, balance, floating PnL, active-symbol spread in points, open symbols and signed base/quote lot exposure. Seven-day drawdown is calculated server-side from persisted heartbeat equity history and remains unavailable until verified history coverage exists; the EA does not submit an unverified drawdown estimate. Apply `supabase/migrations/20261204080000_macrolinc_institutional_heartbeat_telemetry.sql` before deploying these added heartbeat fields. MQL5 `WebRequest` is synchronous within the calling EA event handler, so use the bounded timeout and timer integration in the reference spec; it must not be called from a latency-sensitive tick handler.

## Read-only MT5 account intelligence

The optional Portfolio & Accounts workspace accepts a read-only snapshot publisher running inside the user's MT5 terminal. It stores broker-reported account metrics, open positions, deal history, live bid/ask quotes and closed M5/D1 OHLCV candles for private analysis. The publisher also sends broker-server-day loss telemetry to the governance ledger. Quotes publish every 15 seconds; candle and deal history refresh every 5 minutes. It does not accept broker passwords, place orders, modify positions or close trades.

- Apply `supabase/migrations/20261126165443_mt5_account_intelligence.sql`, `20261128140000_macrolinc_broker_market_data.sql` and `20261128150000_macrolinc_market_data_time_provenance.sql` before enabling the connector.
- Configure separate server-side `MT5_ACCOUNT_INGEST_TOKEN` and `MT5_ACCOUNT_READ_TOKEN` values in Vercel. Each must be a unique random secret of at least 32 characters. Never commit either value or embed the read token in the MT5 publisher.
- Install `public/MacroLyncAccountPublisher.mq5` in MT5, set its `InpAccountIngestToken` to the ingest token, and allow `https://fidulync.vercel.app` under MT5 Expert Advisors → WebRequest.
- Open `/accounts` and enter the read token to view synchronized data. The app exchanges it for a one-hour HttpOnly, Secure, SameSite=Strict cookie; the raw token is not retained in browser JavaScript storage.
- The publisher sends current account/position snapshots and up to 500 recent deal records from its configured history window every 60 seconds. Deal timestamps are retained as broker-server time because broker historical UTC offsets cannot be safely inferred. The account observation timestamp is UTC.
- Repeated deal tickets are deduplicated. Numeric P&L is shown in the account's reported deposit currency; no currency conversion is invented.

The database tables are RLS-enabled and inaccessible to anon/authenticated roles; server routes use the Supabase service role after validating endpoint-specific tokens. Revoke either token in Vercel to disable its corresponding access path. Do not paste broker master or investor passwords into MacroLync.

## Environment variables

Configure secrets only in the Vercel project environment settings, never in this repository or in ChatGPT messages.

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY` | Server-only database persistence |
| `CRON_SECRET` | Authenticates scheduled macro refresh |
| `VERCEL_TOKEN` | GitHub Actions secret used to deploy to Vercel |
| `VERCEL_ORG_ID` | GitHub repository variable identifying the Vercel team |
| `VERCEL_PROJECT_ID` | GitHub repository variable identifying the Vercel project |
| `DEPLOY_VERCEL` | Set to `true` as a GitHub repository variable to enable production deployment |
| `MACRO_API_TOKEN` | Dedicated read-only EA macro-context service token (32+ characters) |
| `MT5_ACCOUNT_INGEST_TOKEN` | Private MT5 publisher write-only ingestion token (32+ characters) |
| `MT5_ACCOUNT_READ_TOKEN` | Separate private Portfolio & Accounts read token (32+ characters) |
| `MACRO_EVENT_PRE_RELEASE_MINUTES` / `MACRO_EVENT_POST_RELEASE_MINUTES` | Optional Tier-1 event lockout window overrides; defaults are 45 minutes before and 30 minutes after release |
| `EIA_API_KEY` | Optional EIA energy data key for WTI/Brent daily observations |
| `BLS_API_KEY` | Optional BLS API v2 registration key; public v1 fallback works without a key |
| `BEA_API_KEY` | Optional BEA API key |
| `FRED_API_KEY` | Optional FRED API key |
| `FRED_DATA_STORAGE_PERMISSION_APPROVED` | Explicit approval gate for FRED storage/use in this application |
| `FINNHUB_API_KEY` | Optional calendar provider key |
| `FINNHUB_PERSONAL_PLAN_ACTIVE` | Set true only while the private personal-plan entitlement is active and its terms permit this personal use |
| `FMP_API_KEY` | Optional calendar provider key |
| `FMP_COMMERCIAL_USE_APPROVED` | Explicit provider-use approval gate |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Shared caching and telemetry |

Never set an approval flag merely because an API key exists. Confirm the provider's applicable terms, plan and data-use rights first. Twelve Data is not required for the macro-only product scope. No paid data subscription is required for the official public central-bank feeds listed above. U.S. Treasury daily nominal/TIPS yields and Cboe daily VIX closes are also ingested from public official sources without API keys; both are daily closing observations, not intraday feeds. BLS public v1 is cached conservatively when no registration key is supplied. ShowMyTrades is the preferred no-key public calendar adapter. Permission-approved FMP and Finnhub adapters are fallback candidates, in that order. FairEconomy is not queried by the current ingestion path; older persisted snapshots may retain its provider identifier as historical provenance. A verified schedule must cover at least 72 forward hours for USD/EUR/JPY/GBP/CHF. The last verified schedule is retained in the private Supabase snapshot until its forward coverage expires. High-impact pair-currency events use a configurable 45-minute pre-release / 30-minute post-release lockout by default. Calendar timestamps are normalized to UTC and displayed in Lagos WAT. A provider outage does not clear event risk unless the cached verified forward coverage remains valid.

## Verification

Production builds are gated by the automated test suite and TypeScript checking:

```bash
npm run test
npx tsc --noEmit
npm run build
```

A successful build confirms code compilation and automated tests. It does not by itself prove every external provider is currently reachable; provider health and last successful observations must be checked at runtime.

## Research disclaimer

FiduLync provides quantitative research and evidence summaries, not investment guarantees or personalized financial advice. Macro releases can be revised, delayed or misinterpreted. EAs must retain independent technical, execution, exposure and account-level risk controls.

## Release verification

The production gate is `npm run build`, which runs zero-warning ESLint, `tsc --noEmit`, the complete `npm test` suite, and the Next.js production build in sequence. Production deployment is permitted only after all four stages pass.

## Daily Macro Score & Evidence Ledger

The protected daily macro synchronization records one immutable UTC score snapshot for every supported FX pair and XAUUSD in `macrolinc_daily_score_ledger`. Each row carries its model version, directional bias, signed dossier score, macro-bias score, conviction score (where applicable), regime, evidence completeness, factor payload, source timestamps and deterministic evidence hash. A unique UTC-date/symbol/model key makes retries idempotent; the first daily prediction is never overwritten.

The dashboard's Daily Score & Evidence Ledger reads these records through `/api/macro/score-ledger`. Browser roles have no direct table privileges; the application reads through its server-only Supabase client. Reference/fallback snapshots are not admitted as validated daily scores. Missing evidence remains explicitly unavailable. Directional outcome fields remain `PENDING_OUTCOME` until synchronized, timestamped market-price observations can be independently ingested; the app does not infer forecast correctness from EA trades or indicative reference rates. Macro scores are not win probabilities.
