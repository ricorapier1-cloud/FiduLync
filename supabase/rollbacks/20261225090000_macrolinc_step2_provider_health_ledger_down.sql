-- Manual rollback for 20261225090000_macrolinc_step2_provider_health_ledger.sql.
-- Review and back up before running. This removes only Step 2 additions.
-- Historical score/outcome rows are retained; added metadata columns are dropped.
--
-- Production pre-Step-2 guard captured 2026-12-26 from:
-- pg_get_functiondef('public.macrolinc_guard_daily_score_prediction_immutability()'::regprocedure)
-- MD5(pg_get_functiondef(...)): 8d3c0fd1ec53541d21ab6bb75c07650d
-- The exact production definition is restored below. Its trigger binding is
-- preserved by CREATE OR REPLACE (same function identity/OID); no trigger DDL
-- is needed. Captured binding:
-- BEFORE DELETE OR UPDATE ON public.macrolinc_daily_score_ledger
-- FOR EACH ROW EXECUTE FUNCTION public.macrolinc_guard_daily_score_prediction_immutability()
-- Trigger name: macrolinc_daily_score_prediction_immutable; enabled (O).
--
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

-- Exact pre-Step-2 production definition captured from the live database.
-- This unconditional guard rejects EVERY UPDATE and EVERY DELETE.
create or replace function public.macrolinc_guard_daily_score_prediction_immutability()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception 'Daily score ledger rows cannot be deleted';
  end if;
  if tg_op = 'UPDATE' then
    raise exception 'Daily score ledger is append-only; insert a linked correction and store outcomes separately';
  end if;
  return new;
end;
$function$;
