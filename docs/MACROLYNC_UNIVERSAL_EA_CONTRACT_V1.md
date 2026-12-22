# MacroLync Universal EA Integration Contract — V1.0

## Purpose

MacroLync is designed as a strategy-neutral research, telemetry and observability platform. This contract defines a common identity and research envelope for independently developed EAs and other trading clients. It does not require an EA to use MacroLync's strategy logic and does not give MacroLync authority to place, modify or close orders.

## Compatibility principles

- **Strategy-neutral:** no required entry, exit, stop, target, sizing or position-management model.
- **Vendor-neutral:** an EA identifies itself but is not required to be developed by MacroLync.
- **Platform-aware, not platform-locked:** MT5/MQL5 is the first adapter; other clients can implement the same HTTPS/JSON contract.
- **Broker-symbol preserving:** symbols such as EURUSD.a, EURUSDm, EURUSD#, BTCUSD or broker-specific names must be transmitted unchanged. Research mapping, if available, must be explicit and returned as metadata; never silently rewrite an instrument.
- **Optional research:** clients request only the context they can interpret. Missing or stale context is represented explicitly.
- **Observational by default:** telemetry and research are separate from optional user-configured governance. No hidden trade-count, lot-size, drawdown or loss limits.

## Identity envelope

Every client instance should identify itself using:
- `ea_id`: stable product identifier;
- `ea_version`: deployed version;
- `instance_id`: unique installation/instance identifier;
- `platform`: e.g. MT5, cTrader, FIX, custom;
- optional `vendor`, `strategy_label`, and `magic_number`.

Do not use magic number as the sole EA identity: multiple products can share a magic number and one EA can use multiple magic numbers. The instance ID and EA ID are the primary identity pair.

## Research request

```json
{
  "contract_version": "1.0.0",
  "request_id": "client-generated-unique-id",
  "client_timestamp_utc": "2026-12-22T10:00:00Z",
  "symbol": "EURUSD.a",
  "platform": "MT5",
  "ea": {
    "ea_id": "vendor.product",
    "ea_version": "2.4.1",
    "instance_id": "installation-generated-id",
    "platform": "MT5",
    "strategy_label": "private strategy"
  },
  "requested_features": ["policy_divergence", "real_yield_differential", "event_risk"]
}
```

The example is illustrative. Credentials must be sent in authorization headers, never in the JSON body, URL, logs or source control.

## Universal research endpoint

`POST /api/v4/research-context` accepts the versioned JSON request envelope with a Bearer token or `x-macro-key` header. The response preserves the exact broker `symbol`. If the broker symbol is suffixed or non-standard, the client must supply an explicit `research_symbol` mapping (currently limited to the configured supported research universe); otherwise the response is `UNAVAILABLE` with no guessed mapping. The route applies bounded JSON parsing, timestamp validation, per-client rate limiting and the existing authenticated macro research pipeline. It never returns execution clearance or order instructions.

## Universal telemetry endpoint

`POST /api/v4/ea-telemetry` accepts the transport-neutral `1.0.0` telemetry envelope for MT5, MT4, cTrader, FIX gateways and custom clients. Each authenticated MacroLync API client can register multiple EA instances, keyed by client, platform, EA ID and instance ID; magic number is optional metadata and is never the identity key. The private Bridge Desk can display the latest observations across the owner's registered clients after a separate account-read session is established. The payload includes broker/account observations, portfolio totals, broker-specific symbols and a bounded metrics dictionary.

The endpoint applies server-side client authentication, per-client rate limiting, bounded JSON parsing, strict schema validation and a narrow timestamp window. The private owner dashboard has a separate account-read-token gate and does not expose the cross-client query to public clients. Account references are HMAC-hashed with a server-side secret and the authenticated client ID before persistence. Passwords, investor passwords, API keys and broker credentials are not accepted or needed. The database writes use a service-role-only atomic RPC and append-only snapshots with request-ID idempotency; exact retries are serialized and cannot advance the instance heartbeat. Telemetry is labelled `EA_REPORTED_NOT_INDEPENDENTLY_VERIFIED`; it is monitoring evidence, not broker-verified truth and never authorizes execution.

## Client credential provisioning

Add unique, high-entropy credentials to the Vercel server environment variable `MACRO_API_CLIENT_KEYS` as JSON. Example shape (placeholder only):

```json
{"ea-alpha":{"token":"<unique-random-secret-at-least-32-characters>"},"ea-beta":{"token":"<another-unique-random-secret-at-least-32-characters>"}}
```

Use one token per EA integration/client ID. Send it at runtime in `Authorization: Bearer <token>` or `x-macro-key`. Store the token in protected platform inputs or a secure companion service; never hard-code it into distributed source files, commit it, or place it in URLs or telemetry bodies. A legacy single-client `MACRO_API_TOKEN` remains supported. Configure `MACROLYNC_ACCOUNT_REFERENCE_HASH_KEY` as a separate high-entropy server secret where possible; the API falls back to the existing server-side Macro API secret if it is absent. The private Bridge Desk uses the existing `MT5_ACCOUNT_READ_TOKEN` browser session and does not reveal EA API tokens.

