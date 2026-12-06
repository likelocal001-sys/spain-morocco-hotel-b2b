-- Final confirmation is enforced by the database, not only by the screen.
-- A reservation can only become "confirmed" when:
--   * the person confirming is its assignee
--   * every stay has a hotel whose record is complete (address, phone, contact email, valid bank details)
--   * every stay's block is secured with the hotel's confirmation email attached
--   * the agency has checked the hotel confirmation shared for every stay
--   * no agency change, room change or cancel request is still open
-- The same rules live in the app (lib/hotel-terms.ts hotelGaps, lib/client-proof.ts, lib/format.ts blockProgress).
-- Idempotent: safe to run again in the Supabase SQL editor.

-- Same check as ibanValid() in lib/hotel-terms.ts: country length + mod-97 check digits.
create or replace function public.iban_valid(raw text)
 returns boolean
 language plpgsql
 immutable
 set search_path to ''
as $function$
declare
  v text := upper(regexp_replace(coalesce(raw, ''), '[\s-]', '', 'g'));
  v_len int;
  v_digits text := '';
  v_rest int := 0;
  c text;
begin
  if v !~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{10,30}$' then return false; end if;
  v_len := case substr(v, 1, 2)
    when 'ES' then 24 when 'PT' then 25 when 'FR' then 27 when 'IT' then 27 when 'DE' then 22
    when 'MA' then 28 when 'GB' then 22 when 'AD' then 24 when 'NL' then 18 when 'BE' then 16 end;
  if v_len is not null and length(v) <> v_len then return false; end if;
  foreach c in array regexp_split_to_array(substr(v, 5) || substr(v, 1, 4), '') loop
    v_digits := v_digits || case when c ~ '[A-Z]' then (ascii(c) - 55)::text else c end;
  end loop;
  foreach c in array regexp_split_to_array(v_digits, '') loop
    v_rest := (v_rest * 10 + c::int) % 97;
  end loop;
  return v_rest = 1;
end;
$function$;

-- Same as hotelGaps() in lib/hotel-terms.ts.
create or replace function public.hotel_gaps(h jsonb)
 returns text[]
 language sql
 immutable
 set search_path to ''
as $$
  select array_remove(array[
    case when btrim(coalesce(h ->> 'address', '')) = '' then 'address' end,
    case when btrim(coalesce(h ->> 'phone', '')) = '' then 'phone' end,
    case when not exists (
      select 1 from jsonb_array_elements(coalesce(h -> 'contacts', '[]'::jsonb)) c
      where btrim(coalesce(c ->> 'email', '')) <> '') then 'email' end,
    case
      when btrim(coalesce(h -> 'bank' ->> 'bankName', '')) = ''
        or btrim(coalesce(h -> 'bank' ->> 'holder', '')) = ''
        or btrim(coalesce(h -> 'bank' ->> 'iban', '')) = '' then 'bank'
      when not public.iban_valid(h -> 'bank' ->> 'iban') then 'iban'
    end
  ], null);
$$;

-- Why the reservation may not be confirmed yet (empty when it may).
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
