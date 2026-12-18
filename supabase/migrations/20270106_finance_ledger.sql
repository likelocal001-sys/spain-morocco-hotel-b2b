-- Finance members of an agency (재경) and the per-hotel credit ledger.
--
-- * An admin marks some agency members as finance (profiles.finance). They receive the hotels' invoices and
--   see the ledger; the other members do not.
-- * hotel_ledger keeps every money movement between an agency and a hotel, one row each, never edited away:
--     charge   the amount the hotel billed for a stay (its final invoice). Operations only pass it on
--              (status pending); the agency's finance member confirms it or disputes it.
--     payment  a transfer the finance member made, with the bank receipt. `credit_used` is the part of the
--              stay paid with credit the hotel already holds (needs the hotel's agreement on file).
--     adjust   a correction or an opening balance by an admin (signed), with its evidence.
--   Credit with a hotel = what was paid beyond the confirmed charges of finished stays, minus credit used,
--   plus adjustments (public.ledger_credit). Mistakes are voided with a note, never deleted.

alter table public.profiles add column if not exists finance boolean not null default false;

create or replace function public.is_finance()
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $$ select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'client' and p.finance and p.agency_id is not null) $$;
revoke all on function public.is_finance() from public, anon;
grant execute on function public.is_finance() to authenticated;

-- Who gets an agency's money matters: its finance members, or every member while none is chosen.
create or replace function public.finance_recipients(p_agency text)
 returns uuid[]
 language sql
 stable security definer
 set search_path to ''
as $$
  select case when exists (select 1 from public.profiles p where p.agency_id = p_agency and p.role = 'client' and p.finance)
    then array(select p.id from public.profiles p where p.agency_id = p_agency and p.role = 'client' and p.finance)
    else public.agency_recipients(p_agency) end;
$$;
revoke all on function public.finance_recipients(text) from public, anon, authenticated;

-- The hotel's invoice now goes to the finance members.
do $$
declare
  v_def text := pg_get_functiondef('public.reservation_notify()'::regprocedure);
  v_new text := replace(v_def,
    'perform public.notify_users(v_agency, new.id, ''invoice_shared''',
    'perform public.notify_users(public.finance_recipients(new.agency_id), new.id, ''invoice_shared''');
begin
  if v_new = v_def and position('finance_recipients' in v_def) = 0 then
    raise exception 'reservation_notify: invoice notification not found';
  end if;
  execute v_new;
end $$;

create table if not exists public.hotel_ledger (
  id bigint generated always as identity primary key,
  agency_id text not null references public.agencies (id),
  hotel_id text not null,
  hotel_name text not null default '',
  reservation_id text,
  stay_id text,
  group_name text,
  check_in text,
  city text,
  kind text not null check (kind in ('charge', 'payment', 'adjust')),
  amount numeric(12, 2) not null check (amount <> 0 and abs(amount) <= 10000000),
  credit_used numeric(12, 2) not null default 0 check (credit_used >= 0),
  status text not null default 'confirmed' check (status in ('pending', 'confirmed', 'disputed', 'void')),
  files jsonb not null default '[]'::jsonb,
  agreement_files jsonb not null default '[]'::jsonb,
  note text,
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now(),
  decided_by uuid,
  decided_by_name text,
  decided_at timestamptz,
  decide_note text,
  email_status text check (email_status in ('pending', 'sending', 'sent', 'failed', 'manual')),
  email_to text,
  emailed_at timestamptz,
  constraint hotel_ledger_sign check (kind = 'adjust' or amount > 0),
  constraint hotel_ledger_stay check (kind = 'adjust' or (reservation_id is not null and stay_id is not null))
);
create index if not exists hotel_ledger_agency_hotel on public.hotel_ledger (agency_id, hotel_id);

alter table public.hotel_ledger enable row level security;
drop policy if exists hotel_ledger_select on public.hotel_ledger;
create policy hotel_ledger_select on public.hotel_ledger
  for select to authenticated
  using (public.is_admin() or (agency_id = public.my_agency() and public.is_finance()));
revoke all on public.hotel_ledger from anon, authenticated;
grant select on public.hotel_ledger to authenticated;

-- Credit the agency holds with the hotel (negative: nothing, the hotel is owed money on a finished stay).
create or replace function public.ledger_credit(p_agency text, p_hotel text)
 returns numeric
 language sql
 stable security definer
 set search_path to ''
