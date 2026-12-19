create table if not exists public.macrolinc_accounts (
  id uuid primary key default gen_random_uuid(),
  account_login bigint not null,
  broker_server text not null check (length(trim(broker_server)) between 1 and 128),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  balance numeric(24,8) not null check (balance >= 0),
  equity numeric(24,8) not null check (equity >= 0),
  margin numeric(24,8) not null check (margin >= 0),
  free_margin numeric(24,8) not null check (free_margin >= 0),
  total_open_positions integer not null check (total_open_positions >= 0),
  total_floating_net numeric(24,8) not null,
  last_seen_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(account_login, broker_server)
);
create table if not exists public.macrolinc_ea_instances (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.macrolinc_accounts(id) on delete cascade,
  magic bigint not null,
  symbols text[] not null default '{}',
  open_positions integer not null check (open_positions >= 0),
  open_lots numeric(24,8) not null check (open_lots >= 0),
  floating_net numeric(24,8) not null,
  closed_deals_7d integer not null check (closed_deals_7d >= 0),
  realized_net_7d numeric(24,8) not null,
  loss_streak integer not null check (loss_streak >= 0),
  cooldown_until bigint not null default 0 check (cooldown_until >= 0),
  sovereign_locked boolean not null default false,
  last_seen_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(account_id, magic)
);
create table if not exists public.macrolinc_telemetry_snapshots (
  id bigint generated always as identity primary key,
  account_id uuid not null references public.macrolinc_accounts(id) on delete restrict,
  ts bigint not null check (ts > 0),
  balance numeric(24,8) not null check (balance >= 0),
  equity numeric(24,8) not null check (equity >= 0),
  floating_net numeric(24,8) not null,
  total_open_positions integer not null check (total_open_positions >= 0),
  eas_payload jsonb not null check (jsonb_typeof(eas_payload) = 'array'),
  macro_regime_snapshot jsonb not null check (jsonb_typeof(macro_regime_snapshot) = 'object'),
  received_at timestamptz not null default now()
);
create index if not exists macrolinc_telemetry_account_ts_idx on public.macrolinc_telemetry_snapshots(account_id, ts desc);
create table if not exists public.macrolinc_governance_rules (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.macrolinc_accounts(id) on delete cascade,
  magic bigint,
  symbol text,
  bias smallint not null default 0 check (bias between -1 and 1),
  risk_mult numeric(8,6) not null default 1.0 check (risk_mult between 0 and 1),
  pause_entries boolean not null default false,
  updated_at timestamptz not null default now(),
  check (symbol is null or symbol ~ '^[A-Z0-9._-]{1,32}$')
);
create unique index if not exists macrolinc_governance_rule_scope_uidx
  on public.macrolinc_governance_rules(account_id, coalesce(magic, -1), coalesce(symbol, '*'));
create index if not exists macrolinc_ea_account_idx on public.macrolinc_ea_instances(account_id, magic);
do $$ declare t text; begin
  foreach t in array array['macrolinc_accounts','macrolinc_ea_instances','macrolinc_telemetry_snapshots','macrolinc_governance_rules'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on table public.%I to service_role', t);
  end loop;
end $$;
grant usage, select on sequence public.macrolinc_telemetry_snapshots_id_seq to service_role;
comment on table public.macrolinc_telemetry_snapshots is 'Append-only terminal telemetry with point-in-time macro context; never used as a trade signal.';
comment on table public.macrolinc_governance_rules is 'Read-only-to-MT5 entry governance overrides. Never controls open-position protection.';
