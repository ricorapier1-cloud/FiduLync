-- Explicitly document the server-only access boundary for MacroLync broker telemetry.
-- These tables are accessed by trusted server-side service-role code only.
-- Browser roles remain denied even if table grants are changed in a future migration.

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'macrolinc_account_deals',
    'macrolinc_account_snapshots',
    'macrolinc_market_candles',
    'macrolinc_market_quotes',
    'macrolinc_mt5_heartbeat_history'
  ] loop
    execute format('drop policy if exists %I on public.%I', 'deny_browser_roles', table_name);
    execute format(
      'create policy %I on public.%I as permissive for all to anon, authenticated using (false) with check (false)',
      'deny_browser_roles',
      table_name
    );
  end loop;
end
$$;