as $$
  with ok as (select public.is_admin() or (p_agency = public.my_agency() and public.is_finance()) as allowed),
  s as (
    select l.reservation_id, l.stay_id,
           coalesce(sum(l.amount) filter (where l.kind = 'charge'), 0) as charged,
           coalesce(sum(l.amount) filter (where l.kind = 'payment'), 0) as paid,
           coalesce(sum(l.credit_used) filter (where l.kind = 'payment'), 0) as applied,
           bool_or(l.kind = 'charge') as settled
      from public.hotel_ledger l
     where l.agency_id = p_agency and l.hotel_id = p_hotel and l.status = 'confirmed' and l.kind in ('charge', 'payment')
       and (select allowed from ok)
     group by 1, 2
  )
  select coalesce((select sum(case when s.settled then greatest(s.paid + s.applied - s.charged, 0) else 0 end) - sum(s.applied) from s), 0)
       + coalesce((select sum(l.amount) from public.hotel_ledger l
                    where l.agency_id = p_agency and l.hotel_id = p_hotel and l.status = 'confirmed' and l.kind = 'adjust'
                      and (select allowed from ok)), 0);
$$;
revoke all on function public.ledger_credit(text, text) from public, anon;
grant execute on function public.ledger_credit(text, text) to authenticated;

-- Files must be a non-empty list of {name, path} uploaded to the bucket.
create or replace function public.ledger_files_ok(p jsonb)
 returns boolean
 language sql
 immutable
 set search_path to ''
as $$
  select jsonb_typeof(p) = 'array' and jsonb_array_length(p) between 1 and 10
     and not exists (select 1 from jsonb_array_elements(p) f
                      where jsonb_typeof(f) <> 'object' or coalesce(f ->> 'path', '') = '' or coalesce(f ->> 'name', '') = '');
$$;

-- The stay a charge or payment is for: the booking's agency, its hotel and what to show in the list.
create or replace function public.ledger_stay(p_reservation text, p_stay text)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $$
declare
  v_row public.reservations%rowtype;
  v_stay jsonb;
begin
  select * into v_row from public.reservations where id = p_reservation;
  if not found then raise exception 'reservation not found'; end if;
  select s into v_stay
    from jsonb_array_elements(case when jsonb_typeof(v_row.data -> 'stays') = 'array' then v_row.data -> 'stays' else '[]'::jsonb end) s
   where s ->> 'id' = p_stay;
  if v_stay is null or coalesce(v_stay ->> 'hotelId', '') = '' then raise exception 'no hotel on this stay'; end if;
  if not (v_row.status = 'confirmed' or coalesce(v_row.data -> 'negotiation' -> p_stay -> 'steps', '[]'::jsonb) ? 'optionHeld') then
    raise exception 'hotel not booked yet';
  end if;
  return jsonb_build_object(
    'agency', v_row.agency_id,
    'hotel', v_stay ->> 'hotelId',
    'hotelName', coalesce((select h.data ->> 'nameEs' from public.hotels h where h.id = v_stay ->> 'hotelId'), ''),
    'group', v_row.data ->> 'groupName',
    'checkIn', coalesce(v_stay ->> 'checkIn', v_row.data ->> 'checkIn'),
    'city', coalesce(v_stay ->> 'city', v_row.data ->> 'city'),
    'data', v_row.data);
end;
$$;
revoke all on function public.ledger_stay(text, text) from public, anon, authenticated;

create or replace function public.ledger_my_name()
 returns text
 language sql
 stable security definer
 set search_path to ''
as $$ select coalesce(nullif(p.full_name, ''), p.email) from public.profiles p where p.id = auth.uid() $$;
revoke all on function public.ledger_my_name() from public, anon, authenticated;

-- Operations pass on the hotel's final invoice for a stay: the agency's finance confirms it.
create or replace function public.ledger_add_charge(p_reservation text, p_stay text, p_amount numeric, p_files jsonb, p_note text default null)
 returns bigint
 language plpgsql
 security definer
 set search_path to ''
as $$
declare
  v jsonb;
  v_id bigint;
begin
  if not public.is_admin() then raise exception 'operations only'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'amount must be positive'; end if;
  if not public.ledger_files_ok(p_files) then raise exception 'the hotel invoice is required'; end if;
  v := public.ledger_stay(p_reservation, p_stay);
  insert into public.hotel_ledger (agency_id, hotel_id, hotel_name, reservation_id, stay_id, group_name, check_in, city,
                                   kind, amount, status, files, note, created_by_name)
  values (v ->> 'agency', v ->> 'hotel', v ->> 'hotelName', p_reservation, p_stay, v ->> 'group', v ->> 'checkIn', v ->> 'city',
          'charge', round(p_amount, 2), 'pending', p_files, nullif(btrim(coalesce(p_note, '')), ''), public.ledger_my_name())
  returning id into v_id;
  perform public.notify_users(public.finance_recipients(v ->> 'agency'), p_reservation, 'ledger_charge',
    jsonb_build_object('group', v ->> 'group', 'checkIn', v ->> 'checkIn', 'stay', p_stay, 'city', v ->> 'city',
                       'amount', round(p_amount, 2)));
  return v_id;
end;
$$;

