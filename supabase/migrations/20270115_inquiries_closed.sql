-- "종료" (closed): the question ended with nothing to tell the hotel. A hotel that never answered holds no rooms, so
-- when the group goes to another hotel (or is cancelled) its question simply closes. Only a hotel that answered and is
-- holding rooms ("협의중") still has to be told to let the group go. Staff can also close a release by hand.

alter table public.hotel_inquiries drop constraint if exists hotel_inquiries_status_check;
alter table public.hotel_inquiries add constraint hotel_inquiries_status_check
  check (status in ('asked', 'negotiating', 'accepted', 'declined', 'to_release', 'released', 'closed'));

create or replace function public.hotel_inquiries_taken()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.status = 'accepted' and old.status is distinct from 'accepted' then
    update public.hotel_inquiries
       set status = case when status = 'negotiating' then 'to_release' else 'closed' end
     where stay_id = new.stay_id
       and id <> new.id
       and status in ('asked', 'negotiating');
  end if;
  return null;
end;
$$;
revoke execute on function public.hotel_inquiries_taken() from public, anon;

-- Questions never answered whose group already has another hotel, or whose booking was cancelled.
update public.hotel_inquiries i
   set status = 'closed'
  from public.reservations r
 where r.id = i.reservation_id
   and i.status = 'asked'
   and (r.status = 'cancelled'
        or exists (select 1 from jsonb_array_elements(r.data -> 'stays') s
                    where s ->> 'id' = i.stay_id and coalesce(s ->> 'hotelId', '') not in ('', i.hotel_id)));
