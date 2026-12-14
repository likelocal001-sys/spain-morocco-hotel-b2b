-- Hotel inquiries: which hotel was asked about which stay, and what it answered. One email to a hotel can ask
-- about many groups (a batch). A stay may be asked of several hotels at once; once one hotel takes it, the
-- others still holding it are marked to be told to release it.

create table if not exists public.hotel_inquiries (
  id bigint generated always as identity primary key,
  batch uuid not null,
  hotel_id text not null references public.hotels (id) on delete cascade,
  reservation_id text not null references public.reservations (id) on delete cascade,
  stay_id text not null,
  city text not null,
  status text not null default 'asked' check (status in ('asked', 'accepted', 'declined', 'to_release', 'released')),
  asked_at timestamptz not null default now(),
  asked_by uuid default auth.uid(),
  asked_by_name text not null default '',
  answered_at timestamptz,
  answered_by uuid
);

create index if not exists hotel_inquiries_stay on public.hotel_inquiries (stay_id);
create index if not exists hotel_inquiries_hotel on public.hotel_inquiries (hotel_id, status);
-- One open question per hotel and stay, and one hotel that took the group.
create unique index if not exists hotel_inquiries_one_open on public.hotel_inquiries (hotel_id, stay_id) where status = 'asked';
create unique index if not exists hotel_inquiries_one_accepted on public.hotel_inquiries (stay_id) where status = 'accepted';

alter table public.hotel_inquiries enable row level security;
create policy hotel_inquiries_select on public.hotel_inquiries for select to authenticated
  using ((select public.is_admin()));
create policy hotel_inquiries_insert on public.hotel_inquiries for insert to authenticated
  with check ((select public.is_admin()));
create policy hotel_inquiries_update on public.hotel_inquiries for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy hotel_inquiries_delete on public.hotel_inquiries for delete to authenticated
  using ((select public.is_manager()));

grant select, insert, update, delete on public.hotel_inquiries to authenticated;

-- Who asked and who answered, stamped by the server.
create or replace function public.hotel_inquiries_stamp()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if tg_op = 'INSERT' then
    new.asked_at := now();
    new.asked_by := auth.uid();
    new.asked_by_name := coalesce((select coalesce(nullif(p.full_name, ''), p.email) from public.profiles p where p.id = auth.uid()), '');
    new.status := 'asked';
    new.answered_at := null;
    new.answered_by := null;
  elsif new.status is distinct from old.status then
    new.answered_at := now();
    new.answered_by := auth.uid();
  end if;
  -- What was asked does not change afterwards.
  if tg_op = 'UPDATE' then
    new.batch := old.batch;
    new.hotel_id := old.hotel_id;
    new.reservation_id := old.reservation_id;
    new.stay_id := old.stay_id;
    new.city := old.city;
    new.asked_at := old.asked_at;
    new.asked_by := old.asked_by;
    new.asked_by_name := old.asked_by_name;
  end if;
  return new;
end;
$$;
revoke execute on function public.hotel_inquiries_stamp() from public, anon;

drop trigger if exists hotel_inquiries_stamp on public.hotel_inquiries;
create trigger hotel_inquiries_stamp before insert or update on public.hotel_inquiries
  for each row execute function public.hotel_inquiries_stamp();

-- One hotel took the group: the other hotels still holding it must be told to let it go.
create or replace function public.hotel_inquiries_taken()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.status = 'accepted' and old.status is distinct from 'accepted' then
    update public.hotel_inquiries
       set status = 'to_release'
     where stay_id = new.stay_id
       and id <> new.id
       and status = 'asked';
  end if;
  return null;
end;
$$;
revoke execute on function public.hotel_inquiries_taken() from public, anon;

drop trigger if exists hotel_inquiries_taken on public.hotel_inquiries;
create trigger hotel_inquiries_taken after update on public.hotel_inquiries
  for each row execute function public.hotel_inquiries_taken();
