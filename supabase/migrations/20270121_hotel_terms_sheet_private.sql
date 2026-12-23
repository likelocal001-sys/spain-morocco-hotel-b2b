-- A hotel's terms sheet (PDF, with its prices) is ours, like its rate proof: agencies never get it. A Moroccan
-- hotel's release table and deposit are not shown either (agencies see its name only).
create or replace function public.visible_hotels()
 returns table(id text, data jsonb, version integer, updated_at timestamp with time zone)
 language sql
 stable security definer
 set search_path to ''
as $function$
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
    select h.id,
           case when public.is_morocco_city(h.data ->> 'city')
             then (h.data - array['notes', 'bankHistory', 'bans', 'banHistory', 'ratesEvidence', 'ratesMailUrl', 'ratesUpdatedBy',
                                  'feeRate', 'rates', 'ratesValidFrom', 'ratesValidTo', 'ratesUpdatedAt', 'breakfastPrice',
                                  'dinnerPrice', 'dinnerMenu', 'cityTax', 'foc', 'bank', 'paymentDaysBefore', 'releaseDays',
                                  'cancellationPolicy', 'contacts', 'managedBy', 'termsEvidence', 'releaseSeasons', 'depositPercent'])
                  || jsonb_build_object('contacts', '[]'::jsonb)
             else h.data - array['notes', 'bankHistory', 'bans', 'banHistory', 'ratesEvidence', 'ratesMailUrl', 'ratesUpdatedBy', 'termsEvidence']
           end as data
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
$function$;
