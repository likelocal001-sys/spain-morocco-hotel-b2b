-- Concurrent-edit protection.
-- Every reservation and hotel row carries a version number that goes up by one on each update. The app
-- saves with "only if the version is still the one I loaded"; when someone else saved first, nothing is
-- written and the app reloads the latest data instead of silently overwriting the other person's work.
-- Idempotent: safe to run again in the Supabase SQL editor.

alter table public.reservations add column if not exists version integer not null default 0;
alter table public.hotels add column if not exists version integer not null default 0;

create or replace function public.bump_row_version()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
begin
  new.version := old.version + 1;
  -- The app keeps the version next to the record; it never belongs inside the stored data.
  new.data := new.data - 'rowVersion';
  return new;
end;
$function$;

drop trigger if exists reservations_version on public.reservations;
create trigger reservations_version before update on public.reservations
  for each row execute function public.bump_row_version();

drop trigger if exists hotels_version on public.hotels;
create trigger hotels_version before update on public.hotels
  for each row execute function public.bump_row_version();

-- ack_hotel_proof also returns the new version, so the agency screen stays in step.
create or replace function public.ack_hotel_proof(p_reservation text, p_stay text, p_status text, p_note text default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_row public.reservations%rowtype;
  v_path text;
  v_name text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_ack jsonb;
begin
  if p_status not in ('ok', 'issue') then raise exception 'invalid status'; end if;
  if p_status = 'issue' and v_note is null then raise exception 'a note is required when reporting an issue'; end if;

  select * into v_row from public.reservations where id = p_reservation for update;
  if not found or v_row.agency_id is distinct from public.my_agency() then raise exception 'not allowed'; end if;
  if v_row.status = 'cancelled' then raise exception 'reservation is cancelled'; end if;

  v_path := public.shared_proof_path(v_row.data -> 'negotiation' -> p_stay);
  if v_path is null then raise exception 'nothing shared for this stay'; end if;

  select coalesce(nullif(p.full_name, ''), p.email) into v_name from public.profiles p where p.id = auth.uid();
  v_ack := jsonb_strip_nulls(jsonb_build_object(
    'status', p_status, 'note', left(v_note, 1000), 'path', v_path,
    'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'byId', auth.uid(), 'byName', v_name));

  perform set_config('app.proof_ack', 'on', true);
  update public.reservations
     set data = data
       || jsonb_build_object('proofAcks', coalesce(data -> 'proofAcks', '{}'::jsonb) || jsonb_build_object(p_stay, v_ack))
       || jsonb_build_object('proofAckLog', coalesce(data -> 'proofAckLog', '[]'::jsonb) || jsonb_build_array(v_ack || jsonb_build_object('stayId', p_stay)))
   where id = p_reservation
   returning data, version into v_row.data, v_row.version;
  perform set_config('app.proof_ack', '', true);
  return v_row.data || jsonb_build_object('rowVersion', v_row.version);
end;
$function$;

revoke all on function public.ack_hotel_proof(text, text, text, text) from public, anon;
grant execute on function public.ack_hotel_proof(text, text, text, text) to authenticated;
