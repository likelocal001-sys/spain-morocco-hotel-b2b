-- Agency comments on a hotel. Each thread belongs to one agency: operations see every thread and can
-- reply; an agency sees only its own. Author, side and time are stamped by the server.
create table if not exists public.hotel_comments (
  id bigint generated always as identity primary key,
  hotel_id text not null references public.hotels(id) on delete cascade,
  agency_id text not null references public.agencies(id) on delete cascade,
  author_id uuid not null default auth.uid(),
  author_name text not null default '',
  from_ops boolean not null default false,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists hotel_comments_thread on public.hotel_comments (hotel_id, agency_id, created_at);
alter table public.hotel_comments enable row level security;

create or replace function public.hotel_comment_stamp()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  new.author_id := auth.uid();
  new.author_name := coalesce(
    (select coalesce(nullif(btrim(full_name), ''), email) from public.profiles where id = auth.uid()), '');
  new.from_ops := public.is_admin();
  new.created_at := now();
  -- An agency always writes in its own thread.
  if not new.from_ops then
    new.agency_id := public.my_agency();
  end if;
  return new;
end;
$function$;

drop trigger if exists hotel_comments_stamp on public.hotel_comments;
create trigger hotel_comments_stamp before insert on public.hotel_comments
  for each row execute function public.hotel_comment_stamp();

drop policy if exists hotel_comments_select on public.hotel_comments;
create policy hotel_comments_select on public.hotel_comments for select to authenticated
  using (public.is_admin() or agency_id = public.my_agency());
drop policy if exists hotel_comments_insert on public.hotel_comments;
create policy hotel_comments_insert on public.hotel_comments for insert to authenticated
  with check (public.is_admin() or agency_id = public.my_agency());
drop policy if exists hotel_comments_delete on public.hotel_comments;
create policy hotel_comments_delete on public.hotel_comments for delete to authenticated
  using (public.is_admin() or author_id = auth.uid());
grant select, insert, delete on public.hotel_comments to authenticated;
