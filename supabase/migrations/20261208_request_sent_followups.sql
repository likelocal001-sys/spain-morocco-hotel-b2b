-- A request the hotel declined or met with an alternative now waits for the agency: go ahead as answered
-- ('ok'), or ask the hotel for something else ('retry' + what to ask). A retry opens a new round of the
-- same request (new fingerprint), so operations ask the hotel again and record its new answer.
-- The agency's answers live in data.requestFollowUps and are written only by answer_request.

-- Fingerprint of the current round: every retry answering the current round moves it on.
-- Mirrors currentRound() in lib/request-replies.ts.
create or replace function public.request_current_sig(p_base text, p_followups jsonb)
 returns text
 language plpgsql
 immutable
 set search_path to ''
as $function$
declare
  v_sig text := p_base;
  v_f jsonb;
begin
  for v_f in select * from jsonb_array_elements(case when jsonb_typeof(p_followups) = 'array' then p_followups else '[]'::jsonb end) loop
    if v_f ->> 'forSig' = v_sig and v_f ->> 'status' = 'retry' then
      v_sig := v_sig || '|retry:' || (v_f ->> 'at');
    end if;
  end loop;
  return v_sig;
end;
$function$;

-- Base fingerprint of one request of a stay (null when the stay has no such request).
create or replace function public.request_base_sig(d jsonb, p_stay jsonb, p_key text)
 returns text
 language sql
 immutable
 set search_path to ''
as $$
  select coalesce(p_stay ->> 'hotelId', '') || '|' || case
    when p_key = 'note' then nullif(public.js_trim(p_stay ->> 'requestNote'), '')
    when p_key = 'general' then nullif(public.js_trim(d ->> 'requests'), '')
    when jsonb_typeof(p_stay -> 'requestTags') = 'array' and p_stay -> 'requestTags' ? p_key then p_key
  end
$$;

create or replace function public.confirm_blockers(p_id text, d jsonb, p_uid uuid)
 returns text[]
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
declare
  v_out text[] := '{}';
  v_stays jsonb;
  v_stay jsonb;
  v_sid text;
  v_neg jsonb;
  v_hotel jsonb;
  v_path text;
  v_ack jsonb;
  v_hotel_id text;
  v_item record;
  v_reply jsonb;
  v_cur text;
