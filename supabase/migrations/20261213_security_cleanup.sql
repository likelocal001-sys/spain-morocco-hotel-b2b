-- Signed-out visitors no longer reach the app's database functions. Signed-in users keep exactly the
-- access they had. is_admin / is_manager / my_agency stay callable because row policies use them
-- (they return false / null for a visitor anyway).
do $$
declare f text;
begin
  foreach f in array array[
    'public.clock_in()',
    'public.clock_out()',
    'public.confirm_commission(text, text, numeric)',
    'public.create_reservation(jsonb)',
    'public.report_commission(text, boolean)',
    'public.guard_departure_fields()',
    'public.guard_reservation_update()',
    'public.handle_new_user()',
    'public.hotel_comment_stamp()',
    'public.log_member_change()',
    'public.reservation_notify()',
    'public.reservation_notify_departure()'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end;
$$;

-- One-off copies taken before earlier data fixes; the live tables are the record now.
drop table if exists public.hotels_backup_20261208;
drop table if exists public.reservations_backup_20261130;
