-- The booking's assignee (agency contact, final confirmation) was the owner of the first city, which put
-- almost every booking on the Barcelona owner. Our tours cross all three areas, so "the city with the most
-- nights" lands on the same person too. It is now whichever of the booking's own city owners holds the
-- fewest open bookings (ties: most nights in this booking, then the earliest city), which spreads agency
-- contact evenly while keeping it with someone who works on the trip.

create or replace function public.pick_assignee(p_id text, p_stays jsonb)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select owner
    from (
      select s -> 'owner' as owner,
             sum(greatest(coalesce((s ->> 'checkOut')::date - (s ->> 'checkIn')::date, 0), 0)) as nights,
             min(s ->> 'checkIn') as first_in
        from jsonb_array_elements(case when jsonb_typeof(p_stays) = 'array' then p_stays else '[]'::jsonb end) s
       where jsonb_typeof(s -> 'owner') = 'object'
       group by s -> 'owner'
    ) x
   order by (select count(*) from public.reservations r
              where r.status in ('pending', 'in_progress')
                and r.id is distinct from p_id
                and r.data -> 'assignee' ->> 'id' = x.owner ->> 'id'),
            nights desc, first_in
   limit 1;
$$;
revoke all on function public.pick_assignee(text, jsonb) from public, anon, authenticated;

create or replace function public.fill_owners(d jsonb, o jsonb, p_trusted boolean)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare
  v_stays jsonb := '[]'::jsonb; v_stay jsonb; v_old jsonb; v_owner jsonb; v_main jsonb;
begin
  if coalesce(d ->> 'status', '') = 'cancelled' then return d; end if;
  if jsonb_typeof(d -> 'stays') = 'array' then
    for v_stay in select value from jsonb_array_elements(d -> 'stays') loop
      select value into v_old
        from jsonb_array_elements(case when jsonb_typeof(o -> 'stays') = 'array' then o -> 'stays' else '[]'::jsonb end)
       where value ->> 'id' = v_stay ->> 'id' limit 1;
      if p_trusted then
        v_owner := v_stay -> 'owner';
        if v_old is not null and lower(coalesce(v_old ->> 'city', '')) <> lower(coalesce(v_stay ->> 'city', ''))
           and v_owner is not distinct from v_old -> 'owner' then
          v_owner := null;
        end if;
      else
        v_owner := case when v_old is not null and lower(coalesce(v_old ->> 'city', '')) = lower(coalesce(v_stay ->> 'city', ''))
                        then v_old -> 'owner' end;
      end if;
      if v_owner is null or jsonb_typeof(v_owner) <> 'object' then
        v_owner := public.city_owner_ref(v_stay ->> 'city');
      end if;
      v_stays := v_stays || jsonb_build_array(
        (v_stay - 'owner') || case when v_owner is not null then jsonb_build_object('owner', v_owner) else '{}'::jsonb end);
    end loop;
    d := jsonb_set(d, '{stays}', v_stays);
  end if;
  if not p_trusted then
    d := (d - 'assignee' - 'assigneeHistory')
      || jsonb_strip_nulls(jsonb_build_object('assignee', o -> 'assignee', 'assigneeHistory', o -> 'assigneeHistory'));
  end if;
  if jsonb_typeof(d -> 'assignee') is distinct from 'object' then
    v_main := case when jsonb_array_length(v_stays) > 0 then public.pick_assignee(d ->> 'id', v_stays)
                   else public.city_owner_ref(d ->> 'city') end;
    if v_main is not null then
      d := (d - 'assignee') || jsonb_build_object(
        'assignee', v_main,
        'assigneeHistory', coalesce(d -> 'assigneeHistory', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
          'at', to_jsonb(now()), 'to', v_main, 'by', jsonb_build_object('id', 'system', 'name', 'System'),
          'reason', '도시 담당 중 배정 · reparto entre responsables de ciudad')));
    end if;
  end if;
  return d;
end;
$$;
revoke all on function public.fill_owners(jsonb, jsonb, boolean) from public, anon, authenticated;

/**
 * Sets (or clears) a city's owner and moves the open stays in that city to them; a booking whose
 * assignee was the previous owner is handed to one of its city owners again.
 */
create or replace function public.set_city_owner(p_city text, p_staff uuid)
returns integer language plpgsql security definer set search_path to '' as $$
declare
  v_city text := btrim(coalesce(p_city, ''));
  v_old uuid; v_new jsonb; v_me jsonb; v_count integer;
begin
  if not public.is_manager() then raise exception 'manager only'; end if;
  if v_city = '' then raise exception 'city required'; end if;
  if p_staff is not null and not exists (select 1 from public.profiles where id = p_staff and role in ('admin', 'staff')) then
    raise exception 'not operations';
  end if;
  select staff_id into v_old from public.city_owners where lower(city) = lower(v_city);
  delete from public.city_owners where lower(city) = lower(v_city);
  if p_staff is not null then
    insert into public.city_owners (city, staff_id) values (v_city, p_staff);
  end if;
  v_new := public.city_owner_ref(v_city);
  select jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.full_name, ''), p.email))
    into v_me from public.profiles p where p.id = auth.uid();
  with moved as (
    select r.id,
           (select jsonb_agg(
                     case when lower(coalesce(s ->> 'city', '')) = lower(v_city)
                          then (s - 'owner') || case when v_new is not null then jsonb_build_object('owner', v_new) else '{}'::jsonb end
                          else s end
                     order by n)
              from jsonb_array_elements(r.data -> 'stays') with ordinality as x (s, n)) as stays
      from public.reservations r
     where r.status in ('pending', 'in_progress')
       and jsonb_typeof(r.data -> 'stays') = 'array'
       and exists (select 1 from jsonb_array_elements(r.data -> 'stays') s where lower(coalesce(s ->> 'city', '')) = lower(v_city))
  ), planned as (
    select m.id, m.stays, public.pick_assignee(m.id, m.stays) as main from moved m
  )
  update public.reservations r
     set data = case
       when v_old is not null and r.data -> 'assignee' ->> 'id' = v_old::text
            and p.main is not null and p.main ->> 'id' <> v_old::text
         then jsonb_set(r.data, '{stays}', p.stays) || jsonb_build_object(
           'assignee', p.main,
           'assigneeHistory', coalesce(r.data -> 'assigneeHistory', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
             'at', to_jsonb(now()), 'from', r.data -> 'assignee', 'to', p.main, 'by', v_me,
             'reason', '도시 담당 변경 · cambio de responsable de ciudad')))
       else jsonb_set(r.data, '{stays}', p.stays)
     end
    from planned p
   where r.id = p.id;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.set_city_owner(text, uuid) from public, anon;
grant execute on function public.set_city_owner(text, uuid) to authenticated;

drop function if exists public.main_owner(jsonb);
