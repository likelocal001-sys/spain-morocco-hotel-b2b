-- A chat between the agency and operations about each booking's hotels ("hotelTalk", shown like a messenger).
-- Every confirmation and rejection of a hotel is written to it automatically (the rejection with its reason),
-- both sides can post messages, and operations reopen a rejected hotel: the block is released, so the agency
-- sees the stay as "(negotiating)" again while a new hotel is found. Entries are never edited or deleted.
--
-- Entry: { id, stay?, hotelId?, kind: 'message' | 'approve' | 'reject' | 'reopen', side: 'agency' | 'ops',
--          text?, at, byId, byName }

-- hotelTalk is written only by these functions (app.talk on); any other update keeps the stored log. New
-- confirmations and rejections (written by approve_hotels / reject_hotel) are added to it here.
create or replace function public.guard_hotel_talk()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_talk jsonb;
  v_sid text;
  v_val jsonb;
  v_add jsonb := '[]'::jsonb;
begin
  if coalesce(current_setting('app.talk', true), '') = 'on' then
    v_talk := coalesce(new.data -> 'hotelTalk', '[]'::jsonb);
  else
    v_talk := coalesce(old.data -> 'hotelTalk', '[]'::jsonb);
  end if;

  for v_sid, v_val in select key, value from jsonb_each(coalesce(new.data -> 'hotelApprovals', '{}'::jsonb)) loop
    if v_val ->> 'at' is distinct from old.data -> 'hotelApprovals' -> v_sid ->> 'at' then
      v_add := v_add || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'id', gen_random_uuid(), 'stay', v_sid, 'hotelId', v_val ->> 'hotelId', 'kind', 'approve', 'side', 'agency',
        'at', v_val ->> 'at', 'byId', v_val ->> 'byId', 'byName', v_val ->> 'byName')));
    end if;
  end loop;
  for v_sid, v_val in select key, value from jsonb_each(coalesce(new.data -> 'hotelRejections', '{}'::jsonb)) loop
    if v_val ->> 'at' is distinct from old.data -> 'hotelRejections' -> v_sid ->> 'at' then
      v_add := v_add || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'id', gen_random_uuid(), 'stay', v_sid, 'hotelId', v_val ->> 'hotelId', 'kind', 'reject', 'side', 'agency',
        'text', v_val ->> 'note', 'at', v_val ->> 'at', 'byId', v_val ->> 'byId', 'byName', v_val ->> 'byName')));
    end if;
  end loop;

  v_talk := v_talk || v_add;
  if v_talk = '[]'::jsonb then
    new.data := new.data - 'hotelTalk';
  else
    new.data := jsonb_set(new.data, '{hotelTalk}', v_talk);
  end if;
  return new;
end;
$function$;

drop trigger if exists reservations_talk_guard on public.reservations;
create trigger reservations_talk_guard before update on public.reservations
  for each row execute function public.guard_hotel_talk();

