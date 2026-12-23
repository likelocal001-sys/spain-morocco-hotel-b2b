-- Step 5 (the hotel's invoice) is ticked with the invoice's total, checked against what the system expected
-- (rates, free rooms, VAT): negotiation.<stay>.checks.invoiceReceived.invoice = {total, expected?, mismatch?}.
-- A total that differs from the expected one by more than €1 needs the manager's (is_manager) acceptance with a reason.
-- Only a check record that is new or changed is held to this; invoices ticked before keep theirs.
create or replace function public.require_invoice_total()
returns trigger
language plpgsql
set search_path to ''
as $$
declare
  v_stay text;
  v_neg jsonb;
  v_inv jsonb;
  v_total numeric;
  v_expected numeric;
begin
  for v_stay, v_neg in select key, value from jsonb_each(coalesce(new.data -> 'negotiation', '{}'::jsonb)) loop
    if not coalesce(v_neg -> 'steps', '[]'::jsonb) ? 'invoiceReceived' then continue; end if;
    if (v_neg -> 'checks' -> 'invoiceReceived') is not distinct from (old.data -> 'negotiation' -> v_stay -> 'checks' -> 'invoiceReceived')
       and coalesce(old.data -> 'negotiation' -> v_stay -> 'steps', '[]'::jsonb) ? 'invoiceReceived' then
      continue;
    end if;
    v_inv := v_neg -> 'checks' -> 'invoiceReceived' -> 'invoice';
    if jsonb_typeof(v_inv -> 'total') is distinct from 'number' or (v_inv ->> 'total')::numeric <= 0 then
      raise exception 'invoice_total_required' using errcode = 'P0001', detail = v_stay;
    end if;
    v_total := (v_inv ->> 'total')::numeric;
    v_expected := case when jsonb_typeof(v_inv -> 'expected') = 'number' then (v_inv ->> 'expected')::numeric end;
    if v_inv ? 'mismatch' then
      if not public.is_manager()
         or (v_inv -> 'mismatch' ->> 'byId') is distinct from (select auth.uid())::text
         or length(btrim(coalesce(v_inv -> 'mismatch' ->> 'reason', ''))) < 3 then
        raise exception 'invoice_mismatch_admin' using errcode = 'P0001', detail = v_stay;
      end if;
    elsif v_expected is null or abs(v_total - v_expected) > 1 then
      raise exception 'invoice_mismatch_admin' using errcode = 'P0001', detail = v_stay;
    end if;
  end loop;
  return new;
end;
$$;
revoke execute on function public.require_invoice_total() from public, anon, authenticated;

drop trigger if exists reservations_invoice_total on public.reservations;
create trigger reservations_invoice_total
  before update on public.reservations
  for each row
  when (new.data -> 'negotiation' is distinct from old.data -> 'negotiation')
  execute function public.require_invoice_total();

-- A hotel block (step 4) is secured only with a hotel whose price terms are entered: its rates, breakfast basis,
-- VAT included or not, FOC rule (or "none") and city tax. Without them the system cannot tell what it will invoice.
create or replace function public.require_hotel_price_terms()
returns trigger
language plpgsql
set search_path to ''
as $$
declare
  v_stay jsonb;
  v_sid text;
  h jsonb;
begin
  for v_stay in
    select s from jsonb_array_elements(case when jsonb_typeof(new.data -> 'stays') = 'array' then new.data -> 'stays' else '[]'::jsonb end) s
  loop
    v_sid := v_stay ->> 'id';
    if coalesce(new.data -> 'negotiation' -> v_sid -> 'steps', '[]'::jsonb) ? 'optionHeld'
       and not coalesce(old.data -> 'negotiation' -> v_sid -> 'steps', '[]'::jsonb) ? 'optionHeld' then
      select data into h from public.hotels where id = v_stay ->> 'hotelId';
      if h is null
         or coalesce((h -> 'rates' ->> 'twin')::numeric, 0) <= 0
         or jsonb_typeof(h -> 'ratesIncludeBreakfast') is distinct from 'boolean'
         or jsonb_typeof(h -> 'ratesIncludeVat') is distinct from 'boolean'
         or not (jsonb_typeof(h -> 'foc') = 'object' or coalesce((h ->> 'focNone')::boolean, false))
         or jsonb_typeof(h -> 'cityTax') is distinct from 'object' then
        raise exception 'hotel_price_terms_required' using errcode = 'P0001', detail = v_sid;
      end if;
    end if;
  end loop;
  return new;
end;
$$;
revoke execute on function public.require_hotel_price_terms() from public, anon, authenticated;

drop trigger if exists reservations_hotel_price_terms on public.reservations;
create trigger reservations_hotel_price_terms
  before update on public.reservations
  for each row
  when (new.data -> 'negotiation' is distinct from old.data -> 'negotiation')
  execute function public.require_hotel_price_terms();
