-- Step 4 (block secured) no longer needs the hotel's own price sheet when this booking carries the terms of the
-- hotel's email: a rate, VAT in or out, the FOC rule (or none) and the city tax. Hotels change prices per group,
-- so the booking's own terms are what the bill and the invoice check use. Without them, the hotel's sheet is
-- still required as before.
CREATE OR REPLACE FUNCTION public.require_hotel_price_terms()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO ''
AS $function$
declare
  v_stay jsonb; v_sid text; h jsonb; n jsonb; v_booking boolean;
begin
  for v_stay in
    select s from jsonb_array_elements(case when jsonb_typeof(new.data -> 'stays') = 'array' then new.data -> 'stays' else '[]'::jsonb end) s
  loop
    v_sid := v_stay ->> 'id';
    if coalesce(new.data -> 'negotiation' -> v_sid -> 'steps', '[]'::jsonb) ? 'optionHeld'
       and not coalesce(old.data -> 'negotiation' -> v_sid -> 'steps', '[]'::jsonb) ? 'optionHeld' then
      n := new.data -> 'negotiation' -> v_sid;
      v_booking := (
          coalesce((n ->> 'rate')::numeric, 0) > 0
          or exists (select 1 from jsonb_each_text(case when jsonb_typeof(n -> 'rates') = 'object' then n -> 'rates' else '{}'::jsonb end) r
                     where r.value ~ '^[0-9.]+$' and r.value::numeric > 0))
        and jsonb_typeof(n -> 'vatIncluded') = 'boolean'
        and (jsonb_typeof(n -> 'foc') = 'object' or coalesce((n ->> 'focNone')::boolean, false))
        and jsonb_typeof(n -> 'cityTax') = 'object';
      if not v_booking then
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
    end if;
  end loop;
  return new;
end;
$function$;