begin
  if coalesce(d -> 'assignee' ->> 'id', '') <> coalesce(p_uid::text, '') then
    v_out := v_out || 'not_assignee'::text;
  end if;

  v_stays := case when jsonb_typeof(d -> 'stays') = 'array' and jsonb_array_length(d -> 'stays') > 0
    then d -> 'stays'
    else jsonb_build_array(jsonb_build_object('id', p_id || '-1', 'hotelId', d -> 'hotelId')) end;

  for v_stay in select * from jsonb_array_elements(v_stays) loop
    v_sid := v_stay ->> 'id';
    v_neg := d -> 'negotiation' -> v_sid;

    if coalesce(v_stay ->> 'hotelId', '') = '' then
      v_out := v_out || ('no_hotel:' || v_sid);
    else
      select h.data into v_hotel from public.hotels h where h.id = v_stay ->> 'hotelId';
      if v_hotel is null then
        v_out := v_out || ('no_hotel:' || v_sid);
      elsif cardinality(public.hotel_gaps(v_hotel)) > 0 then
        v_out := v_out || ('hotel_incomplete:' || coalesce(v_hotel ->> 'nameEs', v_stay ->> 'hotelId'));
      end if;
    end if;

    if not coalesce(v_neg -> 'steps' ? 'optionHeld', false)
       or coalesce(v_neg -> 'checks' -> 'optionHeld' -> 'evidence' ->> 'path', '') = '' then
      v_out := v_out || ('no_block_proof:' || v_sid);
    end if;

    -- Every special request: ticked as asked of this hotel, and answered (accepted, or with the hotel's answer).
    v_hotel_id := coalesce(v_stay ->> 'hotelId', '');
    for v_item in
      select tag as key, v_hotel_id || '|' || tag as sig
        from jsonb_array_elements_text(case when jsonb_typeof(v_stay -> 'requestTags') = 'array' then v_stay -> 'requestTags' else '[]'::jsonb end) tag
      union all
      select 'note', v_hotel_id || '|' || public.js_trim(v_stay ->> 'requestNote')
        where public.js_trim(v_stay ->> 'requestNote') <> ''
      union all
      select 'general', v_hotel_id || '|' || public.js_trim(d ->> 'requests')
        where public.js_trim(d ->> 'requests') <> ''
    loop
      v_cur := public.request_current_sig(v_item.sig, d -> 'requestFollowUps' -> v_sid -> v_item.key);
      v_reply := v_neg -> 'requestReplies' -> v_item.key;
      if v_neg -> 'requestSent' -> v_item.key ->> 'sig' is distinct from v_cur
         or v_reply ->> 'sig' is distinct from v_cur
         or not (v_reply ->> 'status' = 'accepted' or public.js_trim(v_reply ->> 'note') <> '')
         or (v_reply ->> 'status' <> 'accepted' and not exists (
               select 1 from jsonb_array_elements(coalesce(d -> 'requestFollowUps' -> v_sid -> v_item.key, '[]'::jsonb)) f
                where f ->> 'forSig' = v_cur and f ->> 'status' = 'ok')) then
        v_out := v_out || ('open_request:' || v_sid);
        exit;
      end if;
    end loop;

    v_path := public.shared_proof_path(v_neg);
    v_ack := d -> 'proofAcks' -> v_sid;
    if v_path is null or v_ack ->> 'status' is distinct from 'ok' or v_ack ->> 'path' is distinct from v_path then
      v_out := v_out || ('agency_not_checked:' || v_sid);
    end if;
  end loop;

  if exists (select 1 from jsonb_array_elements(coalesce(d -> 'revisions', '[]'::jsonb)) rev where rev ->> 'status' = 'pending') then
    v_out := v_out || 'pending_change'::text;
  end if;
  if d -> 'roomChange' ->> 'status' = 'open' then v_out := v_out || 'open_room_change'::text; end if;
  if d -> 'cancelRequest' ->> 'status' = 'open' then v_out := v_out || 'open_cancel_request'::text; end if;
  return v_out;
end;
$function$;

revoke all on function public.confirm_blockers(text, jsonb, uuid) from public, anon;

create or replace function public.guard_reservation_update()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_old_neg jsonb := coalesce(old.data -> 'negotiation', '{}'::jsonb);
  v_new_neg jsonb := coalesce(new.data -> 'negotiation', '{}'::jsonb);
  v_merged jsonb := v_old_neg;
  v_key text;
  v_val jsonb;
  v_all_paid boolean;
  v_any_paid boolean;
  v_client_cancel boolean := false;
  v_old_req jsonb := old.data -> 'cancelRequest';
  v_new_req jsonb := new.data -> 'cancelRequest';
  v_req jsonb;
  v_blockers text[];
begin
  new.updated_at := now();

  -- Agency acknowledgements are written only by ack_hotel_proof() (for operations too, so a stale
  -- full-row save cannot wipe them).
  -- The agency's answers to refused requests are written only by answer_request.
  if coalesce(current_setting('app.request_followup', true), '') <> 'on' then
    new.data := (new.data - 'requestFollowUps')
      || jsonb_strip_nulls(jsonb_build_object('requestFollowUps', old.data -> 'requestFollowUps'));
  end if;

  if coalesce(current_setting('app.proof_ack', true), '') <> 'on' then
    new.data := (new.data - 'proofAcks' - 'proofAckLog')
      || jsonb_strip_nulls(jsonb_build_object('proofAcks', old.data -> 'proofAcks', 'proofAckLog', old.data -> 'proofAckLog'));
  end if;

  if public.is_admin() then
    new.status := coalesce(new.data ->> 'status', new.status);
    -- Final confirmation: every safety rule must hold, whatever screen or tool sent the update.
    if new.status = 'confirmed' and old.status is distinct from 'confirmed' then
      v_blockers := public.confirm_blockers(new.id, new.data, auth.uid());
      if cardinality(v_blockers) > 0 then
        raise exception 'confirm_blocked:%', array_to_string(v_blockers, '|') using errcode = 'P0001';
      end if;
    end if;
    return new;
  end if;
  if new.agency_id <> old.agency_id or new.id <> old.id then
    raise exception 'not allowed';
  end if;

  if new.data ->> 'status' = 'cancelled' and old.status <> 'cancelled' then
    select coalesce(bool_or(coalesce((value ->> 'paid')::boolean, false)), false)
      into v_any_paid from jsonb_each(v_old_neg);
    if old.status <> 'pending' or v_any_paid or coalesce((old.data ->> 'paid')::boolean, false) then
      raise exception 'agency can only cancel pending unpaid reservations; request cancellation instead';
    end if;
    v_client_cancel := true;
  end if;

  if v_client_cancel then
    -- Cancel only: keep everything else as it was and record who cancelled.
    new.status := 'cancelled';
    new.data := jsonb_set(old.data, '{status}', '"cancelled"')
      || jsonb_build_object('cancelledAt', now(), 'cancelledBy', 'agency');
    return new;
  end if;

  new.status := old.status;
  new.data := jsonb_set(new.data, '{status}', to_jsonb(old.status));
  new.data := jsonb_set(new.data, '{agencyId}', to_jsonb(old.agency_id));
  new.data := (new.data - 'finalAmount' - 'voucherFile' - 'paymentLimit' - 'groupChecks' - 'conditionChecks')
    || jsonb_strip_nulls(jsonb_build_object(
      'finalAmount', old.data -> 'finalAmount',
      'voucherFile', old.data -> 'voucherFile',
      'paymentLimit', old.data -> 'paymentLimit',
      'groupChecks', old.data -> 'groupChecks',
      'conditionChecks', old.data -> 'conditionChecks'));

  -- Cancel request: an agency may open one (in progress only) or withdraw an open one; nothing else.
  if old.status = 'in_progress' and jsonb_typeof(v_new_req) = 'object' and v_new_req ->> 'status' = 'open' then
    if v_old_req ->> 'status' = 'open' then
      v_req := v_old_req;
    else
      v_req := jsonb_build_object('status', 'open', 'requestedAt', now(),
                                  'reason', left(coalesce(v_new_req ->> 'reason', ''), 500));
    end if;
  elsif (v_new_req is null or jsonb_typeof(v_new_req) = 'null') and v_old_req ->> 'status' = 'open' then
    v_req := null;
  else
    v_req := v_old_req;
  end if;
  new.data := new.data - 'cancelRequest';
  if v_req is not null and jsonb_typeof(v_req) = 'object' then
    new.data := new.data || jsonb_build_object('cancelRequest', v_req);
  end if;

  -- clients may only change paid/paidAt per stay; all other negotiation fields come from the old row
  if jsonb_typeof(v_new_neg) = 'object' then
    for v_key, v_val in select * from jsonb_each(v_new_neg) loop
      v_merged := jsonb_set(
        v_merged,
        array[v_key],
        (coalesce(v_old_neg -> v_key, '{"steps":[]}'::jsonb) - 'paid' - 'paidAt')
          || jsonb_strip_nulls(jsonb_build_object('paid', v_val -> 'paid', 'paidAt', v_val -> 'paidAt')),
        true);
    end loop;
  end if;
  new.data := jsonb_set(new.data, '{negotiation}', v_merged);

  select coalesce(bool_and(coalesce((value ->> 'paid')::boolean, false)), false)
    into v_all_paid from jsonb_each(v_merged);
  if new.data ? 'paid' then
    new.data := jsonb_set(new.data, '{paid}', to_jsonb(coalesce((new.data ->> 'paid')::boolean, false) and v_all_paid));
  end if;
  return new;
end;
$function$;

create or replace function public.reservation_notify()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  d jsonb := new.data;
  o jsonb := case when tg_op = 'UPDATE' then old.data else '{}'::jsonb end;
  v_ops uuid[] := public.ops_recipients(new.data);
  v_agency uuid[] := public.agency_recipients(new.agency_id);
  v_base jsonb := jsonb_build_object('group', new.data ->> 'groupName', 'checkIn', new.data ->> 'checkIn');
  v_by_ops boolean := public.is_admin();
  v_key text;
  v_val jsonb;
  v_old jsonb;
  v_path text;
  v_stay jsonb;
  v_rkey text;
  v_reply jsonb;
  v_oreply jsonb;
begin
  if tg_op = 'INSERT' then
    perform public.notify_users(v_ops, new.id, 'new_reservation', v_base);
    return null;
  end if;

  -- Status
  if new.status is distinct from old.status then
    if new.status = 'confirmed' then
      perform public.notify_users(v_agency, new.id, 'confirmed', v_base);
    elsif new.status = 'cancelled' then
      if v_by_ops then
        perform public.notify_users(v_agency, new.id, 'cancelled', v_base);
      else
        perform public.notify_users(v_ops, new.id, 'cancelled_by_agency', v_base);
      end if;
    end if;
  end if;

  -- Cancel request
  if d -> 'cancelRequest' ->> 'status' = 'open' and o -> 'cancelRequest' ->> 'status' is distinct from 'open' then
    perform public.notify_users(v_ops, new.id, 'cancel_requested', v_base || jsonb_build_object('note', d -> 'cancelRequest' ->> 'reason'));
  elsif d -> 'cancelRequest' ->> 'status' = 'rejected' and o -> 'cancelRequest' ->> 'status' = 'open' then
    perform public.notify_users(v_agency, new.id, 'cancel_rejected', v_base || jsonb_build_object('note', d -> 'cancelRequest' ->> 'rejectReason'));
  end if;

  -- Room change
  if d -> 'roomChange' ->> 'status' = 'open' and o -> 'roomChange' ->> 'status' is distinct from 'open'
     and d -> 'roomChange' ->> 'requestedBy' = 'agency' then
    perform public.notify_users(v_ops, new.id, 'room_change_requested', v_base);
  elsif o -> 'roomChange' ->> 'status' = 'open' and d -> 'roomChange' ->> 'status' is distinct from 'open'
     and v_by_ops and new.status <> 'cancelled' then
    perform public.notify_users(v_agency, new.id, 'room_change_done', v_base);
  end if;

  -- Agency changes and their answers
  for v_val in select * from jsonb_array_elements(coalesce(d -> 'revisions', '[]'::jsonb)) loop
    select r into v_old from jsonb_array_elements(coalesce(o -> 'revisions', '[]'::jsonb)) r where r ->> 'id' = v_val ->> 'id';
    if v_old is null then
      if not v_by_ops then
        perform public.notify_users(v_ops, new.id,
          case when v_val ->> 'status' = 'pending' then 'change_requested' else 'agency_edited' end, v_base);
      end if;
    elsif v_old ->> 'status' = 'pending' and v_val ->> 'status' in ('approved', 'rejected') then
      perform public.notify_users(v_agency, new.id, 'change_' || (v_val ->> 'status'),
        v_base || jsonb_build_object('note', v_val ->> 'rejectReason'));
    end if;
  end loop;

  -- Hotel confirmation shared with the agency (new or replaced file): the agency has to check it.
  for v_key in select jsonb_object_keys(coalesce(d -> 'negotiation', '{}'::jsonb)) loop
    v_path := public.shared_proof_path(d -> 'negotiation' -> v_key);
    if v_path is not null and v_path is distinct from public.shared_proof_path(o -> 'negotiation' -> v_key) then
      select s into v_stay from jsonb_array_elements(coalesce(d -> 'stays', '[]'::jsonb)) s where s ->> 'id' = v_key;
      perform public.notify_users(v_agency, new.id, 'proof_shared',
        v_base || jsonb_build_object('stay', v_key, 'city', coalesce(v_stay ->> 'city', d ->> 'city')));
    end if;
  end loop;

  -- The agency's answer to a shared confirmation
  for v_key, v_val in select * from jsonb_each(coalesce(d -> 'proofAcks', '{}'::jsonb)) loop
    if v_val ->> 'at' is distinct from o -> 'proofAcks' -> v_key ->> 'at' then
      select s into v_stay from jsonb_array_elements(coalesce(d -> 'stays', '[]'::jsonb)) s where s ->> 'id' = v_key;
      perform public.notify_users(v_ops, new.id, 'proof_' || (v_val ->> 'status'),
        v_base || jsonb_build_object('stay', v_key, 'city', coalesce(v_stay ->> 'city', d ->> 'city'), 'note', v_val ->> 'note'));
    end if;
  end loop;

  -- The hotel declined a request or offered something else (answer written down): the agency has to decide.
  for v_key in select jsonb_object_keys(coalesce(d -> 'negotiation', '{}'::jsonb)) loop
    for v_rkey, v_reply in select * from jsonb_each(coalesce(d -> 'negotiation' -> v_key -> 'requestReplies', '{}'::jsonb)) loop
      v_oreply := o -> 'negotiation' -> v_key -> 'requestReplies' -> v_rkey;
      if v_reply ->> 'status' in ('declined', 'alternative') and public.js_trim(v_reply ->> 'note') <> ''
         and not (v_oreply ->> 'sig' is not distinct from v_reply ->> 'sig'
                  and v_oreply ->> 'status' is not distinct from v_reply ->> 'status'
                  and public.js_trim(v_oreply ->> 'note') <> '') then
        select s into v_stay from jsonb_array_elements(coalesce(d -> 'stays', '[]'::jsonb)) s where s ->> 'id' = v_key;
        perform public.notify_users(v_agency, new.id, 'request_declined',
          v_base || jsonb_build_object('stay', v_key, 'city', coalesce(v_stay ->> 'city', d ->> 'city')));
      end if;
    end loop;
  end loop;

  -- Voucher ready
  if coalesce(d -> 'voucherFile' ->> 'path', '') <> '' and d -> 'voucherFile' ->> 'path' is distinct from o -> 'voucherFile' ->> 'path' then
    perform public.notify_users(v_agency, new.id, 'voucher_ready', v_base);
  end if;

  -- New assignee
  if d -> 'assignee' ->> 'id' is distinct from o -> 'assignee' ->> 'id'
     and coalesce(d -> 'assignee' ->> 'id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    perform public.notify_users(array[(d -> 'assignee' ->> 'id')::uuid], new.id, 'assigned', v_base);
  end if;

  return null;
end;
$function$;

create or replace function public.answer_request(p_reservation text, p_stay text, p_key text, p_for_sig text, p_status text, p_note text default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_row public.reservations%rowtype;
  v_stay jsonb;
  v_reply jsonb;
  v_cur text;
  v_name text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_entry jsonb;
  v_list jsonb;
begin
  if p_status not in ('ok', 'retry') then raise exception 'invalid status'; end if;
  if p_status = 'retry' and v_note is null then raise exception 'say what to ask the hotel instead'; end if;

  select * into v_row from public.reservations where id = p_reservation for update;
  if not found or v_row.agency_id is distinct from public.my_agency() then raise exception 'not allowed'; end if;
  if v_row.status in ('cancelled', 'confirmed') then raise exception 'reservation is %', v_row.status; end if;

  select s into v_stay from jsonb_array_elements(coalesce(v_row.data -> 'stays', '[]'::jsonb)) s where s ->> 'id' = p_stay;
  if v_stay is null then raise exception 'stay not found'; end if;
  v_list := coalesce(v_row.data -> 'requestFollowUps' -> p_stay -> p_key, '[]'::jsonb);
  v_cur := public.request_current_sig(public.request_base_sig(v_row.data, v_stay, p_key), v_list);
  v_reply := v_row.data -> 'negotiation' -> p_stay -> 'requestReplies' -> p_key;
  if v_cur is null or v_cur is distinct from p_for_sig or v_reply ->> 'sig' is distinct from v_cur
     or v_reply ->> 'status' not in ('declined', 'alternative') or public.js_trim(v_reply ->> 'note') = '' then
    raise exception 'nothing to answer for this request';
  end if;
  if exists (select 1 from jsonb_array_elements(v_list) f where f ->> 'forSig' = v_cur) then
    raise exception 'already answered';
  end if;

  select coalesce(nullif(p.full_name, ''), p.email) into v_name from public.profiles p where p.id = auth.uid();
  v_entry := jsonb_strip_nulls(jsonb_build_object(
    'status', p_status, 'note', left(v_note, 1000), 'forSig', v_cur,
    'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'byId', auth.uid(), 'byName', v_name));

  perform set_config('app.request_followup', 'on', true);
  update public.reservations
     set data = jsonb_set(
       data || jsonb_build_object('requestFollowUps', coalesce(data -> 'requestFollowUps', '{}'::jsonb)),
       array['requestFollowUps', p_stay],
       coalesce(data -> 'requestFollowUps' -> p_stay, '{}'::jsonb) || jsonb_build_object(p_key, v_list || jsonb_build_array(v_entry)))
   where id = p_reservation
   returning data into v_row.data;
  perform set_config('app.request_followup', '', true);

  perform public.notify_users(public.ops_recipients(v_row.data), p_reservation, 'request_' || p_status,
    jsonb_build_object('group', v_row.data ->> 'groupName', 'checkIn', v_row.data ->> 'checkIn',
                       'stay', p_stay, 'city', v_stay ->> 'city', 'note', v_note));
  return v_row.data;
end;
$function$;

revoke all on function public.answer_request(text, text, text, text, text, text) from public, anon;
grant execute on function public.answer_request(text, text, text, text, text, text) to authenticated;
