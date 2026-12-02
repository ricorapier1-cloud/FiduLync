alter table public.macrolinc_mt5_heartbeat_history
  add column if not exists live_broker_spread_unit text
  check (live_broker_spread_unit is null or live_broker_spread_unit in ('PRICE', 'POINTS'));
