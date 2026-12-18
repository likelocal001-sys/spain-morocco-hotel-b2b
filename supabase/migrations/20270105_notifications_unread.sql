-- Undo a mistaken "확인": the notification becomes unread again (only one's own).
create or replace function public.mark_notifications_unread(p_ids bigint[])
 returns void
 language sql
 security definer
 set search_path to ''
as $$
  update public.notifications
     set read_at = null
   where user_id = auth.uid() and read_at is not null and id = any (coalesce(p_ids, '{}'));
$$;
revoke all on function public.mark_notifications_unread(bigint[]) from public, anon;
grant execute on function public.mark_notifications_unread(bigint[]) to authenticated;
