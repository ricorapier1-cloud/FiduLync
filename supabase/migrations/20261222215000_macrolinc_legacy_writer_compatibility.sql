-- Preserve the existing production writer's conflict target during the phased rollout.
-- REAL daily rows keep the legacy DAILY key; TEST rows use a separate key.
alter table public.macrolinc_daily_score_ledger
  drop constraint if exists macrolinc_daily_score_ledger_snapshot_event_check;

alter table public.macrolinc_daily_score_ledger
  add constraint macrolinc_daily_score_ledger_snapshot_event_check
  check (
    (
      snapshot_kind = 'DAILY'
      and event_id is null
      and (
        (record_type = 'REAL' and snapshot_key = 'DAILY')
        or (record_type = 'TEST' and snapshot_key = 'TEST-DAILY')
      )
    )
    or (snapshot_kind = 'EVENT' and event_id is not null)
    or (snapshot_kind = 'CORRECTION' and supersedes_id is not null and correction_reason is not null)
  );

alter table public.macrolinc_daily_score_ledger
  add constraint macrolinc_daily_score_ledger_legacy_identity_unique
  unique (score_date, symbol, model_version, snapshot_kind, snapshot_key);
