-- Hotels imported from the hotel list are filled in while working. Final confirmation no longer waits
-- for the hotel record to be complete (address, phone, contact email, bank): the screen shows what is
-- missing as a warning instead. Every other rule stays (assignee, block proof, requests answered,
-- agency check, nothing open).
create or replace function public.confirm_blockers(p_id text, d jsonb, p_uid uuid)
 returns text[]
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  v_out text[] := '{}';
  v_stays jsonb;
  v_stay jsonb;
  v_sid text;
  v_neg jsonb;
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

    if coalesce(v_stay ->> 'hotelId', '') = ''
       or not exists (select 1 from public.hotels h where h.id = v_stay ->> 'hotelId') then
      v_out := v_out || ('no_hotel:' || v_sid);
    end if;

    if not coalesce(v_neg -> 'steps' ? 'optionHeld', false)
       or coalesce(v_neg -> 'checks' -> 'optionHeld' -> 'evidence' ->> 'path', '') = '' then
      v_out := v_out || ('no_block_proof:' || v_sid);
    end if;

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
