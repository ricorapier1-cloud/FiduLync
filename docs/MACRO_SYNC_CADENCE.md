# Macro synchronization cadence contract

This document records every active scheduler for macro refresh. No schedule frequency is changed by this contract.

## Scheduled jobs

| Scheduler | Schedule (UTC) | Work performed |
| --- | --- | --- |
| Vercel /api/cron/sync-macro-events | Every 15 minutes (*/15 * * * *) | Calls getMacroSnapshot(true), forcing a full macro-provider snapshot refresh (not merely a calendar-only fetch). It requires a verified calendar with at least 72 hours of forward coverage and persists Tier-1 event snapshots. If calendar verification fails, event-snapshot persistence is skipped and the response records the reason. |
| Vercel /api/cron/sync-macro | Daily at 06:00 (0 6 * * *) | Calls the full macro synchronization route: forced provider snapshot refresh, normalized observation persistence, daily macro score-ledger publication, matured score-outcome persistence, and freshness/self-audit reporting. |
| GitHub Actions .github/workflows/hourly-macro-sync.yml | Hourly at minute 0 (0 * * * *) | Calls the same protected /api/cron/sync-macro route. It performs the same full refresh, observation persistence, idempotent daily score-ledger publication, outcome persistence, and audit work. The workflow retries transient HTTP failures up to three times. |

The effective regular full-provider refresh is every 15 minutes through the Vercel event route; the hourly GitHub workflow independently invokes the broader main synchronization route, and Vercel invokes that route once daily at 06:00 UTC. The daily score ledger is idempotent by UTC date/symbol/model, so the hourly route invocation does not create multiple daily score records. The 06:00 Vercel cron remains an additional scheduled invocation, not the only daily-score publisher.

## Freshness and fail-closed behavior

- The shared macro snapshot cache TTL is 900 seconds (15 minutes), but both Vercel cron routes explicitly call getMacroSnapshot(true), requesting an upstream refresh rather than relying on an ordinary cache hit. The GitHub workflow calls the main route, which also uses this forced-refresh path.
- Calendar verification has a strict maximum retrieval age of 15 minutes, requires a provider source, a valid retrieval timestamp, at least 72 hours of forward coverage, and coverage for USD/EUR/JPY/GBP/CHF.
- If a calendar refresh fails or the verified calendar exceeds 15 minutes, isForwardCalendarVerified returns false. Pair event-risk evaluation then fails closed with lockoutActive: true; the system does not silently continue using an expired calendar.
- Macro observation freshness is data-publication-aware, not a demand for new values every 15 minutes: daily series allow up to 3 business days, policy-rate series 45 calendar days, monthly inflation 45 days, weekly series 12 days, quarterly series 105 days, and annual series 400 days. These thresholds represent publication cadence and are enforced by freshnessCadence.ts.
- Provider-health policy separately classifies retrieval age: DAILY fresh/stale limits are 3/6 days, WEEKLY 12/24 days, MONTHLY 45/90 days, and EVENT 6/24 hours. The provider-health monitor is a separate persisted telemetry concern; serving a cache or snapshot does not count as an upstream success.

## Audit decision

The 15-minute event route refreshes the full macro snapshot, so the daily Vercel cron does not create a rates/calendar refresh gap. The hourly GitHub workflow is a second invocation of the broader main route, not evidence that the Vercel cron itself runs hourly. The calendar's 15-minute maximum retrieval age aligns with the recurring event-route cadence. If a scheduled invocation is delayed, skipped, or the upstream calendar fails, the calendar becomes unverified and event risk fails closed rather than treating stale data as current.

The hourly workflow is retained because it is explicitly present in repository automation and README operating documentation. No scheduler frequency was increased. Contract tests pin all three triggers, their route wiring, and the freshness/fail-closed relationship in tests/macro-cron-cadence-contract.test.mjs.
