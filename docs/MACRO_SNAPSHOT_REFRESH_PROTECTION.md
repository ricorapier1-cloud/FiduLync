# Macro snapshot refresh protection

## Public snapshot reads

Ordinary `GET /api/macro/snapshot` requests do not consult the manual-refresh throttle. They continue to use the existing cached snapshot path and return the current snapshot as before.

## Manual forced refresh

A request with `?force=true` must first acquire the single shared Upstash key `macro:manual-force-refresh:v1` using Redis `SET NX EX 60`.

- First successful acquisition: refresh is allowed.
- Existing key: return HTTP 429 with `forcedRefreshDeferred: true` and `Retry-After: 60`.
- Missing credentials, Redis initialization failure, or Redis request failure: return HTTP 503 with `forcedRefreshDeferred: true`.

**Fail-safe choice:** defer forced refresh with HTTP 503 when the persistent global throttle is unavailable. There is deliberately no per-instance fallback. An instance-local allowance cannot enforce a global 60-second limit across Vercel instances, so failing closed is safer than risking an upstream refresh storm. Ordinary snapshot reads remain available during this condition.

## Request coalescing

Cache requests are coalesced by key and refresh intent:

- Forced requests join an existing forced request, otherwise they start a forced upstream load.
- Ordinary requests join an in-flight forced request when present; otherwise they join/start an ordinary request.
- An in-flight ordinary request never satisfies a later forced request.

This preserves duplicate suppression for concurrent forced refreshes while ensuring the scheduled macro synchronization path, which calls `getMacroSnapshot(true)`, cannot be silently satisfied by an older ordinary in-flight load.
