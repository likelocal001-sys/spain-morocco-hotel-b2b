-- A hotel invoice whose total was checked at step 5 becomes the hotel's amount in the agency's ledger: a pending
-- charge with the invoice attached, for the agency's finance member to check and confirm before paying.
-- Moroccan hotels stay out (their costs are the manager's alone). Once a stay has a charge (not voided), a new
-- invoice does not add another: operations void it and send the right amount.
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
    continue when exists (select 1 from public.hotel_ledger l
                           where l.reservation_id = v_row.id and l.stay_id = v_sid and l.kind = 'charge' and l.status <> 'void');
    select coalesce(jsonb_agg(f), '[]'::jsonb) into v_files
      from (select v_chk -> 'evidence' as f where jsonb_typeof(v_chk -> 'evidence') = 'object'
            union all
            select e from jsonb_array_elements(case when jsonb_typeof(v_chk -> 'extra') = 'array' then v_chk -> 'extra' else '[]'::jsonb end) e) x
     where coalesce(f ->> 'path', '') <> '' and coalesce(f ->> 'name', '') <> '';
    continue when not public.ledger_files_ok(v_files);
    begin
      v := public.ledger_stay(v_row.id, v_sid);
    exception when others then
      continue;
    end;
    insert into public.hotel_ledger (agency_id, hotel_id, hotel_name, reservation_id, stay_id, group_name, check_in, city,
                                     kind, amount, status, files, note, created_by_name)
    values (v ->> 'agency', v ->> 'hotel', v ->> 'hotelName', v_row.id, v_sid, v ->> 'group', v ->> 'checkIn', v ->> 'city',
            'charge', v_total, 'pending', v_files, null, nullif(v_chk ->> 'byName', ''));
    perform public.notify_users(public.finance_recipients(v ->> 'agency'), v_row.id, 'ledger_charge',
      jsonb_build_object('group', v ->> 'group', 'checkIn', v ->> 'checkIn', 'stay', v_sid, 'city', v ->> 'city', 'amount', v_total));
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke execute on function public.ledger_invoice_charges(text) from public, anon, authenticated;

create or replace function public.reservation_invoice_to_ledger()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  perform public.ledger_invoice_charges(new.id);
  return null;
end;
$$;
revoke execute on function public.reservation_invoice_to_ledger() from public, anon, authenticated;

drop trigger if exists reservations_invoice_to_ledger on public.reservations;
create trigger reservations_invoice_to_ledger
  after update on public.reservations
  for each row
  when (new.data -> 'negotiation' is distinct from old.data -> 'negotiation')
  execute function public.reservation_invoice_to_ledger();

-- Invoices already checked before this rule.
select public.ledger_invoice_charges(r.id)
  from public.reservations r
 where r.status <> 'cancelled'
   and exists (select 1 from jsonb_each(coalesce(r.data -> 'negotiation', '{}'::jsonb)) e
                where jsonb_typeof(e.value -> 'checks' -> 'invoiceReceived' -> 'invoice' -> 'total') = 'number');
