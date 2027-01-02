-- MacroLync commercial MVP: additive schema only.
-- Apply ONLY after the owner confirms a verified backup/PITR recovery point.
-- This migration does not modify existing macro engines, provider tables, MT5 APIs,
-- or legacy EA commerce tables.

begin;

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

-- Commercial profile fields are additive. Existing sensitive KYC/bank columns remain
-- in place and are never granted to browser roles.
alter table public.profiles
  add column if not exists country text,
  add column if not exists plan text not null default 'TRIAL',
  add column if not exists subscription_status text not null default 'TRIAL',
  add column if not exists is_founding boolean not null default false,
  add column if not exists expires_at timestamptz;

alter table public.profiles
  alter column expires_at set default (now() + interval '3 days');

-- Existing accounts are not silently granted a fresh trial by this migration.
update public.profiles
set subscription_status = 'EXPIRED',
    expires_at = null
where created_at < now()
  and subscription_status = 'TRIAL';

alter table public.profiles
  add constraint profiles_macrolync_plan_check
    check (plan in ('TRIAL','FOUNDING','MONTHLY','YEARLY')),
  add constraint profiles_macrolync_status_check
    check (subscription_status in ('TRIAL','ACTIVE','EXPIRED')),
  add constraint profiles_macrolync_founding_consistency_check
    check ((is_founding and plan = 'FOUNDING') or (not is_founding and plan <> 'FOUNDING'));

-- A security-invoker view deliberately projects only commercial profile columns.
-- Base-table column grants below also prevent direct selection of KYC/bank fields.
create or replace view public.macrolync_profiles_safe
with (security_invoker = true)
as
select id, email, country, plan, subscription_status, is_founding, expires_at, created_at
from public.profiles;

revoke all on public.profiles from anon, authenticated;
grant select (id, email, country, plan, subscription_status, is_founding, expires_at, created_at)
  on public.profiles to authenticated;
grant update (country) on public.profiles to authenticated;
revoke all on public.macrolync_profiles_safe from public, anon, authenticated;
grant select on public.macrolync_profiles_safe to authenticated;

drop policy if exists "macrolync_profiles_select_own" on public.profiles;
create policy "macrolync_profiles_select_own"
on public.profiles for select to authenticated
using ((select auth.uid()) = id);

drop policy if exists "macrolync_profiles_update_country_own" on public.profiles;
create policy "macrolync_profiles_update_country_own"
on public.profiles for update to authenticated
using ((select auth.uid()) = id)
with check ((select auth.uid()) = id);

-- Admin authorization is based only on the immutable app_metadata claim.
-- Never use user_metadata for authorization.
create or replace function private.is_macrolync_admin()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce((select auth.jwt() -> 'app_metadata' ->> 'macrolync_admin') = 'true', false);
$$;
grant execute on function private.is_macrolync_admin() to authenticated;

-- Commercial entitlement is deliberately isolated to the commercial daily_bias table.
-- Existing research, score, bridge and MT5 API policies are not changed.
create table if not exists public.daily_bias (
  id uuid primary key default gen_random_uuid(),
  bias_date date not null,
  pair text not null,
  score smallint not null check (score between -100 and 100),
  engine_score smallint not null check (engine_score between -100 and 100),
  is_override boolean not null default false,
  price_at_publication numeric(20,10),
  price_source text,
  price_evidence_status text not null default 'UNAVAILABLE'
    check (price_evidence_status in ('VERIFIED_LIVE','UNAVAILABLE')),
  evidence text[] not null default '{}',
  counter_evidence text[] not null default '{}',
  falsification text not null,
  do_not_trade jsonb,
  publication_state text not null default 'DRAFT'
    check (publication_state in ('DRAFT','PUBLISHED')),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  unique (bias_date, pair),
  check (
    (price_evidence_status = 'VERIFIED_LIVE' and price_at_publication is not null
      and nullif(btrim(price_source), '') is not null
      and price_source !~* '(ecb|frankfurter|reference)')
    or
    (price_evidence_status = 'UNAVAILABLE' and price_at_publication is null)
  ),
  check ((publication_state = 'DRAFT' and published_at is null)
      or (publication_state = 'PUBLISHED' and published_at is not null))
);

