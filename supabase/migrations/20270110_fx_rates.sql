-- The EUR→MAD rate used for the euro guide under Moroccan hotel amounts: one rate a day, taken at 11:00
-- (Morocco) by /api/cron/fx and kept until the next day's. Written by the server only (service role).
create table if not exists public.fx_rates (
  day date primary key,
  mad_per_eur numeric(10, 4) not null check (mad_per_eur between 5 and 20),
  source text not null,
  fetched_at timestamptz not null default now()
);

alter table public.fx_rates enable row level security;

drop policy if exists fx_rates_read on public.fx_rates;
create policy fx_rates_read on public.fx_rates for select to authenticated using (true);

revoke insert, update, delete on public.fx_rates from anon, authenticated;
