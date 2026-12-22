create table if not exists public.macrolinc_universal_ea_instances (
  id uuid primary key default gen_random_uuid(),
  client_id text not null check (client_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  platform text not null check (length(trim(platform)) between 1 and 64),
  ea_id text not null check (length(trim(ea_id)) between 1 and 128),
  ea_version text not null check (length(trim(ea_version)) between 1 and 128),
  instance_id text not null check (length(trim(instance_id)) between 1 and 128),
  vendor text check (vendor is null or length(vendor) <= 128),
  strategy_label text check (strategy_label is null or length(strategy_label) <= 128),
  broker_name text check (broker_name is null or length(broker_name) <= 128),
  broker_server text check (broker_server is null or length(broker_server) <= 128),
  account_reference_hash text not null check (account_reference_hash ~ '^[a-f0-9]{64}$'),
  account_currency text not null check (account_currency ~ '^[A-Z]{3}$'),
  last_seen_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, platform, ea_id, instance_id)
);

create table if not exists public.macrolinc_universal_ea_telemetry (
  id bigint generated always as identity primary key,
  instance_id uuid not null references public.macrolinc_universal_ea_instances(id) on delete restrict,
  request_id text not null check (request_id ~ '^[A-Za-z0-9._:-]{1,128}$'),
  observed_at timestamptz not null,
  received_at timestamptz not null default now(),
  account_reference_hash text not null check (account_reference_hash ~ '^[a-f0-9]{64}
  balance numeric(24,8) not null check (balance >= 0),
  equity numeric(24,8) not null check (equity >= 0),
  margin numeric(24,8) not null check (margin >= 0),
  free_margin numeric(24,8) not null check (free_margin >= 0),
  open_positions integer not null check (open_positions >= 0),
  floating_pnl numeric(24,8) not null,
  symbols text[] not null default '{}',
  metrics jsonb not null default '{}'::jsonb check (jsonb_typeof(metrics) = 'object'),
  source_quality text not null default 'EA_REPORTED_NOT_INDEPENDENTLY_VERIFIED'
    check (source_quality = 'EA_REPORTED_NOT_INDEPENDENTLY_VERIFIED'),
  unique (instance_id, request_id)
);

create index if not exists macrolinc_universal_ea_instances_client_seen_idx
  on public.macrolinc_universal_ea_instances (client_id, last_seen_at desc);
create index if not exists macrolinc_universal_ea_telemetry_instance_time_idx
  on public.macrolinc_universal_ea_telemetry (instance_id, observed_at desc);
create index if not exists macrolinc_universal_ea_telemetry_received_idx
  on public.macrolinc_universal_ea_telemetry (received_at desc);

alter table public.macrolinc_universal_ea_instances enable row level security;
alter table public.macrolinc_universal_ea_telemetry enable row level security;
revoke all on table public.macrolinc_universal_ea_instances from public, anon, authenticated;
revoke all on table public.macrolinc_universal_ea_telemetry from public, anon, authenticated;
grant select, insert, update on table public.macrolinc_universal_ea_instances to service_role;
grant select, insert on table public.macrolinc_universal_ea_telemetry to service_role;
grant usage, select on sequence public.macrolinc_universal_ea_telemetry_id_seq to service_role;

create or replace function public.macrolinc_ingest_universal_ea_telemetry(
  p_client_id text,
  p_account_reference_hash text,
  p_payload jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_instance_id uuid;
  v_observed_at timestamptz;
  v_snapshot_rows integer;
begin
  if p_client_id is null or p_client_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'
    or p_account_reference_hash is null or p_account_reference_hash !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_payload) <> 'object'
    or p_payload->>'contract_version' <> '1.0.0'
    or jsonb_typeof(p_payload->'ea') <> 'object'
    or jsonb_typeof(p_payload->'account') <> 'object'
    or jsonb_typeof(p_payload->'portfolio') <> 'object'
  then
    raise exception 'Invalid universal EA telemetry envelope' using errcode = '22023';
  end if;

  v_observed_at := (p_payload->>'client_timestamp_utc')::timestamptz;

  -- Serialize retries for one client/EA instance/request ID before mutating last_seen.
  perform pg_advisory_xact_lock(hashtextextended(concat_ws(':',
    p_client_id,
    p_payload->'ea'->>'platform',
    p_payload->'ea'->>'ea_id',
    p_payload->'ea'->>'instance_id',
    p_payload->>'request_id'
  ), 0));

  select id into v_instance_id
  from public.macrolinc_universal_ea_instances
  where client_id = p_client_id
    and platform = p_payload->'ea'->>'platform'
    and ea_id = p_payload->'ea'->>'ea_id'
    and instance_id = p_payload->'ea'->>'instance_id';

  if v_instance_id is not null and exists (
    select 1 from public.macrolinc_universal_ea_telemetry
    where instance_id = v_instance_id and request_id = p_payload->>'request_id'
  ) then
    return jsonb_build_object('instance_id', v_instance_id, 'snapshot_inserted', false);
  end if;

  insert into public.macrolinc_universal_ea_instances (
    client_id, platform, ea_id, ea_version, instance_id, vendor, strategy_label,
    broker_name, broker_server, account_reference_hash, account_currency,
    last_seen_at, updated_at
  )
  values (
    p_client_id,
    p_payload->'ea'->>'platform',
    p_payload->'ea'->>'ea_id',
    p_payload->'ea'->>'ea_version',
    p_payload->'ea'->>'instance_id',
    p_payload->'ea'->>'vendor',
    p_payload->'ea'->>'strategy_label',
    p_payload->'broker'->>'name',
    p_payload->'broker'->>'server',
    p_account_reference_hash,
    p_payload->'account'->>'currency',
    v_observed_at,
    now()
  )
  on conflict (client_id, platform, ea_id, instance_id)
  do update set
    ea_version = excluded.ea_version,
    vendor = excluded.vendor,
    strategy_label = excluded.strategy_label,
    broker_name = excluded.broker_name,
    broker_server = excluded.broker_server,
    account_reference_hash = excluded.account_reference_hash,
    account_currency = excluded.account_currency,
    last_seen_at = greatest(public.macrolinc_universal_ea_instances.last_seen_at, excluded.last_seen_at),
    updated_at = now()
  returning id into v_instance_id;

  insert into public.macrolinc_universal_ea_telemetry (
    instance_id, request_id, observed_at, account_reference_hash, account_currency, balance, equity, margin, free_margin,
    open_positions, floating_pnl, symbols, metrics
  )
  values (
    v_instance_id,
    p_payload->>'request_id',
    v_observed_at,
    p_account_reference_hash,
    p_payload->'account'->>'currency',
    (p_payload->'account'->>'balance')::numeric,
    (p_payload->'account'->>'equity')::numeric,
    (p_payload->'account'->>'margin')::numeric,
    (p_payload->'account'->>'free_margin')::numeric,
    (p_payload->'portfolio'->>'open_positions')::integer,
    (p_payload->'portfolio'->>'floating_pnl')::numeric,
    array(select jsonb_array_elements_text(coalesce(p_payload->'symbols', '[]'::jsonb))),
    coalesce(p_payload->'metrics', '{}'::jsonb)
  )
  on conflict (instance_id, request_id) do nothing;

  get diagnostics v_snapshot_rows = row_count;
  return jsonb_build_object('instance_id', v_instance_id, 'snapshot_inserted', v_snapshot_rows = 1);
end;
$$;

revoke all on function public.macrolinc_ingest_universal_ea_telemetry(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.macrolinc_ingest_universal_ea_telemetry(text, text, jsonb) to service_role;


create or replace function public.macrolinc_get_universal_ea_telemetry(
  p_client_id text,
  p_limit integer default 50,
  p_platform text default null,
  p_ea_id text default null
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $function$
  select coalesce(jsonb_agg(row_data), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'instance_id', i.id,
      'platform', i.platform,
      'ea_id', i.ea_id,
      'ea_version', i.ea_version,
      'instance_label', i.instance_id,
      'vendor', i.vendor,
      'strategy_label', i.strategy_label,
      'broker_name', i.broker_name,
      'broker_server', i.broker_server,
      'account_currency', i.account_currency,
      'last_seen_at', i.last_seen_at,
      'latest_telemetry', case when t.id is null then null else jsonb_build_object(
        'observed_at', t.observed_at,
        'received_at', t.received_at,
        'account_currency', t.account_currency,
        'balance', t.balance,
        'equity', t.equity,
        'margin', t.margin,
        'free_margin', t.free_margin,
        'open_positions', t.open_positions,
        'floating_pnl', t.floating_pnl,
        'symbols', to_jsonb(t.symbols),
        'metrics', t.metrics,
        'source_quality', t.source_quality
      ) end
    ) as row_data
    from public.macrolinc_universal_ea_instances i
    left join lateral (
      select *
      from public.macrolinc_universal_ea_telemetry snapshot
      where snapshot.instance_id = i.id
      order by snapshot.observed_at desc, snapshot.received_at desc
      limit 1
    ) t on true
    where (p_client_id is null or i.client_id = p_client_id)
      and (p_platform is null or i.platform = p_platform)
      and (p_ea_id is null or i.ea_id = p_ea_id)
    order by i.last_seen_at desc
    limit greatest(1, least(coalesce(p_limit, 50), 100))
  ) latest;
$function$;

revoke all on function public.macrolinc_get_universal_ea_telemetry(text, integer, text, text) from public, anon, authenticated;
grant execute on function public.macrolinc_get_universal_ea_telemetry(text, integer, text, text) to service_role;

comment on table public.macrolinc_universal_ea_instances is
  'Platform-neutral EA identities. Identity is scoped to an authenticated MacroLync client and platform; magic numbers are optional metadata only.';
comment on table public.macrolinc_universal_ea_telemetry is
  'Append-only platform-neutral EA telemetry. Client-reported observations are not independently broker-verified and never authorize execution.';
comment on function public.macrolinc_ingest_universal_ea_telemetry(text, text, jsonb) is
  'Atomic service-role-only universal EA telemetry intake with request idempotency and monotonic last-seen state.';
),
  account_currency text not null check (account_currency ~ '^[A-Z]{3}
  balance numeric(24,8) not null check (balance >= 0),
  equity numeric(24,8) not null check (equity >= 0),
  margin numeric(24,8) not null check (margin >= 0),
  free_margin numeric(24,8) not null check (free_margin >= 0),
  open_positions integer not null check (open_positions >= 0),
  floating_pnl numeric(24,8) not null,
  symbols text[] not null default '{}',
  metrics jsonb not null default '{}'::jsonb check (jsonb_typeof(metrics) = 'object'),
  source_quality text not null default 'EA_REPORTED_NOT_INDEPENDENTLY_VERIFIED'
    check (source_quality = 'EA_REPORTED_NOT_INDEPENDENTLY_VERIFIED'),
  unique (instance_id, request_id)
);

create index if not exists macrolinc_universal_ea_instances_client_seen_idx
  on public.macrolinc_universal_ea_instances (client_id, last_seen_at desc);
create index if not exists macrolinc_universal_ea_telemetry_instance_time_idx
  on public.macrolinc_universal_ea_telemetry (instance_id, observed_at desc);
create index if not exists macrolinc_universal_ea_telemetry_received_idx
  on public.macrolinc_universal_ea_telemetry (received_at desc);

alter table public.macrolinc_universal_ea_instances enable row level security;
alter table public.macrolinc_universal_ea_telemetry enable row level security;
revoke all on table public.macrolinc_universal_ea_instances from public, anon, authenticated;
revoke all on table public.macrolinc_universal_ea_telemetry from public, anon, authenticated;
grant select, insert, update on table public.macrolinc_universal_ea_instances to service_role;
grant select, insert on table public.macrolinc_universal_ea_telemetry to service_role;
grant usage, select on sequence public.macrolinc_universal_ea_telemetry_id_seq to service_role;

create or replace function public.macrolinc_ingest_universal_ea_telemetry(
  p_client_id text,
  p_account_reference_hash text,
  p_payload jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_instance_id uuid;
  v_observed_at timestamptz;
  v_snapshot_rows integer;
begin
  if p_client_id is null or p_client_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'
    or p_account_reference_hash is null or p_account_reference_hash !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_payload) <> 'object'
    or p_payload->>'contract_version' <> '1.0.0'
    or jsonb_typeof(p_payload->'ea') <> 'object'
    or jsonb_typeof(p_payload->'account') <> 'object'
    or jsonb_typeof(p_payload->'portfolio') <> 'object'
  then
    raise exception 'Invalid universal EA telemetry envelope' using errcode = '22023';
  end if;

  v_observed_at := (p_payload->>'client_timestamp_utc')::timestamptz;

  -- Serialize retries for one client/EA instance/request ID before mutating last_seen.
  perform pg_advisory_xact_lock(hashtextextended(concat_ws(':',
    p_client_id,
    p_payload->'ea'->>'platform',
    p_payload->'ea'->>'ea_id',
    p_payload->'ea'->>'instance_id',
    p_payload->>'request_id'
  ), 0));

  select id into v_instance_id
  from public.macrolinc_universal_ea_instances
  where client_id = p_client_id
    and platform = p_payload->'ea'->>'platform'
    and ea_id = p_payload->'ea'->>'ea_id'
    and instance_id = p_payload->'ea'->>'instance_id';

  if v_instance_id is not null and exists (
    select 1 from public.macrolinc_universal_ea_telemetry
    where instance_id = v_instance_id and request_id = p_payload->>'request_id'
  ) then
    return jsonb_build_object('instance_id', v_instance_id, 'snapshot_inserted', false);
  end if;

  insert into public.macrolinc_universal_ea_instances (
    client_id, platform, ea_id, ea_version, instance_id, vendor, strategy_label,
    broker_name, broker_server, account_reference_hash, account_currency,
    last_seen_at, updated_at
  )
  values (
    p_client_id,
    p_payload->'ea'->>'platform',
    p_payload->'ea'->>'ea_id',
    p_payload->'ea'->>'ea_version',
    p_payload->'ea'->>'instance_id',
    p_payload->'ea'->>'vendor',
    p_payload->'ea'->>'strategy_label',
    p_payload->'broker'->>'name',
    p_payload->'broker'->>'server',
    p_account_reference_hash,
    p_payload->'account'->>'currency',
    v_observed_at,
    now()
  )
  on conflict (client_id, platform, ea_id, instance_id)
  do update set
    ea_version = excluded.ea_version,
    vendor = excluded.vendor,
    strategy_label = excluded.strategy_label,
    broker_name = excluded.broker_name,
    broker_server = excluded.broker_server,
    account_reference_hash = excluded.account_reference_hash,
    account_currency = excluded.account_currency,
    last_seen_at = greatest(public.macrolinc_universal_ea_instances.last_seen_at, excluded.last_seen_at),
    updated_at = now()
  returning id into v_instance_id;

  insert into public.macrolinc_universal_ea_telemetry (
    instance_id, request_id, observed_at, balance, equity, margin, free_margin,
    open_positions, floating_pnl, symbols, metrics
  )
  values (
    v_instance_id,
    p_payload->>'request_id',
    v_observed_at,
    (p_payload->'account'->>'balance')::numeric,
    (p_payload->'account'->>'equity')::numeric,
    (p_payload->'account'->>'margin')::numeric,
    (p_payload->'account'->>'free_margin')::numeric,
    (p_payload->'portfolio'->>'open_positions')::integer,
    (p_payload->'portfolio'->>'floating_pnl')::numeric,
    array(select jsonb_array_elements_text(coalesce(p_payload->'symbols', '[]'::jsonb))),
    coalesce(p_payload->'metrics', '{}'::jsonb)
  )
  on conflict (instance_id, request_id) do nothing;

  get diagnostics v_snapshot_rows = row_count;
  return jsonb_build_object('instance_id', v_instance_id, 'snapshot_inserted', v_snapshot_rows = 1);
end;
$$;

revoke all on function public.macrolinc_ingest_universal_ea_telemetry(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.macrolinc_ingest_universal_ea_telemetry(text, text, jsonb) to service_role;


create or replace function public.macrolinc_get_universal_ea_telemetry(
  p_client_id text,
  p_limit integer default 50,
  p_platform text default null,
  p_ea_id text default null
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $function$
  select coalesce(jsonb_agg(row_data), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'instance_id', i.id,
      'platform', i.platform,
      'ea_id', i.ea_id,
      'ea_version', i.ea_version,
      'instance_label', i.instance_id,
      'vendor', i.vendor,
      'strategy_label', i.strategy_label,
      'broker_name', i.broker_name,
      'broker_server', i.broker_server,
      'account_currency', i.account_currency,
      'last_seen_at', i.last_seen_at,
      'latest_telemetry', case when t.id is null then null else jsonb_build_object(
        'observed_at', t.observed_at,
        'received_at', t.received_at,
        'balance', t.balance,
        'equity', t.equity,
        'margin', t.margin,
        'free_margin', t.free_margin,
        'open_positions', t.open_positions,
        'floating_pnl', t.floating_pnl,
        'symbols', to_jsonb(t.symbols),
        'metrics', t.metrics,
        'source_quality', t.source_quality
      ) end
    ) as row_data
    from public.macrolinc_universal_ea_instances i
    left join lateral (
      select *
      from public.macrolinc_universal_ea_telemetry snapshot
      where snapshot.instance_id = i.id
      order by snapshot.observed_at desc, snapshot.received_at desc
      limit 1
    ) t on true
    where (p_client_id is null or i.client_id = p_client_id)
      and (p_platform is null or i.platform = p_platform)
      and (p_ea_id is null or i.ea_id = p_ea_id)
    order by i.last_seen_at desc
    limit greatest(1, least(coalesce(p_limit, 50), 100))
  ) latest;
$function$;

revoke all on function public.macrolinc_get_universal_ea_telemetry(text, integer, text, text) from public, anon, authenticated;
grant execute on function public.macrolinc_get_universal_ea_telemetry(text, integer, text, text) to service_role;

comment on table public.macrolinc_universal_ea_instances is
  'Platform-neutral EA identities. Identity is scoped to an authenticated MacroLync client and platform; magic numbers are optional metadata only.';
comment on table public.macrolinc_universal_ea_telemetry is
  'Append-only platform-neutral EA telemetry. Client-reported observations are not independently broker-verified and never authorize execution.';
comment on function public.macrolinc_ingest_universal_ea_telemetry(text, text, jsonb) is
  'Atomic service-role-only universal EA telemetry intake with request idempotency and monotonic last-seen state.';
),
  balance numeric(24,8) not null check (balance >= 0),
  equity numeric(24,8) not null check (equity >= 0),
  margin numeric(24,8) not null check (margin >= 0),
  free_margin numeric(24,8) not null check (free_margin >= 0),
  open_positions integer not null check (open_positions >= 0),
  floating_pnl numeric(24,8) not null,
  symbols text[] not null default '{}',
  metrics jsonb not null default '{}'::jsonb check (jsonb_typeof(metrics) = 'object'),
  source_quality text not null default 'EA_REPORTED_NOT_INDEPENDENTLY_VERIFIED'
    check (source_quality = 'EA_REPORTED_NOT_INDEPENDENTLY_VERIFIED'),
  unique (instance_id, request_id)
);

