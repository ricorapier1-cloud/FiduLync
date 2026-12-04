alter table public.macro_observations
  add column if not exists observation_date date,
  add column if not exists fetched_at_utc timestamptz,
  add column if not exists cadence text;

update public.macro_observations
set observation_date = coalesce(observation_date, observation_period),
    fetched_at_utc = coalesce(fetched_at_utc, retrieved_at),
    cadence = coalesce(cadence, case
      when series_id in ('SOVEREIGN_2Y_YIELD', 'SOVEREIGN_10Y_YIELD')
        or series_id like 'US_TREASURY_%'
        or series_id in ('CBOE_VIX_CLOSE', 'EUR_REFERENCE_FX_RATE') then 'DAILY'
      when series_id = 'COT_NONCOMMERCIAL_NET'
        or series_id in ('PET.RWTC.D', 'PET.RBRTE.D') then 'WEEKLY'
      when series_id = 'REAL_GDP_GROWTH_YOY' then 'QUARTERLY'
      when series_id = 'INFLATION_YOY' and provider = 'World Bank' then 'ANNUAL'
      else 'MONTHLY'
    end);

alter table public.macro_observations
  alter column observation_date set not null,
  alter column fetched_at_utc set not null,
  alter column cadence set not null,
  add constraint macro_observations_cadence_check
    check (cadence in ('DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'ANNUAL'));

create index if not exists macro_observations_cadence_date_idx
  on public.macro_observations (cadence, observation_date desc);
