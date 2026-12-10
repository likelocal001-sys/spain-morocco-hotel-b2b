-- Agencies no longer read the hotels table directly. They read it through visible_hotels(), which
-- drops what is ours alone: the internal notes and the bank-change history, and the commission
-- (feeRate) of every hotel the agency has not booked (its own invoices need the rate of hotels it
-- has booked). Operations still read the table as before.

drop policy if exists hotels_select on public.hotels;
create policy hotels_select on public.hotels
  for select to authenticated
  using ((select public.is_admin()));

create or replace function public.visible_hotels()
returns table (id text, data jsonb, version integer, updated_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (select public.is_admin() as admin, public.my_agency() as agency),
  booked as (
    select distinct coalesce(s ->> 'hotelId', r.data ->> 'hotelId') as hotel_id
    from public.reservations r
    cross join me
    left join lateral jsonb_array_elements(
      case when jsonb_typeof(r.data -> 'stays') = 'array' then r.data -> 'stays' else '[]'::jsonb end
    ) s on true
    where r.agency_id = me.agency
  )
  select
    h.id,
    case
      when me.admin then h.data
      when h.id in (select hotel_id from booked where hotel_id is not null) then h.data - 'notes' - 'bankHistory'
      else h.data - 'notes' - 'bankHistory' - 'feeRate'
    end,
    h.version,
    h.updated_at
  from public.hotels h
  cross join me
  where me.admin or me.agency is not null
  order by h.updated_at desc
$$;

revoke all on function public.visible_hotels() from public, anon;
grant execute on function public.visible_hotels() to authenticated;
