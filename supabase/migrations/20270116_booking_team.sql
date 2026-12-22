-- An agency's booking team (예약팀) gets every notice about the agency's bookings. Every other member gets only the
-- notices of the groups they are in charge of (고객사 담당, data.agencyContact); finance members get none of these,
-- only their own money notices. An agency with no booking team chosen keeps the old way: every member is told.

alter table public.profiles add column if not exists booking_team boolean not null default false;

-- Notices meant for the agency's finance members (sent through finance_recipients()).
create or replace function public.notice_for_finance(p_kind text)
 returns boolean
 language sql
 immutable
 set search_path to ''
as $$ select p_kind = 'invoice_shared' or p_kind like 'ledger\_%' $$;

-- Whether a member of the booking's agency should be told about it.
create or replace function public.agency_member_told(p_member uuid, p_reservation text, p_kind text)
 returns boolean
 language sql
 stable
 security definer
 set search_path to ''
as $$
  select case
    when p.role <> 'client' or r.id is null or p.agency_id is distinct from r.agency_id then true
    when public.notice_for_finance(p_kind) then true
    when not exists (select 1 from public.profiles b where b.agency_id = r.agency_id and b.role = 'client' and b.booking_team) then true
    else p.booking_team or coalesce((r.data -> 'agencyContact' ->> 'id') = p.id::text, false)
  end
  from public.profiles p
  left join public.reservations r on r.id = p_reservation
  where p.id = p_member;
$$;
revoke all on function public.agency_member_told(uuid, text, text) from public, anon, authenticated;

create or replace function public.notify_users(p_users uuid[], p_reservation text, p_kind text, p_detail jsonb)
 returns void
 language sql
 security definer
 set search_path to ''
as $$
  insert into public.notifications (user_id, reservation_id, kind, detail)
  select distinct u, p_reservation, p_kind, jsonb_strip_nulls(coalesce(p_detail, '{}'::jsonb))
    from unnest(p_users) u
   where u is not null
     and u is distinct from auth.uid()
     and exists (select 1 from public.profiles p where p.id = u)
     and coalesce(public.agency_member_told(u, p_reservation, p_kind), true);
$$;
revoke all on function public.notify_users(uuid[], text, text, jsonb) from public, anon, authenticated;

-- For the app: whether the signed-in agency member sees every booking's hotel confirmations ('all') or only the
-- groups they are in charge of ('mine').
create or replace function public.my_alert_scope()
 returns text
 language sql
 stable
 security definer
 set search_path to ''
as $$
  select case
    when p.role <> 'client' or p.booking_team then 'all'
    when not exists (select 1 from public.profiles b where b.agency_id = p.agency_id and b.role = 'client' and b.booking_team) then 'all'
    else 'mine'
  end
  from public.profiles p where p.id = auth.uid();
$$;
revoke all on function public.my_alert_scope() from public, anon;
grant execute on function public.my_alert_scope() to authenticated;

-- Test Empresa's booking team (asked by the agency): its shared account.
update public.profiles set booking_team = true where agency_id = 'test-empresa' and full_name = 'Test Empresa 담당자';
