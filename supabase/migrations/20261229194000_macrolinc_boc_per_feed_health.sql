create table if not exists public.macrolinc_provider_feed_health (
  feed text primary key check (feed in ('BOC_POLICY_RATE','BOC_CPI','BOC_BENCHMARK_YIELDS')),
  provider text not null default 'BANK_OF_CANADA',
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  consecutive_failures integer not null default 0 check (consecutive_failures >= 0),
  stale_threshold_exceeded boolean not null default true,
  latest_observation_date date,
  last_error text,
  updated_at timestamptz not null default now()
);

create index if not exists macrolinc_provider_feed_health_status_idx
  on public.macrolinc_provider_feed_health (stale_threshold_exceeded, consecutive_failures, feed);

alter table public.macrolinc_provider_feed_health enable row level security;
revoke all on table public.macrolinc_provider_feed_health from anon, authenticated;
grant all on table public.macrolinc_provider_feed_health to service_role;
drop policy if exists macrolinc_provider_feed_health_deny_browser on public.macrolinc_provider_feed_health;
create policy macrolinc_provider_feed_health_deny_browser
  on public.macrolinc_provider_feed_health for all to anon, authenticated
  using (false) with check (false);

comment on table public.macrolinc_provider_feed_health is
  'Independent Bank of Canada upstream feed health. Each feed has its own attempt/success history and failure counter; advisory observability only.';
