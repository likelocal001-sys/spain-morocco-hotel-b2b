-- Special requests: staff tick each request as asked of the hotel (requestSent), then record the hotel's
-- answer. A final confirmation is refused while any request is not asked or not answered (open_request).

-- JavaScript's String.trim(): the app builds request fingerprints with it.
create or replace function public.js_trim(p text) returns text language sql immutable set search_path to ''
as $$ select coalesce(regexp_replace(p, '^\s+|\s+$', '', 'g'), '') $$;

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
      v_reply := v_neg -> 'requestReplies' -> v_item.key;
      if v_neg -> 'requestSent' -> v_item.key ->> 'sig' is distinct from v_item.sig
         or v_reply ->> 'sig' is distinct from v_item.sig
         or not (v_reply ->> 'status' = 'accepted' or public.js_trim(v_reply ->> 'note') <> '') then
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
