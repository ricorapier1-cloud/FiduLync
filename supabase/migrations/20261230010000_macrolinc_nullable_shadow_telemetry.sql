-- Preserve unknown EA telemetry as unknown; zero/false remain valid reported values.
alter table public.macrolinc_ea_instances
  alter column cooldown_until drop not null,
  alter column cooldown_until drop default,
  alter column sovereign_locked drop not null,
  alter column sovereign_locked drop default;

alter table public.macrolinc_ea_instances
  drop constraint if exists macrolinc_ea_instances_cooldown_until_check;

alter table public.macrolinc_ea_instances
  add constraint macrolinc_ea_instances_cooldown_until_check
  check (cooldown_until is null or cooldown_until >= 0);

comment on column public.macrolinc_ea_instances.cooldown_until is
  'Nullable observation. NULL means unavailable/not reported; 0 is an explicit report of no cooldown.';
comment on column public.macrolinc_ea_instances.sovereign_locked is
  'Nullable observation. NULL means unavailable/not reported; FALSE is an explicit report of not locked.';
