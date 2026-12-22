# MacroLync Universal EA Integration Contract — V1.0

## Purpose

MacroLync is designed as a strategy-neutral research, telemetry and observability platform. This contract defines a common identity and research envelope for independently developed EAs and other trading clients. It does not require an EA to use MacroLync's strategy logic and does not give MacroLync authority to place, modify or close orders.

## Compatibility principles

- **Strategy-neutral:** no required entry, exit, stop, target, sizing or position-management model.
- **Vendor-neutral:** an EA identifies itself but is not required to be developed by MacroLync.
- **Platform-aware, not platform-locked:** MT5/MQL5 is the first adapter; other clients can implement the same HTTPS/JSON contract.
- **Broker-symbol preserving:** symbols such as EURUSD.a, EURUSDm, BTCUSD or broker-specific names must be transmitted unchanged. Research mapping, if available, must be explicit and returned as metadata; never silently rewrite an instrument.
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

## Universal research endpoint\n\n`POST /api/v4/research-context` accepts the versioned JSON request envelope with a Bearer token or `x-macro-key` header. The response preserves the exact broker `symbol`. If the broker symbol is suffixed or non-standard, the client must supply an explicit `research_symbol` mapping (currently limited to the configured supported research universe); otherwise the response is `UNAVAILABLE` with no guessed mapping. The route applies bounded JSON parsing, timestamp validation, per-client rate limiting and the existing authenticated macro research pipeline. It never returns execution clearance or order instructions.\n\n## Universal telemetry endpoint

`POST /api/v4/ea-telemetry` accepts the transport-neutral `1.0.0` telemetry envelope for MT5, MT4, cTrader, FIX gateways and custom clients. Each authenticated MacroLync API client can register multiple EA instances, keyed by client, platform, EA ID and instance ID; magic number is optional metadata and is never the identity key. The payload includes broker/account observations, portfolio totals, broker-specific symbols and a bounded metrics dictionary.

The endpoint applies server-side client authentication, per-client rate limiting, bounded JSON parsing, strict schema validation and a narrow timestamp window. Account references are hashed with the authenticated client ID before persistence. Passwords and broker credentials must never be sent. The database writes use a service-role-only atomic RPC and append-only snapshots with request-ID idempotency. Telemetry is labelled `EA_REPORTED_NOT_INDEPENDENTLY_VERIFIED`; it is monitoring evidence, not broker-verified truth and never authorizes execution.

## Research response

Responses are versioned and include request correlation, generation time, the exact broker symbol, the explicit research symbol (if mapped), availability state, integrity status and limitations. The research context retains the upstream source provenance and freshness metadata; the wrapper does not relabel stale or published observations as live. Each feature must distinguish observation time, publication time and retrieval time when those concepts apply. Freshness values are LIVE, DELAYED, LATEST_PUBLISHED, CACHED, STALE, DERIVED or UNAVAILABLE. A fresh API response must never make an old underlying observation appear live.

## Telemetry envelope

A future universal telemetry endpoint should accept optional, explicitly supported fields:
- account identity (masked at display and hashed at rest where feasible), broker/server, account currency and environment;
- balance, equity, margin, free margin and timestamp;
- open positions, orders and closed-deal summaries with symbol, side, volume, P/L and costs;
- EA identity per instance and per-position attribution;
- source terminal timestamp and server timestamp.

Every field is optional unless the endpoint's declared schema version marks it required. Unsupported or absent data must be omitted or marked unavailable, not filled with zero. Validate bounded payload size, numeric finiteness, timestamp freshness, authentication, idempotency and per-client rate limits. Never accept investor passwords or broker trading credentials.

## Endpoint separation

- Research distribution is read-only and must not contain execution clearance or order instructions.
- Telemetry ingestion records observations; it must not silently mutate trading policy.
- Governance, if ever exposed, must be a separate, explicit opt-in contract with independently documented authority, user settings, audit trail and local enforcement boundary.

## Implementation status

The repository now contains authenticated POST research and telemetry envelopes at `/api/v4/research-context` and `/api/v4/ea-telemetry`, a read-only MT5 research sidecar/cache, the legacy MT5 telemetry sidecar, and shared TypeScript validators. The universal telemetry endpoint is platform-neutral at the HTTPS/JSON and database-contract layers; actual vendor/platform adapter implementation and terminal certification remain separate qualification work. Current macro research mapping is limited to the configured supported symbol universe. They do not yet constitute complete universal multi-platform telemetry ingestion, adapter certification or production qualification. The existing telemetry route still has MT5-shaped fields and account assumptions; it must not be advertised as universal until a versioned generic ingestion path and persistence model are implemented and tested.

## Compatibility qualification checklist

1. An EA with no MacroLync dependency can implement the documented HTTPS request and parse only fields it understands.
2. A broker suffix or non-FX symbol is preserved exactly; unsupported research returns explicit UNAVAILABLE/PARTIAL.
3. Multiple EA IDs and instances on one account remain distinguishable.
4. One unavailable research feed does not corrupt or overwrite a prior complete cache.
5. Research delivery has no order APIs and cannot change EA execution state.
6. Data provenance and source freshness remain visible end-to-end.
7. Authentication, revocation, rate limits, replay/idempotency and payload bounds are tested.
8. MQL5 adapters compile in MetaEditor and are demo-tested; other platform adapters pass equivalent contract tests.
