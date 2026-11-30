-- Admin-only deletion of reservations and hotels, with a restorable trash.
--
-- Safety rules (enforced here, not only in the UI):
--   * only role 'admin' (is_manager) can delete or restore
--   * the caller must repeat the reservation ID / hotel name as confirmation
--   * a reservation must be pending or cancelled (cancel it first)
--   * a hotel cannot be deleted while a non-cancelled reservation uses it
--   * every deleted row is copied to public.deleted_records and can be restored

create table if not exists public.deleted_records (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('reservation', 'hotel')),
  record_id text not null,
  label text,
  payload jsonb not null,
  deleted_by uuid,
  deleted_by_email text,
  deleted_at timestamptz not null default now(),
  restored_at timestamptz
);

alter table public.deleted_records enable row level security;

drop policy if exists deleted_records_select on public.deleted_records;
create policy deleted_records_select on public.deleted_records
  for select to authenticated using ((select public.is_manager()));

-- Hotels: staff may still add and edit, but nobody deletes directly; deletion goes through delete_hotel().
drop policy if exists hotels_admin_write on public.hotels;
drop policy if exists hotels_staff_insert on public.hotels;
drop policy if exists hotels_staff_update on public.hotels;
create policy hotels_staff_insert on public.hotels
  for insert to authenticated with check ((select public.is_admin()));
create policy hotels_staff_update on public.hotels
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create or replace function public.delete_reservation(p_id text, p_confirm text)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_row public.reservations;
begin
  if not public.is_manager() then raise exception 'manager only'; end if;
  if p_confirm is distinct from p_id then raise exception 'confirmation does not match'; end if;
  select * into v_row from public.reservations where id = p_id for update;
  if v_row.id is null then raise exception 'reservation not found'; end if;
  if v_row.status not in ('pending', 'cancelled') then
    raise exception 'cancel the reservation before deleting it';
  end if;
  insert into public.deleted_records (kind, record_id, label, payload, deleted_by, deleted_by_email)
  values ('reservation', v_row.id, v_row.data ->> 'groupName', to_jsonb(v_row), auth.uid(),
          (select p.email from public.profiles p where p.id = auth.uid()));
  delete from public.reservations where id = p_id;
end;
$function$;

create or replace function public.delete_hotel(p_id text, p_confirm text)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_row public.hotels;
  v_in_use text;
begin
  if not public.is_manager() then raise exception 'manager only'; end if;
  select * into v_row from public.hotels where id = p_id for update;
  if v_row.id is null then raise exception 'hotel not found'; end if;
  if p_confirm is distinct from (v_row.data ->> 'nameEs') then raise exception 'confirmation does not match'; end if;
  select string_agg(r.id, ', ' order by r.id) into v_in_use
  from public.reservations r
  where r.status <> 'cancelled'
    and (r.data ->> 'hotelId' = p_id
         or exists (select 1 from jsonb_array_elements(coalesce(r.data -> 'stays', '[]'::jsonb)) s
                    where s ->> 'hotelId' = p_id));
  if v_in_use is not null then raise exception 'hotel in use: %', v_in_use; end if;
  insert into public.deleted_records (kind, record_id, label, payload, deleted_by, deleted_by_email)
  values ('hotel', v_row.id, v_row.data ->> 'nameEs', to_jsonb(v_row), auth.uid(),
          (select p.email from public.profiles p where p.id = auth.uid()));
  delete from public.hotels where id = p_id;
end;
$function$;

create or replace function public.restore_deleted(p_id bigint)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_rec public.deleted_records;
begin
  if not public.is_manager() then raise exception 'manager only'; end if;
  select * into v_rec from public.deleted_records where id = p_id and restored_at is null for update;
  if v_rec.id is null then raise exception 'nothing to restore'; end if;
  if v_rec.kind = 'reservation' then
    if exists (select 1 from public.reservations where id = v_rec.record_id) then raise exception 'already exists'; end if;
    insert into public.reservations select * from jsonb_populate_record(null::public.reservations, v_rec.payload);
  else
    if exists (select 1 from public.hotels where id = v_rec.record_id) then raise exception 'already exists'; end if;
    insert into public.hotels select * from jsonb_populate_record(null::public.hotels, v_rec.payload);
  end if;
  update public.deleted_records set restored_at = now() where id = p_id;
end;
$function$;

revoke all on function public.delete_reservation(text, text) from public, anon;
revoke all on function public.delete_hotel(text, text) from public, anon;
revoke all on function public.restore_deleted(bigint) from public, anon;
grant execute on function public.delete_reservation(text, text) to authenticated;
grant execute on function public.delete_hotel(text, text) to authenticated;
grant execute on function public.restore_deleted(bigint) to authenticated;
