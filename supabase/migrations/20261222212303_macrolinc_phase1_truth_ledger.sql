-- Phase 1: point-in-time truth ledger completion.
-- Additive only: preserve existing ledger/outcome records and compatibility fields.

alter table public.macrolinc_daily_score_ledger
  add column if not exists record_type text not null default 'REAL',
  add column if not exists snapshot_sequence integer;

alter table public.macrolinc_daily_score_ledger
  drop constraint if exists macrolinc_daily_score_ledger_snapshot_identity_unique,
  add constraint macrolinc_daily_score_ledger_record_type_check
    check (record_type in ('REAL', 'TEST')),
  add constraint macrolinc_daily_score_ledger_snapshot_sequence_check
    check (snapshot_sequence is null or snapshot_sequence > 0);

update public.macrolinc_daily_score_ledger
set snapshot_sequence = 1
where snapshot_sequence is null;

alter table public.macrolinc_daily_score_ledger
  alter column snapshot_sequence set not null;

alter table public.macrolinc_daily_score_ledger
  add constraint macrolinc_daily_score_ledger_snapshot_identity_unique
    unique (score_date, symbol, model_version, snapshot_kind, snapshot_key, record_type);

create or replace function public.macrolinc_assign_score_snapshot_sequence()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  next_sequence integer;
  lock_key bigint;
begin
  lock_key := hashtextextended(
    new.score_date::text || '|' || new.symbol || '|' || new.model_version || '|' ||
    new.snapshot_kind || '|' || new.record_type,
    0
  );
  perform pg_advisory_xact_lock(lock_key);
  select coalesce(max(snapshot_sequence), 0) + 1
    into next_sequence
    from public.macrolinc_daily_score_ledger
   where score_date = new.score_date
     and symbol = new.symbol
     and model_version = new.model_version
     and snapshot_kind = new.snapshot_kind
     and record_type = new.record_type;
  new.snapshot_sequence := next_sequence;
  return new;
end;
$$;

drop trigger if exists macrolinc_score_snapshot_sequence on public.macrolinc_daily_score_ledger;
create trigger macrolinc_score_snapshot_sequence
  before insert on public.macrolinc_daily_score_ledger
  for each row execute function public.macrolinc_assign_score_snapshot_sequence();

revoke all on function public.macrolinc_assign_score_snapshot_sequence() from public, anon, authenticated;
grant execute on function public.macrolinc_assign_score_snapshot_sequence() to service_role;

-- Complete the immutability guard: all prediction and provenance columns are protected.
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
    new.total_score, new.source_manifest, new.record_type, new.snapshot_sequence
  ) is distinct from row(
    old.score_date, old.symbol, old.model_version, old.generated_at_utc,
    old.source_as_of_utc, old.source_mode, old.directional_bias,
    old.bias_score, old.macro_bias_score, old.conviction_score,
    old.macro_regime, old.confidence, old.evidence_status,
    old.factors, old.provenance, old.evidence_hash, old.created_at,
    old.snapshot_kind, old.snapshot_key, old.snapshot_at_utc, old.event_id,
    old.pair_price, old.coverage_pct, old.evidence_grade,
    old.supersedes_id, old.correction_reason, old.event_released_at_utc,
    old.total_score, old.source_manifest, old.record_type, old.snapshot_sequence
  ) then
    raise exception 'Daily score prediction evidence is immutable; append a linked correction';
  end if;
  return new;
end;
$$;

-- Keep the original prediction immutable while permitting only status-free outcome records
-- in the dedicated outcomes table.
alter table public.macrolinc_score_outcomes
  add column if not exists direction_correct boolean,
  add column if not exists outcome_price numeric(24,10),
  add column if not exists outcome_price_source text,
  add column if not exists outcome_reference_date date;

create table if not exists public.macrolinc_score_diagnostics (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null references public.macrolinc_daily_score_ledger(id),
  diagnostic_type text not null check (diagnostic_type in (
    'DISAGREEMENT', 'DO_NOT_TRADE', 'TRIANGLE_CONSISTENCY', 'CROWDING'
  )),
  diagnostic_value numeric(8,3),
  diagnostic_status text not null check (diagnostic_status in (
    'AVAILABLE', 'UNAVAILABLE', 'INSUFFICIENT_EVIDENCE'
  )),
  reason_codes jsonb not null default '[]'::jsonb check (jsonb_typeof(reason_codes) = 'array'),
  evidence jsonb not null default '{}'::jsonb check (jsonb_typeof(evidence) = 'object'),
  model_version text not null,
  calculated_at_utc timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists macrolinc_score_diagnostics_ledger_idx
  on public.macrolinc_score_diagnostics (ledger_id, diagnostic_type, calculated_at_utc desc);

alter table public.macrolinc_score_diagnostics enable row level security;
revoke all on table public.macrolinc_score_diagnostics from anon, authenticated;
grant all on table public.macrolinc_score_diagnostics to service_role;
drop policy if exists macrolinc_score_diagnostics_deny_browser on public.macrolinc_score_diagnostics;
create policy macrolinc_score_diagnostics_deny_browser
  on public.macrolinc_score_diagnostics for all to anon, authenticated
  using (false) with check (false);

create or replace function public.macrolinc_reject_score_diagnostic_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Score diagnostics are append-only; insert a new versioned observation';
end;
$$;

drop trigger if exists macrolinc_score_diagnostics_append_only on public.macrolinc_score_diagnostics;
create trigger macrolinc_score_diagnostics_append_only
  before update or delete on public.macrolinc_score_diagnostics
  for each row execute function public.macrolinc_reject_score_diagnostic_mutation();

revoke all on function public.macrolinc_reject_score_diagnostic_mutation() from public, anon, authenticated;
grant execute on function public.macrolinc_reject_score_diagnostic_mutation() to service_role;

-- Observation provenance is explicit; absence of provider timestamps is never inferred.
alter table public.macro_observations
  add column if not exists provenance_status text not null default 'RETRIEVED_ONLY';

update public.macro_observations
set provenance_status = case
  when released_at is not null and vintage_at is not null then 'VERIFIED'
  when released_at is not null and vintage_at is null then 'VINTAGE_UNKNOWN'
  else 'RETRIEVED_ONLY'
end;

alter table public.macro_observations
  drop constraint if exists macro_observations_provenance_status_check,
  add constraint macro_observations_provenance_status_check
    check (provenance_status in ('VERIFIED', 'RETRIEVED_ONLY', 'VINTAGE_UNKNOWN'));

comment on column public.macro_observations.released_at is
  'Official provider release timestamp; NULL when the provider adapter cannot verify it.';
comment on column public.macro_observations.vintage_at is
  'Provider vintage timestamp; NULL when the source does not expose vintage history.';
comment on column public.macro_observations.provenance_status is
  'VERIFIED only when official release and vintage timestamps are both known; RETRIEVED_ONLY when only retrieval timing is known; VINTAGE_UNKNOWN when release is known but vintage is not.';
