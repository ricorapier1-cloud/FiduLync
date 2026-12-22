create table if not exists public.macrolinc_daily_score_ledger (
  id uuid primary key default gen_random_uuid(),
  score_date date not null,
  symbol text not null check (symbol ~ '^[A-Z]{6}$' or symbol = 'XAUUSD'),
  model_version text not null,
  generated_at_utc timestamptz not null,
  source_as_of_utc timestamptz not null,
  source_mode text not null check (source_mode in ('provider', 'partial')),
  directional_bias text not null check (directional_bias in ('BULLISH', 'BEARISH', 'NEUTRAL', 'INSUFFICIENT_EVIDENCE')),
  bias_score numeric(7,3) check (bias_score is null or bias_score between -100 and 100),
  macro_bias_score numeric(7,3) check (macro_bias_score is null or macro_bias_score between -100 and 100),
  conviction_score numeric(7,3) check (conviction_score is null or conviction_score between 0 and 100),
  macro_regime text not null,
  confidence text not null check (confidence in ('HIGH', 'MODERATE', 'LOW', 'INSUFFICIENT_EVIDENCE')),
  evidence_status text not null check (evidence_status in ('VERIFIED', 'PARTIAL', 'INSUFFICIENT_EVIDENCE')),
  factors jsonb not null default '{}'::jsonb check (jsonb_typeof(factors) = 'object'),
  provenance jsonb not null default '{}'::jsonb check (jsonb_typeof(provenance) = 'object'),
  evidence_hash text not null check (evidence_hash ~ '^[a-f0-9]{64}$'),
  outcome_status text not null default 'PENDING_OUTCOME'
    check (outcome_status in ('PENDING_OUTCOME', 'VALIDATED', 'INVALIDATED', 'INCONCLUSIVE', 'INELIGIBLE')),
  outcome_source text,
  outcome_observed_at_utc timestamptz,
  outcome_start_price numeric(24,10),
  outcome_end_price numeric(24,10),
  outcome_return_pct numeric(18,8),
  created_at timestamptz not null default now(),
  constraint macrolinc_daily_score_ledger_daily_identity
    unique (score_date, symbol, model_version),
  constraint macrolinc_daily_score_ledger_outcome_consistency
    check (
      outcome_status not in ('VALIDATED', 'INVALIDATED')
      or (outcome_source is not null and outcome_observed_at_utc is not null
        and outcome_start_price is not null and outcome_end_price is not null
        and outcome_return_pct is not null)
    )
);

create index if not exists macrolinc_daily_score_ledger_date_symbol_idx
  on public.macrolinc_daily_score_ledger (score_date desc, symbol);
create index if not exists macrolinc_daily_score_ledger_pending_idx
  on public.macrolinc_daily_score_ledger (score_date, symbol)
  where outcome_status = 'PENDING_OUTCOME';

alter table public.macrolinc_daily_score_ledger enable row level security;
revoke all on table public.macrolinc_daily_score_ledger from anon, authenticated;
grant all on table public.macrolinc_daily_score_ledger to service_role;

drop policy if exists macrolinc_daily_score_ledger_deny_browser on public.macrolinc_daily_score_ledger;
create policy macrolinc_daily_score_ledger_deny_browser
  on public.macrolinc_daily_score_ledger
  for all to anon, authenticated
  using (false)
  with check (false);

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
    new.factors, new.provenance, new.evidence_hash, new.created_at
  ) is distinct from row(
    old.score_date, old.symbol, old.model_version, old.generated_at_utc,
    old.source_as_of_utc, old.source_mode, old.directional_bias,
    old.bias_score, old.macro_bias_score, old.conviction_score,
    old.macro_regime, old.confidence, old.evidence_status,
    old.factors, old.provenance, old.evidence_hash, old.created_at
  ) then
    raise exception 'Daily score prediction evidence is immutable';
  end if;
  return new;
end;
$$;

drop trigger if exists macrolinc_daily_score_prediction_immutable on public.macrolinc_daily_score_ledger;
create trigger macrolinc_daily_score_prediction_immutable
  before update or delete on public.macrolinc_daily_score_ledger
  for each row execute function public.macrolinc_guard_daily_score_prediction_immutability();

comment on table public.macrolinc_daily_score_ledger is
  'Append-only daily MacroLync macro score snapshots. Prediction evidence is immutable; outcome fields may be populated only from verified, timestamped market-price observations. No win-rate claim is implied by a directional score.';

revoke all on function public.macrolinc_guard_daily_score_prediction_immutability() from public, anon, authenticated;
grant execute on function public.macrolinc_guard_daily_score_prediction_immutability() to service_role;
