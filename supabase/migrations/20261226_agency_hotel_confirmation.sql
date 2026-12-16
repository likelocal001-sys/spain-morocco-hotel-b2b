-- The agency has the final say on each hotel. We block a hotel first (to hold the rooms), then record this
-- booking's quote (rates, deposit, the hotel's email and the date the agency must confirm by). The agency is
-- notified and confirms the hotel (approve_hotels) or turns it down with a reason (reject_hotel). Nothing that
-- costs money goes ahead before the agency's confirmation: the hotel's invoice cannot be ticked and the
-- booking cannot be finally confirmed. A reminder goes out the day before the confirmation date.

-- The agency confirmed this stay's hotel at its current rates, deposit and email.
create or replace function public.hotel_confirmed(d jsonb, stay jsonb)
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $$
  with x as (
    select d -> 'hotelApprovals' -> (stay ->> 'id') as a,
           d -> 'negotiation' -> (stay ->> 'id') as n,
           (select h.data from public.hotels h where h.id = stay ->> 'hotelId') as h
  )
  select coalesce((
    a is not null
    and a ->> 'hotelId' = stay ->> 'hotelId'
    and (a -> 'single') is not distinct from coalesce(n -> 'rates' -> 'single', n -> 'rate', h -> 'rates' -> 'single')
    and (a -> 'twin') is not distinct from coalesce(n -> 'rates' -> 'twin', n -> 'rate', h -> 'rates' -> 'twin')
    and (not coalesce(n ? 'quote', false)
         or (coalesce(a -> 'deposit', '0'::jsonb) = coalesce(n -> 'deposit', '0'::jsonb)
             and a ->> 'quotePath' is not distinct from n -> 'quote' -> 'evidence' ->> 'path'))
  ), false)
  from x;
$$;
revoke all on function public.hotel_confirmed(jsonb, jsonb) from public, anon;

-- The guard keeps the agency's rejections like its approvals (written only with app.proof_ack on).
do $patch$
declare
  d text := pg_get_functiondef('public.guard_reservation_update()'::regprocedure);
begin
  if position('hotelRejections' in d) = 0 then
    d := replace(d,
      $old$new.data := (new.data - 'proofAcks' - 'proofAckLog' - 'hotelApprovals')
      || jsonb_strip_nulls(jsonb_build_object('proofAcks', old.data -> 'proofAcks', 'proofAckLog', old.data -> 'proofAckLog',
                                              'hotelApprovals', old.data -> 'hotelApprovals'));$old$,
      $new$new.data := (new.data - 'proofAcks' - 'proofAckLog' - 'hotelApprovals' - 'hotelRejections')
      || jsonb_strip_nulls(jsonb_build_object('proofAcks', old.data -> 'proofAcks', 'proofAckLog', old.data -> 'proofAckLog',
                                              'hotelApprovals', old.data -> 'hotelApprovals',
                                              'hotelRejections', old.data -> 'hotelRejections'));$new$);
    if position('hotelRejections' in d) = 0 then
      raise exception 'guard_reservation_update was not patched';
    end if;
    execute d;
  end if;
end
$patch$;

-- Final confirmation of a booking needs every hotel confirmed by the agency.
do $patch$
declare
  d text := pg_get_functiondef('public.confirm_blockers(text,jsonb,uuid)'::regprocedure);
begin
  if position('hotel_not_confirmed' in d) = 0 then
    d := replace(d,
      $old$    v_path := public.shared_proof_path(v_neg);$old$,
      $new$    if not public.hotel_confirmed(d, v_stay) then
      v_out := v_out || ('hotel_not_confirmed:' || v_sid);
    end if;

    v_path := public.shared_proof_path(v_neg);$new$);
    if position('hotel_not_confirmed' in d) = 0 then
      raise exception 'confirm_blockers was not patched';
    end if;
    execute d;
  end if;
end
$patch$;

-- The hotel's invoice (and the payments it starts) waits for the agency's confirmation.
create or replace function public.guard_hotel_confirmation()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_stay jsonb;
  v_sid text;
