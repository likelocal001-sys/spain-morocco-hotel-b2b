-- Special-condition verification (data.conditionChecks) is operations-only.
-- Agencies must not be able to create or change it through create_reservation or a direct update.

create or replace function public.create_reservation(payload jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_agency text := public.my_agency();
  v_id text;
  v_data jsonb;
begin
  if v_agency is null then raise exception 'no agency assigned'; end if;
  v_id := 'SPM-' || to_char(now(), 'YYMM') || '-' || lpad(nextval('public.reservation_seq')::text, 3, '0');
  v_data := (payload - 'negotiation' - 'groupChecks' - 'finalAmount' - 'voucherFile' - 'revisions' - 'conditionChecks')
    || jsonb_build_object('id', v_id, 'agencyId', v_agency, 'status', 'pending', 'paid', false,
                          'createdAt', to_char(now(), 'YYYY-MM-DD'));
  insert into public.reservations (id, agency_id, status, data) values (v_id, v_agency, 'pending', v_data);
  return v_data;
end;
$function$;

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
begin
  new.updated_at := now();
  if public.is_admin() then
    new.status := coalesce(new.data ->> 'status', new.status);
    return new;
  end if;
  if new.agency_id <> old.agency_id or new.id <> old.id then
    raise exception 'not allowed';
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
