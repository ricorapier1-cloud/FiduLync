# MacroLync Commercial MVP — Milestone 1 database design

## Deployment gate

This migration is committed as source only. **Do not apply it to production** until the owner confirms a verified Supabase backup/PITR recovery point. No hosted schema changes are part of this milestone.

## Files

- \`supabase/migrations/20270102120000_macrolync_commercial_mvp.sql\`
- \`tests/macrolync-commercial-migration.test.mjs\`

## Tables and behavior

- Extends \`profiles\` additively with country, plan, subscription_status, is_founding, expires_at. Existing profiles are set to EXPIRED so migration does not grant existing accounts a surprise three-day trial. New Auth-trigger-created profiles receive the three-day default.
- Adds \`macrolync_profiles_safe\`, a security-invoker projection. Browser grants are column-scoped to safe commercial fields; KYC, BVN and bank columns are not granted.
- Adds \`daily_bias\` with draft/published lifecycle, original engine_score, separately stored override score, evidence, counter-evidence, falsification, event restriction and price provenance.
- Adds \`proof_ledger\`; publishing a daily bias inserts its proof row. Publication rows cannot be edited/deleted. An outcome can transition once from PENDING to a final result. Later correction notes can only be appended.
- A publication without VERIFIED_LIVE price evidence has NULL price/source and remains PENDING. Price sources containing ECB, Frankfurter or reference labels are rejected by the database check; admins must verify a live broker/market quote before selecting VERIFIED_LIVE.
- Adds user-owned journal_profile (mt5_account, optional broker/balance/account_currency) and journal_trades. No password field exists. Users can update/delete their own journal profile.
- Adds append-only ea_status requests; this table records requests only and does not control MT5.
- Adds payments with USD-only amounts and SUCCESS/FAILED/REFUNDED. payment_events preserves original success/failure and refund as separate immutable events.
- Adds a singleton founding counter and 30-minute reservation model. Reservation takes a row lock, expires abandoned reservations and caps active/assigned places at 20. The webhook must reserve before creating a $9 checkout, then assign after verified payment; release on failed/expired checkout. A declined reservation must not receive the founding price.
- Commercial entitlement policy applies only to daily_bias. Existing research, score engine, data-provider and MT5 routes/tables are untouched.

## RLS summary

| Resource | anon | authenticated user | Admin claim | service_role |
|---|---|---|---|---|
| profiles safe projection | none | own safe columns | own safe columns; admin list via server-only service role | full |
| daily_bias | none | published rows only with valid TRIAL/ACTIVE expiry | draft review and publish | full |
| proof_ledger | public read | public read | read and one-time outcome update | full |
| journal_profile / journal_trades | none | own CRUD | no browser-wide access | full |
| ea_status | none | own read/insert only | no browser-wide access | full |
| payments / payment_events | none | own read only | server-side admin query | full |
| founding counter/reservations | none | none | none | full; private RPC execute |

RLS and grants are both required. The profile safe view uses \`security_invoker=true\` and the base table grants only the listed safe columns.

## Setting the admin claim

Only a trusted server-side process using \`SUPABASE_SERVICE_ROLE_KEY\` may set \`app_metadata.macrolync_admin=true\`. Never set it from browser \`updateUser()\`, user_metadata, or a client-supplied request body.

After Milestone 2 exists, use a one-off server-side Node script (run locally in a trusted shell, never committed with credentials) that:
1. Creates a Supabase admin client from \`SUPABASE_URL\` and \`SUPABASE_SERVICE_ROLE_KEY\`.
2. Resolves the owner's Auth user ID by exact email using the Auth Admin API.
3. Reads existing \`app_metadata\`, merges \`macrolync_admin: true\`, and calls \`auth.admin.updateUserById(userId, { app_metadata: merged })\`.
4. Forces a fresh login/token refresh and verifies \`app_metadata.macrolync_admin === true\`.
5. Keeps service-role credentials server-only and out of logs, browser bundles, source control and chat.

The configured \`ADMIN_EMAIL\` will be checked server-side against the authenticated email before this one-time claim-setting operation. RLS trusts the signed app_metadata claim, not the email string alone. Removing admin access requires the same server-side Admin API operation with the claim set to false, followed by token refresh/revocation as appropriate.

## Founding reservation API contract for Milestone 3

- Call \`private.reserve_macrolync_founding_slot(user_id)\` before presenting a $9 founding checkout.
- The function serializes on the singleton counter row, rechecks the same user after taking the lock, and returns false after 20 active/assigned reservations.
- Reservations expire after 30 minutes and are reclaimed by the next reservation attempt.
- On verified successful $9 payment, call \`private.assign_macrolync_founding_slot(user_id, verified_payment_id)\` in the same transaction that activates the subscription.
- On checkout failure/expiry, call \`private.release_macrolync_founding_slot(user_id)\`.
- All three functions are in the non-exposed \`private\` schema and executable only by service_role.
- Repeated reserve/assign calls for the same user are idempotent.

## Test status

The Node test suite validates the migration's security and invariant contracts and includes a 100-request serialized concurrency model (20 accepted, 80 declined). This is not a substitute for a real PostgreSQL multi-session integration test; that must run against an isolated local Supabase/Postgres instance before applying the migration to any hosted project.
