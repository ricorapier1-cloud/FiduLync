\set ON_ERROR_STOP on
\echo '=== MacroLync Step 2 isolated PostgreSQL migration + rollback verification ==='
select version();

create extension if not exists pgcrypto;
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if;
end $$;
create schema if not exists public;

-- Pre-Step-2 fixture: macro_observations and feed_health_events use the exact
-- table definitions from 20261119180244_personal_quant_seven_stage_research_pipeline.sql.
create table public.macro_observations (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (length(provider) between 1 and 80),
  series_id text not null check (length(series_id) between 1 and 160),
  region_code text not null check (length(region_code) between 2 and 12),
  observation_period date not null, value numeric not null, unit text,
  observation_at timestamptz not null, released_at timestamptz not null,
  retrieved_at timestamptz not null default now(), vintage_at timestamptz,
  revision_at timestamptz, source_url text,
  source_hash text check (source_hash is null or source_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  constraint macro_observation_release_order check (observation_at <= released_at),
  constraint macro_observation_retrieval_order check (retrieved_at >= released_at),
  constraint macro_observation_vintage_order check (vintage_at is null or vintage_at >= released_at)
);
create table public.feed_health_events (
  id uuid primary key default gen_random_uuid(), provider text not null,
  feed_name text not null,
  state text not null check (state in ('HEALTHY','DEGRADED','STALE','CIRCUIT_OPEN','UNAVAILABLE')),
  observed_at timestamptz, checked_at timestamptz not null default now(),
  age_ms bigint check (age_ms is null or age_ms >= 0),
  consecutive_failures integer not null default 0 check (consecutive_failures >= 0),
  latency_ms integer check (latency_ms is null or latency_ms >= 0),
  reason text not null, metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Ledger fixture retains every production ledger column in the migration chain
-- needed for inserts, row snapshots, and the guard. Non-Step-2 indexes, RLS
-- policies/grants, ancillary checks and related outcome tables are intentionally
-- omitted: Step 2/rollback do not read or mutate them. The production CHECK
-- constraints on symbol/enums/score ranges and ancillary indexes are not cloned.
create table public.macrolinc_daily_score_ledger (
  id uuid primary key default gen_random_uuid(),
  score_date date not null, symbol text not null, model_version text not null,
  generated_at_utc timestamptz not null, source_as_of_utc timestamptz not null,
  source_mode text not null, directional_bias text not null,
  bias_score numeric(7,3), macro_bias_score numeric(7,3), conviction_score numeric(7,3),
  macro_regime text not null, confidence text not null, evidence_status text not null,
  factors jsonb not null default '{}'::jsonb, provenance jsonb not null default '{}'::jsonb,
  evidence_hash text not null, outcome_status text not null default 'PENDING_OUTCOME',
  outcome_source text, outcome_observed_at_utc timestamptz,
  outcome_start_price numeric(24,10), outcome_end_price numeric(24,10),
  outcome_return_pct numeric(18,8), created_at timestamptz not null default now(),
  snapshot_kind text not null default 'DAILY', snapshot_key text not null default 'DAILY',
  snapshot_at_utc timestamptz not null, event_id text, pair_price numeric(24,10),
  coverage_pct numeric(5,2), evidence_grade text, supersedes_id uuid,
  correction_reason text, event_released_at_utc timestamptz,
  total_score numeric(7,3), source_manifest jsonb not null default '{}'::jsonb,
  record_type text not null default 'REAL', snapshot_sequence integer not null default 1,
  constraint macrolinc_daily_score_ledger_snapshot_identity_unique
    unique (score_date,symbol,model_version,snapshot_kind,snapshot_key,record_type),
  constraint macrolinc_daily_score_ledger_legacy_identity_unique
    unique (score_date,symbol,model_version,snapshot_kind,snapshot_key)
);

create or replace function public.macrolinc_guard_daily_score_prediction_immutability()
returns trigger language plpgsql set search_path to ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception 'Daily score ledger rows cannot be deleted';
  end if;
  if tg_op = 'UPDATE' then
    raise exception 'Daily score ledger is append-only; insert a linked correction and store outcomes separately';
  end if;
  return new;
end;
$function$;

create trigger macrolinc_daily_score_prediction_immutable
before delete or update on public.macrolinc_daily_score_ledger
for each row execute function public.macrolinc_guard_daily_score_prediction_immutability();

insert into public.macro_observations(provider,series_id,region_code,observation_period,value,observation_at,released_at,retrieved_at)
values ('FRED','DGS10','US','2026-12-20',4.1,'2026-12-20 00:00+00','2026-12-21 13:00+00','2026-12-21 13:01+00');
insert into public.feed_health_events(provider,feed_name,state,reason)
values ('FRED','rates','HEALTHY','fixture');
insert into public.macrolinc_daily_score_ledger(
  score_date,symbol,model_version,generated_at_utc,source_as_of_utc,source_mode,
  directional_bias,macro_regime,confidence,evidence_status,evidence_hash,
  snapshot_at_utc
) values
 ('2026-12-20','EURUSD','fixture-v1','2026-12-20 12:00+00','2026-12-20 11:59+00','provider',
  'BULLISH','RISK_ON','MODERATE','VERIFIED',repeat('a',64),'2026-12-20 12:00+00'),
 ('2026-12-20','USDJPY','fixture-v1','2026-12-20 12:00+00','2026-12-20 11:59+00','provider',
  'BEARISH','RISK_OFF','LOW','PARTIAL',repeat('b',64),'2026-12-20 12:00+00');

create temporary table ledger_baseline as
select id, to_jsonb(l) as row_data from public.macrolinc_daily_score_ledger l;
create temporary table table_baseline as
select (select count(*) from public.macro_observations) macro_rows,
       (select count(*) from public.feed_health_events) feed_rows,
       md5(pg_get_functiondef('public.macrolinc_guard_daily_score_prediction_immutability()'::regprocedure)) guard_md5,
       (select tgenabled from pg_trigger where tgname='macrolinc_daily_score_prediction_immutable' and not tgisinternal) trigger_enabled;

do $$ begin
  if (select count(*) from public.macrolinc_daily_score_ledger) <> 2 then raise exception 'FAIL fixture historical row count'; end if;
  raise notice 'PASS fixture: 2 historical ledger rows inserted; macro/feed fixture tables present';
end $$;

\echo '=== APPLY STEP 2 MIGRATION ==='
\ir ../../supabase/migrations/20261225090000_macrolinc_step2_provider_health_ledger.sql

do $$
declare n int;
begin
  if to_regclass('public.macrolinc_provider_health') is null then raise exception 'FAIL provider table missing'; end if;
  select count(*) into n from information_schema.columns
   where table_schema='public' and table_name='macrolinc_daily_score_ledger'
     and column_name in ('risk_multiplier','lockout_until_utc','falsification','freshness_summary','confidence_penalties');
  if n <> 5 then raise exception 'FAIL expected five Step 2 columns, found %',n; end if;
  select count(*) into n from pg_constraint
   where conrelid='public.macrolinc_daily_score_ledger'::regclass
     and conname in ('macrolinc_score_risk_multiplier_check','macrolinc_score_falsification_object_check',
       'macrolinc_score_freshness_summary_object_check','macrolinc_score_confidence_penalties_array_check');
  if n <> 4 then raise exception 'FAIL expected four Step 2 constraints, found %',n; end if;
  if (select count(*) from public.macrolinc_daily_score_ledger) <> 2 then raise exception 'FAIL historical rows changed after migration'; end if;
  if md5(pg_get_functiondef('public.macrolinc_guard_daily_score_prediction_immutability()'::regprocedure))
     <> (select guard_md5 from table_baseline) then
    raise exception 'FAIL guard checksum changed during migration';
  end if;
  if (select tgenabled from pg_trigger where tgname='macrolinc_daily_score_prediction_immutable' and not tgisinternal)
     is distinct from (select trigger_enabled from table_baseline) then
    raise exception 'FAIL trigger status changed during migration';
  end if;
  raise notice 'PASS migration guard: checksum and trigger status unchanged';
  if exists (
    select 1 from ledger_baseline b join public.macrolinc_daily_score_ledger l using(id)
    where (to_jsonb(l) - array['risk_multiplier','lockout_until_utc','falsification','freshness_summary','confidence_penalties'])
          is distinct from b.row_data
  ) then raise exception 'FAIL historical row values changed after migration'; end if;
  raise notice 'PASS migration schema: provider table, five columns, four constraints exist';
  raise notice 'PASS migration preservation: historical ledger rows and original values unchanged';
end $$;

-- Every UPDATE and DELETE must fail, regardless of changed columns.
do $$ begin
  begin
    update public.macrolinc_daily_score_ledger
       set confidence='HIGH',
           risk_multiplier=0.25,
           lockout_until_utc=now(),
           falsification='{"test":"metadata mutation must be rejected"}'::jsonb,
           freshness_summary='{"test":"metadata mutation must be rejected"}'::jsonb,
           confidence_penalties='["TEST_MUTATION"]'::jsonb
     where symbol='EURUSD';
    raise exception 'ASSERTION_FAILED_UPDATE_WAS_ALLOWED';
  exception when raise_exception then
    if sqlerrm <> 'Daily score ledger is append-only; insert a linked correction and store outcomes separately' then raise; end if;
  end;
  raise notice 'PASS pre-rollback: UPDATE rejected';
  begin
    delete from public.macrolinc_daily_score_ledger where symbol='EURUSD';
    raise exception 'ASSERTION_FAILED_DELETE_WAS_ALLOWED';
  exception when raise_exception then
    if sqlerrm <> 'Daily score ledger rows cannot be deleted' then raise; end if;
  end;
  raise notice 'PASS pre-rollback: DELETE rejected';
end $$;

insert into public.macrolinc_daily_score_ledger(
  score_date,symbol,model_version,generated_at_utc,source_as_of_utc,source_mode,
  directional_bias,macro_regime,confidence,evidence_status,evidence_hash,snapshot_at_utc,
  risk_multiplier,lockout_until_utc,falsification,freshness_summary,confidence_penalties
) values (
  '2026-12-21','GBPUSD','fixture-v2','2026-12-21 12:00+00','2026-12-21 11:59+00','provider',
  'NEUTRAL','MIXED','MODERATE','VERIFIED',repeat('c',64),'2026-12-21 12:00+00',
  0.75,'2026-12-21 15:00+00','{"invalidates":"real-yield reversal"}',
  '{"fred":"fresh"}','["thin_coverage"]'
);
do $$ begin
  if (select count(*) from public.macrolinc_daily_score_ledger) <> 3 then raise exception 'FAIL new publication not inserted'; end if;
  raise notice 'PASS Step 2 publication: new row with all five metadata fields inserted';
  begin
    update public.macrolinc_daily_score_ledger set risk_multiplier=0.5 where symbol='GBPUSD';
    raise exception 'ASSERTION_FAILED_NEW_ROW_UPDATE_WAS_ALLOWED';
  exception when raise_exception then
    if sqlerrm <> 'Daily score ledger is append-only; insert a linked correction and store outcomes separately' then raise; end if;
  end;
  raise notice 'PASS Step 2 publication: UPDATE of new row rejected';
end $$;

\echo '=== APPLY STEP 2 ROLLBACK ==='
\ir ../../supabase/rollbacks/20261225090000_macrolinc_step2_provider_health_ledger_down.sql

do $$
declare n int;
begin
  if to_regclass('public.macrolinc_provider_health') is not null then raise exception 'FAIL provider table remains after rollback'; end if;
  select count(*) into n from information_schema.columns
   where table_schema='public' and table_name='macrolinc_daily_score_ledger'
     and column_name in ('risk_multiplier','lockout_until_utc','falsification','freshness_summary','confidence_penalties');
  if n <> 0 then raise exception 'FAIL Step 2 columns remain after rollback: %',n; end if;
  select count(*) into n from pg_constraint
   where conrelid='public.macrolinc_daily_score_ledger'::regclass
     and conname in ('macrolinc_score_risk_multiplier_check','macrolinc_score_falsification_object_check',
       'macrolinc_score_freshness_summary_object_check','macrolinc_score_confidence_penalties_array_check');
  if n <> 0 then raise exception 'FAIL Step 2 constraints remain after rollback: %',n; end if;
  if (select count(*) from public.macrolinc_daily_score_ledger) <> 3 then raise exception 'FAIL historical/new rows not retained after rollback'; end if;
  if exists (select 1 from ledger_baseline b left join public.macrolinc_daily_score_ledger l using(id)
             where l.id is null or to_jsonb(l) is distinct from b.row_data) then
    raise exception 'FAIL original historical rows differ after rollback';
  end if;
  if (select count(*) from public.macro_observations) <> (select macro_rows from table_baseline)
     or (select count(*) from public.feed_health_events) <> (select feed_rows from table_baseline) then
    raise exception 'FAIL unrelated macro/feed rows changed';
  end if;
  if md5(pg_get_functiondef('public.macrolinc_guard_daily_score_prediction_immutability()'::regprocedure))
     <> (select guard_md5 from table_baseline) then
    raise exception 'FAIL guard checksum changed after rollback: %',
      md5(pg_get_functiondef('public.macrolinc_guard_daily_score_prediction_immutability()'::regprocedure));
  end if;
  if not exists (select 1 from pg_trigger where tgname='macrolinc_daily_score_prediction_immutable'
                 and tgenabled='O' and not tgisinternal) then
    raise exception 'FAIL original trigger binding missing/disabled';
  end if;
  raise notice 'PASS rollback schema: provider table, five columns, four constraints removed';
  raise notice 'PASS rollback preservation: historical rows unchanged; Step 2 publication retained; macro/feed rows unchanged';
  raise notice 'PASS rollback guard: original MD5 checksum unchanged and original trigger remains enabled';
end $$;

do $$ begin
  begin
    update public.macrolinc_daily_score_ledger set confidence='HIGH' where symbol='EURUSD';
    raise exception 'ASSERTION_FAILED_POST_ROLLBACK_UPDATE_WAS_ALLOWED';
  exception when raise_exception then
    if sqlerrm <> 'Daily score ledger is append-only; insert a linked correction and store outcomes separately' then raise; end if;
  end;
  raise notice 'PASS post-rollback: UPDATE rejected';
  begin
    delete from public.macrolinc_daily_score_ledger where symbol='EURUSD';
    raise exception 'ASSERTION_FAILED_POST_ROLLBACK_DELETE_WAS_ALLOWED';
  exception when raise_exception then
    if sqlerrm <> 'Daily score ledger rows cannot be deleted' then raise; end if;
  end;
  raise notice 'PASS post-rollback: DELETE rejected';
end $$;

select 'FINAL PASS' as result,
       (select count(*) from public.macrolinc_daily_score_ledger) as ledger_rows,
       (select count(*) from public.macro_observations) as macro_rows,
       (select count(*) from public.feed_health_events) as feed_rows,
       md5(pg_get_functiondef('public.macrolinc_guard_daily_score_prediction_immutability()'::regprocedure)) as restored_guard_md5;