begin
  if coalesce(current_setting('app.proof_ack', true), '') = 'on' then return new; end if;
  for v_stay in
    select s from jsonb_array_elements(case when jsonb_typeof(new.data -> 'stays') = 'array' then new.data -> 'stays' else '[]'::jsonb end) s
  loop
    v_sid := v_stay ->> 'id';
    if coalesce(new.data -> 'negotiation' -> v_sid -> 'steps' ? 'invoiceReceived', false)
       and not coalesce(old.data -> 'negotiation' -> v_sid -> 'steps' ? 'invoiceReceived', false)
       and not public.hotel_confirmed(new.data, v_stay) then
      raise exception 'confirm_blocked:hotel_not_confirmed:%', v_sid;
    end if;
  end loop;
  return new;
end;
$function$;

drop trigger if exists reservations_hotel_confirmation_guard on public.reservations;
create trigger reservations_hotel_confirmation_guard before update on public.reservations
  for each row execute function public.guard_hotel_confirmation();

-- A stay is waiting for the agency: hotel booked (block or confirmed booking) and this booking's quote recorded.
create or replace function public.hotel_confirm_key(p_status text, d jsonb, stay jsonb)
 returns text
 language sql
 immutable
 set search_path to ''
as $$
  select case
    when coalesce(stay ->> 'hotelId', '') <> ''
     and (p_status = 'confirmed' or coalesce(d -> 'negotiation' -> (stay ->> 'id') -> 'steps', '[]'::jsonb) ? 'optionHeld')
     and coalesce(d -> 'negotiation' -> (stay ->> 'id') ? 'quote', false)
    then concat_ws('|', stay ->> 'hotelId',
                   d -> 'negotiation' -> (stay ->> 'id') -> 'quote' -> 'evidence' ->> 'path',
                   d -> 'negotiation' -> (stay ->> 'id') ->> 'deposit',
                   d -> 'negotiation' -> (stay ->> 'id') ->> 'rates')
  end;
$$;

create or replace function public.reservation_notify_hotel_confirm()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_stay jsonb;
  v_old jsonb;
  v_sid text;
  v_key text;
  v_detail jsonb;
begin
  if new.status = 'cancelled' then return null; end if;
  for v_stay in
    select s from jsonb_array_elements(case when jsonb_typeof(new.data -> 'stays') = 'array' then new.data -> 'stays' else '[]'::jsonb end) s
  loop
    v_sid := v_stay ->> 'id';
    select s into v_old from jsonb_array_elements(case when jsonb_typeof(old.data -> 'stays') = 'array' then old.data -> 'stays' else '[]'::jsonb end) s
     where s ->> 'id' = v_sid;
    v_detail := jsonb_build_object('group', new.data ->> 'groupName', 'checkIn', v_stay ->> 'checkIn', 'stay', v_sid, 'city', v_stay ->> 'city');
    v_key := public.hotel_confirm_key(new.status, new.data, v_stay);

    -- A new or changed quote on a booked hotel: the agency is asked to confirm it.
    if v_key is not null
       and v_key is distinct from public.hotel_confirm_key(old.status, old.data, coalesce(v_old, '{}'::jsonb))
       and not public.hotel_confirmed(new.data, v_stay) then
      perform public.notify_users(public.agency_recipients(new.agency_id), new.id, 'hotel_confirm_requested',
        v_detail || jsonb_build_object('note', new.data -> 'negotiation' -> v_sid ->> 'confirmBy'));
    end if;

    if new.data -> 'hotelApprovals' -> v_sid ->> 'at' is distinct from old.data -> 'hotelApprovals' -> v_sid ->> 'at'
       and new.data -> 'hotelApprovals' -> v_sid is not null then
      perform public.notify_users(public.ops_recipients(new.data), new.id, 'hotel_confirmed', v_detail);
    end if;

    if new.data -> 'hotelRejections' -> v_sid ->> 'at' is distinct from old.data -> 'hotelRejections' -> v_sid ->> 'at'
       and new.data -> 'hotelRejections' -> v_sid is not null then
      perform public.notify_users(public.ops_recipients(new.data), new.id, 'hotel_rejected',
        v_detail || jsonb_build_object('note', new.data -> 'hotelRejections' -> v_sid ->> 'note'));
    end if;
  end loop;
  return null;