create index if not exists macrolinc_universal_ea_instances_client_seen_idx
  on public.macrolinc_universal_ea_instances (client_id, last_seen_at desc);
create index if not exists macrolinc_universal_ea_telemetry_instance_time_idx
  on public.macrolinc_universal_ea_telemetry (instance_id, observed_at desc);
create index if not exists macrolinc_universal_ea_telemetry_received_idx
  on public.macrolinc_universal_ea_telemetry (received_at desc);

alter table public.macrolinc_universal_ea_instances enable row level security;
alter table public.macrolinc_universal_ea_telemetry enable row level security;
revoke all on table public.macrolinc_universal_ea_instances from public, anon, authenticated;
revoke all on table public.macrolinc_universal_ea_telemetry from public, anon, authenticated;
grant select, insert, update on table public.macrolinc_universal_ea_instances to service_role;
grant select, insert on table public.macrolinc_universal_ea_telemetry to service_role;
grant usage, select on sequence public.macrolinc_universal_ea_telemetry_id_seq to service_role;

create or replace function public.macrolinc_ingest_universal_ea_telemetry(
  p_client_id text,
  p_account_reference_hash text,
  p_payload jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_instance_id uuid;
  v_observed_at timestamptz;
  v_snapshot_rows integer;
begin
  if p_client_id is null or p_client_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'
    or p_account_reference_hash is null or p_account_reference_hash !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_payload) <> 'object'
    or p_payload->>'contract_version' <> '1.0.0'
    or jsonb_typeof(p_payload->'ea') <> 'object'
    or jsonb_typeof(p_payload->'account') <> 'object'
    or jsonb_typeof(p_payload->'portfolio') <> 'object'
  then
    raise exception 'Invalid universal EA telemetry envelope' using errcode = '22023';
  end if;

  v_observed_at := (p_payload->>'client_timestamp_utc')::timestamptz;

  -- Serialize retries for one client/EA instance/request ID before mutating last_seen.
  perform pg_advisory_xact_lock(hashtextextended(concat_ws(':',
    p_client_id,
    p_payload->'ea'->>'platform',
    p_payload->'ea'->>'ea_id',
    p_payload->'ea'->>'instance_id',
    p_payload->>'request_id'
  ), 0));

  select id into v_instance_id
  from public.macrolinc_universal_ea_instances
  where client_id = p_client_id
    and platform = p_payload->'ea'->>'platform'
    and ea_id = p_payload->'ea'->>'ea_id'
    and instance_id = p_payload->'ea'->>'instance_id';

  if v_instance_id is not null and exists (
    select 1 from public.macrolinc_universal_ea_telemetry
    where instance_id = v_instance_id and request_id = p_payload->>'request_id'
  ) then
    return jsonb_build_object('instance_id', v_instance_id, 'snapshot_inserted', false);
  end if;

  insert into public.macrolinc_universal_ea_instances (
    client_id, platform, ea_id, ea_version, instance_id, vendor, strategy_label,
    broker_name, broker_server, account_reference_hash, account_currency,
    last_seen_at, updated_at
  )
  values (
    p_client_id,
    p_payload->'ea'->>'platform',
    p_payload->'ea'->>'ea_id',
    p_payload->'ea'->>'ea_version',
    p_payload->'ea'->>'instance_id',
    p_payload->'ea'->>'vendor',
    p_payload->'ea'->>'strategy_label',
    p_payload->'broker'->>'name',
    p_payload->'broker'->>'server',
    p_account_reference_hash,
    p_payload->'account'->>'currency',
    v_observed_at,
    now()
  )
  on conflict (client_id, platform, ea_id, instance_id)
  do update set
    ea_version = excluded.ea_version,
    vendor = excluded.vendor,
    strategy_label = excluded.strategy_label,
    broker_name = excluded.broker_name,
    broker_server = excluded.broker_server,
    account_reference_hash = excluded.account_reference_hash,
    account_currency = excluded.account_currency,
    last_seen_at = greatest(public.macrolinc_universal_ea_instances.last_seen_at, excluded.last_seen_at),
    updated_at = now()
  returning id into v_instance_id;

  insert into public.macrolinc_universal_ea_telemetry (
    instance_id, request_id, observed_at, balance, equity, margin, free_margin,
    open_positions, floating_pnl, symbols, metrics
  )
  values (
    v_instance_id,
    p_payload->>'request_id',
    v_observed_at,
    (p_payload->'account'->>'balance')::numeric,
    (p_payload->'account'->>'equity')::numeric,
    (p_payload->'account'->>'margin')::numeric,
    (p_payload->'account'->>'free_margin')::numeric,
    (p_payload->'portfolio'->>'open_positions')::integer,
    (p_payload->'portfolio'->>'floating_pnl')::numeric,
    array(select jsonb_array_elements_text(coalesce(p_payload->'symbols', '[]'::jsonb))),
    coalesce(p_payload->'metrics', '{}'::jsonb)
  )
  on conflict (instance_id, request_id) do nothing;

  get diagnostics v_snapshot_rows = row_count;
  return jsonb_build_object('instance_id', v_instance_id, 'snapshot_inserted', v_snapshot_rows = 1);
