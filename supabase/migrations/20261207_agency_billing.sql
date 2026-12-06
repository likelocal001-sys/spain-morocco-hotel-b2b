-- Agency billing details (hotels invoice the agency, which pays them directly).
--
-- * The agency submits its details: legal name, business registration number, address, phone, billing email.
--   They wait in agencies.billing_pending until operations check them.
-- * Operations approve (they become agencies.billing, used in hotel emails) or send them back with a reason.
-- * Every step is kept in agencies.billing_log; who and when are stamped by the server.
-- * Both sides are notified (notifications table).
-- Idempotent: safe to run again in the Supabase SQL editor.

alter table public.agencies add column if not exists billing jsonb;
alter table public.agencies add column if not exists billing_pending jsonb;
alter table public.agencies add column if not exists billing_log jsonb not null default '[]'::jsonb;

-- Korean business registration number: 10 digits with a check digit.
create or replace function public.kr_business_no_valid(raw text)
 returns boolean
 language plpgsql
 immutable
 set search_path to ''
as $function$
declare
  d text := regexp_replace(coalesce(raw, ''), '[^0-9]', '', 'g');
  w int[] := array[1, 3, 7, 1, 3, 7, 1, 3, 5];
  s int := 0;
begin
  if length(d) <> 10 then return false; end if;
  for i in 1..9 loop
    s := s + substr(d, i, 1)::int * w[i];
  end loop;
  s := s + (substr(d, 9, 1)::int * 5) / 10;
  return (10 - s % 10) % 10 = substr(d, 10, 1)::int;
end;
$function$;

-- Same rules as billingProblems() in lib/agency-billing.ts.
create or replace function public.agency_billing_problems(b jsonb)
 returns text[]
 language sql
 immutable
 set search_path to ''
as $$
  select array_remove(array[
    case when btrim(coalesce(b ->> 'legalName', '')) = '' then 'legalName'
         when b ->> 'legalName' ~ '[가-힣ㄱ-ㅎㅏ-ㅣ]' then 'legalNameLatin' end,
    case when not public.kr_business_no_valid(b ->> 'taxId') then 'taxId' end,
    case when btrim(coalesce(b ->> 'address', '')) = '' then 'address'
         when b ->> 'address' ~ '[가-힣ㄱ-ㅎㅏ-ㅣ]' then 'addressLatin' end,
    case when length(regexp_replace(coalesce(b ->> 'phone', ''), '[^0-9]', '', 'g')) < 8 then 'phone' end,
    case when coalesce(b ->> 'billingEmail', '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then 'billingEmail' end
  ], null);
$$;

create or replace function public.submit_agency_billing(p jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_agency text := public.my_agency();
  v_name text;
  v_data jsonb;
  v_entry jsonb;
  v_problems text[];
begin
  if v_agency is null or public.is_admin() then raise exception 'not allowed'; end if;
  v_data := jsonb_build_object(
    'legalName', btrim(coalesce(p ->> 'legalName', '')),
    'taxId', regexp_replace(coalesce(p ->> 'taxId', ''), '[^0-9]', '', 'g'),
    'address', btrim(coalesce(p ->> 'address', '')),
    'phone', btrim(coalesce(p ->> 'phone', '')),
    'billingEmail', lower(btrim(coalesce(p ->> 'billingEmail', ''))));
  v_problems := public.agency_billing_problems(v_data);
  if cardinality(v_problems) > 0 then
    raise exception 'billing_invalid:%', array_to_string(v_problems, '|') using errcode = 'P0001';
  end if;
  select coalesce(nullif(pr.full_name, ''), pr.email) into v_name from public.profiles pr where pr.id = auth.uid();
  v_entry := jsonb_build_object('action', 'submitted', 'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'byId', auth.uid(), 'byName', v_name);
  update public.agencies
     set billing_pending = v_data || v_entry - 'action',
         billing_log = billing_log || jsonb_build_array(v_entry || jsonb_build_object('data', v_data))
   where id = v_agency;
  perform public.notify_users(array(select pr.id from public.profiles pr where pr.role in ('admin', 'staff')), null,
    'agency_billing_submitted', jsonb_build_object('group', (select a.name_ko from public.agencies a where a.id = v_agency)));
  return (select to_jsonb(a) - 'created_at' from public.agencies a where a.id = v_agency);
end;
$function$;

create or replace function public.review_agency_billing(p_agency text, p_approve boolean, p_note text default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_row public.agencies%rowtype;
  v_name text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_entry jsonb;
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  if not p_approve and v_note is null then raise exception 'a reason is required to send the details back'; end if;
  select * into v_row from public.agencies where id = p_agency for update;
  if not found or v_row.billing_pending is null or v_row.billing_pending ? 'rejected' then raise exception 'nothing to review'; end if;
  select coalesce(nullif(pr.full_name, ''), pr.email) into v_name from public.profiles pr where pr.id = auth.uid();
  v_entry := jsonb_strip_nulls(jsonb_build_object('action', case when p_approve then 'approved' else 'rejected' end,
    'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'byId', auth.uid(), 'byName', v_name, 'note', v_note));
  update public.agencies
     set billing = case when p_approve
           then (billing_pending - 'at' - 'byId' - 'byName') || jsonb_build_object(
                  'submittedAt', billing_pending -> 'at', 'submittedBy', billing_pending -> 'byName',
                  'verifiedAt', v_entry -> 'at', 'verifiedBy', v_name)
           else billing end,
         billing_pending = case when p_approve then null
           else billing_pending || jsonb_build_object('rejected', v_entry) end,
         billing_log = billing_log || jsonb_build_array(v_entry)
   where id = p_agency;
  perform public.notify_users(public.agency_recipients(p_agency), null,
    case when p_approve then 'agency_billing_approved' else 'agency_billing_rejected' end,
    jsonb_build_object('note', v_note));
  return (select to_jsonb(a) - 'created_at' from public.agencies a where a.id = p_agency);
end;
$function$;

revoke all on function public.submit_agency_billing(jsonb) from public, anon;
revoke all on function public.review_agency_billing(text, boolean, text) from public, anon;
grant execute on function public.submit_agency_billing(jsonb) to authenticated;
grant execute on function public.review_agency_billing(text, boolean, text) to authenticated;
