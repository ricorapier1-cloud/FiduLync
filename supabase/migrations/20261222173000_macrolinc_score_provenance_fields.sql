alter table public.macrolinc_daily_score_ledger
  add column if not exists event_released_at_utc timestamptz,
  add column if not exists total_score numeric(7,3),
  add column if not exists source_manifest jsonb not null default '{}'::jsonb;

update public.macrolinc_daily_score_ledger
set total_score = bias_score,
    source_manifest = provenance
where total_score is null or source_manifest = '{}'::jsonb;

alter table public.macrolinc_daily_score_ledger
  add constraint macrolinc_daily_score_total_score_check
    check (total_score is null or total_score between -100 and 100),
  add constraint macrolinc_daily_score_source_manifest_object_check
    check (jsonb_typeof(source_manifest) = 'object');

create index if not exists macrolinc_score_ledger_event_release_idx
  on public.macrolinc_daily_score_ledger (event_released_at_utc desc)
  where event_released_at_utc is not null;

create or replace function public.macrolinc_guard_daily_score_prediction_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Daily score ledger rows cannot be deleted';
  end if;
  if row(
    new.score_date, new.symbol, new.model_version, new.generated_at_utc,
    new.source_as_of_utc, new.source_mode, new.directional_bias,
    new.bias_score, new.macro_bias_score, new.conviction_score,
    new.macro_regime, new.confidence, new.evidence_status,
    new.factors, new.provenance, new.evidence_hash, new.created_at,
    new.snapshot_kind, new.snapshot_key, new.snapshot_at_utc, new.event_id,
    new.pair_price, new.coverage_pct, new.evidence_grade,
    new.supersedes_id, new.correction_reason, new.event_released_at_utc,
    new.total_score, new.source_manifest
  ) is distinct from row(
    old.score_date, old.symbol, old.model_version, old.generated_at_utc,
    old.source_as_of_utc, old.source_mode, old.directional_bias,
    old.bias_score, old.macro_bias_score, old.conviction_score,
    old.macro_regime, old.confidence, old.evidence_status,
    old.factors, old.provenance, old.evidence_hash, old.created_at,
    old.snapshot_kind, old.snapshot_key, old.snapshot_at_utc, old.event_id,
    old.pair_price, old.coverage_pct, old.evidence_grade,
    old.supersedes_id, old.correction_reason, old.event_released_at_utc,
    old.total_score, old.source_manifest
  ) then
    raise exception 'Daily score prediction evidence is immutable; append a linked correction';
  end if;
  return new;
end;
$$;
