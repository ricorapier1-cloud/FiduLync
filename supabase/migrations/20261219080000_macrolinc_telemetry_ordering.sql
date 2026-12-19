create unique index if not exists macrolinc_telemetry_account_ts_uidx on public.macrolinc_telemetry_snapshots(account_id,ts);
create or replace function public.macrolinc_ingest_terminal_telemetry(p_payload jsonb,p_macro jsonb)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_account_id uuid; v_ea jsonb; v_seen timestamptz;
begin
 v_seen:=to_timestamp((p_payload->>'ts')::double precision);
 insert into public.macrolinc_accounts(account_login,broker_server,currency,balance,equity,margin,free_margin,total_open_positions,total_floating_net,last_seen_at,updated_at)
 values((p_payload->>'account')::bigint,p_payload->>'server',p_payload->>'currency',(p_payload->>'balance')::numeric,(p_payload->>'equity')::numeric,(p_payload->>'margin')::numeric,(p_payload->>'free_margin')::numeric,(p_payload->>'total_open_positions')::integer,(p_payload->>'total_floating_net')::numeric,v_seen,now())
 on conflict(account_login,broker_server) do update set currency=excluded.currency,balance=excluded.balance,equity=excluded.equity,margin=excluded.margin,free_margin=excluded.free_margin,total_open_positions=excluded.total_open_positions,total_floating_net=excluded.total_floating_net,last_seen_at=excluded.last_seen_at,updated_at=now()
 where public.macrolinc_accounts.last_seen_at < excluded.last_seen_at returning id into v_account_id;
 if v_account_id is null then raise exception 'Duplicate or out-of-order MacroLync telemetry timestamp' using errcode='22000'; end if;
 for v_ea in select value from jsonb_array_elements(coalesce(p_payload->'eas','[]'::jsonb)) loop
  insert into public.macrolinc_ea_instances(account_id,magic,symbols,open_positions,open_lots,floating_net,closed_deals_7d,realized_net_7d,loss_streak,cooldown_until,sovereign_locked,last_seen_at,updated_at)
  values(v_account_id,(v_ea->>'magic')::bigint,array(select jsonb_array_elements_text(coalesce(v_ea->'symbols','[]'::jsonb))),(v_ea->>'open_positions')::integer,(v_ea->>'open_lots')::numeric,(v_ea->>'floating_net')::numeric,(v_ea->>'closed_deals_7d')::integer,(v_ea->>'realized_net_7d')::numeric,(v_ea->>'loss_streak')::integer,(v_ea->>'cooldown_until')::bigint,(v_ea->>'sovereign_locked')::boolean,v_seen,now())
  on conflict(account_id,magic) do update set symbols=excluded.symbols,open_positions=excluded.open_positions,open_lots=excluded.open_lots,floating_net=excluded.floating_net,closed_deals_7d=excluded.closed_deals_7d,realized_net_7d=excluded.realized_net_7d,loss_streak=excluded.loss_streak,cooldown_until=excluded.cooldown_until,sovereign_locked=excluded.sovereign_locked,last_seen_at=excluded.last_seen_at,updated_at=now();
 end loop;
 insert into public.macrolinc_telemetry_snapshots(account_id,ts,balance,equity,floating_net,total_open_positions,eas_payload,macro_regime_snapshot)
 values(v_account_id,(p_payload->>'ts')::bigint,(p_payload->>'balance')::numeric,(p_payload->>'equity')::numeric,(p_payload->>'total_floating_net')::numeric,(p_payload->>'total_open_positions')::integer,coalesce(p_payload->'eas','[]'::jsonb),coalesce(p_macro,'{}'::jsonb));
 return v_account_id;
end; $$;
revoke all on function public.macrolinc_ingest_terminal_telemetry(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.macrolinc_ingest_terminal_telemetry(jsonb,jsonb) to service_role;