create table if not exists public.proof_ledger (
  id uuid primary key default gen_random_uuid(),
  daily_bias_id uuid not null unique references public.daily_bias(id) on delete restrict,
  bias_date date not null,
  pair text not null,
  score smallint not null check (score between -100 and 100),
  bias text not null check (bias in ('BULLISH','BEARISH','STAND_ASIDE')),
  price_at_publication numeric(20,10),
  price_source text,
  price_evidence_status text not null
    check (price_evidence_status in ('VERIFIED_LIVE','UNAVAILABLE')),
  published_at timestamptz not null,
  result text not null default 'PENDING'
    check (result in ('PENDING','WIN','LOSS','BREAKEVEN','STAND_ASIDE')),
  pips numeric(12,2),
  correction_note text,
  created_at timestamptz not null default now(),
  check (
    (price_evidence_status = 'VERIFIED_LIVE' and price_at_publication is not null
      and nullif(btrim(price_source), '') is not null
      and price_source !~* '(ecb|frankfurter|reference)')
    or
    (price_evidence_status = 'UNAVAILABLE' and price_at_publication is null
      and result = 'PENDING' and pips is null)
  ),
  check (
    (result in ('PENDING','STAND_ASIDE') and pips is null)
    or (result in ('WIN','LOSS','BREAKEVEN') and pips is not null)
  )
);

-- Private, row-locked founding seat counter. Reservations consume a seat before
-- checkout, so concurrent checkout requests cannot sell a 21st $9 place.
create table if not exists public.macrolync_founding_counter (
  singleton boolean primary key default true check (singleton),
  claimed_count integer not null default 0 check (claimed_count between 0 and 20),
  updated_at timestamptz not null default now()
);
insert into public.macrolync_founding_counter(singleton, claimed_count)
values (true, 0) on conflict (singleton) do nothing;

create table if not exists public.macrolync_founding_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'RESERVED'
    check (status in ('RESERVED','ASSIGNED','RELEASED')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 minutes'),
  assigned_at timestamptz,
  unique (user_id),
  check ((status = 'ASSIGNED' and assigned_at is not null)
      or (status <> 'ASSIGNED' and assigned_at is null))
);

create table if not exists public.journal_profile (
  user_id uuid primary key references auth.users(id) on delete cascade,
  mt5_account text,
  broker text,
  balance numeric(20,4) check (balance is null or balance >= 0),
  account_currency text,
  updated_at timestamptz not null default now()
);

create table if not exists public.journal_trades (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  trade_date date not null,
  pair text not null,
  direction text not null check (direction in ('BUY','SELL')),
  entry numeric(20,10) not null,
  exit numeric(20,10) not null,
  pips numeric(12,2) not null,
  note text,
  created_at timestamptz not null default now()
);

create table if not exists public.ea_status (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null check (status in ('PAUSED','RUNNING')),
  "timestamp" timestamptz not null default now()
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  provider text not null,
  amount_cents integer not null check (amount_cents in (900,1900,19000)),
  currency text not null default 'USD' check (currency = 'USD'),
  reference text not null unique,
  plan text not null check (plan in ('FOUNDING','MONTHLY','YEARLY')),
  status text not null check (status in ('SUCCESS','FAILED','REFUNDED')),
  created_at timestamptz not null default now(),
  check (
    (plan = 'FOUNDING' and amount_cents = 900)
    or (plan = 'MONTHLY' and amount_cents = 1900)
    or (plan = 'YEARLY' and amount_cents = 19000)
  )
);

-- Append-only payment events preserve the original SUCCESS/FAILED event when a
-- later refund changes the current payment status to REFUNDED.
create table if not exists public.payment_events (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments(id) on delete restrict,
  event_type text not null check (event_type in ('SUCCESS','FAILED','REFUNDED')),
  amount_cents integer not null,
  currency text not null check (currency = 'USD'),
  event_at timestamptz not null default now(),
  provider_event_reference text
);

alter table public.macrolync_founding_reservations
  add column if not exists payment_id uuid references public.payments(id) on delete restrict;
create unique index if not exists macrolync_founding_reservation_payment_unique
  on public.macrolync_founding_reservations(payment_id) where payment_id is not null;

-- Supporting indexes for RLS predicates and common user queries.
create index if not exists daily_bias_publication_idx
  on public.daily_bias (publication_state, bias_date desc, pair);
create index if not exists proof_ledger_published_idx
  on public.proof_ledger (published_at desc, pair);
create index if not exists journal_trades_user_date_idx
  on public.journal_trades (user_id, trade_date desc);
create index if not exists ea_status_user_time_idx
  on public.ea_status (user_id, "timestamp" desc);
create index if not exists payments_user_created_idx
  on public.payments (user_id, created_at desc);
create index if not exists payment_events_payment_time_idx
  on public.payment_events (payment_id, event_at);

