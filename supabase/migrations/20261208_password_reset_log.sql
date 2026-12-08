-- Admins can send a member a password-reset link from the Members tab.
-- The app calls this first: it checks the caller is an admin, writes the action to the member log
-- (shown as "reset link sent"), and returns the address the link goes to. Passwords are never readable.
create or replace function public.log_password_reset(p_id uuid)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare v_target public.profiles;
begin
  if not public.is_manager() then raise exception 'manager only'; end if;
  select * into v_target from public.profiles where id = p_id;
  if v_target.id is null then raise exception 'member not found'; end if;
  insert into public.member_change_log (member_id, member_email, changed_by, changed_by_email, old_agency_id, new_agency_id, old_role, new_role)
  values (v_target.id, v_target.email, auth.uid(), (select p.email from public.profiles p where p.id = auth.uid()),
          v_target.agency_id, v_target.agency_id, v_target.role, 'password_reset');
  return v_target.email;
end;
$$;

revoke all on function public.log_password_reset(uuid) from public, anon;
grant execute on function public.log_password_reset(uuid) to authenticated;
