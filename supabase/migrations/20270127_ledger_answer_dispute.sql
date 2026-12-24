-- Finance raised a problem with a hotel's amount: operations answer it. The charge goes back to finance to
-- check (pending) with operations' answer, and finance is told; finance's question stays on the line.
-- Any operations member may answer (the stay's owner is usually not the manager).
create or replace function public.ledger_answer_dispute(p_id bigint, p_note text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_row public.hotel_ledger%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then raise exception 'operations only'; end if;
  if v_note is null then raise exception 'an answer is required'; end if;
  select * into v_row from public.hotel_ledger where id = p_id for update;
  if not found or v_row.kind <> 'charge' then raise exception 'not found'; end if;
  if v_row.status <> 'disputed' then raise exception 'not disputed'; end if;
  update public.hotel_ledger
     set status = 'pending', note = left(v_note, 2000)
   where id = p_id;
  perform public.notify_users(public.finance_recipients(v_row.agency_id), v_row.reservation_id, 'ledger_charge',
    jsonb_build_object('group', v_row.group_name, 'checkIn', v_row.check_in, 'stay', v_row.stay_id, 'city', v_row.city,
                       'amount', v_row.amount, 'note', left(v_note, 2000)));
end;
$$;
revoke execute on function public.ledger_answer_dispute(bigint, text) from public, anon;
grant execute on function public.ledger_answer_dispute(bigint, text) to authenticated;

-- A new invoice also takes the place of an invoice-made charge finance disputed: it goes back to them to check.
do $$
declare
  d text := pg_get_functiondef('public.ledger_invoice_charges(text)'::regprocedure);
  a text := 'continue when not (v_old.status = ''pending'' and v_old.created_by is null);';
  b text := 'set amount = v_total, files = v_files, created_at = now(), created_by_name = nullif(v_chk ->> ''byName'', '''')';
begin
  if position(a in d) = 0 or position(b in d) = 0 then raise exception 'ledger_invoice_charges was not patched'; end if;
  d := replace(d, a, 'continue when not (v_old.status in (''pending'', ''disputed'') and v_old.created_by is null);');
  d := replace(d, b, b || ', status = ''pending''');
  execute d;
end;
$$;