-- All new public-schema tables are RLS protected.
alter table public.daily_bias enable row level security;
alter table public.proof_ledger enable row level security;
alter table public.macrolync_founding_counter enable row level security;
alter table public.macrolync_founding_reservations enable row level security;
alter table public.journal_profile enable row level security;
alter table public.journal_trades enable row level security;
alter table public.ea_status enable row level security;
alter table public.payments enable row level security;
alter table public.payment_events enable row level security;

-- Remove inherited default Data API grants first, then grant only intended operations.
revoke all on public.daily_bias, public.proof_ledger,
  public.macrolync_founding_counter, public.macrolync_founding_reservations,
  public.journal_profile, public.journal_trades, public.ea_status,
  public.payments, public.payment_events from anon, authenticated;
grant select on public.daily_bias to authenticated;
grant select on public.proof_ledger to anon, authenticated;
grant select, insert, update, delete on public.journal_profile to authenticated;
grant select, insert, update, delete on public.journal_trades to authenticated;
grant select, insert on public.ea_status to authenticated;
grant select on public.payments, public.payment_events to authenticated;
grant all on public.daily_bias, public.proof_ledger,
  public.macrolync_founding_counter, public.macrolync_founding_reservations,
  public.journal_profile, public.journal_trades, public.ea_status,
  public.payments, public.payment_events to service_role;

-- Commercial admin claim and entitlement gates. Admins may inspect unpublished drafts.
drop policy if exists "macrolync_daily_bias_entitled_read" on public.daily_bias;
create policy "macrolync_daily_bias_entitled_read"
on public.daily_bias for select to authenticated
using (
  private.is_macrolync_admin()
  or (
    publication_state = 'PUBLISHED'
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.subscription_status in ('TRIAL','ACTIVE')
        and p.expires_at > now()
    )
  )
);
drop policy if exists "macrolync_daily_bias_admin_insert" on public.daily_bias;
create policy "macrolync_daily_bias_admin_insert"
on public.daily_bias for insert to authenticated
with check (private.is_macrolync_admin() and publication_state = 'DRAFT');
drop policy if exists "macrolync_daily_bias_admin_update_draft" on public.daily_bias;
create policy "macrolync_daily_bias_admin_update_draft"
on public.daily_bias for update to authenticated
using (private.is_macrolync_admin() and publication_state = 'DRAFT')
with check (private.is_macrolync_admin() and publication_state in ('DRAFT','PUBLISHED'));
drop policy if exists "macrolync_daily_bias_admin_delete_draft" on public.daily_bias;
create policy "macrolync_daily_bias_admin_delete_draft"
on public.daily_bias for delete to authenticated
using (private.is_macrolync_admin() and publication_state = 'DRAFT');

-- Public proof ledger is read-only to browser roles; admin outcome updates are
-- controlled by RLS and the immutability trigger below.
create policy "macrolync_proof_public_read"
on public.proof_ledger for select to anon, authenticated using (true);
create policy "macrolync_proof_admin_update"
on public.proof_ledger for update to authenticated
using (private.is_macrolync_admin())
with check (private.is_macrolync_admin());

create policy "macrolync_journal_profile_own"
on public.journal_profile for all to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);
create policy "macrolync_journal_trades_own"
on public.journal_trades for all to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);
create policy "macrolync_ea_status_own_read"
on public.ea_status for select to authenticated
using ((select auth.uid()) = user_id);
create policy "macrolync_ea_status_own_insert"
on public.ea_status for insert to authenticated
with check ((select auth.uid()) = user_id);
create policy "macrolync_payments_own_read"
on public.payments for select to authenticated
using ((select auth.uid()) = user_id);
create policy "macrolync_payment_events_own_read"
on public.payment_events for select to authenticated
using (exists (
  select 1 from public.payments p
  where p.id = payment_id and p.user_id = (select auth.uid())
));

