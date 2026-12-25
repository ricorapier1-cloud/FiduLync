-- Step 2: minimal provider health and additive score-ledger metadata.
-- Safe to stage for review: this file is NOT applied to the connected database.
-- Existing observations, scores, outcomes and historical horizons are not rewritten.

create table if not exists public.macrolinc_provider_health (
  provider text primary key check (length(provider) between 1 and 120),
  domain text not null,
  tier text not null check (tier in ('A','B','C','INFRASTRUCTURE')),
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_upstream_success_at timestamptz,
  last_cache_hit_at timestamptz,
  data_origin text not null default 'UNKNOWN' check (data_origin in ('UPSTREAM','CACHE','UNKNOWN')),
  last_observation_date date,
  expected_frequency text not null check (expected_frequency in ('DAILY','WEEKLY','MONTHLY','EVENT')),
  freshness_status text not null default 'down' check (freshness_status in ('fresh','stale','down')),
  error text,
  fallback text,
  updated_at timestamptz not null default now()
);

alter table public.macrolinc_provider_health
  add column if not exists last_upstream_success_at timestamptz,
  add column if not exists last_cache_hit_at timestamptz,
  add column if not exists data_origin text not null default 'UNKNOWN';
alter table public.macrolinc_provider_health
  drop constraint if exists macrolinc_provider_health_data_origin_check,
  add constraint macrolinc_provider_health_data_origin_check
    check (data_origin in ('UPSTREAM','CACHE','UNKNOWN'));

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
  -- Preserve the existing database-wide append-only contract. No UPDATE is
  -- allowed, including same-value updates or changes to non-score metadata.
  if tg_op = 'DELETE' then
    raise exception 'Daily score ledger rows cannot be deleted';
  end if;
  if tg_op = 'UPDATE' then
    raise exception 'Daily score ledger is append-only; insert a linked correction and store outcomes separately';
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
