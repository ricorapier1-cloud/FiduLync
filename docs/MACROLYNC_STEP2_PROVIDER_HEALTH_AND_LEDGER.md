# MacroLync Step 2 — provider health and score ledger contract

Status: Step 2 migration applied to the production Supabase project on 2026-12-26 and verified. The application deployment is pending the Vercel build-rate limit clearing; no Step 2 production application deployment has yet been made.

## Scope
Reuse `public.macro_observations`, `public.macrolinc_daily_score_ledger`, and `public.macrolinc_score_outcomes`. Add one provider-health registry and five optional score-publication fields. No parallel scoring engine or dashboard changes.

## Provider health
`public.macrolinc_provider_health` is keyed by provider and stores `provider`, `domain`, `tier`, `last_attempt_at`, `last_success_at`, `last_observation_date`, `expected_frequency`, `freshness_status`, `error`, `fallback`, and `updated_at`. The table is service-role only with RLS enabled. The recorder is called from the live provider request wrapper for registered adapters including FRED, ECB, BLS, CFTC, ShowMyTrades, Finnhub and FMP when those adapters are actually enabled; absent optional credentials mean no attempt is recorded. FairEconomy is not registered as an active provider-health adapter.

### Freshness policy
Provider availability is measured from the last successful fetch timestamp in UTC. Invalid/future timestamps are DOWN. `last_observation_date` is recorded independently and is never overwritten by a failed request or by a fetch that returns no newer publication. `freshness_status` describes fetch availability, not whether a policy-rate or monthly observation changed; component-level source age remains in the score's `freshness_summary`.

| Frequency | Fresh | Stale | Down |
|---|---:|---:|---:|
| Daily | up to 3 days | over 3 to 6 days | over 6 days |
| Weekly | up to 12 days | over 12 to 24 days | over 24 days |
| Monthly | up to 45 days | over 45 to 90 days | over 90 days |
| Event/calendar | up to 6 hours | over 6 to 24 hours | over 24 hours |

These are monitoring thresholds, not claims about provider publication schedules. A successful fetch does not prove a new observation was published; `last_observation_date` is separate.

## Score ledger completeness
Existing fields reused: publication identity/time, symbol, model version, directional bias, `bias_score`, `macro_bias_score`, `conviction_score`, `total_score`, regime, confidence, evidence status/grade, coverage, factors/component breakdown, provenance/source manifest, evidence hash, correction linkage, reference-price provenance and outcome status. Existing `macrolinc_score_outcomes` stores horizon-specific outcomes.

Added nullable fields:
- `risk_multiplier`: advisory multiplier only, constrained to 0..1.
- `lockout_until_utc`: advisory event/data-risk window.
- `falsification`: structured thesis invalidation conditions.
- `freshness_summary`: component freshness/provenance at publication time.
- `confidence_penalties`: machine-readable evidence-quality penalties.

Historical rows are not backfilled; null means not captured at original publication.

## Canonical score semantics
For the score-ledger contract, `bias_score` is the canonical signed directional score [-100,+100]; `directional_bias` is its categorical interpretation. `confidence` means evidence-completeness confidence, **not** win probability. `evidence_grade` / `evidence_status` describe provenance and coverage, not direction.

Separate calculations exist in `lib/macro/dossierEngine.ts` and `lib/macro/macroConviction.ts`. Dossier `biasScore` is canonical for the score ledger. `macroBiasScore` and `macroConvictionScore` are secondary/experimental diagnostics, not separate canonical scores or win probabilities. XAUUSD's gold model remains a distinct methodology.

## RETRIEVED_ONLY confidence treatment
A component with `provenance_status=RETRIEVED_ONLY`, or missing official release/vintage timestamps, cannot support a full point-in-time claim. The source manifest must flag it and confidence must be reduced. Strong magnitude never overrides weak, stale, or retrieval-only evidence. The current normalizer still labels observations RETRIEVED_ONLY where official release/vintage timestamps are unavailable; it does not manufacture timestamps. If provenance cannot be quantified, status is PARTIAL/INSUFFICIENT, never VERIFIED.

## Outcome horizons
Existing 1/5/20 outcomes remain unchanged under their original model version. New calculations use `ECB_REFERENCE_OUTCOME_V2` and horizons 1/3/5/20. The new version adds 3 days and does not update, delete or relabel V1 rows. MFE/MAE remain null when only daily reference closes exist.

## Execution boundary
Global kill switch, Sovereign Shield, strategy validation gates, `allowedToTrade`, and risk/lockout fields are advisory research/monitoring semantics in MacroLync. Existing integrations remain for compatibility and are marked deprecated/advisory, not execution authority. Each EA decides locally whether/how to enforce its policy. MacroLync never places, modifies or closes trades.

## Reversibility
The migration is additive and has a paired rollback script. Rollback drops only the new provider-health table and five new columns; it retains all existing score/outcome rows. The migration preserves the existing unconditional append-only guard: every UPDATE and DELETE is rejected, including changes to the five new metadata fields. The rollback leaves the pre-existing production guard function and trigger untouched. It performs no function replacement and no trigger DDL.

## Production guard capture and rollback verification

Captured from the connected production database on 2026-12-26 before Step 2 migration:

- Function identity: `public.macrolinc_guard_daily_score_prediction_immutability()`
- MD5 of `pg_get_functiondef(...)`: `8d3c0fd1ec53541d21ab6bb75c07650d`
- Trigger: `macrolinc_daily_score_prediction_immutable`
- Binding: `BEFORE DELETE OR UPDATE ON public.macrolinc_daily_score_ledger FOR EACH ROW EXECUTE FUNCTION public.macrolinc_guard_daily_score_prediction_immutability()`
- Trigger enabled state: `O` (enabled).

The rollback does not execute `CREATE OR REPLACE FUNCTION`, `DROP FUNCTION`, `CREATE TRIGGER`, or `DROP TRIGGER`. It leaves the existing guard function definition, trigger binding, and enabled state unchanged. The pre-existing function rejects every DELETE and every UPDATE without inspecting changed columns.

**Verification evidence:** the production migration was applied and post-migration checks confirmed the provider-health table, five metadata columns, four constraints, RLS, unchanged historical row counts and historical projection checksum, and unchanged production guard checksum/trigger state. Production UPDATE/DELETE rejection checks passed. Separately, GitHub Actions run `51870368103` executed the migration and rollback against isolated PostgreSQL 17.6 and passed, including schema removal, historical-row preservation, unchanged guard checksum/trigger state, and rejected UPDATE/DELETE before rollback. The isolated fixture is a controlled migration contract test; it is not a production rollback and no rollback was run against production.

### Captured production function definition

The following is the exact `pg_get_functiondef(...)` output captured before Step 2. Its MD5 is recorded above.

```sql
CREATE OR REPLACE FUNCTION public.macrolinc_guard_daily_score_prediction_immutability()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'DELETE' then
    raise exception 'Daily score ledger rows cannot be deleted';
  end if;
  if tg_op = 'UPDATE' then
    raise exception 'Daily score ledger is append-only; insert a linked correction and store outcomes separately';
  end if;
  return new;
end;
$function$
```

The bound trigger definition captured from PostgreSQL was:

```sql
CREATE TRIGGER macrolinc_daily_score_prediction_immutable BEFORE DELETE OR UPDATE ON macrolinc_daily_score_ledger FOR EACH ROW EXECUTE FUNCTION macrolinc_guard_daily_score_prediction_immutability()
```
