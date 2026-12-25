-- Step 2: minimal provider health and additive score-ledger metadata.
-- Safe to stage for review: this file is NOT applied to the connected database.
-- Existing observations, scores, outcomes and historical horizons are not rewritten.

create table if not exists public.macrolinc_provider_health (
  provider text primary key check (length(provider) between 1 and 120),
  domain text not null,
  tier text not null check (tier in ('A','B','C','INFRASTRUCTURE')),
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_observation_date date,
  expected_frequency text not null check (expected_frequency in ('DAILY','WEEKLY','MONTHLY','EVENT')),
  freshness_status text not null default 'down' check (freshness_status in ('fresh','stale','down')),
  error text,
  fallback text,
  updated_at timestamptz not null default now()
);

create index if not exists macrolinc_provider_health_status_idx
  on public.macrolinc_provider_health (freshness_status, tier, provider);

alter table public.macrolinc_provider_health enable row level security;
revoke all on table public.macrolinc_provider_health from anon, authenticated;
grant all on table public.macrolinc_provider_health to service_role;
drop policy if exists macrolinc_provider_health_deny_browser on public.macrolinc_provider_health;
create policy macrolinc_provider_health_deny_browser
  on public.macrolinc_provider_health for all to anon, authenticated
  using (false) with check (false);

alter table public.macrolinc_daily_score_ledger
  add column if not exists risk_multiplier numeric(8,4),
  add column if not exists lockout_until_utc timestamptz,
  add column if not exists falsification jsonb,
  add column if not exists freshness_summary jsonb,
  add column if not exists confidence_penalties jsonb;

alter table public.macrolinc_daily_score_ledger
  drop constraint if exists macrolinc_score_risk_multiplier_check,
  add constraint macrolinc_score_risk_multiplier_check
    check (risk_multiplier is null or (risk_multiplier >= 0 and risk_multiplier <= 1)),
  drop constraint if exists macrolinc_score_falsification_object_check,
  add constraint macrolinc_score_falsification_object_check
    check (falsification is null or jsonb_typeof(falsification) in ('object','array')),
  drop constraint if exists macrolinc_score_freshness_summary_object_check,
  add constraint macrolinc_score_freshness_summary_object_check
    check (freshness_summary is null or jsonb_typeof(freshness_summary) = 'object'),
  drop constraint if exists macrolinc_score_confidence_penalties_array_check,
  add constraint macrolinc_score_confidence_penalties_array_check
    check (confidence_penalties is null or jsonb_typeof(confidence_penalties) = 'array');

-- Extend the existing prediction immutability guard to the new score metadata.
-- Outcome rows remain in macrolinc_score_outcomes and are not modified here.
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
    new.price_retrieved_at_utc, new.risk_multiplier, new.lockout_until_utc,
    new.falsification, new.freshness_summary, new.confidence_penalties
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
    old.price_retrieved_at_utc, old.risk_multiplier, old.lockout_until_utc,
    old.falsification, old.freshness_summary, old.confidence_penalties
  ) then
    raise exception 'Daily score prediction evidence is immutable; append a linked correction';
  end if;
  return new;
end;
$$;

comment on table public.macrolinc_provider_health is
  'Minimal server-side provider health registry; advisory observability only, no execution authority.';
comment on column public.macrolinc_daily_score_ledger.risk_multiplier is
  'Optional advisory macro risk multiplier; never an execution instruction or hard limit.';
comment on column public.macrolinc_daily_score_ledger.lockout_until_utc is
  'Optional advisory event/data-risk window; EA decides locally whether to enforce.';
comment on column public.macrolinc_daily_score_ledger.falsification is
  'Structured conditions that would invalidate the published macro thesis.';
comment on column public.macrolinc_daily_score_ledger.freshness_summary is
  'Per-component freshness and provenance summary captured at publication time.';
comment on column public.macrolinc_daily_score_ledger.confidence_penalties is
  'Machine-readable evidence-quality penalties applied before publication.';
