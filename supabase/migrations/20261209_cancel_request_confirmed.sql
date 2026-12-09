-- The agency may also ask to cancel a confirmed booking (blocks held months ahead and released when
-- the departure is cancelled), as long as nothing has been paid. Paid bookings still go through operations.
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

  -- Cancel request: an agency may open one (in progress or confirmed, nothing paid) or withdraw an open one; nothing else.
  select coalesce(bool_or(coalesce((value ->> 'paid')::boolean, false)), false)
    into v_any_paid from jsonb_each(v_old_neg);
  if old.status in ('in_progress', 'confirmed') and not v_any_paid and not coalesce((old.data ->> 'paid')::boolean, false)
     and jsonb_typeof(v_new_req) = 'object' and v_new_req ->> 'status' = 'open' then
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
