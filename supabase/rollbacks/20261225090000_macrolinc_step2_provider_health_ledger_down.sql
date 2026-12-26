-- Manual rollback for 20261225090000_macrolinc_step2_provider_health_ledger.sql.
-- Review and back up before running. This removes only Step 2 additions.
-- Historical score/outcome rows are retained; added metadata columns are dropped.
--
-- The pre-existing production immutability function and trigger are deliberately
-- untouched by this rollback. No function replacement or trigger DDL is performed.
-- No historical score/outcome row is updated, deleted, or backfilled.

drop table if exists public.macrolinc_provider_health;

alter table public.macrolinc_daily_score_ledger
  drop constraint if exists macrolinc_score_risk_multiplier_check,
  drop constraint if exists macrolinc_score_falsification_object_check,
  drop constraint if exists macrolinc_score_freshness_summary_object_check,
  drop constraint if exists macrolinc_score_confidence_penalties_array_check,
  drop column if exists risk_multiplier,
  drop column if exists lockout_until_utc,
  drop column if exists falsification,
  drop column if exists freshness_summary,
  drop column if exists confidence_penalties;

