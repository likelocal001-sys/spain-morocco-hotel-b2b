-- The agency's own person in charge of a group (고객사 담당: JENY, JONG, ...), apart from the staff assignee.
-- Written only by set_agency_contact(), by a member of that agency or by operations, so a stale full-row
-- save cannot wipe it. Agency members read their colleagues' names through agency_people().

create or replace function public.guard_agency_contact()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $$
begin
  if coalesce(current_setting('app.agency_contact', true), '') <> 'on' then
    new.data := (new.data - 'agencyContact' - 'agencyContactHistory')
      || jsonb_strip_nulls(jsonb_build_object('agencyContact', old.data -> 'agencyContact',
                                              'agencyContactHistory', old.data -> 'agencyContactHistory'));
  end if;
  return new;
end;
$$;

drop trigger if exists reservations_agency_contact_guard on public.reservations;
create trigger reservations_agency_contact_guard
  before update on public.reservations
  for each row execute function public.guard_agency_contact();

-- Names of an agency's members (no emails): for the agency itself and for operations.
create or replace function public.agency_people(p_agency text)
 returns table (id uuid, name text)
 language plpgsql
 stable
 security definer
 set search_path to ''
as $$
begin
  if not (public.is_admin() or p_agency = public.my_agency()) then raise exception 'not allowed'; end if;
  return query
    select p.id, coalesce(nullif(btrim(p.full_name), ''), split_part(p.email, '@', 1))
      from public.profiles p
     where p.agency_id = p_agency and p.role = 'client'
     order by 2;
end;
$$;

create or replace function public.set_agency_contact(p_reservation text, p_member uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $$
declare
  v_row public.reservations%rowtype;
  v_to jsonb; v_by text; v_hist jsonb;
  v_at text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select * into v_row from public.reservations where id = p_reservation for update;
  if not found or not (public.is_admin() or v_row.agency_id = public.my_agency()) then
    raise exception 'not allowed';
  end if;
  if p_member is not null then
    select jsonb_build_object('id', p.id, 'name', coalesce(nullif(btrim(p.full_name), ''), split_part(p.email, '@', 1)))
      into v_to
      from public.profiles p
     where p.id = p_member and p.agency_id = v_row.agency_id and p.role = 'client';
    if v_to is null then raise exception 'agency_contact_not_member'; end if;
  end if;
  if (v_row.data -> 'agencyContact' ->> 'id') is not distinct from (v_to ->> 'id') then
    return v_row.data;
  end if;
  select coalesce(nullif(btrim(full_name), ''), split_part(email, '@', 1)) into v_by from public.profiles where id = auth.uid();
  v_hist := coalesce(case when jsonb_typeof(v_row.data -> 'agencyContactHistory') = 'array' then v_row.data -> 'agencyContactHistory' end, '[]'::jsonb)
    || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('at', v_at, 'from', v_row.data -> 'agencyContact' ->> 'name',
                                                              'to', v_to ->> 'name', 'byName', v_by)));
  if jsonb_array_length(v_hist) > 50 then
    v_hist := (select jsonb_agg(e order by i) from jsonb_array_elements(v_hist) with ordinality t(e, i) where i > jsonb_array_length(v_hist) - 50);
  end if;
  perform set_config('app.agency_contact', 'on', true);
  update public.reservations
     set data = (data - 'agencyContact')
       || jsonb_build_object('agencyContactHistory', v_hist)
       || case when v_to is null then '{}'::jsonb
               else jsonb_build_object('agencyContact', v_to || jsonb_strip_nulls(jsonb_build_object('at', v_at, 'byName', v_by))) end
   where id = p_reservation
   returning data into v_row.data;
  perform set_config('app.agency_contact', 'off', true);
  return v_row.data;
end;
$$;

revoke all on function public.agency_people(text) from public, anon;
revoke all on function public.set_agency_contact(text, uuid) from public, anon;
grant execute on function public.agency_people(text) to authenticated;
grant execute on function public.set_agency_contact(text, uuid) to authenticated;