## Research response

Responses are versioned and include request correlation, generation time, the exact broker symbol, the explicit research symbol (if mapped), availability state, integrity status and limitations. The research context retains the upstream source provenance and freshness metadata; the wrapper does not relabel stale or published observations as live. Each feature must distinguish observation time, publication time and retrieval time when those concepts apply. Freshness values are LIVE, DELAYED, LATEST_PUBLISHED, CACHED, STALE, DERIVED or UNAVAILABLE. A fresh API response must never make an old underlying observation appear live.

## Telemetry envelope

The implemented `1.0.0` intake requires request ID, UTC client timestamp, EA identity, broker object (name/server optional), account reference and currency, balance/equity/margin/free margin, portfolio open-position count and floating P/L, symbols, and a bounded metrics object. Unsupported metrics should be omitted rather than represented by fabricated zeroes. Account references are HMAC-hashed before storage; raw account references are not stored. A dedicated `MACROLYNC_ACCOUNT_REFERENCE_HASH_KEY` is preferred; the existing server-side Macro API secret is used only as a backward-compatible fallback. Passwords, investor passwords, API keys and broker credentials are not accepted or needed.

The request body has this exact shape (values are illustrative):

```json
{
  "contract_version": "1.0.0",
  "request_id": "instance-01:000042",
  "client_timestamp_utc": "2026-12-22T11:45:00Z",
  "ea": {
    "ea_id": "vendor.strategy",
    "ea_version": "2.4.1",
    "instance_id": "instance-01",
    "platform": "cTrader",
    "vendor": "Vendor",
    "strategy_label": "Trend model"
  },
  "broker": { "name": "Example Broker", "server": "Live-01" },
  "account": {
    "reference": "broker-account-reference",
    "currency": "USD",
    "balance": 10000,
    "equity": 9985,
    "margin": 750,
    "free_margin": 9235
  },
  "portfolio": { "open_positions": 2, "floating_pnl": -15 },
  "symbols": ["EURUSD.a", "XAUUSDm"],
  "metrics": { "spread_points": 1.2, "volatility_z": 0.8, "hedging_enabled": true }
}
```

The server returns HTTP 202 with `TELEMETRY_ACCEPTED` after a new snapshot is committed, or `DUPLICATE_IGNORED` for an exact request-ID replay. The returned source-quality label is never a broker-verification claim.

`GET /api/v4/ea-telemetry` returns only the authenticated client's latest observation per registered EA instance, optionally filtered by platform or EA ID, with a bounded result count. It returns FRESH only when the instance heartbeat is no more than 60 seconds old; otherwise it reports STALE. All records remain labelled `EA_REPORTED_NOT_INDEPENDENTLY_VERIFIED`.

## MQL5 reference adapter

The repository includes `mql5/MacroLyncUniversalTelemetry.mqh` and the standalone `mql5/MacroLync_UniversalTelemetryBridge_V1_0.mq5`. The bridge polls on a timer (minimum 60 seconds), reports MT5 account and portfolio observations to the universal endpoint, preserves supported broker symbol names, and performs no order operations. It uses the assigned client token as a protected EA input and requires the terminal's WebRequest allow-list to include the MacroLync HTTPS host. It can run alongside a trading EA without changing that EA's strategy or execution logic.

MetaEditor compilation and demo-terminal tests have not yet been performed; the reference adapter is source-complete but not platform-certified.

## Endpoint separation

- Research distribution is read-only and must not contain execution clearance or order instructions.
- Telemetry ingestion records observations; it must not silently mutate trading policy.
- Governance, if ever exposed, must be a separate, explicit opt-in contract with independently documented authority, user settings, audit trail and local enforcement boundary.

## Implementation status

The repository contains authenticated POST research and POST/GET universal telemetry endpoints, a platform-neutral EA identity and append-only telemetry schema, a read-only MT5 research sidecar/cache, the legacy MT5 telemetry sidecar, and shared validators. The universal telemetry API and persistence contract are implemented. An MQL5 reference telemetry adapter is included but still needs MetaEditor compilation and demo qualification. MT4, cTrader, FIX and other vendor/platform-specific client adapters, database migration application and production qualification remain outstanding. Current macro research mapping is limited to the configured supported symbol universe. The legacy MT5 telemetry route remains MT5-shaped for backward compatibility.

## Compatibility qualification checklist

1. An EA with no MacroLync dependency can implement the documented HTTPS request and parse only fields it understands.
2. A broker suffix or non-FX symbol is preserved exactly; unsupported research returns explicit UNAVAILABLE/PARTIAL.
3. Multiple EA IDs and instances on one account remain distinguishable.
4. One unavailable research feed does not corrupt or overwrite a prior complete cache.
5. Research delivery has no order APIs and cannot change EA execution state.
6. Data provenance and source freshness remain visible end-to-end.
7. Authentication, revocation, rate limits, replay/idempotency and payload bounds are tested.
8. MQL5 adapters compile in MetaEditor and are demo-tested; other platform adapters pass equivalent contract tests.
