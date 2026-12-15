-- The agency is told when operations upload a hotel's invoice (it can then download it from the booking).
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

  -- Hotel invoice uploaded or replaced: the agency can download it from the booking.
  for v_key in select jsonb_object_keys(coalesce(d -> 'negotiation', '{}'::jsonb)) loop
    v_path := public.invoice_path(d -> 'negotiation' -> v_key);
    if v_path is not null and v_path is distinct from public.invoice_path(o -> 'negotiation' -> v_key) then
      select s into v_stay from jsonb_array_elements(coalesce(d -> 'stays', '[]'::jsonb)) s where s ->> 'id' = v_key;
      perform public.notify_users(v_agency, new.id, 'invoice_shared',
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
