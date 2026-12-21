-- Candidate hotels' prices for one stay of one group: while operations ask several hotels, each answer
-- (that day's prices for that group, which win over the hotel's season rates) is written down and compared
-- in the negotiation workspace; choosing one assigns the hotel with those prices.
--
-- Operations only: agencies read whole reservation rows, so these are kept out of reservations.data.
-- To withdraw the feature: drop table public.stay_quotes (nothing else depends on it).

create table if not exists public.stay_quotes (
  id bigint generated always as identity primary key,
  reservation_id text not null references public.reservations (id) on delete cascade,
  stay_id text not null,
  hotel_id text not null references public.hotels (id) on delete cascade,
  -- { single?, twin?, triple? }: per room per night, in the hotel's currency (MAD in Morocco).
  rates jsonb not null default '{}'::jsonb check (jsonb_typeof(rates) = 'object'),
  board text check (board in ('bb', 'hb', 'ro')),
  vat_included boolean,
  note text not null default '',
  -- AttachedFile[]: captures of the hotel's answer.
  files jsonb not null default '[]'::jsonb check (jsonb_typeof(files) = 'array'),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  created_by_name text not null default '',
  updated_at timestamptz not null default now(),
  updated_by_name text not null default ''
);

create index if not exists stay_quotes_reservation on public.stay_quotes (reservation_id);
-- One answer per hotel and stay: a new price from the same hotel replaces the old one.
create unique index if not exists stay_quotes_one_per_hotel on public.stay_quotes (stay_id, hotel_id);

alter table public.stay_quotes enable row level security;
drop policy if exists stay_quotes_select on public.stay_quotes;
drop policy if exists stay_quotes_insert on public.stay_quotes;
drop policy if exists stay_quotes_update on public.stay_quotes;
drop policy if exists stay_quotes_delete on public.stay_quotes;
create policy stay_quotes_select on public.stay_quotes for select to authenticated using ((select public.is_admin()));
create policy stay_quotes_insert on public.stay_quotes for insert to authenticated with check ((select public.is_admin()));
create policy stay_quotes_update on public.stay_quotes for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy stay_quotes_delete on public.stay_quotes for delete to authenticated using ((select public.is_admin()));
revoke all on public.stay_quotes from anon;
grant select, insert, update, delete on public.stay_quotes to authenticated;

-- Who wrote it and when, stamped by the server; what it is about does not change afterwards.
create or replace function public.stay_quotes_stamp()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_name text := coalesce((select coalesce(nullif(p.full_name, ''), p.email) from public.profiles p where p.id = auth.uid()), '');
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.created_by := auth.uid();
    new.created_by_name := v_name;
  else
    new.reservation_id := old.reservation_id;
    new.stay_id := old.stay_id;
    new.hotel_id := old.hotel_id;
    new.created_at := old.created_at;
    new.created_by := old.created_by;
    new.created_by_name := old.created_by_name;
  end if;
  new.updated_at := now();
  new.updated_by_name := v_name;
  return new;
end;
$$;
revoke execute on function public.stay_quotes_stamp() from public, anon;

drop trigger if exists stay_quotes_stamp on public.stay_quotes;
create trigger stay_quotes_stamp before insert or update on public.stay_quotes
  for each row execute function public.stay_quotes_stamp();

-- The hotel's emailed answer as pasted by staff (the prices were read from it in the browser).
alter table public.stay_quotes add column if not exists mail_text text not null default '';