end;
$function$;

drop trigger if exists reservations_notify_hotel_confirm on public.reservations;
create trigger reservations_notify_hotel_confirm after update on public.reservations
  for each row execute function public.reservation_notify_hotel_confirm();

-- The agency confirms booked hotels that have this booking's quote; a confirmation clears an earlier rejection.
create or replace function public.approve_hotels(p_reservation text, p_stays text[])
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_row public.reservations%rowtype;
  v_name text;
  v_stay jsonb;
  v_neg jsonb;
  v_hotel jsonb;
  v_add jsonb := '{}'::jsonb;
  v_at text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select * into v_row from public.reservations where id = p_reservation for update;
  if not found or v_row.agency_id is distinct from public.my_agency() then raise exception 'not allowed'; end if;
  if v_row.status = 'cancelled' then raise exception 'reservation is cancelled'; end if;
  select coalesce(nullif(p.full_name, ''), p.email) into v_name from public.profiles p where p.id = auth.uid();

  for v_stay in
    select s from jsonb_array_elements(case when jsonb_typeof(v_row.data -> 'stays') = 'array' then v_row.data -> 'stays' else '[]'::jsonb end) s
    where s ->> 'id' = any (p_stays)
  loop
    v_neg := v_row.data -> 'negotiation' -> (v_stay ->> 'id');
    -- Only a booked hotel: the reservation is confirmed or this stay's block is secured.
    if coalesce(v_stay ->> 'hotelId', '') = ''
       or not (v_row.status = 'confirmed' or coalesce(v_neg -> 'steps', '[]'::jsonb) ? 'optionHeld') then
      raise exception 'hotel not booked yet';
    end if;
    if not coalesce(v_neg ? 'quote', false) then raise exception 'no quote yet'; end if;
    select h.data into v_hotel from public.hotels h where h.id = v_stay ->> 'hotelId';
    v_add := v_add || jsonb_build_object(v_stay ->> 'id', jsonb_strip_nulls(jsonb_build_object(
      'hotelId', v_stay ->> 'hotelId',
      'single', coalesce(v_neg -> 'rates' -> 'single', v_neg -> 'rate', v_hotel -> 'rates' -> 'single'),
      'twin', coalesce(v_neg -> 'rates' -> 'twin', v_neg -> 'rate', v_hotel -> 'rates' -> 'twin'),
      'deposit', coalesce(v_neg -> 'deposit', '0'::jsonb),
      'quotePath', v_neg -> 'quote' -> 'evidence' -> 'path',
      'at', v_at, 'byId', auth.uid(), 'byName', v_name)));
  end loop;
  if v_add = '{}'::jsonb then raise exception 'nothing to approve'; end if;

  perform set_config('app.proof_ack', 'on', true);
  update public.reservations
     set data = data || jsonb_build_object(
           'hotelApprovals', coalesce(data -> 'hotelApprovals', '{}'::jsonb) || v_add,
           'hotelRejections', coalesce(data -> 'hotelRejections', '{}'::jsonb) - p_stays)
   where id = p_reservation
   returning data into v_row.data;
  perform set_config('app.proof_ack', '', true);
  return v_row.data;
end;
$function$;

revoke all on function public.approve_hotels(text, text[]) from public, anon;
grant execute on function public.approve_hotels(text, text[]) to authenticated;

