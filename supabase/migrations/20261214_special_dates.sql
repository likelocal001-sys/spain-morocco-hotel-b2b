-- Special dates: public holidays and big events (finals, fairs, festivals) that make hotels hard to book.
-- Bookings that overlap one are flagged for operations. Holidays and fixed festivals are added as
-- approved; events found automatically arrive as candidates for a manager to approve or reject.

create table if not exists public.special_dates (
  id bigint generated always as identity primary key,
  source_key text not null unique,
  country text not null,
  region text,
  city text,
  start_date date not null,
  end_date date not null,
  title_ko text not null,
  title_es text not null,
  kind text not null default 'other' check (kind in ('holiday', 'festival', 'sport', 'fair', 'concert', 'other')),
  impact text not null default 'medium' check (impact in ('high', 'medium')),
  source text not null check (source in ('holiday', 'recurring', 'ai', 'manual')),
  source_url text,
  status text not null default 'candidate' check (status in ('approved', 'candidate', 'rejected')),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  reviewed_by uuid,
  reviewed_at timestamptz,
  check (end_date >= start_date)
);

create index if not exists special_dates_range on public.special_dates (start_date, end_date) where status = 'approved';

-- One row per collection run, so the app knows when to look again.
create table if not exists public.special_date_runs (
  id bigint generated always as identity primary key,
  ran_at timestamptz not null default now(),
  ran_by uuid default auth.uid(),
  holidays integer not null default 0,
  candidates integer not null default 0,
  note text
);

alter table public.special_dates enable row level security;
alter table public.special_date_runs enable row level security;

-- Operations (admins and staff) read and add; only managers approve, edit or delete.
create policy special_dates_select on public.special_dates for select to authenticated
  using ((select public.is_admin()));
create policy special_dates_insert on public.special_dates for insert to authenticated
  with check ((select public.is_admin()));
create policy special_dates_update on public.special_dates for update to authenticated
  using ((select public.is_manager())) with check ((select public.is_manager()));
create policy special_dates_delete on public.special_dates for delete to authenticated
  using ((select public.is_manager()));

create policy special_date_runs_select on public.special_date_runs for select to authenticated
  using ((select public.is_admin()));
create policy special_date_runs_insert on public.special_date_runs for insert to authenticated
  with check ((select public.is_admin()));

-- Who reviewed, stamped by the server.
create or replace function public.special_dates_stamp()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if new.status is distinct from old.status then
    new.reviewed_by := auth.uid();
    new.reviewed_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists special_dates_stamp on public.special_dates;
create trigger special_dates_stamp before update on public.special_dates
  for each row execute function public.special_dates_stamp();

revoke execute on function public.special_dates_stamp() from public, anon;

grant select, insert, update, delete on public.special_dates to authenticated;
grant select, insert on public.special_date_runs to authenticated;
