-- The agency sends bank receipts to hotels from its own mailbox, as before. The system only records that a
-- transfer was made and on which day: no receipt upload, no email to the hotel.

alter table public.hotel_ledger add column if not exists paid_on date;

-- Receipts recorded before this change keep their files and their email state, as history.

drop function if exists public.ledger_add_payment(text, text, numeric, numeric, jsonb, jsonb, text);

create or replace function public.ledger_add_payment(p_reservation text, p_stay text, p_amount numeric, p_credit_used numeric,
                                                     p_paid_on date, p_agreement_files jsonb default '[]'::jsonb, p_note text default null)
 returns bigint
 language plpgsql
 security definer
 set search_path to ''
as $$
declare
  v jsonb;
  v_id bigint;
  v_used numeric := round(coalesce(p_credit_used, 0), 2);
begin
  if not public.is_finance() then raise exception 'finance members only'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'amount must be positive'; end if;
  if v_used < 0 then raise exception 'credit used cannot be negative'; end if;
  -- A day off either side of the server's date: the member's own time zone decides "today".
  if p_paid_on is null or p_paid_on > current_date + 1 or p_paid_on < current_date - 400 then
    raise exception 'transfer date out of range';
  end if;
  v := public.ledger_stay(p_reservation, p_stay);
  if v ->> 'agency' is distinct from public.my_agency() then raise exception 'not allowed'; end if;
  -- One payment at a time per agency and hotel, so two people cannot spend the same credit.
  perform pg_advisory_xact_lock(hashtext('ledger:' || (v ->> 'agency') || ':' || (v ->> 'hotel')));
  if v_used > 0 then
    if not public.ledger_files_ok(p_agreement_files) then raise exception 'the hotel''s agreement to use the credit is required'; end if;
    if v_used > public.ledger_credit(v ->> 'agency', v ->> 'hotel') then raise exception 'not enough credit'; end if;
    -- On a stay already billed, credit only covers what is still owed.
    if v_used > (select greatest(coalesce(sum(l.amount) filter (where l.kind = 'charge'), 0)
                                 - coalesce(sum(l.amount + l.credit_used) filter (where l.kind = 'payment'), 0), 0)
                   from public.hotel_ledger l
                  where l.reservation_id = p_reservation and l.stay_id = p_stay and l.status = 'confirmed'
                 having bool_or(l.kind = 'charge')) then
      raise exception 'more credit than this stay still owes';
    end if;
  end if;
  insert into public.hotel_ledger (agency_id, hotel_id, hotel_name, reservation_id, stay_id, group_name, check_in, city,
                                   kind, amount, credit_used, status, files, agreement_files, note, created_by_name, email_status, paid_on)
  values (v ->> 'agency', v ->> 'hotel', v ->> 'hotelName', p_reservation, p_stay, v ->> 'group', v ->> 'checkIn', v ->> 'city',
          'payment', round(p_amount, 2), v_used, 'confirmed', '[]'::jsonb,
          case when v_used > 0 then p_agreement_files else '[]'::jsonb end,
          nullif(btrim(coalesce(p_note, '')), ''), public.ledger_my_name(), null, p_paid_on)
  returning id into v_id;
  perform public.notify_users(public.ops_recipients(v -> 'data'), p_reservation, 'ledger_payment',
    jsonb_build_object('group', v ->> 'group', 'checkIn', v ->> 'checkIn', 'stay', p_stay, 'city', v ->> 'city',
                       'amount', round(p_amount, 2), 'paidOn', p_paid_on));
  return v_id;
end;
$$;
revoke all on function public.ledger_add_payment(text, text, numeric, numeric, date, jsonb, text) from public, anon;
grant execute on function public.ledger_add_payment(text, text, numeric, numeric, date, jsonb, text) to authenticated;

-- No receipt is emailed to a hotel any more.
drop function if exists public.claim_ledger_emails(int);
drop function if exists public.finish_ledger_email(bigint, boolean, text);
drop function if exists public.ledger_mark_emailed(bigint);