-- The agency turns down a booked hotel (this quote of it), with a reason, before the booking is confirmed.
create or replace function public.reject_hotel(p_reservation text, p_stay text, p_note text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_row public.reservations%rowtype;
  v_name text;
  v_stay jsonb;
  v_neg jsonb;
  v_note text := btrim(coalesce(p_note, ''));
  v_at text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select * into v_row from public.reservations where id = p_reservation for update;
  if not found or v_row.agency_id is distinct from public.my_agency() then raise exception 'not allowed'; end if;
  if v_row.status in ('cancelled', 'confirmed') then raise exception 'reservation is %', v_row.status; end if;
  if v_note = '' or length(v_note) > 1000 then raise exception 'a reason is required'; end if;
  select s into v_stay
    from jsonb_array_elements(case when jsonb_typeof(v_row.data -> 'stays') = 'array' then v_row.data -> 'stays' else '[]'::jsonb end) s
   where s ->> 'id' = p_stay;
  v_neg := v_row.data -> 'negotiation' -> p_stay;
  if v_stay is null or coalesce(v_stay ->> 'hotelId', '') = '' or not (coalesce(v_neg -> 'steps', '[]'::jsonb) ? 'optionHeld') then
    raise exception 'hotel not booked yet';
  end if;
  if not coalesce(v_neg ? 'quote', false) then raise exception 'no quote yet'; end if;
  select coalesce(nullif(p.full_name, ''), p.email) into v_name from public.profiles p where p.id = auth.uid();

  perform set_config('app.proof_ack', 'on', true);
  update public.reservations
     set data = data || jsonb_build_object(
           'hotelApprovals', coalesce(data -> 'hotelApprovals', '{}'::jsonb) - p_stay,
           'hotelRejections', coalesce(data -> 'hotelRejections', '{}'::jsonb) || jsonb_build_object(p_stay, jsonb_strip_nulls(jsonb_build_object(
             'hotelId', v_stay ->> 'hotelId',
             'quotePath', v_neg -> 'quote' -> 'evidence' ->> 'path',
             'note', v_note,
             'at', v_at, 'byId', auth.uid(), 'byName', v_name))))
   where id = p_reservation
   returning data into v_row.data;
  perform set_config('app.proof_ack', '', true);
  return v_row.data;
end;
$function$;

revoke all on function public.reject_hotel(text, text, text) from public, anon;
grant execute on function public.reject_hotel(text, text, text) to authenticated;

-- The day before (and on) the confirmation date, the agency and operations are reminded once.
create or replace function public.notify_hotel_confirm_due()
 returns integer
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_today date := (now() at time zone 'Europe/Madrid')::date;
  r record;
  v_stay jsonb;
  v_sid text;
  v_by text;
  v_no jsonb;
  n integer := 0;
begin
  for r in
    select res.id, res.agency_id, res.status, res.data from public.reservations res where res.status in ('pending', 'in_progress')
  loop
    for v_stay in
      select s from jsonb_array_elements(case when jsonb_typeof(r.data -> 'stays') = 'array' then r.data -> 'stays' else '[]'::jsonb end) s
    loop
      v_sid := v_stay ->> 'id';
      v_by := r.data -> 'negotiation' -> v_sid ->> 'confirmBy';
      continue when v_by is null or v_by !~ '^\d{4}-\d{2}-\d{2}$';
      continue when v_by::date - v_today not between 0 and 1;
      continue when public.hotel_confirm_key(r.status, r.data, v_stay) is null or public.hotel_confirmed(r.data, v_stay);
      v_no := r.data -> 'hotelRejections' -> v_sid;
      continue when v_no ->> 'hotelId' = v_stay ->> 'hotelId'
                and v_no ->> 'quotePath' is not distinct from r.data -> 'negotiation' -> v_sid -> 'quote' -> 'evidence' ->> 'path';
      continue when exists (select 1 from public.notifications x
                             where x.reservation_id = r.id and x.kind = 'hotel_confirm_due'
                               and x.detail ->> 'stay' = v_sid and x.detail ->> 'note' = v_by);
      insert into public.notifications (user_id, reservation_id, kind, detail)
      select distinct u, r.id, 'hotel_confirm_due',
             jsonb_strip_nulls(jsonb_build_object('group', r.data ->> 'groupName', 'checkIn', v_stay ->> 'checkIn',
                                                  'stay', v_sid, 'city', v_stay ->> 'city', 'note', v_by))
        from unnest(public.ops_recipients(r.data) || public.agency_recipients(r.agency_id)) u
       where u is not null and exists (select 1 from public.profiles p where p.id = u);
      n := n + 1;
    end loop;
  end loop;
  return n;
end;
$function$;
revoke all on function public.notify_hotel_confirm_due() from public, anon;
grant execute on function public.notify_hotel_confirm_due() to authenticated;
