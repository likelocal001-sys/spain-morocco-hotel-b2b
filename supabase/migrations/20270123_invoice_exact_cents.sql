-- The hotel invoice must equal the system's amount to the cent (no €1 tolerance any more). The system works the
-- bill in whole cents and accepts VAT rounded on the whole or line by line; `expected` is the one it matched.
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
    elsif v_expected is null or round(v_total, 2) <> round(v_expected, 2) then
      raise exception 'invoice_mismatch_admin' using errcode = 'P0001', detail = v_stay;
    end if;
  end loop;
  return new;
end;
$$;
revoke execute on function public.require_invoice_total() from public, anon, authenticated;
