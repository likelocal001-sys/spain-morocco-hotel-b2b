-- The final OK on a hotel's amount (the agency's finance member confirms it) sends the hotel's proforma to the
-- agency's finance team mailbox (agencies.finance_email, else its billing email). The app server sends it
-- (app/api/ledger/proforma-mail) from a staff Outlook mailbox; until mail is set up it waits ('pending').

alter table public.agencies add column if not exists finance_email text;

-- The finance team's mailbox: set by the agency's finance members (their own agency) or the manager.
create or replace function public.ledger_set_finance_email(p_agency text, p_email text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v text := nullif(lower(btrim(coalesce(p_email, ''))), '');
begin
  if not (public.is_manager() or (public.is_finance() and public.my_agency() = p_agency)) then
    raise exception 'finance members only';
  end if;
  if v is not null and (length(v) > 200 or v !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') then
    raise exception 'invalid email';
  end if;
  update public.agencies set finance_email = v where id = p_agency;
  if not found then raise exception 'not found'; end if;
end;
$$;
revoke execute on function public.ledger_set_finance_email(text, text) from public, anon;
grant execute on function public.ledger_set_finance_email(text, text) to authenticated;

-- The final OK queues the proforma email.
do $$
declare
  d text := pg_get_functiondef('public.ledger_decide_charge(bigint, boolean, text)'::regprocedure);
  a text := 'decided_by = auth.uid(), decided_by_name = public.ledger_my_name(), decided_at = now(), decide_note = v_note';
begin
  if position(a in d) = 0 then raise exception 'ledger_decide_charge was not patched'; end if;
  execute replace(d, a, a || ',
         email_status = case when p_ok then ''pending'' else null end, email_to = null, emailed_at = null');
end;
$$;

-- Send it again (it failed, or the address was wrong): the agency's finance members or operations.
create or replace function public.ledger_resend_proforma(p_id bigint)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_row public.hotel_ledger%rowtype;
begin
  select * into v_row from public.hotel_ledger where id = p_id for update;
  if not found or v_row.kind <> 'charge' or v_row.status <> 'confirmed' then raise exception 'not found'; end if;
  if not (public.is_admin() or (public.is_finance() and v_row.agency_id = public.my_agency())) then raise exception 'not allowed'; end if;
  update public.hotel_ledger set email_status = 'pending' where id = p_id;
end;
$$;
revoke execute on function public.ledger_resend_proforma(bigint) from public, anon;
grant execute on function public.ledger_resend_proforma(bigint) to authenticated;

-- For the mail route (service role only): confirmed amounts whose proforma waits, and the result.
create or replace function public.claim_proforma_mails(p_limit int default 20)
returns setof public.hotel_ledger
language sql
security definer
set search_path to ''
as $$
  update public.hotel_ledger set email_status = 'sending', emailed_at = now()
   where id in (select id from public.hotel_ledger
                 where kind = 'charge' and status = 'confirmed'
                   and (email_status = 'pending' or (email_status = 'sending' and emailed_at < now() - interval '10 minutes'))
                 order by id limit p_limit for update skip locked)
  returning *;
$$;
create or replace function public.finish_proforma_mail(p_id bigint, p_ok boolean, p_to text)
returns void
language sql
security definer
set search_path to ''
as $$
  update public.hotel_ledger
     set email_status = case when p_ok then 'sent' else 'failed' end, email_to = left(p_to, 500), emailed_at = now()
   where id = p_id and email_status = 'sending';
$$;
revoke all on function public.claim_proforma_mails(int) from public, anon, authenticated;
revoke all on function public.finish_proforma_mail(bigint, boolean, text) from public, anon, authenticated;
grant execute on function public.claim_proforma_mails(int) to service_role;
grant execute on function public.finish_proforma_mail(bigint, boolean, text) to service_role;
