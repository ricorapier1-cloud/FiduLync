# MacroLync Read-Only Research Speed Layer — V1.0

## Status and boundary

This is the first implementation slice of the MacroLync Speed Layer. It adds a separate, timer-polled research distributor and a network-free local cache reader for compatible MT5 EAs.

MacroLync remains observational. This interface distributes research context only. It does not issue trading permissions, risk ceilings, entry restrictions, position-management instructions or broker commands. EAs retain all strategy, execution and local protection responsibilities.

## Components

- `GET /api/v4/research-context?symbol=EURUSD`: authenticated, rate-limited research-only endpoint. It reuses the existing V2 authentication and research-context builder, then returns only the `research_context` object. It deliberately omits `execution_clearance`.
- `mql5/MacroLync_ResearchBridge_V1_0.mq5`: optional MT5 sidecar. It fetches configured symbols on `OnTimer` only and writes complete snapshots to the MT5 common files directory.
- `mql5/MacroLync_ResearchCache.mqh`: network-free include for trading EAs to read and freshness-check cached research snapshots.
- Matching copies under `public/mt5/` are the downloadable distribution artifacts.

The research distributor is separate from the existing account telemetry bridge. Operators may run both sidecars. Neither places, modifies or closes orders.

## Data flow

1. The research bridge calls `/api/v4/research-context` using a dedicated Macro API client token.
2. The API authenticates through the existing `MACRO_API_CLIENT_KEYS` or backward-compatible `MACRO_API_TOKEN` configuration and inherits V1/V2 rate limiting.
3. The endpoint validates the V2 response and returns a compact envelope with schema version `4.0.0`, symbol, generation timestamp and the research-only object.
4. The bridge checks schema, symbol, timestamp and required research object.
5. The bridge writes a temporary file, closes it, then replaces the previous complete snapshot. Failed or invalid updates leave the previous file untouched.
6. A trading EA reads the local file through the network-free include. It can reject an expired transport snapshot without making an HTTP request.

## MT5 files and installation

Copy:

- `MacroLync_ResearchBridge_V1_0.mq5` to `MQL5/Experts/`.
- `MacroLync_ResearchCache.mqh` to `MQL5/Include/`.

In MT5 Desktop, add `https://fidulync.vercel.app` to **Tools → Options → Expert Advisors → Allow WebRequest for listed URL**.

Set `InpMacroApiToken` on the research bridge to a dedicated API token configured server-side as `MACRO_API_TOKEN` or a unique client token in `MACRO_API_CLIENT_KEYS`. Do not use the telemetry ingest token as a substitute. Keep the token in the MT5 input and never commit it or share it in screenshots or logs.

Default polling is 60 seconds for EURUSD, USDJPY, GBPUSD and XAUUSD. The API rate limit and source-provider cadence still apply. The bridge's HTTP timeout is bounded to a maximum of five seconds per symbol. It runs in its own EA event handler; no external call is made by the trading EA's `OnTick`.

Example local read:

```mql5
#include <MacroLync_ResearchCache.mqh>

void ReadMacroResearch()
{
   string snapshot;
   long generatedAt = 0;
   if(!MLR_GetFreshResearchSnapshot(_Symbol, snapshot, generatedAt, 900))
   {
      Print("MacroLync research snapshot is unavailable or expired.");
      return;
   }

   // Parse only the research_context fields your EA actually understands.
   // This is research information, not an entry signal or execution permission.
}
```

The common-file cache is shared by MT5 terminals on the same machine. It is not shared between separate VPS hosts. Each host needs its own research bridge instance and local cache.

## Freshness and provenance

`generated_at_unix` measures the age of the distributed snapshot, not the age of every underlying economic observation. EAs must inspect the nested research provenance, confidence, validation and calendar fields before using a value. The endpoint does not convert delayed, cached, derived or unavailable inputs into live data.

A transport snapshot can be recent while its source observations are older by design (for example, weekly COT or monthly inflation). Source cadence and publication timestamps remain authoritative.

The cache reader returns the raw envelope so each EA can choose the research fields it understands. It does not parse or enforce strategy-specific rules.

## Failure behaviour

- HTTP, authentication, provider or rate-limit failure: keep the last complete local snapshot unchanged.
- Malformed response, wrong symbol, unsupported schema or invalid timestamp: reject the update.
- Expired local snapshot: `MLR_GetFreshResearchSnapshot` returns false.
- Missing local file: return false; the EA decides whether the absent research is relevant to its own strategy.
- Cloud or bridge outage: the trading EA continues local signal and existing-position management. It must not block `OnTick` waiting for this service.

## Security and limitations

- API tokens are secrets and must be unique, revocable and server-configured.
- The endpoint returns no account login, investor password, broker credential or execution clearance.
- The cache is local plaintext in MT5's common files directory. Use a trusted machine/VPS and filesystem access controls.
- This is an MT5/MQL5 source addition. Static repository tests do not prove MetaEditor compilation. Compile the bridge and include in MetaEditor and validate on a demo terminal before relying on them.
- The bridge uses MQL5 `WebRequest`, which is synchronous in its own timer handler. It is deliberately never called from a trading EA's `OnTick`; its maximum configured wait is bounded per symbol.
- No latency, uptime, trading edge or profitability guarantee is made.

## Release acceptance

Before production use, verify:
1. API authentication and per-client rate limiting.
2. Correct research-only response and absence of execution-clearance fields.
3. MetaEditor compilation of both MQL5 files.
4. Cache atomic replacement and rejection of malformed, wrong-symbol and expired snapshots.
5. Network outage while an EA continues local position management.
6. VPS-specific latency and resource use under concurrent EA load.
