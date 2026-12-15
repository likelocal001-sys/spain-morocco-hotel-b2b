-- Agencies registered in Spain give their CIF (or NIF/NIE) instead of a Korean business registration number.
-- Same rules as esTaxIdValid / normalizeTaxId / taxIdValid in lib/agency-billing.ts.

create or replace function public.es_tax_id_valid(raw text)
 returns boolean
 language plpgsql
 immutable
 set search_path to ''
as $function$
declare
  v text := regexp_replace(upper(coalesce(raw, '')), '[^0-9A-Z]', '', 'g');
  letters text := 'TRWAGMYFPDXBNJZSQVHLCKE';
  s int := 0;
  n int;
  c int;
begin
  if v ~ '^[0-9]{8}[A-Z]$' then
    return substr(letters, (substr(v, 1, 8)::bigint % 23 + 1)::int, 1) = substr(v, 9, 1);
  end if;
  if v ~ '^[XYZ][0-9]{7}[A-Z]$' then
    return substr(letters, (((strpos('XYZ', substr(v, 1, 1)) - 1)::text || substr(v, 2, 7))::bigint % 23 + 1)::int, 1) = substr(v, 9, 1);
  end if;
  if v !~ '^[ABCDEFGHJNPQRSUVW][0-9]{7}[0-9A-J]$' then return false; end if;
  for i in 0..6 loop
    n := substr(v, i + 2, 1)::int;
    s := s + case when i % 2 = 0 then (n * 2) / 10 + (n * 2) % 10 else n end;
  end loop;
  c := (10 - s % 10) % 10;
  return substr(v, 9, 1) = c::text or substr(v, 9, 1) = substr('JABCDEFGHI', c + 1, 1);
end;
$function$;

create or replace function public.normalize_tax_id(raw text)
 returns text
 language sql
 immutable
 set search_path to ''
as $$
  select case when coalesce(raw, '') ~ '[A-Za-z]'
    then regexp_replace(upper(raw), '[^0-9A-Z]', '', 'g')
    else regexp_replace(coalesce(raw, ''), '[^0-9]', '', 'g') end;
$$;

create or replace function public.agency_billing_problems(b jsonb)
 returns text[]
 language sql
 immutable
 set search_path to ''
as $$
  select array_remove(array[
    case when btrim(coalesce(b ->> 'legalName', '')) = '' then 'legalName'
         when b ->> 'legalName' ~ '[가-힣ㄱ-ㅎㅏ-ㅣ]' then 'legalNameLatin' end,
    case when not (case when coalesce(b ->> 'taxId', '') ~ '[A-Za-z]' then public.es_tax_id_valid(b ->> 'taxId')
                        else public.kr_business_no_valid(b ->> 'taxId') end) then 'taxId' end,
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
    'taxId', public.normalize_tax_id(p ->> 'taxId'),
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
