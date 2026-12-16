-- Hotel bans (which agencies do not allow a hotel) and the proof behind the rates are ours alone:
-- agencies read hotels without them.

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
  ),
  shared as (
    select h.id, h.data - array['notes', 'bankHistory', 'bans', 'banHistory', 'ratesEvidence', 'ratesMailUrl', 'ratesUpdatedBy'] as data
    from public.hotels h
  )
  select
    h.id,
    case
      when me.admin then h.data
      when h.id in (select hotel_id from booked where hotel_id is not null) then s.data
      else s.data - 'feeRate'
    end,
    h.version,
    h.updated_at
  from public.hotels h
  join shared s on s.id = h.id
  cross join me
  where me.admin or me.agency is not null
  order by h.updated_at desc
$$;

revoke all on function public.visible_hotels() from public, anon;
grant execute on function public.visible_hotels() to authenticated;
