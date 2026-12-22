-- Moroccan hotels are checked inside, not by the agency.
--
-- Morocco is sold to the agency as one package price (hotels, buses, restaurants and guides together), and
-- TON EURASIA checks the hotel costs and sends them to Korea, which pays us. So the agency never sees what a
-- Moroccan hotel costs (rates, deposit, the hotel's emails, its invoice) and does not confirm it: once a
-- Moroccan hotel is blocked with its quote, the manager (role admin) checks it and confirms it or turns it
-- down with a reason. The agency still sees the hotel's name, its dates and that it is confirmed.
--  * is_morocco_city / agency_view: what an agency gets of a reservation (Moroccan stays without costs);
--  * visible_reservations(): how the app reads reservations; RPCs that return a reservation to the agency
--    return agency_view() of it;
--  * check_internal_hotel(): the manager's confirmation (written into hotelApprovals, marked internal) or
--    refusal (hotelRejections), so every other rule (hotel_confirmed, confirm_blockers) holds unchanged;
--  * the agency cannot confirm, turn down or acknowledge a Moroccan stay, nor read its quote or invoice files;
--  * notifications for a Moroccan stay go to the manager instead of the agency; no D-30 automatic
--    confirmation and no agency email for it.

create or replace function public.is_morocco_city(p_city text)
returns boolean
language sql
immutable
set search_path to ''
as $$
  select lower(coalesce(p_city, '')) in ('tanger', 'casablanca', 'rabat', 'fes', 'marrakech', 'chefchaouen', 'meknes', 'ouarzazate');
$$;

create or replace function public.manager_recipients()
returns uuid[]
language sql
stable
security definer
set search_path to ''
as $$
  select array(select p.id from public.profiles p where p.role = 'admin');
$$;

revoke all on function public.manager_recipients() from public, anon, authenticated;

-- A reservation as an agency may see it: for each Moroccan stay only the steps (is it blocked), the agency's
-- own payment flag and the special-request answers are kept; a confirmation keeps the hotel, when and by whom.
create or replace function public.agency_view(d jsonb)
returns jsonb
language plpgsql
stable
security definer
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
  return v_out;
end;
$$;

revoke all on function public.agency_view(jsonb) from public, anon;
grant execute on function public.agency_view(jsonb) to authenticated;

create or replace function public.visible_reservations()
returns table (id text, agency_id text, status text, data jsonb, version integer, created_at timestamptz)
language sql
stable
security definer
set search_path to ''
as $$
  select r.id, r.agency_id, r.status, public.agency_view(r.data), r.version, r.created_at
    from public.reservations r
   where public.is_admin() or r.agency_id = public.my_agency()
   order by r.created_at desc, r.id desc;
$$;

revoke all on function public.visible_reservations() from public, anon;
grant execute on function public.visible_reservations() to authenticated;

-- Agency RPCs that return the reservation return the agency's view of it.
alter function public.approve_hotels(text, text[]) rename to approve_hotels_full;
alter function public.reject_hotel(text, text, text) rename to reject_hotel_full;
alter function public.ack_hotel_proof(text, text, text, text) rename to ack_hotel_proof_full;
alter function public.answer_request(text, text, text, text, text, text) rename to answer_request_full;
alter function public.post_hotel_talk(text, text, text, jsonb) rename to post_hotel_talk_full;
alter function public.set_agency_contact(text, uuid) rename to set_agency_contact_full;
revoke all on function public.approve_hotels_full(text, text[]) from public, anon, authenticated;
revoke all on function public.reject_hotel_full(text, text, text) from public, anon, authenticated;
revoke all on function public.ack_hotel_proof_full(text, text, text, text) from public, anon, authenticated;
revoke all on function public.answer_request_full(text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.post_hotel_talk_full(text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.set_agency_contact_full(text, uuid) from public, anon, authenticated;

-- true when one of these stays of the reservation is in Morocco
create or replace function public.has_morocco_stay(p_reservation text, p_stays text[])
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1 from public.reservations r,
           jsonb_array_elements(case when jsonb_typeof(r.data -> 'stays') = 'array' then r.data -> 'stays' else '[]'::jsonb end) s
     where r.id = p_reservation and s ->> 'id' = any (p_stays) and public.is_morocco_city(s ->> 'city'));
$$;

revoke all on function public.has_morocco_stay(text, text[]) from public, anon, authenticated;

create or replace function public.approve_hotels(p_reservation text, p_stays text[])
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
begin
  if public.has_morocco_stay(p_reservation, p_stays) then raise exception 'internal_check'; end if;
  return public.agency_view(public.approve_hotels_full(p_reservation, p_stays));
end;
$$;

create or replace function public.reject_hotel(p_reservation text, p_stay text, p_note text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
begin
  if public.has_morocco_stay(p_reservation, array[p_stay]) then raise exception 'internal_check'; end if;
  return public.agency_view(public.reject_hotel_full(p_reservation, p_stay, p_note));
end;
$$;

create or replace function public.ack_hotel_proof(p_reservation text, p_stay text, p_status text, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
begin
  if public.has_morocco_stay(p_reservation, array[p_stay]) then raise exception 'internal_check'; end if;
  return public.agency_view(public.ack_hotel_proof_full(p_reservation, p_stay, p_status, p_note));
end;
$$;

create or replace function public.answer_request(p_reservation text, p_stay text, p_key text, p_for_sig text, p_status text, p_note text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
begin
  return public.agency_view(public.answer_request_full(p_reservation, p_stay, p_key, p_for_sig, p_status, p_note));
end;
$$;

create or replace function public.post_hotel_talk(p_reservation text, p_stay text, p_text text, p_files jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
begin
  return public.agency_view(public.post_hotel_talk_full(p_reservation, p_stay, p_text, p_files));
end;
$$;

create or replace function public.set_agency_contact(p_reservation text, p_member uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
begin
  return public.agency_view(public.set_agency_contact_full(p_reservation, p_member));
end;
$$;

revoke all on function public.approve_hotels(text, text[]) from public, anon;
grant execute on function public.approve_hotels(text, text[]) to authenticated;
revoke all on function public.reject_hotel(text, text, text) from public, anon;
grant execute on function public.reject_hotel(text, text, text) to authenticated;
revoke all on function public.ack_hotel_proof(text, text, text, text) from public, anon;
grant execute on function public.ack_hotel_proof(text, text, text, text) to authenticated;
revoke all on function public.answer_request(text, text, text, text, text, text) from public, anon;
grant execute on function public.answer_request(text, text, text, text, text, text) to authenticated;
revoke all on function public.post_hotel_talk(text, text, text, jsonb) from public, anon;
grant execute on function public.post_hotel_talk(text, text, text, jsonb) to authenticated;
revoke all on function public.set_agency_contact(text, uuid) from public, anon;
grant execute on function public.set_agency_contact(text, uuid) to authenticated;

-- The manager's check of a Moroccan hotel: p_ok confirms it at its quote (as the agency does elsewhere),
-- otherwise it is turned down with a reason and operations are told (reservation_notify_hotel_confirm).
create or replace function public.check_internal_hotel(p_reservation text, p_stay text, p_ok boolean, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_row public.reservations%rowtype;
  v_name text;
  v_stay jsonb;
  v_neg jsonb;
  v_hotel jsonb;
  v_note text := btrim(coalesce(p_note, ''));
  v_at text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if not public.is_manager() then raise exception 'manager only'; end if;
  select * into v_row from public.reservations where id = p_reservation for update;
  if not found then raise exception 'not found'; end if;
  if v_row.status = 'cancelled' then raise exception 'reservation is cancelled'; end if;
  select s into v_stay
    from jsonb_array_elements(case when jsonb_typeof(v_row.data -> 'stays') = 'array' then v_row.data -> 'stays' else '[]'::jsonb end) s
   where s ->> 'id' = p_stay;
  if v_stay is null or not public.is_morocco_city(v_stay ->> 'city') then raise exception 'not a Moroccan stay'; end if;
  v_neg := v_row.data -> 'negotiation' -> p_stay;
  if not public.stay_booked(v_row.status, v_row.data, v_stay) then raise exception 'hotel not booked yet'; end if;
  if not coalesce(v_neg ? 'quote', false) then raise exception 'no quote yet'; end if;
  if not p_ok and (v_note = '' or length(v_note) > 1000) then raise exception 'a reason is required'; end if;
  select coalesce(nullif(p.full_name, ''), p.email) into v_name from public.profiles p where p.id = auth.uid();
  select h.data into v_hotel from public.hotels h where h.id = v_stay ->> 'hotelId';

  perform set_config('app.proof_ack', 'on', true);
  if p_ok then
    update public.reservations
       set data = data || jsonb_build_object(
             'hotelApprovals', coalesce(data -> 'hotelApprovals', '{}'::jsonb) || jsonb_build_object(p_stay, jsonb_strip_nulls(jsonb_build_object(
               'hotelId', v_stay ->> 'hotelId',
               'single', coalesce(v_neg -> 'rates' -> 'single', v_neg -> 'rate', v_hotel -> 'rates' -> 'single'),
               'twin', coalesce(v_neg -> 'rates' -> 'twin', v_neg -> 'rate', v_hotel -> 'rates' -> 'twin'),
               'deposit', coalesce(v_neg -> 'deposit', '0'::jsonb),
               'quotePath', to_jsonb(public.quote_key(v_neg -> 'quote')),
               'internal', true,
               'at', v_at, 'byId', auth.uid(), 'byName', v_name))),
             'hotelRejections', coalesce(data -> 'hotelRejections', '{}'::jsonb) - p_stay)
     where id = p_reservation
     returning data, version into v_row.data, v_row.version;
  else
    update public.reservations
       set data = data || jsonb_build_object(
             'hotelApprovals', coalesce(data -> 'hotelApprovals', '{}'::jsonb) - p_stay,
             'hotelRejections', coalesce(data -> 'hotelRejections', '{}'::jsonb) || jsonb_build_object(p_stay, jsonb_strip_nulls(jsonb_build_object(
               'hotelId', v_stay ->> 'hotelId',
               'quotePath', public.quote_key(v_neg -> 'quote'),
               'note', v_note, 'internal', true,
               'at', v_at, 'byId', auth.uid(), 'byName', v_name))))
     where id = p_reservation
     returning data, version into v_row.data, v_row.version;
  end if;
  perform set_config('app.proof_ack', '', true);
  return v_row.data || jsonb_build_object('rowVersion', v_row.version);
end;
$$;

revoke all on function public.check_internal_hotel(text, text, boolean, text) from public, anon;
grant execute on function public.check_internal_hotel(text, text, boolean, text) to authenticated;

-- Agencies get a Moroccan hotel's name, place and services, never its prices, terms or contacts.
create or replace function public.visible_hotels()
returns table (id text, data jsonb, version integer, updated_at timestamptz)
language sql
stable
security definer
set search_path to ''
as $$
  with me as (select public.is_admin() as admin, public.my_agency() as agency),
  booked as (
    select distinct coalesce(s ->> 'hotelId', r.data ->> 'hotelId') as hotel_id
    from public.reservations r
    cross join me
    left join lateral jsonb_array_elements(
      case when jsonb_typeof(r.data -> 'stays') = 'array' then r.data -> 'stays' else '[]'::jsonb end
    ) s on true
    where r.agency_id = me.agency
  ),
  shared as (
    select h.id,
           case when public.is_morocco_city(h.data ->> 'city')
             then (h.data - array['notes', 'bankHistory', 'bans', 'banHistory', 'ratesEvidence', 'ratesMailUrl', 'ratesUpdatedBy',
                                  'feeRate', 'rates', 'ratesValidFrom', 'ratesValidTo', 'ratesUpdatedAt', 'breakfastPrice',
                                  'dinnerPrice', 'dinnerMenu', 'cityTax', 'foc', 'bank', 'paymentDaysBefore', 'releaseDays',
                                  'cancellationPolicy', 'contacts', 'managedBy'])
                  || jsonb_build_object('contacts', '[]'::jsonb)
             else h.data - array['notes', 'bankHistory', 'bans', 'banHistory', 'ratesEvidence', 'ratesMailUrl', 'ratesUpdatedBy']
           end as data
    from public.hotels h
  )
  select
    h.id,
    case
      when me.admin then h.data
      when h.id in (select hotel_id from booked where hotel_id is not null) then s.data
      else s.data - 'feeRate'
    end,
    h.version,
    h.updated_at
  from public.hotels h
  join shared s on s.id = h.id
  cross join me
  where me.admin or me.agency is not null
  order by h.updated_at desc
$$;

-- The agency cannot read a Moroccan stay's hotel emails, block proof or invoice.
create or replace function public.attachments_agency_can_read(object_name text)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (
    select 1
    from public.reservations r
    join public.profiles p on p.agency_id = r.agency_id
    where p.id = auth.uid()
      and (
        r.data -> 'roomingList' ->> 'path' = object_name
        or r.data -> 'voucherFile' ->> 'path' = object_name
        or r.data -> 'orderFile' ->> 'path' = object_name
        or exists (
          select 1 from jsonb_each(coalesce(r.data -> 'negotiation', '{}'::jsonb)) n
          where not exists (
                  select 1 from jsonb_array_elements(case when jsonb_typeof(r.data -> 'stays') = 'array' then r.data -> 'stays' else '[]'::jsonb end) s
                   where s ->> 'id' = n.key and public.is_morocco_city(s ->> 'city'))
            and (public.shared_proof_path(n.value) = object_name
             or public.invoice_path(n.value) = object_name
             or (public.quote_has_file(n.value -> 'quote', object_name)
                 and (r.status = 'confirmed' or coalesce(n.value -> 'steps', '[]'::jsonb) ? 'optionHeld')))
        )
        or (object_name like 'talk/%' and exists (
          select 1 from jsonb_array_elements(case when jsonb_typeof(r.data -> 'hotelTalk') = 'array' then r.data -> 'hotelTalk' else '[]'::jsonb end) e
          where jsonb_typeof(e -> 'files') = 'array' and e -> 'files' @> jsonb_build_array(jsonb_build_object('path', object_name))
        ))
      )
  )
  or (public.is_finance() and exists (
    select 1 from public.hotel_ledger l
     where l.agency_id = public.my_agency()
       and (l.files @> jsonb_build_array(jsonb_build_object('path', object_name))
            or l.agreement_files @> jsonb_build_array(jsonb_build_object('path', object_name)))
  ));
$$;

-- Final confirmation: a Moroccan stay needs the manager's check, not the agency's look at the hotel's email.
create or replace function public.confirm_blockers(p_id text, d jsonb, p_uid uuid)
returns text[]
language plpgsql
stable
security definer
set search_path to ''
as $$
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

    if public.invoice_path(v_neg) is null then
      v_out := v_out || ('no_invoice:' || v_sid);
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

    if not public.hotel_confirmed(d, v_stay) then
      v_out := v_out || ('hotel_not_confirmed:' || v_sid);
    end if;

    continue when public.is_morocco_city(v_stay ->> 'city');
    v_path := public.shared_proof_path(v_neg);
    v_ack := d -> 'proofAcks' -> v_sid;
    if v_path is null or (v_path is distinct from v_neg -> 'quote' -> 'evidence' ->> 'path'
       and (v_ack ->> 'status' is distinct from 'ok' or v_ack ->> 'path' is distinct from v_path)) then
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
$$;

-- A Moroccan hotel ready to check is announced to the manager, not to the agency.
create or replace function public.reservation_notify_hotel_confirm()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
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
    if v_key is not null
       and v_key is distinct from public.hotel_confirm_key(old.status, old.data, coalesce(v_old, '{}'::jsonb))
       and not public.hotel_confirmed(new.data, v_stay) then
      if public.is_morocco_city(v_stay ->> 'city') then
        perform public.notify_users(public.manager_recipients(), new.id, 'hotel_check_requested', v_detail);
      else
        perform public.notify_users(public.agency_recipients(new.agency_id), new.id, 'hotel_confirm_requested',
          v_detail || jsonb_build_object('note', new.data -> 'negotiation' -> v_sid ->> 'confirmBy'));
      end if;
    end if;
    if new.data -> 'hotelApprovals' -> v_sid ->> 'at' is distinct from old.data -> 'hotelApprovals' -> v_sid ->> 'at'
       and new.data -> 'hotelApprovals' -> v_sid is not null
       and not coalesce((new.data -> 'hotelApprovals' -> v_sid ->> 'auto')::boolean, false) then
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
$$;

-- The day-before reminder of a Moroccan stay goes to operations and the manager.
create or replace function public.notify_hotel_confirm_due()
returns integer
language plpgsql
security definer
set search_path to ''
as $$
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
                and v_no ->> 'quotePath' is not distinct from public.quote_key(r.data -> 'negotiation' -> v_sid -> 'quote');
      continue when exists (select 1 from public.notifications x
                             where x.reservation_id = r.id and x.kind = 'hotel_confirm_due'
                               and x.detail ->> 'stay' = v_sid and x.detail ->> 'note' = v_by);
      insert into public.notifications (user_id, reservation_id, kind, detail)
      select distinct u, r.id, 'hotel_confirm_due',
             jsonb_strip_nulls(jsonb_build_object('group', r.data ->> 'groupName', 'checkIn', v_stay ->> 'checkIn',
                                                  'stay', v_sid, 'city', v_stay ->> 'city', 'note', v_by))
        from unnest(public.ops_recipients(r.data)
                    || case when public.is_morocco_city(v_stay ->> 'city') then public.manager_recipients()
                            else public.agency_recipients(r.agency_id) end) u
       where u is not null and exists (select 1 from public.profiles p where p.id = u);
      n := n + 1;
    end loop;
  end loop;
  return n;
end;
$$;

-- D-32 email and D-30 automatic confirmation are the agency's: Moroccan stays are left to the manager.
create or replace function public.confirm_schedule_at(p_today date)
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_today date := p_today;
  v_at text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  r record;
  v_dep date;
  v_days int;
  v_stay jsonb;
  v_sid text;
  v_neg jsonb;
  v_hotel jsonb;
  v_n int;
  v_booked int;
  v_ready int;
  v_add jsonb;
  v_missing text[];
  v_note text;
  v_count int := 0;
begin
  for r in
    select res.id, res.agency_id, res.status, res.data from public.reservations res
     where res.status in ('pending', 'in_progress', 'confirmed')
  loop
    v_dep := public.departure_date(r.data);
    continue when v_dep is null or v_dep < v_today;
    v_days := v_dep - v_today;
    continue when v_days > 40;

    select count(*),
           count(*) filter (where public.stay_booked(r.status, r.data, s)),
           count(*) filter (where public.stay_booked(r.status, r.data, s) and coalesce(r.data -> 'negotiation' -> (s ->> 'id') ? 'quote', false))
      into v_n, v_booked, v_ready
      from jsonb_array_elements(case when jsonb_typeof(r.data -> 'stays') = 'array' then r.data -> 'stays' else '[]'::jsonb end) s;
    continue when v_n = 0;

    if v_days > 32 and v_dep >= date '2027-02-01' and v_booked < v_n
       and not exists (select 1 from public.notifications x where x.reservation_id = r.id and x.kind = 'hotel_block_due') then
      perform public.notify_users(public.ops_recipients(r.data), r.id, 'hotel_block_due', jsonb_build_object(
        'group', r.data ->> 'groupName', 'checkIn', v_dep::text));
      v_count := v_count + 1;
    end if;

    continue when v_dep < date '2027-01-17';

    if v_days between 31 and 32 then
      if v_ready = v_n then
        if not exists (select 1 from public.hotel_confirm_mails m where m.reservation_id = r.id)
           and exists (select 1 from public.agencies a where a.id = r.agency_id and cardinality(a.confirm_emails) > 0)
           and exists (select 1 from jsonb_array_elements(r.data -> 'stays') s
                        where not public.hotel_confirmed(r.data, s) and not public.is_morocco_city(s ->> 'city')) then
          insert into public.hotel_confirm_mails (reservation_id) values (r.id);
          perform set_config('app.proof_ack', 'on', true);
          perform set_config('app.system', 'on', true);
          update public.reservations
             set data = data || jsonb_build_object('confirmMail', jsonb_build_object('queuedAt', v_at, 'autoOn', (v_dep - 30)::text))
           where id = r.id;
          perform set_config('app.proof_ack', '', true);
          perform set_config('app.system', '', true);
          v_count := v_count + 1;
        end if;
      elsif not exists (select 1 from public.notifications x where x.reservation_id = r.id and x.kind = 'hotel_confirm_mail_blocked') then
        perform public.notify_users(public.ops_recipients(r.data), r.id, 'hotel_confirm_mail_blocked', jsonb_build_object(
          'group', r.data ->> 'groupName', 'checkIn', v_dep::text));
        v_count := v_count + 1;
      end if;
    end if;

    if v_days <= 30 then
      v_add := '{}'::jsonb;
      v_missing := '{}';
      for v_stay in
        select s from jsonb_array_elements(r.data -> 'stays') s
      loop
        v_sid := v_stay ->> 'id';
        continue when public.hotel_confirmed(r.data, v_stay);
        continue when public.is_morocco_city(v_stay ->> 'city');
        v_neg := r.data -> 'negotiation' -> v_sid;
        if not public.stay_booked(r.status, r.data, v_stay) or not coalesce(v_neg ? 'quote', false)
           or public.stay_rejected(r.data, v_stay) then
          v_missing := v_missing || v_sid;
          continue;
        end if;
        select h.data into v_hotel from public.hotels h where h.id = v_stay ->> 'hotelId';
        v_add := v_add || jsonb_build_object(v_sid, jsonb_strip_nulls(jsonb_build_object(
          'hotelId', v_stay ->> 'hotelId',
          'single', coalesce(v_neg -> 'rates' -> 'single', v_neg -> 'rate', v_hotel -> 'rates' -> 'single'),
          'twin', coalesce(v_neg -> 'rates' -> 'twin', v_neg -> 'rate', v_hotel -> 'rates' -> 'twin'),
          'deposit', coalesce(v_neg -> 'deposit', '0'::jsonb),
          'quotePath', to_jsonb(public.quote_key(v_neg -> 'quote')),
          'auto', true,
          'at', v_at, 'byName', '자동 확정 (D-30)')));
      end loop;

      if v_add <> '{}'::jsonb or jsonb_typeof(r.data -> 'departureConfirmed') is distinct from 'object' then
        perform set_config('app.proof_ack', 'on', true);
        perform set_config('app.system', 'on', true);
        update public.reservations
           set data = data
             || jsonb_build_object('hotelApprovals', coalesce(data -> 'hotelApprovals', '{}'::jsonb) || v_add)
             || case when jsonb_typeof(data -> 'departureConfirmed') = 'object' then '{}'::jsonb
                     else jsonb_build_object('departureConfirmed', jsonb_build_object('at', v_at, 'by', 'auto')) end
             || jsonb_build_object('autoConfirmed', jsonb_build_object(
                  'at', v_at,
                  'stays', coalesce(data -> 'autoConfirmed' -> 'stays', '[]'::jsonb)
                           || coalesce((select jsonb_agg(k) from jsonb_object_keys(v_add) k), '[]'::jsonb)))
         where id = r.id;
        perform set_config('app.proof_ack', '', true);
        perform set_config('app.system', '', true);
        if v_add <> '{}'::jsonb then
          perform public.notify_users(public.agency_recipients(r.agency_id) || public.ops_recipients(r.data), r.id, 'hotel_auto_confirmed', jsonb_build_object(
            'group', r.data ->> 'groupName', 'checkIn', v_dep::text));
        end if;
        v_count := v_count + 1;
      end if;

      if cardinality(v_missing) > 0 then
        v_note := array_to_string(v_missing, ',');
        if not exists (select 1 from public.notifications x where x.reservation_id = r.id
                         and x.kind = 'hotel_auto_confirm_blocked' and x.detail ->> 'stays' = v_note) then
          perform public.notify_users(public.ops_recipients(r.data), r.id, 'hotel_auto_confirm_blocked', jsonb_build_object(
            'group', r.data ->> 'groupName', 'checkIn', v_dep::text, 'stays', v_note));
        end if;
      end if;
    end if;
  end loop;
  return v_count;
end;
$$;
