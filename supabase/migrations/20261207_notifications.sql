-- Notifications: the right people hear about what needs them, without having to open every booking.
--
-- * The database writes them (trigger on reservations), whatever screen or tool made the change, so none
--   can be forgotten. The person who made the change is not notified of it.
-- * Operations side: the booking's assignee, or every operations member while nobody is assigned.
--   Agency side: the agency's members.
-- * Each user reads only their own notifications and marks them read through mark_notifications_read().
-- * Email copies are sent by the app server (app/api/notifications/email) when email is configured;
--   claim_notification_emails() / finish_notification_emails() are for that server only.
-- Idempotent: safe to run again in the Supabase SQL editor.

create table if not exists public.notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  reservation_id text,
  kind text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  email_status text not null default 'pending' check (email_status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  emailed_at timestamptz
);

create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);
create index if not exists notifications_email_idx on public.notifications (id) where email_status = 'pending';

alter table public.notifications enable row level security;
drop policy if exists notifications_own_select on public.notifications;
create policy notifications_own_select on public.notifications
  for select to authenticated using (user_id = (select auth.uid()));
grant select on public.notifications to authenticated;
-- No insert/update/delete policies: rows are written by the functions below only.

create or replace function public.mark_notifications_read(p_ids bigint[] default null)
 returns void
 language sql
 security definer
 set search_path to ''
as $$
  update public.notifications
     set read_at = now()
   where user_id = auth.uid() and read_at is null and (p_ids is null or id = any (p_ids));
$$;
revoke all on function public.mark_notifications_read(bigint[]) from public, anon;
grant execute on function public.mark_notifications_read(bigint[]) to authenticated;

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
     and exists (select 1 from public.profiles p where p.id = u);
$$;
revoke all on function public.notify_users(uuid[], text, text, jsonb) from public, anon, authenticated;

-- Operations people for a booking: its assignee, otherwise the whole operations team.
create or replace function public.ops_recipients(d jsonb)
 returns uuid[]
 language sql
 stable
 security definer
 set search_path to ''
