alter table public.macrolinc_mt5_heartbeat_history
  add column if not exists floating_pnl numeric(24,8),
  add column if not exists exposure_by_currency jsonb
    check (exposure_by_currency is null or jsonb_typeof(exposure_by_currency) = 'object');
