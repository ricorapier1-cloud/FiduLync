-- Explicitly expose score components and independent reference-price provenance.
alter table public.macrolinc_daily_score_ledger
  add column if not exists component_breakdown jsonb not null default '{}'::jsonb,
  add column if not exists price_source text,
  add column if not exists price_reference_date date,
  add column if not exists price_retrieved_at_utc timestamptz;

update public.macrolinc_daily_score_ledger
set component_breakdown = factors
where component_breakdown = '{}'::jsonb and factors <> '{}'::jsonb;

alter table public.macrolinc_daily_score_ledger
  add constraint macrolinc_score_component_breakdown_object_check
    check (jsonb_typeof(component_breakdown) = 'object'),
  add constraint macrolinc_score_price_provenance_check
    check (
      (pair_price is null and price_source is null and price_reference_date is null and price_retrieved_at_utc is null)
      or (pair_price is not null and price_source is not null and price_reference_date is not null and price_retrieved_at_utc is not null)
    );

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
    new.total_score, new.source_manifest, new.record_type, new.snapshot_sequence,
    new.component_breakdown, new.price_source, new.price_reference_date,
    new.price_retrieved_at_utc
  ) is distinct from row(
    old.score_date, old.symbol, old.model_version, old.generated_at_utc,
    old.source_as_of_utc, old.source_mode, old.directional_bias,
    old.bias_score, old.macro_bias_score, old.conviction_score,
    old.macro_regime, old.confidence, old.evidence_status,
    old.factors, old.provenance, old.evidence_hash, old.created_at,
    old.snapshot_kind, old.snapshot_key, old.snapshot_at_utc, old.event_id,
    old.pair_price, old.coverage_pct, old.evidence_grade,
    old.supersedes_id, old.correction_reason, old.event_released_at_utc,
    old.total_score, old.source_manifest, old.record_type, old.snapshot_sequence,
    old.component_breakdown, old.price_source, old.price_reference_date,
    old.price_retrieved_at_utc
  ) then
    raise exception 'Daily score prediction evidence is immutable; append a linked correction';
  end if;
  return new;
end;
$$;

comment on column public.macrolinc_daily_score_ledger.component_breakdown is
  'Immutable score component evidence, stored separately from source provenance.';
comment on column public.macrolinc_daily_score_ledger.price_source is
  'Independent reference-price provider. ECB reference rates are research benchmarks, not executable quotes.';
