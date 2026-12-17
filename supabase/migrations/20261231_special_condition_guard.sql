-- Groups whose order sheet asks for a 5★ night (or a Parador night) somewhere on the trip. The agency sees a
-- hotel once its block is secured, so a hotel is never secured when the secured hotels would leave too few
-- nights to meet the condition: all-4★ hotels never reach the agency for a group that needs a 5★ night, and
-- such a booking is never confirmed. Mirrors impossibleConditions / securingBreaks in lib/conditions.ts.

-- Grade conditions the booked hotels already make impossible: nights still open (no booked hotel) plus
-- nights on booked hotels that fit are fewer than the nights asked for.
create or replace function public.impossible_conditions(p_status text, d jsonb)
returns text[]
language sql
stable
set search_path = public
as $$
  select coalesce(array_agg(c ->> 'kind' order by c ->> 'kind'), '{}')
    from jsonb_array_elements(case when jsonb_typeof(d -> 'specialConditions') = 'array' then d -> 'specialConditions' else '[]'::jsonb end) c
   where c ->> 'kind' in ('fiveStar', 'parador')
     and coalesce((
       select sum(((s ->> 'checkOut')::date - (s ->> 'checkIn')::date))
         from jsonb_array_elements(case when jsonb_typeof(d -> 'stays') = 'array' then d -> 'stays' else '[]'::jsonb end) s
         left join public.hotels h on h.id = s ->> 'hotelId'
        where (case when jsonb_typeof(c -> 'cities') = 'array' then jsonb_array_length(c -> 'cities') else 0 end = 0
               or c -> 'cities' ? (s ->> 'city'))
          and (not public.stay_booked(p_status, d, s)
               or (c ->> 'kind' = 'fiveStar' and coalesce((h.data ->> 'stars')::numeric, 0) >= 5)
               or (c ->> 'kind' = 'parador' and h.data ->> 'parador' = 'true'))
     ), 0) < greatest(coalesce((c ->> 'nights')::int, 1), 1)
$$;

revoke all on function public.impossible_conditions(text, jsonb) from public, anon;

create or replace function public.guard_special_conditions()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_bad text[];
begin
  if jsonb_typeof(new.data -> 'specialConditions') is distinct from 'array'
     or jsonb_array_length(new.data -> 'specialConditions') = 0 then
    return new;
  end if;
  -- Only a hotel newly secured (or the booking newly confirmed) is checked: a condition the agency adds
  -- later never blocks unrelated edits.
  if not exists (
    select 1
      from jsonb_array_elements(case when jsonb_typeof(new.data -> 'stays') = 'array' then new.data -> 'stays' else '[]'::jsonb end) s
     where public.stay_booked(new.status, new.data, s)
       and not exists (
         select 1
           from jsonb_array_elements(case when jsonb_typeof(old.data -> 'stays') = 'array' then old.data -> 'stays' else '[]'::jsonb end) o
          where o ->> 'id' = s ->> 'id'
            and o ->> 'hotelId' is not distinct from s ->> 'hotelId'
            and public.stay_booked(old.status, old.data, o))
  ) then
    return new;
  end if;
  v_bad := public.impossible_conditions(new.status, new.data);
  if cardinality(v_bad) > 0 then
    raise exception 'special_condition:%', array_to_string(v_bad, ',');
  end if;
  return new;
end;
$$;

drop trigger if exists reservations_special_conditions_guard on public.reservations;
create trigger reservations_special_conditions_guard
  before update on public.reservations
  for each row execute function public.guard_special_conditions();