-- Founding reservation functions run in a private schema and are callable only
-- by service_role. The counter row lock serializes concurrent reservations.
create or replace function private.reserve_macrolync_founding_slot(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_res public.macrolync_founding_reservations%rowtype;
begin
  if p_user_id is null then raise exception 'user_id_required'; end if;
  select * into v_res
  from public.macrolync_founding_reservations
  where user_id = p_user_id;
  if found and v_res.status = 'ASSIGNED' then return true; end if;
  if found and v_res.status = 'RESERVED' and v_res.expires_at > now() then return true; end if;

  select claimed_count into v_count
  from public.macrolync_founding_counter
  where singleton = true
  for update;

  -- Recheck after acquiring the lock: two simultaneous requests for the same
  -- user must not increment the counter twice.
  select * into v_res
  from public.macrolync_founding_reservations
  where user_id = p_user_id
  for update;
  if found and v_res.status = 'ASSIGNED' then return true; end if;
  if found and v_res.status = 'RESERVED' and v_res.expires_at > now() then return true; end if;

  -- Reclaim expired reservations while holding the singleton counter lock.
  update public.macrolync_founding_reservations
  set status = 'RELEASED'
  where status = 'RESERVED' and expires_at <= now();
  select count(*)::integer into v_count
  from public.macrolync_founding_reservations
  where status in ('RESERVED','ASSIGNED');
  if v_count >= 20 then
    update public.macrolync_founding_counter
      set claimed_count = v_count, updated_at = now() where singleton = true;
    return false;
  end if;

  insert into public.macrolync_founding_reservations(user_id, status, expires_at)
  values (p_user_id, 'RESERVED', now() + interval '30 minutes')
  on conflict (user_id) do update
    set status = 'RESERVED', created_at = now(),
        expires_at = now() + interval '30 minutes', assigned_at = null;
  update public.macrolync_founding_counter
    set claimed_count = v_count + 1, updated_at = now() where singleton = true;
  return true;
end;
$$;

create or replace function private.release_macrolync_founding_slot(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_status text; v_count integer;
begin
  perform 1 from public.macrolync_founding_counter where singleton = true for update;
  select status into v_status from public.macrolync_founding_reservations
  where user_id = p_user_id for update;
  if v_status is distinct from 'RESERVED' then return false; end if;
  update public.macrolync_founding_reservations set status = 'RELEASED'
  where user_id = p_user_id;
  select count(*)::integer into v_count from public.macrolync_founding_reservations
  where status in ('RESERVED','ASSIGNED');
  update public.macrolync_founding_counter
    set claimed_count = v_count, updated_at = now() where singleton = true;
  return true;
end;
$$;

create or replace function private.assign_macrolync_founding_slot(p_user_id uuid, p_payment_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_status text; v_payment public.payments%rowtype;
begin
  perform 1 from public.macrolync_founding_counter where singleton = true for update;
  select status into v_status from public.macrolync_founding_reservations
  where user_id = p_user_id for update;
  if v_status = 'ASSIGNED' then return true; end if;
  if v_status <> 'RESERVED' then return false; end if;
  select * into v_payment from public.payments
  where id = p_payment_id and user_id = p_user_id for update;
  if not found or v_payment.status <> 'SUCCESS'
     or v_payment.amount_cents <> 900
     or v_payment.currency <> 'USD'
     or v_payment.plan <> 'FOUNDING' then
    raise exception 'verified_founding_payment_required';
  end if;
  update public.macrolync_founding_reservations
    set status = 'ASSIGNED', assigned_at = now(), payment_id = p_payment_id
    where user_id = p_user_id;
  update public.profiles set is_founding = true, plan = 'FOUNDING',
    subscription_status = 'ACTIVE'
    where id = p_user_id;
  if not found then raise exception 'macrolync_profile_not_found'; end if;
  return true;
end;
$$;
revoke all on function private.reserve_macrolync_founding_slot(uuid) from public, anon, authenticated;
revoke all on function private.release_macrolync_founding_slot(uuid) from public, anon, authenticated;
revoke all on function private.assign_macrolync_founding_slot(uuid,uuid) from public, anon, authenticated;
grant execute on function private.reserve_macrolync_founding_slot(uuid) to service_role;
grant execute on function private.release_macrolync_founding_slot(uuid) to service_role;
grant execute on function private.assign_macrolync_founding_slot(uuid,uuid) to service_role;

-- Daily bias publication creates the immutable public proof row automatically.
create or replace function private.prepare_daily_bias_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.publication_state = 'PUBLISHED' then
      new.published_at := coalesce(new.published_at, now());
    else
      new.published_at := null;
    end if;
  else
    if old.publication_state = 'PUBLISHED' then
      raise exception 'published_daily_bias_is_immutable';
    end if;
    if new.publication_state = 'PUBLISHED' then
      new.published_at := now();
    else
      new.published_at := null;
    end if;
  end if;
  if not new.is_override and new.score <> new.engine_score then
    raise exception 'score_must_match_engine_score_without_override';
  end if;
  if new.price_evidence_status = 'UNAVAILABLE' then
    new.price_at_publication := null;
    new.price_source := null;
  end if;
  return new;
end;
$$;

create or replace function private.create_macrolync_proof_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.publication_state = 'PUBLISHED'
    and (tg_op = 'INSERT' or old.publication_state <> 'PUBLISHED') then
    insert into public.proof_ledger(
      daily_bias_id, bias_date, pair, score, bias,
      price_at_publication, price_source, price_evidence_status, published_at, result
    ) values (
      new.id, new.bias_date, new.pair, new.score,
      case when new.score > 20 then 'BULLISH'
           when new.score < -20 then 'BEARISH'
           else 'STAND_ASIDE' end,
      new.price_at_publication, new.price_source, new.price_evidence_status,
      new.published_at,
      case when new.price_evidence_status = 'UNAVAILABLE' then 'PENDING'
           when abs(new.score) <= 20 then 'STAND_ASIDE'
           else 'PENDING' end
    );
  end if;
  return new;
end;
$$;

create trigger macrolync_daily_bias_prepare
before insert or update on public.daily_bias
for each row execute function private.prepare_daily_bias_write();
create trigger macrolync_daily_bias_create_proof
after insert or update of publication_state on public.daily_bias
for each row execute function private.create_macrolync_proof_row();

create or replace function private.protect_macrolync_proof_ledger()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then raise exception 'proof_ledger_delete_forbidden'; end if;
  if row(new.daily_bias_id,new.bias_date,new.pair,new.score,new.bias,
         new.price_at_publication,new.price_source,new.price_evidence_status,
         new.published_at,new.created_at)
     is distinct from
     row(old.daily_bias_id,old.bias_date,old.pair,old.score,old.bias,
         old.price_at_publication,old.price_source,old.price_evidence_status,
         old.published_at,old.created_at) then
    raise exception 'published_proof_fields_are_immutable';
  end if;
  if old.result <> 'PENDING' then
    if new.result <> old.result or new.pips is distinct from old.pips then
      raise exception 'proof_result_already_locked';
    end if;
  else
    if new.result <> 'PENDING' then
      if old.price_evidence_status <> 'VERIFIED_LIVE' or old.price_at_publication is null then
        raise exception 'cannot_adjudicate_without_verified_live_publication_price';
      end if;
      if new.result not in ('WIN','LOSS','BREAKEVEN','STAND_ASIDE') then
        raise exception 'invalid_final_result';
      end if;
    end if;
  end if;
  if new.correction_note is distinct from old.correction_note
     and old.correction_note is not null
     and left(new.correction_note, length(old.correction_note)) <> old.correction_note then
    raise exception 'correction_note_must_be_append_only';
  end if;
  return new;
end;
$$;
create trigger macrolync_proof_immutable
before update or delete on public.proof_ledger
for each row execute function private.protect_macrolync_proof_ledger();

create or replace function private.prevent_macrolync_payment_rewrite()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then raise exception 'payment_delete_forbidden'; end if;
  if row(new.user_id,new.provider,new.amount_cents,new.currency,new.reference,new.plan,new.created_at)
     is distinct from
     row(old.user_id,old.provider,old.amount_cents,old.currency,old.reference,old.plan,old.created_at) then
    raise exception 'payment_original_fields_immutable';
  end if;
  if old.status = 'REFUNDED'
     or new.status not in (old.status,'REFUNDED')
     or (old.status <> 'SUCCESS' and new.status = 'REFUNDED') then
    raise exception 'invalid_payment_status_transition';
  end if;
  return new;
end;
$$;
create trigger macrolync_payment_immutable
before update or delete on public.payments
for each row execute function private.prevent_macrolync_payment_rewrite();

create or replace function private.record_macrolync_payment_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.payment_events(payment_id,event_type,amount_cents,currency)
    values (new.id,new.status,new.amount_cents,new.currency);
  elsif old.status <> new.status then
    insert into public.payment_events(payment_id,event_type,amount_cents,currency)
    values (new.id,new.status,new.amount_cents,new.currency);
  end if;
  return new;
end;
$$;
create trigger macrolync_payment_event
after insert or update of status on public.payments
for each row execute function private.record_macrolync_payment_event();

create or replace function private.prevent_macrolync_payment_event_mutation()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  raise exception 'payment_events_are_append_only';
end;
$$;
create trigger macrolync_payment_events_immutable
before update or delete on public.payment_events
for each row execute function private.prevent_macrolync_payment_event_mutation();

-- Journal profile can be edited/deleted by its owner; no password column exists.
create or replace function private.touch_macrolync_journal_profile()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
create trigger macrolync_journal_profile_touch
before update on public.journal_profile
for each row execute function private.touch_macrolync_journal_profile();

commit;
