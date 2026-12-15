# MT5 Investor-Session Account Link

## Purpose

Allow MacroLync to monitor MT5 demo and future live accounts through an MT5 terminal authenticated with the broker-issued investor (read-only) password.

## Security decision: investor passwords never enter MacroLync

The investor password is entered only into the official MetaTrader 5 terminal login dialog. It must never be collected by the MacroLync web UI, sent to Vercel, stored in Supabase, saved in browser storage, written to logs, or committed to source control. The master trading password is never requested.

MacroLync uses the existing two-token separation:

- `MT5_ACCOUNT_INGEST_TOKEN`: terminal publisher → account ingestion API.
- `MT5_ACCOUNT_READ_TOKEN`: private dashboard → account read API.

These tokens are independent of the broker's master and investor passwords. Keep them server-side except where the publisher's ingest token is configured as an MT5 EA input. Rotate them if exposed.

## Data flow

1. The operator signs into a dedicated MT5 Desktop terminal using the account login, exact broker server and investor password.
2. The existing `MacroLyncAccountPublisher.mq5` runs in that investor-authenticated terminal.
3. The publisher sends account metadata, balance/equity/margin, open positions, deal history and broker-server-day statistics over HTTPS to `/api/v1/account-sync`.
4. The ingestion route validates the dedicated ingest token and stores account snapshots/deals in the existing Supabase account tables.
5. The private `/accounts` dashboard reads those snapshots using the separate account-read token.
6. The EA heartbeat remains a separate telemetry source. Account snapshots and execution-governance heartbeats must not be conflated.

The publisher contains no order placement, modification or close functions. It is a data publisher only.

## Demo and live isolation

- DEMO snapshots may be stored and displayed for research, account history and forward validation.
- A DEMO account must never satisfy a REAL-account governance heartbeat or clear a live execution gate.
- REAL account linking remains monitoring-only by default. Any future live execution requires separate explicit owner authorisation and all research/engineering gates.
- Account identity is based on broker server plus account login; do not merge balances, PnL, histories or risk states across accounts.
- A missing, stale or mismatched snapshot is UNVERIFIED, not healthy.

## Terminal setup

1. In MT5 Desktop, use Tools → Options → Server → Change and select the investor-password option to set/change the investor password. Exact menu wording can vary by terminal version.
2. Keep the master password private.
3. Open a separate MT5 terminal instance and sign into the intended account using the investor password and exact broker server.
4. Confirm the terminal is in investor/read-only mode.
5. Attach `MacroLyncAccountPublisher.mq5` to a chart in that terminal.
6. Configure the existing private `MT5_ACCOUNT_INGEST_TOKEN` in the publisher input and allow WebRequest to `https://fidulync.vercel.app`.
7. Keep the terminal online and verify fresh observed/received timestamps on the MacroLync Account Link page.

**Never switch the terminal instance used by Integrated Quant_Core into investor mode.** Doing so replaces that terminal's login session and prevents that session from trading. Use a separate terminal instance for read-only monitoring, particularly for future live accounts.

The MT5 Android application can log in with investor authentication for manual viewing, but it cannot host the MQL5 publisher EA. Automated publishing requires MT5 Desktop on Windows or a suitable Windows VPS.

## Status semantics

- `NOT_CONNECTED`: no publisher snapshot has been received.
- `AWAITING_FIRST_SYNC`: dashboard authentication is valid, but no account snapshot exists.
- `CONNECTED_READ_ONLY`: a fresh snapshot is arriving from the dedicated read-only publisher session; this label describes the connector's role and does not independently attest broker-side investor permissions.
- `STALE`: last snapshot is outside the freshness threshold.
- `DISCONNECTED`: operator has disconnected the dashboard session or stopped the publisher.
- `INVALID_TOKEN`: private ingestion/read token validation failed.

Do not infer investor authentication solely from `ACCOUNT_TRADE_ALLOWED=false`: MetaTrader documents multiple reasons why trading permission can be false. If the terminal does not expose a definitive investor-session indicator, display the access mode as operator-confirmed rather than broker-verified.

## Operational boundaries

- Investor access is read-only, but it exposes sensitive account balances, positions and trading history. Protect the terminal, VPS, ingest token and account-read token accordingly.
- Use HTTPS, bounded payloads, timing-safe token checks, no-store responses, redacted logs and private server-side database access.
- Do not create a credential table for investor passwords.
- Do not treat account snapshots as a substitute for current EA execution heartbeat, nor treat the heartbeat as a complete trade-history feed.
- Keep demo and live account records distinct.
- Revoke/rotate the investor password through MT5 if the terminal or VPS is compromised; rotate MacroLync tokens independently.
- MQL5 compilation, broker connection and live terminal publishing must be tested in MetaEditor/MT5 Desktop. A web build alone does not verify the terminal integration.
