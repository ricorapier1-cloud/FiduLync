create table if not exists public.macrolinc_governance_controls (
  control_key text primary key check (control_key = 'global_kill_switch'),
  enabled boolean not null,
  reason text,
  updated_at timestamptz not null default now()
);

insert into public.macrolinc_governance_controls (control_key, enabled, reason)
values ('global_kill_switch', true, 'LOCKED_BY_DEFAULT')
on conflict (control_key) do nothing;

alter table public.macrolinc_governance_controls enable row level security;
revoke all on table public.macrolinc_governance_controls from public, anon, authenticated;
grant select, insert, update on table public.macrolinc_governance_controls to service_role;

drop policy if exists deny_browser_roles on public.macrolinc_governance_controls;
create policy deny_browser_roles on public.macrolinc_governance_controls
  as permissive for all to anon, authenticated
  using (false) with check (false);
