-- Hotel confirmation emails shared with the agency, and the agency's acknowledgement of them.
--
-- * Operations share a stay's proof in data.negotiation.<stay>.clientProof: either the internal capture
--   (shareOriginal) or a separate client-safe capture (file). Agencies cannot change negotiation data.
-- * The agency answers through ack_hotel_proof(): "ok" or "issue" (with a note). The server stamps who and
--   when, so the record can be relied on. Nobody can write data.proofAcks / data.proofAckLog directly;
--   the guard trigger keeps the stored values unless the update comes from that function.
-- * Agencies may download a shared proof file of their own reservation.
-- Idempotent: safe to run again in the Supabase SQL editor.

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

-- The file of a stay the agency may see: the client-safe capture, or the internal one when shared.
create or replace function public.shared_proof_path(neg jsonb)
 returns text
 language sql
 immutable
 set search_path to ''
as $$
  -- Same rule as sharedProof() in lib/client-proof.ts: a client copy made before a newer block
  -- confirmation no longer counts.
  select coalesce(
    case when neg -> 'checks' -> 'optionHeld' ->> 'at' is null
           or neg -> 'clientProof' ->> 'sharedAt' is null
           or neg -> 'clientProof' ->> 'sharedAt' >= neg -> 'checks' -> 'optionHeld' ->> 'at'
      then neg -> 'clientProof' -> 'file' ->> 'path' end,
    case when coalesce((neg -> 'clientProof' ->> 'shareOriginal')::boolean, false)
      then neg -> 'checks' -> 'optionHeld' -> 'evidence' ->> 'path' end
  );
$$;

create or replace function public.ack_hotel_proof(p_reservation text, p_stay text, p_status text, p_note text default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_row public.reservations%rowtype;
  v_path text;
  v_name text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_ack jsonb;
begin
  if p_status not in ('ok', 'issue') then raise exception 'invalid status'; end if;
  if p_status = 'issue' and v_note is null then raise exception 'a note is required when reporting an issue'; end if;

  select * into v_row from public.reservations where id = p_reservation for update;
  if not found or v_row.agency_id is distinct from public.my_agency() then raise exception 'not allowed'; end if;
  if v_row.status = 'cancelled' then raise exception 'reservation is cancelled'; end if;

  v_path := public.shared_proof_path(v_row.data -> 'negotiation' -> p_stay);
  if v_path is null then raise exception 'nothing shared for this stay'; end if;

  select coalesce(nullif(p.full_name, ''), p.email) into v_name from public.profiles p where p.id = auth.uid();
  v_ack := jsonb_strip_nulls(jsonb_build_object(
    'status', p_status, 'note', left(v_note, 1000), 'path', v_path,
    'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'byId', auth.uid(), 'byName', v_name));

  perform set_config('app.proof_ack', 'on', true);
  update public.reservations
     set data = data
       || jsonb_build_object('proofAcks', coalesce(data -> 'proofAcks', '{}'::jsonb) || jsonb_build_object(p_stay, v_ack))
       || jsonb_build_object('proofAckLog', coalesce(data -> 'proofAckLog', '[]'::jsonb) || jsonb_build_array(v_ack || jsonb_build_object('stayId', p_stay)))
   where id = p_reservation
   returning data into v_row.data;
  perform set_config('app.proof_ack', '', true);
  return v_row.data;
end;
$function$;

revoke all on function public.ack_hotel_proof(text, text, text, text) from public, anon;
grant execute on function public.ack_hotel_proof(text, text, text, text) to authenticated;

create or replace function public.attachments_agency_can_read(object_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.reservations r
    join public.profiles p on p.agency_id = r.agency_id
    where p.id = auth.uid()
      and (
        r.data -> 'roomingList' ->> 'path' = object_name
        or r.data -> 'voucherFile' ->> 'path' = object_name
        or exists (
          select 1 from jsonb_each(coalesce(r.data -> 'negotiation', '{}'::jsonb)) n
          where public.shared_proof_path(n.value) = object_name
        )
      )
  );
$$;

revoke all on function public.attachments_agency_can_read(text) from public, anon;
grant execute on function public.attachments_agency_can_read(text) to authenticated;
