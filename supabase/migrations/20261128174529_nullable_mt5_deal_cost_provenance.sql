-- Preserve unknown MT5 deal costs as unknown; never infer zero costs.
alter table public.macrolinc_account_deals
  alter column commission drop not null,
  alter column commission drop default,
  alter column swap drop not null,
  alter column swap drop default,
  alter column fee drop not null,
  alter column fee drop default;

alter table public.macrolinc_account_deals
  add column if not exists costs_verified boolean not null default false;

alter table public.macrolinc_account_deals
  drop constraint if exists macrolinc_account_deals_costs_verified_check;

alter table public.macrolinc_account_deals
  add constraint macrolinc_account_deals_costs_verified_check
  check (not costs_verified or (commission is not null and swap is not null and fee is not null));

comment on column public.macrolinc_account_deals.costs_verified is
  'True only when commission, swap and fee were explicitly supplied by the MT5 publisher; legacy rows default false and are excluded from cost-complete validation.';