-- The agency's finance member confirms the hotel's amount, or disputes it with a reason.
create or replace function public.ledger_decide_charge(p_id bigint, p_ok boolean, p_note text default null)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $$
declare
  v_row public.hotel_ledger%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_data jsonb;
begin
  select * into v_row from public.hotel_ledger where id = p_id for update;
  if not found or v_row.kind <> 'charge' then raise exception 'not found'; end if;
  if not public.is_finance() or v_row.agency_id is distinct from public.my_agency() then raise exception 'finance members only'; end if;
  if v_row.status not in ('pending', 'disputed') then raise exception 'already decided'; end if;
  if not p_ok and v_note is null then raise exception 'a reason is required'; end if;
  update public.hotel_ledger
     set status = case when p_ok then 'confirmed' else 'disputed' end,
         decided_by = auth.uid(), decided_by_name = public.ledger_my_name(), decided_at = now(), decide_note = v_note
   where id = p_id;
  select data into v_data from public.reservations where id = v_row.reservation_id;
  perform public.notify_users(public.ops_recipients(coalesce(v_data, '{}'::jsonb)), v_row.reservation_id,
    case when p_ok then 'ledger_confirmed' else 'ledger_disputed' end,
    jsonb_build_object('group', v_row.group_name, 'checkIn', v_row.check_in, 'stay', v_row.stay_id, 'city', v_row.city,
                       'amount', v_row.amount, 'note', v_note));
end;
$$;

-- The finance member records a transfer with its receipt; the hotel is emailed the receipt.
create or replace function public.ledger_add_payment(p_reservation text, p_stay text, p_amount numeric, p_credit_used numeric,
                                                     p_files jsonb, p_agreement_files jsonb default '[]'::jsonb, p_note text default null)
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
  if not public.ledger_files_ok(p_files) then raise exception 'the bank receipt is required'; end if;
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
                                   kind, amount, credit_used, status, files, agreement_files, note, created_by_name, email_status)
  values (v ->> 'agency', v ->> 'hotel', v ->> 'hotelName', p_reservation, p_stay, v ->> 'group', v ->> 'checkIn', v ->> 'city',
          'payment', round(p_amount, 2), v_used, 'confirmed', p_files,
          case when v_used > 0 then p_agreement_files else '[]'::jsonb end,
          nullif(btrim(coalesce(p_note, '')), ''), public.ledger_my_name(), 'pending')
  returning id into v_id;
  perform public.notify_users(public.ops_recipients(v -> 'data'), p_reservation, 'ledger_payment',
    jsonb_build_object('group', v ->> 'group', 'checkIn', v ->> 'checkIn', 'stay', p_stay, 'city', v ->> 'city',
                       'amount', round(p_amount, 2)));
  return v_id;
end;
$$;

-- An admin's correction or opening balance (+ adds credit, − removes it), with its evidence.
create or replace function public.ledger_add_adjust(p_agency text, p_hotel text, p_amount numeric, p_files jsonb, p_note text)
 returns bigint
 language plpgsql
 security definer
 set search_path to ''
as $$
declare
  v_id bigint;
begin
  if not public.is_manager() then raise exception 'admins only'; end if;
  if p_amount is null or p_amount = 0 then raise exception 'amount required'; end if;
  if nullif(btrim(coalesce(p_note, '')), '') is null then raise exception 'a reason is required'; end if;
  if not public.ledger_files_ok(p_files) then raise exception 'evidence is required'; end if;
  if not exists (select 1 from public.agencies a where a.id = p_agency) then raise exception 'agency not found'; end if;
  if not exists (select 1 from public.hotels h where h.id = p_hotel) then raise exception 'hotel not found'; end if;
  insert into public.hotel_ledger (agency_id, hotel_id, hotel_name, kind, amount, status, files, note, created_by_name)
  values (p_agency, p_hotel, coalesce((select h.data ->> 'nameEs' from public.hotels h where h.id = p_hotel), ''),
          'adjust', round(p_amount, 2), 'confirmed', p_files, btrim(p_note), public.ledger_my_name())
  returning id into v_id;
  return v_id;
end;
$$;

-- Cancels an entry made by mistake; it stays in the list, struck through, with the reason.
-- Operations: a charge not yet confirmed. Admins: any entry, as long as the credit stays covered.
create or replace function public.ledger_void(p_id bigint, p_note text)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $$
declare
  v_row public.hotel_ledger%rowtype;
begin
  if nullif(btrim(coalesce(p_note, '')), '') is null then raise exception 'a reason is required'; end if;
  select * into v_row from public.hotel_ledger where id = p_id for update;
  if not found or v_row.status = 'void' then raise exception 'not found'; end if;
  if not (public.is_manager() or (public.is_admin() and v_row.kind = 'charge' and v_row.status in ('pending', 'disputed'))) then
    raise exception 'not allowed';
  end if;
  perform pg_advisory_xact_lock(hashtext('ledger:' || v_row.agency_id || ':' || v_row.hotel_id));
  update public.hotel_ledger
     set status = 'void', decided_by = auth.uid(), decided_by_name = public.ledger_my_name(), decided_at = now(),
         decide_note = btrim(p_note)
   where id = p_id;
  if public.ledger_credit(v_row.agency_id, v_row.hotel_id) < 0 then
    raise exception 'credit already used: correct it with an adjustment instead';
  end if;
