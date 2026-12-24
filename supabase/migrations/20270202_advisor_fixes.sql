-- Database advisor fixes (no behaviour change):
-- 1. Trigger functions are not meant to be called through the API: nobody may execute them directly
--    (triggers still fire; Postgres checks EXECUTE only when a trigger is created).
-- 2. RLS policies read the signed-in user once per query instead of once per row.
-- 3. Foreign keys get covering indexes.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prorettype = 'trigger'::regtype
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

alter policy profiles_select on public.profiles using ((id = (select auth.uid())) or (select public.is_manager()));
alter policy att_select on public.attendance
  using (((user_id = (select auth.uid())) and (select public.is_admin())) or (select public.is_manager()));
alter policy hotel_comments_delete on public.hotel_comments using ((select public.is_admin()) or (author_id = (select auth.uid())));

create index if not exists attendance_rejections_device_id_idx on public.attendance_rejections (device_id);
create index if not exists attendance_rejections_user_id_idx on public.attendance_rejections (user_id);
create index if not exists city_owners_staff_id_idx on public.city_owners (staff_id);
create index if not exists hotel_comments_agency_id_idx on public.hotel_comments (agency_id);
create index if not exists hotel_inquiries_reservation_id_idx on public.hotel_inquiries (reservation_id);
create index if not exists profiles_agency_id_idx on public.profiles (agency_id);
create index if not exists stay_quotes_hotel_id_idx on public.stay_quotes (hotel_id);
