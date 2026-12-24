-- Operations may leave a memo with each invoice (why the amount differs, what the hotel corrected): it goes with
-- the hotel's amount to finance (the charge's note), when the charge is made and when a newer invoice replaces it.
do $$
declare
  d text := pg_get_functiondef('public.ledger_invoice_charges(text)'::regprocedure);
  a text := 'set amount = v_total, files = v_files, created_at = now(), created_by_name = nullif(v_chk ->> ''byName'', ''''), status = ''pending''';
  b text := '''charge'', v_total, ''pending'', v_files, null, null,';
  m text := 'left(nullif(btrim(coalesce(v_chk -> ''invoice'' ->> ''note'', '''')), ''''), 1000)';
begin
  if position(a in d) = 0 or position(b in d) = 0 then raise exception 'ledger_invoice_charges was not patched'; end if;
  d := replace(d, a, a || ', note = ' || m);
  d := replace(d, b, '''charge'', v_total, ''pending'', v_files, ' || m || ', null,');
  execute d;
end;
$$;
