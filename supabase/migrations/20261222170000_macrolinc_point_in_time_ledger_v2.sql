-- Point-in-time daily/event identity, corrections and forward-outcome storage.
alter table public.macrolinc_daily_score_ledger
  add column if not exists snapshot_kind text not null default 'DAILY',
  add column if not exists snapshot_key text not null default 'DAILY',
  add column if not exists snapshot_at_utc timestamptz,
  add column if not exists event_id text,
  add column if not exists pair_price numeric(24,10),
  add column if not exists coverage_pct numeric(5,2),
  add column if not exists evidence_grade text,
  add column if not exists supersedes_id uuid references public.macrolinc_daily_score_ledger(id),
  add column if not exists correction_reason text;

update public.macrolinc_daily_score_ledger
set snapshot_at_utc = generated_at_utc,
    evidence_grade = evidence_status
where snapshot_at_utc is null or evidence_grade is null;

alter table public.macrolinc_daily_score_ledger
  alter column snapshot_at_utc set not null;

alter table public.macrolinc_daily_score_ledger
  drop constraint if exists macrolinc_daily_score_ledger_daily_identity;

alter table public.macrolinc_daily_score_ledger
  add constraint macrolinc_daily_score_ledger_snapshot_kind_check
    check (snapshot_kind in ('DAILY', 'EVENT', 'CORRECTION')),
  add constraint macrolinc_daily_score_ledger_snapshot_key_check
    check (length(trim(snapshot_key)) between 1 and 180),
  add constraint macrolinc_daily_score_ledger_snapshot_identity_unique
    unique (score_date, symbol, model_version, snapshot_kind, snapshot_key),
  add constraint macrolinc_daily_score_ledger_snapshot_event_check
    check (
      (snapshot_kind = 'DAILY' and snapshot_key = 'DAILY' and event_id is null)
      or (snapshot_kind = 'EVENT' and event_id is not null)
      or (snapshot_kind = 'CORRECTION' and supersedes_id is not null and correction_reason is not null)
    ),
  add constraint macrolinc_daily_score_ledger_coverage_check
    check (coverage_pct is null or coverage_pct between 0 and 100),
  add constraint macrolinc_daily_score_ledger_pair_price_check
    check (pair_price is null or pair_price > 0);

create index if not exists macrolinc_score_ledger_snapshot_time_idx
  on public.macrolinc_daily_score_ledger (snapshot_at_utc desc, symbol);
create index if not exists macrolinc_score_ledger_event_idx
  on public.macrolinc_daily_score_ledger (event_id, symbol)
  where snapshot_kind = 'EVENT';
create index if not exists macrolinc_score_ledger_supersedes_idx
  on public.macrolinc_daily_score_ledger (supersedes_id)
  where supersedes_id is not null;

create table if not exists public.macrolinc_score_outcomes (
  id uuid primary key default gen_random_uuid(),
  score_snapshot_id uuid not null references public.macrolinc_daily_score_ledger(id),
  horizon_trading_days integer not null check (horizon_trading_days in (1, 5, 20)),
  outcome_model_version text not null,
  price_source text not null,
  start_price numeric(24,10) not null check (start_price > 0),
  end_price numeric(24,10) not null check (end_price > 0),
  start_at_utc timestamptz not null,
  end_at_utc timestamptz not null,
  forward_return_pct numeric(18,8) not null,
  max_favorable_excursion_pct numeric(18,8),
  max_adverse_excursion_pct numeric(18,8),
  observation_count integer not null check (observation_count > 0),
  price_evidence_hash text not null check (price_evidence_hash ~ '^[a-f0-9]{64}$'),
  completeness text not null check (completeness in ('VERIFIED', 'PARTIAL', 'INELIGIBLE')),
  created_at timestamptz not null default now(),
  constraint macrolinc_score_outcome_time_order check (end_at_utc > start_at_utc),
  constraint macrolinc_score_outcome_identity unique
    (score_snapshot_id, horizon_trading_days, price_source, outcome_model_version)
);

create index if not exists macrolinc_score_outcomes_snapshot_idx
  on public.macrolinc_score_outcomes (score_snapshot_id, horizon_trading_days);

alter table public.macrolinc_score_outcomes enable row level security;
revoke all on table public.macrolinc_score_outcomes from anon, authenticated;
grant all on table public.macrolinc_score_outcomes to service_role;
drop policy if exists macrolinc_score_outcomes_deny_browser on public.macrolinc_score_outcomes;
create policy macrolinc_score_outcomes_deny_browser
  on public.macrolinc_score_outcomes for all to anon, authenticated
  using (false) with check (false);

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
    new.supersedes_id, new.correction_reason
  ) is distinct from row(
    old.score_date, old.symbol, old.model_version, old.generated_at_utc,
    old.source_as_of_utc, old.source_mode, old.directional_bias,
    old.bias_score, old.macro_bias_score, old.conviction_score,
    old.macro_regime, old.confidence, old.evidence_status,
    old.factors, old.provenance, old.evidence_hash, old.created_at,
    old.snapshot_kind, old.snapshot_key, old.snapshot_at_utc, old.event_id,
    old.pair_price, old.coverage_pct, old.evidence_grade,
    old.supersedes_id, old.correction_reason
  ) then
    raise exception 'Daily score prediction evidence is immutable; append a linked correction';
  end if;
  return new;
end;
$$;

revoke all on function public.macrolinc_guard_daily_score_prediction_immutability() from public, anon, authenticated;
grant execute on function public.macrolinc_guard_daily_score_prediction_immutability() to service_role;

comment on table public.macrolinc_daily_score_ledger is
  'Append-only point-in-time macro score snapshots. Daily, event and correction records have distinct identities. Prediction evidence is immutable; forward outcomes live in a separate table and require timestamped price evidence.';
comment on table public.macrolinc_score_outcomes is
  'Append-only forward return and MFE/MAE observations linked to original score snapshots. Outcomes are never inferred from EA PnL.';

create or replace function public.macrolinc_reject_score_outcome_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Score outcomes are append-only; insert a new versioned observation';
end;
$$;

drop trigger if exists macrolinc_score_outcomes_append_only on public.macrolinc_score_outcomes;
create trigger macrolinc_score_outcomes_append_only
  before update or delete on public.macrolinc_score_outcomes
  for each row execute function public.macrolinc_reject_score_outcome_mutation();

revoke all on function public.macrolinc_reject_score_outcome_mutation() from public, anon, authenticated;
grant execute on function public.macrolinc_reject_score_outcome_mutation() to service_role;
