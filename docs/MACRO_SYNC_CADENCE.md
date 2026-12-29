# Macro synchronization cadence contract

This document records the intended Vercel schedule and the work performed by each job. The schedules are deliberately unchanged.

## Scheduled jobs

| Job | Schedule (UTC) | Responsibility |
| --- | --- | --- |
| `/api/cron/sync-macro-events` | Every 15 minutes (`*/15 * * * *`) | Calls `getMacroSnapshot(true)`, which forces a full macro-provider snapshot refresh (not merely a calendar-only fetch). It then requires a verified calendar with at least 72 hours of forward coverage and persists Tier-1 event snapshots. If calendar verification fails, persistence is skipped and the response records the reason. |
| `/api/cron/sync-macro` | Daily at 06:00 (`0 6 * * *`) | Also forces a full macro-provider snapshot refresh, then performs the broader daily work: normalized observation persistence, daily macro score ledger publication, matured score-outcome persistence, and freshness/self-audit reporting. |

The 15-minute event job is therefore the regular full-snapshot refresh cadence. The daily job is a once-daily persistence and scoring pass in addition to that refresh; it is not the only refresh of rates or calendar data.

## Freshness and fail-closed behavior

- The shared macro snapshot cache TTL is 900 seconds (15 minutes), but both cron routes explicitly call `getMacroSnapshot(true)`, so scheduled invocations request an upstream refresh rather than relying on an ordinary cache hit.
- Calendar verification has a strict maximum retrieval age of 15 minutes, requires a provider source, a valid retrieval timestamp, at least 72 hours of forward coverage, and coverage for USD/EUR/JPY/GBP/CHF.
- If a calendar refresh fails or the verified calendar exceeds 15 minutes, `isForwardCalendarVerified` returns false. Pair event-risk evaluation then fails closed with `lockoutActive: true`; the system does not silently continue using an expired calendar.
- Macro observation freshness is data-publication-aware, not a demand for new values every 15 minutes: daily series allow up to 3 business days, policy-rate series 45 calendar days, monthly inflation 45 days, weekly series 12 days, quarterly series 105 days, and annual series 400 days. These thresholds represent publication cadence and are enforced by `freshnessCadence.ts`.
- Provider-health policy currently classifies retrieval age separately: DAILY fresh/stale limits are 3/6 days, WEEKLY 12/24 days, MONTHLY 45/90 days, and EVENT 6/24 hours. The provider-health monitor is a separate persisted telemetry concern; the schedule itself does not make a cache serve count as an upstream success.

## Audit decision

Daily macro sync plus a 15-minute event snapshot does not create a designed calendar or rates refresh gap: the 15-minute route calls the same forced full-snapshot refresh used by the daily route. The calendar's 15-minute maximum age aligns with that cadence. If a scheduled invocation is delayed, skipped, or the upstream calendar fails, the calendar becomes unverified and event risk fails closed rather than treating the stale feed as current.

No schedule frequency was increased. The daily 06:00 UTC cadence remains responsible for daily ledger/outcome work; the every-15-minute cadence remains responsible for recurring full provider refresh and Tier-1 event snapshotting. These exact schedules are pinned by `tests/macro-cron-cadence-contract.test.mjs`.
