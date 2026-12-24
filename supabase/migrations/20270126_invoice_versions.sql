-- Hotels send several invoices for one stay (a deposit proforma, then final ones that change): operations keep
-- uploading them, the earlier ones kept in negotiation.<stay>.invoiceHistory, shown as invoice 1, 2, 3…
--  * the agency (its finance) may open every one of them, not only the current one, nor any file but its own
--    stays' (Moroccan stays stay out as before);
--  * the hotel's amount for finance follows the newest checked total while it is still waiting for their check:
--    the waiting charge made from an invoice is updated (and finance told again). A confirmed one is not touched.

create or replace function public.invoice_has_file(neg jsonb, object_name text)
returns boolean
language sql
immutable
set search_path to ''
as $$
  select exists (
    select 1
      from (select neg -> 'checks' -> 'invoiceReceived' as rec where coalesce(neg -> 'steps' ? 'invoiceReceived', false)
            union all
            select h from jsonb_array_elements(case when jsonb_typeof(neg -> 'invoiceHistory') = 'array' then neg -> 'invoiceHistory' else '[]'::jsonb end) h) v
     where v.rec -> 'evidence' ->> 'path' = object_name
        or (jsonb_typeof(v.rec -> 'extra') = 'array' and v.rec -> 'extra' @> jsonb_build_array(jsonb_build_object('path', object_name)))
  );
$$;

do $$
declare
  d text := pg_get_functiondef('public.attachments_agency_can_read(text)'::regprocedure);
  a text := 'public.invoice_path(n.value) = object_name';
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then
    raise exception 'attachments_agency_can_read was not patched';
  end if;
  execute replace(d, a, 'public.invoice_has_file(n.value, object_name)');
end;
$$;

create or replace function public.ledger_invoice_charges(p_reservation text)
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_row public.reservations%rowtype;
  v_stay jsonb;
  v_sid text;
  v_chk jsonb;
  v_total numeric;
  v_files jsonb;
  v jsonb;
  v_old public.hotel_ledger%rowtype;
  v_n integer := 0;
begin
  select * into v_row from public.reservations where id = p_reservation;
  if not found or v_row.status = 'cancelled' then return 0; end if;
  for v_stay in
    select s from jsonb_array_elements(case when jsonb_typeof(v_row.data -> 'stays') = 'array' then v_row.data -> 'stays' else '[]'::jsonb end) s
  loop
    v_sid := v_stay ->> 'id';
    continue when coalesce(v_stay ->> 'hotelId', '') = '' or public.is_morocco_city(v_stay ->> 'city');
    continue when not coalesce(v_row.data -> 'negotiation' -> v_sid -> 'steps', '[]'::jsonb) ? 'invoiceReceived';
    v_chk := v_row.data -> 'negotiation' -> v_sid -> 'checks' -> 'invoiceReceived';
    continue when jsonb_typeof(v_chk -> 'invoice' -> 'total') is distinct from 'number';
    v_total := round((v_chk -> 'invoice' ->> 'total')::numeric, 2);
    continue when v_total <= 0;
    select coalesce(jsonb_agg(f), '[]'::jsonb) into v_files
      from (select v_chk -> 'evidence' as f where jsonb_typeof(v_chk -> 'evidence') = 'object'
            union all
            select e from jsonb_array_elements(case when jsonb_typeof(v_chk -> 'extra') = 'array' then v_chk -> 'extra' else '[]'::jsonb end) e) x
     where coalesce(f ->> 'path', '') <> '' and coalesce(f ->> 'name', '') <> '';
    continue when not public.ledger_files_ok(v_files);
    select * into v_old from public.hotel_ledger l
     where l.reservation_id = v_row.id and l.stay_id = v_sid and l.kind = 'charge' and l.status <> 'void'
     order by l.created_at desc limit 1;
    if found then
      -- A newer invoice while finance has not confirmed the one made from the last: it takes its place.
      continue when not (v_old.status = 'pending' and v_old.created_by is null);
      continue when v_old.amount = v_total and v_old.files = v_files;
      update public.hotel_ledger
         set amount = v_total, files = v_files, created_at = now(), created_by_name = nullif(v_chk ->> 'byName', '')
       where id = v_old.id;
      perform public.notify_users(public.finance_recipients(v_old.agency_id), v_row.id, 'ledger_charge',
        jsonb_build_object('group', v_old.group_name, 'checkIn', v_old.check_in, 'stay', v_sid, 'city', v_old.city, 'amount', v_total));
      v_n := v_n + 1;
      continue;
    end if;
    begin
      v := public.ledger_stay(v_row.id, v_sid);
    exception when others then
      continue;
    end;
    insert into public.hotel_ledger (agency_id, hotel_id, hotel_name, reservation_id, stay_id, group_name, check_in, city,
                                     kind, amount, status, files, note, created_by, created_by_name)
    -- created_by left empty: the mark of a charge made from the invoice (a later invoice may take its place).
    values (v ->> 'agency', v ->> 'hotel', v ->> 'hotelName', v_row.id, v_sid, v ->> 'group', v ->> 'checkIn', v ->> 'city',
            'charge', v_total, 'pending', v_files, null, null, nullif(v_chk ->> 'byName', ''));
    perform public.notify_users(public.finance_recipients(v ->> 'agency'), v_row.id, 'ledger_charge',
      jsonb_build_object('group', v ->> 'group', 'checkIn', v ->> 'checkIn', 'stay', v_sid, 'city', v ->> 'city', 'amount', v_total));
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function public.ledger_invoice_charges(text) from public, anon, authenticated;