as $$
  select case
    when coalesce(d -> 'assignee' ->> 'id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then array[(d -> 'assignee' ->> 'id')::uuid]
    else array(select p.id from public.profiles p where p.role in ('admin', 'staff'))
  end;
$$;
revoke all on function public.ops_recipients(jsonb) from public, anon, authenticated;

create or replace function public.agency_recipients(p_agency text)
 returns uuid[]
 language sql
 stable
 security definer
 set search_path to ''
as $$
  select array(select p.id from public.profiles p where p.agency_id = p_agency and p.role = 'client');
$$;
revoke all on function public.agency_recipients(text) from public, anon, authenticated;

create or replace function public.reservation_notify()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  d jsonb := new.data;
  o jsonb := case when tg_op = 'UPDATE' then old.data else '{}'::jsonb end;
  v_ops uuid[] := public.ops_recipients(new.data);
  v_agency uuid[] := public.agency_recipients(new.agency_id);
  v_base jsonb := jsonb_build_object('group', new.data ->> 'groupName', 'checkIn', new.data ->> 'checkIn');
  v_by_ops boolean := public.is_admin();
  v_key text;
  v_val jsonb;
  v_old jsonb;
  v_path text;
  v_stay jsonb;
begin
  if tg_op = 'INSERT' then
    perform public.notify_users(v_ops, new.id, 'new_reservation', v_base);
    return null;
  end if;

  -- Status
  if new.status is distinct from old.status then
    if new.status = 'confirmed' then
      perform public.notify_users(v_agency, new.id, 'confirmed', v_base);
    elsif new.status = 'cancelled' then
      if v_by_ops then
        perform public.notify_users(v_agency, new.id, 'cancelled', v_base);
      else
        perform public.notify_users(v_ops, new.id, 'cancelled_by_agency', v_base);
      end if;
    end if;
  end if;

  -- Cancel request
  if d -> 'cancelRequest' ->> 'status' = 'open' and o -> 'cancelRequest' ->> 'status' is distinct from 'open' then
    perform public.notify_users(v_ops, new.id, 'cancel_requested', v_base || jsonb_build_object('note', d -> 'cancelRequest' ->> 'reason'));
  elsif d -> 'cancelRequest' ->> 'status' = 'rejected' and o -> 'cancelRequest' ->> 'status' = 'open' then
    perform public.notify_users(v_agency, new.id, 'cancel_rejected', v_base || jsonb_build_object('note', d -> 'cancelRequest' ->> 'rejectReason'));
  end if;

  -- Room change
  if d -> 'roomChange' ->> 'status' = 'open' and o -> 'roomChange' ->> 'status' is distinct from 'open'
     and d -> 'roomChange' ->> 'requestedBy' = 'agency' then
    perform public.notify_users(v_ops, new.id, 'room_change_requested', v_base);
  elsif o -> 'roomChange' ->> 'status' = 'open' and d -> 'roomChange' ->> 'status' is distinct from 'open'
     and v_by_ops and new.status <> 'cancelled' then
    perform public.notify_users(v_agency, new.id, 'room_change_done', v_base);
  end if;

  -- Agency changes and their answers
  for v_val in select * from jsonb_array_elements(coalesce(d -> 'revisions', '[]'::jsonb)) loop
    select r into v_old from jsonb_array_elements(coalesce(o -> 'revisions', '[]'::jsonb)) r where r ->> 'id' = v_val ->> 'id';
    if v_old is null then
      if not v_by_ops then
        perform public.notify_users(v_ops, new.id,
          case when v_val ->> 'status' = 'pending' then 'change_requested' else 'agency_edited' end, v_base);
      end if;
    elsif v_old ->> 'status' = 'pending' and v_val ->> 'status' in ('approved', 'rejected') then
      perform public.notify_users(v_agency, new.id, 'change_' || (v_val ->> 'status'),
        v_base || jsonb_build_object('note', v_val ->> 'rejectReason'));
    end if;
  end loop;

  -- Hotel confirmation shared with the agency (new or replaced file): the agency has to check it.
  for v_key in select jsonb_object_keys(coalesce(d -> 'negotiation', '{}'::jsonb)) loop
    v_path := public.shared_proof_path(d -> 'negotiation' -> v_key);
    if v_path is not null and v_path is distinct from public.shared_proof_path(o -> 'negotiation' -> v_key) then
      select s into v_stay from jsonb_array_elements(coalesce(d -> 'stays', '[]'::jsonb)) s where s ->> 'id' = v_key;
      perform public.notify_users(v_agency, new.id, 'proof_shared',
        v_base || jsonb_build_object('stay', v_key, 'city', coalesce(v_stay ->> 'city', d ->> 'city')));
    end if;
  end loop;

  -- The agency's answer to a shared confirmation
  for v_key, v_val in select * from jsonb_each(coalesce(d -> 'proofAcks', '{}'::jsonb)) loop
    if v_val ->> 'at' is distinct from o -> 'proofAcks' -> v_key ->> 'at' then
      select s into v_stay from jsonb_array_elements(coalesce(d -> 'stays', '[]'::jsonb)) s where s ->> 'id' = v_key;
      perform public.notify_users(v_ops, new.id, 'proof_' || (v_val ->> 'status'),
        v_base || jsonb_build_object('stay', v_key, 'city', coalesce(v_stay ->> 'city', d ->> 'city'), 'note', v_val ->> 'note'));
    end if;
  end loop;

  -- Voucher ready
  if coalesce(d -> 'voucherFile' ->> 'path', '') <> '' and d -> 'voucherFile' ->> 'path' is distinct from o -> 'voucherFile' ->> 'path' then
    perform public.notify_users(v_agency, new.id, 'voucher_ready', v_base);
  end if;

  -- New assignee
  if d -> 'assignee' ->> 'id' is distinct from o -> 'assignee' ->> 'id'
     and coalesce(d -> 'assignee' ->> 'id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    perform public.notify_users(array[(d -> 'assignee' ->> 'id')::uuid], new.id, 'assigned', v_base);
  end if;

  return null;
end;
$function$;

drop trigger if exists reservations_notify on public.reservations;
create trigger reservations_notify after insert or update on public.reservations
  for each row execute function public.reservation_notify();

-- Email copies: the app server claims pending rows (so two servers never send the same one) and reports back.
create or replace function public.claim_notification_emails(p_limit integer default 50)
 returns table (id bigint, email text, full_name text, role text, reservation_id text, kind text, detail jsonb, created_at timestamptz)
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  -- Anything older than a day is no longer news (e.g. from before email was switched on).
  update public.notifications n set email_status = 'skipped'
   where n.email_status = 'pending' and n.created_at < now() - interval '1 day';
  -- A send that never reported back is tried again.
  update public.notifications n set email_status = 'pending'
   where n.email_status = 'sending' and n.emailed_at < now() - interval '15 minutes';

  return query
  with picked as (
    select n.id from public.notifications n
     where n.email_status = 'pending'
     order by n.id
     limit greatest(1, least(coalesce(p_limit, 50), 200))
     for update skip locked
  ), claimed as (
    update public.notifications n set email_status = 'sending', emailed_at = now()
      from picked where n.id = picked.id
    returning n.*
  )
  select c.id, p.email, p.full_name, p.role, c.reservation_id, c.kind, c.detail, c.created_at
    from claimed c join public.profiles p on p.id = c.user_id;
end;
$function$;

create or replace function public.finish_notification_emails(p_sent bigint[], p_failed bigint[])
 returns void
 language sql
 security definer
 set search_path to ''
as $$
  update public.notifications set email_status = 'sent', emailed_at = now() where id = any (coalesce(p_sent, '{}'));
  update public.notifications set email_status = 'failed', emailed_at = now() where id = any (coalesce(p_failed, '{}'));
$$;

revoke all on function public.claim_notification_emails(integer) from public, anon, authenticated;
revoke all on function public.finish_notification_emails(bigint[], bigint[]) from public, anon, authenticated;
grant execute on function public.claim_notification_emails(integer) to service_role;
grant execute on function public.finish_notification_emails(bigint[], bigint[]) to service_role;