end;
$$;

revoke all on function public.macrolinc_ingest_universal_ea_telemetry(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.macrolinc_ingest_universal_ea_telemetry(text, text, jsonb) to service_role;


create or replace function public.macrolinc_get_universal_ea_telemetry(
  p_client_id text,
  p_limit integer default 50,
  p_platform text default null,
  p_ea_id text default null
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $function$
  select coalesce(jsonb_agg(row_data), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'instance_id', i.id,
      'platform', i.platform,
      'ea_id', i.ea_id,
      'ea_version', i.ea_version,
      'instance_label', i.instance_id,
      'vendor', i.vendor,
      'strategy_label', i.strategy_label,
      'broker_name', i.broker_name,
      'broker_server', i.broker_server,
      'account_currency', i.account_currency,
      'last_seen_at', i.last_seen_at,
      'latest_telemetry', case when t.id is null then null else jsonb_build_object(
        'observed_at', t.observed_at,
        'received_at', t.received_at,
        'balance', t.balance,
        'equity', t.equity,
        'margin', t.margin,
        'free_margin', t.free_margin,
        'open_positions', t.open_positions,
        'floating_pnl', t.floating_pnl,
        'symbols', to_jsonb(t.symbols),
        'metrics', t.metrics,
        'source_quality', t.source_quality
      ) end
    ) as row_data
    from public.macrolinc_universal_ea_instances i
    left join lateral (
      select *
      from public.macrolinc_universal_ea_telemetry snapshot
      where snapshot.instance_id = i.id
      order by snapshot.observed_at desc, snapshot.received_at desc
      limit 1
    ) t on true
    where (p_client_id is null or i.client_id = p_client_id)
      and (p_platform is null or i.platform = p_platform)
      and (p_ea_id is null or i.ea_id = p_ea_id)
    order by i.last_seen_at desc
    limit greatest(1, least(coalesce(p_limit, 50), 100))
  ) latest;
$function$;

revoke all on function public.macrolinc_get_universal_ea_telemetry(text, integer, text, text) from public, anon, authenticated;
grant execute on function public.macrolinc_get_universal_ea_telemetry(text, integer, text, text) to service_role;

comment on table public.macrolinc_universal_ea_instances is
  'Platform-neutral EA identities. Identity is scoped to an authenticated MacroLync client and platform; magic numbers are optional metadata only.';
comment on table public.macrolinc_universal_ea_telemetry is
  'Append-only platform-neutral EA telemetry. Client-reported observations are not independently broker-verified and never authorize execution.';
comment on function public.macrolinc_ingest_universal_ea_telemetry(text, text, jsonb) is
  'Atomic service-role-only universal EA telemetry intake with request idempotency and monotonic last-seen state.';