-- A message from the agency (its own bookings) or operations; the other side is notified.
create or replace function public.post_hotel_talk(p_reservation text, p_stay text, p_text text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_row public.reservations%rowtype;
  v_ops boolean := public.is_admin();
  v_name text;
  v_text text := btrim(coalesce(p_text, ''));
  v_stay jsonb;
  v_at text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select * into v_row from public.reservations where id = p_reservation for update;
  if not found or not (v_ops or v_row.agency_id is not distinct from public.my_agency() and v_row.agency_id is not null) then
    raise exception 'not allowed';
  end if;
  if v_text = '' or length(v_text) > 2000 then raise exception 'a message is required'; end if;
  if nullif(p_stay, '') is not null then
    select s into v_stay
      from jsonb_array_elements(case when jsonb_typeof(v_row.data -> 'stays') = 'array' then v_row.data -> 'stays' else '[]'::jsonb end) s
     where s ->> 'id' = p_stay;
    if v_stay is null then raise exception 'no such stay'; end if;
  end if;
  select coalesce(nullif(p.full_name, ''), p.email) into v_name from public.profiles p where p.id = auth.uid();

  perform set_config('app.talk', 'on', true);
  update public.reservations
     set data = jsonb_set(data, '{hotelTalk}', coalesce(data -> 'hotelTalk', '[]'::jsonb) || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
           'id', gen_random_uuid(), 'stay', nullif(p_stay, ''), 'hotelId', v_stay ->> 'hotelId', 'kind', 'message',
           'side', case when v_ops then 'ops' else 'agency' end,
           'text', v_text, 'at', v_at, 'byId', auth.uid(), 'byName', v_name))))
   where id = p_reservation
   returning data into v_row.data;
  perform set_config('app.talk', '', true);

  perform public.notify_users(
    case when v_ops then public.agency_recipients(v_row.agency_id) else public.ops_recipients(v_row.data) end,
    p_reservation, 'hotel_talk',
    jsonb_strip_nulls(jsonb_build_object('group', v_row.data ->> 'groupName', 'stay', nullif(p_stay, ''),
      'city', v_stay ->> 'city', 'checkIn', v_stay ->> 'checkIn', 'note', left(v_text, 300))));
  return v_row.data;
end;
$function$;

revoke all on function public.post_hotel_talk(text, text, text) from public, anon;
grant execute on function public.post_hotel_talk(text, text, text) to authenticated;

-- Operations take note of a rejected hotel: its block is released (the agency sees "(negotiating)" again) and
-- the agency is told a new hotel is being looked for. The rejection itself stays on record.
create or replace function public.reopen_rejected_hotel(p_reservation text, p_stay text, p_text text default null)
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
  v_rej jsonb;
  v_text text := nullif(btrim(coalesce(p_text, '')), '');
  v_at text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  select * into v_row from public.reservations where id = p_reservation for update;
  if not found then raise exception 'not allowed'; end if;
  select s into v_stay
    from jsonb_array_elements(case when jsonb_typeof(v_row.data -> 'stays') = 'array' then v_row.data -> 'stays' else '[]'::jsonb end) s
   where s ->> 'id' = p_stay;
  v_neg := v_row.data -> 'negotiation' -> p_stay;
  v_rej := v_row.data -> 'hotelRejections' -> p_stay;
  if v_stay is null or v_rej is null or v_rej ->> 'hotelId' is distinct from v_stay ->> 'hotelId' then
    raise exception 'not rejected';
  end if;
  select coalesce(nullif(p.full_name, ''), p.email) into v_name from public.profiles p where p.id = auth.uid();

  perform set_config('app.talk', 'on', true);
  update public.reservations
     set data = jsonb_set(
           case when coalesce(v_neg -> 'steps', '[]'::jsonb) ? 'optionHeld' then
             jsonb_set(data, array['negotiation', p_stay], v_neg
               || jsonb_build_object('steps', (v_neg -> 'steps') - 'optionHeld',
                                     'checks', coalesce(v_neg -> 'checks', '{}'::jsonb) - 'optionHeld'))
           else data end,
           '{hotelTalk}', coalesce(data -> 'hotelTalk', '[]'::jsonb) || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
             'id', gen_random_uuid(), 'stay', p_stay, 'hotelId', v_stay ->> 'hotelId', 'kind', 'reopen', 'side', 'ops',
             'text', v_text, 'at', v_at, 'byId', auth.uid(), 'byName', v_name))))
   where id = p_reservation
   returning data into v_row.data;
  perform set_config('app.talk', '', true);

  perform public.notify_users(public.agency_recipients(v_row.agency_id), p_reservation, 'hotel_reopened',
    jsonb_strip_nulls(jsonb_build_object('group', v_row.data ->> 'groupName', 'stay', p_stay,
      'city', v_stay ->> 'city', 'checkIn', v_stay ->> 'checkIn', 'note', v_text)));
  return v_row.data;
end;
$function$;

revoke all on function public.reopen_rejected_hotel(text, text, text) from public, anon;
grant execute on function public.reopen_rejected_hotel(text, text, text) to authenticated;
