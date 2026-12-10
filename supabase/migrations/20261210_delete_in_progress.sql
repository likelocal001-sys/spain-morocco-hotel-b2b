-- A manager may also delete a booking that is still being negotiated with hotels (in_progress), e.g.
-- test or duplicate orders. Only a confirmed booking must be cancelled first. Deleted bookings go to the
-- trash and can be restored.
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
  if v_row.status not in ('pending', 'in_progress', 'cancelled') then
    raise exception 'cancel the reservation before deleting it';
  end if;
  insert into public.deleted_records (kind, record_id, label, payload, deleted_by, deleted_by_email)
  values ('reservation', v_row.id, v_row.data ->> 'groupName', to_jsonb(v_row), auth.uid(),
          (select p.email from public.profiles p where p.id = auth.uid()));
  delete from public.reservations where id = p_id;
end;
$function$;