end;
$$;

-- Operations forwarded the receipt to the hotel themselves (no automatic email set up, or it failed).
create or replace function public.ledger_mark_emailed(p_id bigint)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $$
begin
  if not public.is_admin() then raise exception 'operations only'; end if;
  update public.hotel_ledger set email_status = 'manual', emailed_at = now()
   where id = p_id and kind = 'payment' and email_status in ('pending', 'failed');
end;
$$;

-- For the email route (service role): receipts waiting to be emailed, and the result.
create or replace function public.claim_ledger_emails(p_limit int default 20)
 returns setof public.hotel_ledger
 language sql
 security definer
 set search_path to ''
as $$
  update public.hotel_ledger set email_status = 'sending'
   where id in (select id from public.hotel_ledger
                 where kind = 'payment' and status = 'confirmed'
                   and (email_status = 'pending' or (email_status = 'sending' and created_at < now() - interval '10 minutes'))
                 order by id limit p_limit for update skip locked)
  returning *;
$$;
create or replace function public.finish_ledger_email(p_id bigint, p_ok boolean, p_to text)
 returns void
 language sql
 security definer
 set search_path to ''
as $$
  update public.hotel_ledger
     set email_status = case when p_ok then 'sent' else 'failed' end, email_to = p_to,
         emailed_at = case when p_ok then now() else emailed_at end
   where id = p_id and email_status = 'sending';
$$;
revoke all on function public.claim_ledger_emails(int) from public, anon, authenticated;
revoke all on function public.finish_ledger_email(bigint, boolean, text) from public, anon, authenticated;
grant execute on function public.claim_ledger_emails(int) to service_role;
grant execute on function public.finish_ledger_email(bigint, boolean, text) to service_role;

revoke all on function public.ledger_add_charge(text, text, numeric, jsonb, text) from public, anon;
revoke all on function public.ledger_decide_charge(bigint, boolean, text) from public, anon;
revoke all on function public.ledger_add_payment(text, text, numeric, numeric, jsonb, jsonb, text) from public, anon;
revoke all on function public.ledger_add_adjust(text, text, numeric, jsonb, text) from public, anon;
revoke all on function public.ledger_void(bigint, text) from public, anon;
revoke all on function public.ledger_mark_emailed(bigint) from public, anon;
grant execute on function public.ledger_add_charge(text, text, numeric, jsonb, text) to authenticated;
grant execute on function public.ledger_decide_charge(bigint, boolean, text) to authenticated;
grant execute on function public.ledger_add_payment(text, text, numeric, numeric, jsonb, jsonb, text) to authenticated;
grant execute on function public.ledger_add_adjust(text, text, numeric, jsonb, text) to authenticated;
grant execute on function public.ledger_void(bigint, text) to authenticated;
grant execute on function public.ledger_mark_emailed(bigint) to authenticated;

-- Files: finance members upload receipts to finance/, and read every file of their agency's ledger.
drop policy if exists "attachments_insert" on storage.objects;
create policy "attachments_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'attachments'
    and (public.attachments_is_operator()
         or (storage.foldername(name))[1] = any (array['rooming', 'order'])
         or ((storage.foldername(name))[1] = 'finance' and public.is_finance()))
  );

create or replace function public.attachments_agency_can_read(object_name text)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select exists (
    select 1
    from public.reservations r
    join public.profiles p on p.agency_id = r.agency_id
    where p.id = auth.uid()
      and (
        r.data -> 'roomingList' ->> 'path' = object_name
        or r.data -> 'voucherFile' ->> 'path' = object_name
        or r.data -> 'orderFile' ->> 'path' = object_name
        or exists (
          select 1 from jsonb_each(coalesce(r.data -> 'negotiation', '{}'::jsonb)) n
          where public.shared_proof_path(n.value) = object_name
             or public.invoice_path(n.value) = object_name
             or (public.quote_has_file(n.value -> 'quote', object_name)
                 and (r.status = 'confirmed' or coalesce(n.value -> 'steps', '[]'::jsonb) ? 'optionHeld'))
        )
      )
  )
  or (public.is_finance() and exists (
    select 1 from public.hotel_ledger l
     where l.agency_id = public.my_agency()
       and (l.files @> jsonb_build_array(jsonb_build_object('path', object_name))
            or l.agreement_files @> jsonb_build_array(jsonb_build_object('path', object_name)))
  ));
$function$;
