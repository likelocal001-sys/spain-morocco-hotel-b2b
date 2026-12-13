-- A booking assigned to someone whose account is gone could not be worked on: only its assignee may act,
-- and staff cannot reassign. Deleting a member now releases the open bookings they held (logged in the
-- assignee history), so anyone in operations can take them on; bookings already orphaned are released too.

create or replace function public.release_assignee(p_member uuid, p_by jsonb)
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare v_count integer;
begin
  update public.reservations r
     set data = (r.data - 'assignee')
       || jsonb_build_object('assigneeHistory',
            coalesce(r.data -> 'assigneeHistory', '[]'::jsonb)
            || jsonb_build_array(jsonb_build_object(
                 'at', to_jsonb(now()),
                 'from', r.data -> 'assignee',
                 'by', p_by,
                 'reason', '담당자 계정 삭제 · cuenta eliminada')))
   where r.status <> 'cancelled'
     and r.data -> 'assignee' ->> 'id' = p_member::text;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.release_assignee(uuid, jsonb) from public, anon, authenticated;

create or replace function public.delete_member(p_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare v_target public.profiles;
begin
  if not public.is_manager() then raise exception 'manager only'; end if;
  if p_id = auth.uid() then raise exception 'cannot delete self'; end if;
  select * into v_target from public.profiles where id = p_id;
  if v_target.id is null then raise exception 'member not found'; end if;
  if v_target.role = 'admin' and (select count(*) from public.profiles where role = 'admin') <= 1 then
    raise exception 'cannot delete last admin';
  end if;
  insert into public.member_change_log (member_id, member_email, changed_by, changed_by_email, old_agency_id, new_agency_id, old_role, new_role)
  values (v_target.id, v_target.email, auth.uid(), (select p.email from public.profiles p where p.id = auth.uid()),
          v_target.agency_id, null, v_target.role, 'deleted');
  perform public.release_assignee(p_id, (
    select jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.full_name, ''), p.email))
      from public.profiles p where p.id = auth.uid()));
  delete from auth.users where id = p_id;
end;
$$;

-- Bookings already held by deleted accounts.
do $$
declare v_id uuid;
begin
  for v_id in
    select distinct (r.data -> 'assignee' ->> 'id')::uuid
      from public.reservations r
     where r.status <> 'cancelled'
       and r.data -> 'assignee' ->> 'id' is not null
       and not exists (select 1 from auth.users u where u.id::text = r.data -> 'assignee' ->> 'id')
  loop
    perform public.release_assignee(v_id, jsonb_build_object('id', 'system', 'name', 'System'));
  end loop;
end;
$$;
