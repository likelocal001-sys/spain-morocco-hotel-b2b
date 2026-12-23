-- Room changes are handled hotel by hotel (data.roomWork: the change email sent, the hotel's answer with its release
-- terms) and hotels' penalties are recorded (data.penalties). Both are operations' records:
--  * an agency never writes them (its copy does not even hold roomWork), nor the final-rooms mark (roomsFinal);
--  * the agency sees every penalty except a Moroccan hotel's, which only the manager sees;
--  * a new penalty is told at once: to the agency (not for Morocco) and to the manager.

create or replace function public.guard_room_work()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if not public.is_admin() then
    new.data := (new.data - 'roomWork' - 'penalties' - 'roomsFinal')
      || jsonb_strip_nulls(jsonb_build_object('roomWork', old.data -> 'roomWork', 'penalties', old.data -> 'penalties',
                                              'roomsFinal', old.data -> 'roomsFinal'));
  end if;
  return new;
end;
$$;
revoke execute on function public.guard_room_work() from public, anon, authenticated;

drop trigger if exists reservations_room_work_guard on public.reservations;
create trigger reservations_room_work_guard
  before update on public.reservations
  for each row
  execute function public.guard_room_work();

create or replace function public.agency_view(d jsonb)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  v_out jsonb := d;
  v_sid text;
  v_neg jsonb;
  v_appr jsonb;
begin
  if d is null or public.is_admin() then return d; end if;
  for v_sid in
    select s ->> 'id'
      from jsonb_array_elements(case when jsonb_typeof(d -> 'stays') = 'array' then d -> 'stays' else '[]'::jsonb end) s
     where public.is_morocco_city(s ->> 'city') and coalesce(s ->> 'id', '') <> ''
  loop
    v_neg := v_out -> 'negotiation' -> v_sid;
    if jsonb_typeof(v_neg) = 'object' then
      v_out := jsonb_set(v_out, array['negotiation', v_sid], jsonb_strip_nulls(jsonb_build_object(
        'steps', coalesce(v_neg -> 'steps', '[]'::jsonb),
        'paid', v_neg -> 'paid', 'paidAt', v_neg -> 'paidAt',
        'requestSent', v_neg -> 'requestSent', 'requestReplies', v_neg -> 'requestReplies',
        'hidden', true)));
    end if;
    v_appr := v_out -> 'hotelApprovals' -> v_sid;
    if jsonb_typeof(v_appr) = 'object' then
      v_out := jsonb_set(v_out, array['hotelApprovals', v_sid], jsonb_strip_nulls(jsonb_build_object(
        'hotelId', v_appr -> 'hotelId', 'at', v_appr -> 'at', 'byName', v_appr -> 'byName',
        'internal', true, 'hidden', true)));
    end if;
    if jsonb_typeof(v_out -> 'hotelRejections') = 'object' and v_out -> 'hotelRejections' ? v_sid then
      v_out := jsonb_set(v_out, '{hotelRejections}', (v_out -> 'hotelRejections') - v_sid);
    end if;
  end loop;
  -- Operations' room change work is theirs; Moroccan hotels' penalties are the manager's.
  v_out := v_out - 'roomWork';
  if jsonb_typeof(v_out -> 'penalties') = 'array' then
    v_out := jsonb_set(v_out, '{penalties}', coalesce(
      (select jsonb_agg(p) from jsonb_array_elements(v_out -> 'penalties') p where not public.is_morocco_city(p ->> 'city')),
      '[]'::jsonb));
  end if;
  return v_out;
end;
$$;

create or replace function public.reservation_notify_penalty()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_p jsonb;
  v_detail jsonb;
  v_to uuid[];
begin
  for v_p in
    select p from jsonb_array_elements(case when jsonb_typeof(new.data -> 'penalties') = 'array' then new.data -> 'penalties' else '[]'::jsonb end) p
     where not exists (select 1 from jsonb_array_elements(case when jsonb_typeof(old.data -> 'penalties') = 'array' then old.data -> 'penalties' else '[]'::jsonb end) q
                        where q ->> 'id' = p ->> 'id')
  loop
    v_detail := jsonb_strip_nulls(jsonb_build_object(
      'group', new.data ->> 'groupName', 'checkIn', new.data ->> 'checkIn', 'city', v_p ->> 'city',
      'stay', v_p -> 'stayIds' ->> 0, 'hotel', v_p ->> 'hotelName',
      'amount', v_p -> 'amount', 'currency', v_p ->> 'currency', 'note', v_p ->> 'reason'));
    v_to := public.manager_recipients();
    if not public.is_morocco_city(v_p ->> 'city') then
      v_to := v_to || public.agency_recipients(new.agency_id);
    end if;
    perform public.notify_users(v_to, new.id, 'hotel_penalty', v_detail);
  end loop;
  return null;
end;
$$;
revoke execute on function public.reservation_notify_penalty() from public, anon, authenticated;

drop trigger if exists reservations_notify_penalty on public.reservations;
create trigger reservations_notify_penalty
  after update on public.reservations
  for each row
  when (new.data -> 'penalties' is distinct from old.data -> 'penalties')
  execute function public.reservation_notify_penalty();
