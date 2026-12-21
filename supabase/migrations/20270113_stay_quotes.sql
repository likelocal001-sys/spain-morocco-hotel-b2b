-- Hotels' quotes for one stay of one group, typed by staff from the hotels' emails, so the answers are compared
-- side by side (cheapest first) and one is chosen. That group's prices win over the hotel's season rates.
-- Replaces the staff's comparison spreadsheet: rates (single / twin / triple), meal basis, VAT, free places
-- (FOC), rooms the hotel can block, deposit and conditions.
--
-- Operations only: agencies read whole reservation rows, so these are kept out of reservations.data.
-- To withdraw: drop table public.stay_quotes; drop function public.stay_quotes_stamp();

create table if not exists public.stay_quotes (
  id bigint generated always as identity primary key,
  reservation_id text not null references public.reservations (id) on delete cascade,
  stay_id text not null,
  hotel_id text not null references public.hotels (id) on delete cascade,
  -- { single?, twin?, triple? }: per room per night, in the hotel's currency (MAD in Morocco).
  rates jsonb not null default '{}'::jsonb check (jsonb_typeof(rates) = 'object'),
  board text check (board in ('bb', 'hb', 'ro')),
  vat_included boolean,
  -- One free place every foc_every paying guests (foc_free places).
  foc_every int check (foc_every is null or foc_every between 1 and 200),
  foc_free int check (foc_free is null or foc_free between 1 and 20),
  -- Rooms the hotel can hold for the group.
  block_rooms int check (block_rooms is null or block_rooms between 0 and 500),
  deposit numeric check (deposit is null or deposit between 0 and 100),
  conditions text not null default '',
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  created_by_name text not null default '',
  updated_at timestamptz not null default now(),
  updated_by_name text not null default ''
);

create index if not exists stay_quotes_reservation on public.stay_quotes (reservation_id);
-- One answer per hotel and stay: a new price from the same hotel is an edit of it.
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
