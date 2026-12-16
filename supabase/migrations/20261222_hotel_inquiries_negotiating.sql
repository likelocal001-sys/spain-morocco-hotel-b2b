-- "협의중" (negotiating): the hotel answered but terms are still being agreed. The question stays open: it is
-- still one per hotel and stay, and it is told to let the group go when another hotel takes it.

alter table public.hotel_inquiries drop constraint if exists hotel_inquiries_status_check;
alter table public.hotel_inquiries add constraint hotel_inquiries_status_check
  check (status in ('asked', 'negotiating', 'accepted', 'declined', 'to_release', 'released'));

drop index if exists public.hotel_inquiries_one_open;
create unique index hotel_inquiries_one_open on public.hotel_inquiries (hotel_id, stay_id) where status in ('asked', 'negotiating');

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
       and status in ('asked', 'negotiating');
  end if;
  return null;
end;
$$;
revoke execute on function public.hotel_inquiries_taken() from public, anon;
