-- Run only after the Step 2 migration has been applied to a disposable/test DB.
-- All statements are rolled back. The DO block fails if either mutation succeeds.
begin;
do $$
declare
  target_id uuid;
  rejected_update boolean := false;
  rejected_delete boolean := false;
begin
  select id into target_id
  from public.macrolinc_daily_score_ledger
  where risk_multiplier is null or risk_multiplier is not null
  order by created_at desc
  limit 1;
  if target_id is null then
    raise exception 'IMMUTABILITY_TEST_REQUIRES_AN_EXISTING_LEDGER_ROW';
  end if;

  begin
    update public.macrolinc_daily_score_ledger
    set risk_multiplier = 0.25,
        lockout_until_utc = now(),
        falsification = '{"test":true}'::jsonb,
        freshness_summary = '{"status":"TEST"}'::jsonb,
        confidence_penalties = '["TEST"]'::jsonb
    where id = target_id;
  exception when others then
    if sqlerrm like 'Daily score ledger%' then
      rejected_update := true;
    else
      raise;
    end if;
  end;

  begin
    delete from public.macrolinc_daily_score_ledger where id = target_id;
  exception when others then
    if sqlerrm = 'Daily score ledger rows cannot be deleted' then
      rejected_delete := true;
    else
      raise;
    end if;
  end;

  if not rejected_update then raise exception 'IMMUTABILITY_UPDATE_TEST_FAILED'; end if;
  if not rejected_delete then raise exception 'IMMUTABILITY_DELETE_TEST_FAILED'; end if;
end $$;
rollback;
