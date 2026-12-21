-- The candidate hotels' prices (20270111_stay_quotes.sql, withdrawn) are taken out again; no data was ever saved.
drop trigger if exists stay_quotes_stamp on public.stay_quotes;
drop table if exists public.stay_quotes;
drop function if exists public.stay_quotes_stamp();
