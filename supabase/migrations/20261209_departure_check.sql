-- 출확 check at D-30: every group whose departure is not confirmed must be checked with the agency a month
-- before departure, to decide whether the hotels are kept or cancelled.
--
-- * reservations.data.departureConfirmed: set by the agency's "출발 확정" button or by a red circle on the
--   status sheet. Agencies can set it, never remove it, and it is stamped with their side and the time.
-- * reservations.data.departureCheck: operations' record that they asked the agency (askedAt / askedBy).
--   Written by operations only.
-- * notify_departure_checks(): called by the app when anyone opens it; creates the D-30 alarm once per
--   group for operations and the agency. It changes no booking (no version bump, no edit conflicts).
-- * Notifications: "출발 확정" (to the other side) and "출확 확인 요청" (to the agency).

create or replace function public.guard_departure_fields()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if public.is_admin() then
    if jsonb_typeof(old.data -> 'departureConfirmed') = 'object' then
      -- A save built on an older copy of the booking must not drop the confirmation.
      new.data := jsonb_set(new.data, '{departureConfirmed}', old.data -> 'departureConfirmed');
    elsif jsonb_typeof(new.data -> 'departureConfirmed') = 'object' then
      new.data := jsonb_set(new.data, '{departureConfirmed,at}', to_jsonb(now()));
    end if;
    return new;
  end if;
  -- Operations' check record is theirs.
  new.data := (new.data - 'departureCheck')
    || jsonb_strip_nulls(jsonb_build_object('departureCheck', old.data -> 'departureCheck'));
  if jsonb_typeof(old.data -> 'departureConfirmed') = 'object' then
    -- Once confirmed, it stays as it was.
    new.data := jsonb_set(new.data, '{departureConfirmed}', old.data -> 'departureConfirmed');
  elsif jsonb_typeof(new.data -> 'departureConfirmed') = 'object' then
    new.data := jsonb_set(new.data, '{departureConfirmed}',
      jsonb_strip_nulls(jsonb_build_object(
        'at', now(), 'by', 'agency', 'fileName', left(new.data -> 'departureConfirmed' ->> 'fileName', 200))));
  else
    new.data := new.data - 'departureConfirmed';
  end if;
  return new;
end;
$function$;

-- Before reservations_guard (alphabetical), so the room rule sees the stamped value.
drop trigger if exists reservations_departure_guard on public.reservations;
create trigger reservations_departure_guard before update on public.reservations
  for each row execute function public.guard_departure_fields();

create or replace function public.reservation_notify_departure()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_base jsonb := jsonb_build_object('group', new.data ->> 'groupName', 'checkIn', new.data ->> 'checkIn');
begin
  if jsonb_typeof(new.data -> 'departureConfirmed') = 'object'
     and jsonb_typeof(old.data -> 'departureConfirmed') is distinct from 'object' then
    if public.is_admin() then
      perform public.notify_users(public.agency_recipients(new.agency_id), new.id, 'departure_confirmed', v_base);
    else
      perform public.notify_users(public.ops_recipients(new.data), new.id, 'departure_confirmed', v_base);
    end if;
  end if;
  if coalesce(new.data -> 'departureCheck' ->> 'askedAt', '') <> ''
     and new.data -> 'departureCheck' ->> 'askedAt' is distinct from old.data -> 'departureCheck' ->> 'askedAt' then
    perform public.notify_users(public.agency_recipients(new.agency_id), new.id, 'departure_check_asked', v_base);
  end if;
  return null;
end;
$function$;

drop trigger if exists reservations_notify_departure on public.reservations;
create trigger reservations_notify_departure after update on public.reservations
  for each row execute function public.reservation_notify_departure();

-- The D-30 alarm, once per group, to operations (assignee or whole team) and the agency.
create or replace function public.notify_departure_checks()
 returns integer
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_today date := (now() at time zone 'Europe/Madrid')::date;
  r record;
  n integer := 0;
begin
  for r in
    select res.id, res.agency_id, res.data
      from public.reservations res
     where res.status <> 'cancelled'
       and jsonb_typeof(res.data -> 'departureConfirmed') is distinct from 'object'
       and (res.data ->> 'checkIn')::date - v_today between 0 and 30
       and not exists (select 1 from public.notifications x
                        where x.reservation_id = res.id and x.kind = 'departure_check_due')
  loop
    insert into public.notifications (user_id, reservation_id, kind, detail)
    select distinct u, r.id, 'departure_check_due',
           jsonb_strip_nulls(jsonb_build_object('group', r.data ->> 'groupName', 'checkIn', r.data ->> 'checkIn'))
      from unnest(public.ops_recipients(r.data) || public.agency_recipients(r.agency_id)) u
     where u is not null and exists (select 1 from public.profiles p where p.id = u);
    n := n + 1;
  end loop;
  return n;
end;
$function$;
revoke all on function public.notify_departure_checks() from public, anon;
grant execute on function public.notify_departure_checks() to authenticated;
