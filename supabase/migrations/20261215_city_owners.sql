-- Staff own cities, not orders. Each city has one person in operations who handles its hotels; every stay
-- of a booking gets its city's owner, and the booking's own assignee (the agency contact, who confirms
-- the booking) is the owner of its first city. The server fills both on every insert and update, so a
-- new order, a new stay or a changed city is routed without anyone claiming it. Agencies cannot set or
-- change either.

create table if not exists public.city_owners (
  city text primary key,
  staff_id uuid not null references public.profiles (id) on delete cascade,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

alter table public.city_owners enable row level security;
create policy city_owners_select on public.city_owners for select to authenticated
  using ((select public.is_admin()));
grant select on public.city_owners to authenticated;

/** {id, name} of the person who owns a city, or null. */
create or replace function public.city_owner_ref(p_city text)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.full_name, ''), p.email))
    from public.city_owners c
    join public.profiles p on p.id = c.staff_id
   where lower(c.city) = lower(btrim(coalesce(p_city, '')))
     and p.role in ('admin', 'staff')
   limit 1;
$$;
revoke all on function public.city_owner_ref(text) from public, anon, authenticated;

/**
 * Booking data with stay owners and the booking assignee filled in. `o` is the stored row (null on insert).
 * Operations' own choices are kept; an agency's are replaced with what was stored.
 */
create or replace function public.fill_owners(d jsonb, o jsonb, p_trusted boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_stays jsonb := '[]'::jsonb;
  v_stay jsonb;
  v_old jsonb;
  v_owner jsonb;
  v_first jsonb;
begin
  if coalesce(d ->> 'status', '') = 'cancelled' then
    return d;
  end if;

  if jsonb_typeof(d -> 'stays') = 'array' then
    for v_stay in select value from jsonb_array_elements(d -> 'stays') loop
      select value into v_old
        from jsonb_array_elements(case when jsonb_typeof(o -> 'stays') = 'array' then o -> 'stays' else '[]'::jsonb end)
       where value ->> 'id' = v_stay ->> 'id'
       limit 1;
      if p_trusted then
        v_owner := v_stay -> 'owner';
        -- The city changed: the old city's owner no longer fits.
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
    if jsonb_array_length(v_stays) > 0 then
      select s -> 'owner' into v_first
        from jsonb_array_elements(v_stays) with ordinality as x (s, n)
       where jsonb_typeof(s -> 'owner') = 'object'
       order by s ->> 'checkIn', n
       limit 1;
    else
      v_first := public.city_owner_ref(d ->> 'city');
    end if;
    if v_first is not null then
      d := (d - 'assignee') || jsonb_build_object(
        'assignee', v_first,
        'assigneeHistory', coalesce(d -> 'assigneeHistory', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
          'at', to_jsonb(now()),
          'to', v_first,
          'by', jsonb_build_object('id', 'system', 'name', 'System'),
          'reason', '첫 도시 담당 · responsable de la primera ciudad')));
    end if;
  end if;
  return d;
end;
$$;
revoke all on function public.fill_owners(jsonb, jsonb, boolean) from public, anon, authenticated;

create or replace function public.reservation_owners()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  new.data := public.fill_owners(new.data, case when tg_op = 'UPDATE' then old.data end, public.is_admin());
  return new;
end;
$$;
revoke execute on function public.reservation_owners() from public, anon;

-- Named to run after reservations_guard (triggers of one kind fire in name order).
drop trigger if exists reservations_owners on public.reservations;
create trigger reservations_owners before insert or update on public.reservations
  for each row execute function public.reservation_owners();

/**
 * Sets (or clears, with a null staff id) a city's owner and moves the open stays in that city to them;
 * a booking whose agency contact was the previous owner of its first city moves with it.
 */
create or replace function public.set_city_owner(p_city text, p_staff uuid)
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_city text := btrim(coalesce(p_city, ''));
  v_old uuid;
  v_new jsonb;
  v_me jsonb;
  v_count integer;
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
              from jsonb_array_elements(r.data -> 'stays') with ordinality as x (s, n)) as stays,
           (select s ->> 'city'
              from jsonb_array_elements(r.data -> 'stays') with ordinality as x (s, n)
             order by s ->> 'checkIn', n limit 1) as first_city
      from public.reservations r
     where r.status in ('pending', 'in_progress')
       and jsonb_typeof(r.data -> 'stays') = 'array'
       and exists (select 1 from jsonb_array_elements(r.data -> 'stays') s where lower(coalesce(s ->> 'city', '')) = lower(v_city))
  )
  update public.reservations r
     set data = case
       when lower(coalesce(m.first_city, '')) = lower(v_city)
            and v_old is not null and r.data -> 'assignee' ->> 'id' = v_old::text
            and v_new is not null and v_new ->> 'id' <> v_old::text
         then jsonb_set(r.data, '{stays}', m.stays) || jsonb_build_object(
           'assignee', v_new,
           'assigneeHistory', coalesce(r.data -> 'assigneeHistory', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
             'at', to_jsonb(now()), 'from', r.data -> 'assignee', 'to', v_new, 'by', v_me,
             'reason', '도시 담당 변경 · cambio de responsable de ciudad')))
       else jsonb_set(r.data, '{stays}', m.stays)
     end
    from moved m
   where r.id = m.id;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.set_city_owner(text, uuid) from public, anon;
grant execute on function public.set_city_owner(text, uuid) to authenticated;

-- A deleted member's cities and stays are released too, then refilled from the remaining owners.
create or replace function public.release_assignee(p_member uuid, p_by jsonb)
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare v_count integer;
begin
  delete from public.city_owners where staff_id = p_member;
  update public.reservations r
     set data = jsonb_set(r.data, '{stays}', (
           select jsonb_agg(case when s -> 'owner' ->> 'id' = p_member::text then s - 'owner' else s end order by n)
             from jsonb_array_elements(r.data -> 'stays') with ordinality as x (s, n)))
   where r.status <> 'cancelled'
     and jsonb_typeof(r.data -> 'stays') = 'array'
     and exists (select 1 from jsonb_array_elements(r.data -> 'stays') s where s -> 'owner' ->> 'id' = p_member::text);
  update public.reservations r
     set data = (r.data - 'assignee')
       || jsonb_build_object('assigneeHistory',
            coalesce(r.data -> 'assigneeHistory', '[]'::jsonb)
            || jsonb_build_array(jsonb_build_object(
                 'at', to_jsonb(now()),
                 'from', r.data -> 'assignee',
                 'by', p_by,
                 'reason', '담당자 계정 삭제 · cuenta eliminada')))
   where r.status <> 'cancelled'
     and r.data -> 'assignee' ->> 'id' = p_member::text;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.release_assignee(uuid, jsonb) from public, anon, authenticated;

-- Operations people for a booking: its assignee and its stays' owners, otherwise the whole team.
create or replace function public.ops_recipients(d jsonb)
 returns uuid[]
 language sql
 stable
 security definer
 set search_path to ''
as $$
  with ids as (
    select d -> 'assignee' ->> 'id' as id
    union
    select s -> 'owner' ->> 'id'
      from jsonb_array_elements(case when jsonb_typeof(d -> 'stays') = 'array' then d -> 'stays' else '[]'::jsonb end) s
  ), valid as (
    select id::uuid as id from ids
     where coalesce(id, '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  )
  select case
    when exists (select 1 from valid) then array(select id from valid)
    else array(select p.id from public.profiles p where p.role in ('admin', 'staff'))
  end;
$$;
revoke all on function public.ops_recipients(jsonb) from public, anon, authenticated;
