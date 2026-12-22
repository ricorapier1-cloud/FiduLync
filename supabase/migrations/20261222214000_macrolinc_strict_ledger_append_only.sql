-- Enforce strict append-only behavior for every ledger column, including legacy outcome fields.
create or replace function public.macrolinc_guard_daily_score_prediction_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Daily score ledger rows cannot be deleted';
  end if;
  if tg_op = 'UPDATE' then
    raise exception 'Daily score ledger is append-only; insert a linked correction and store outcomes separately';
  end if;
  return new;
end;
$$;

comment on function public.macrolinc_guard_daily_score_prediction_immutability() is
  'Rejects every update and delete to preserve immutable point-in-time predictions. Corrections and outcomes are inserted as separate linked rows.';
