-- Settings the manager sets for the whole operations team: one row.
-- invoice_ai: step 5's "read the invoice with AI" button (staff still confirm the figures against the original).
create table if not exists public.ops_settings (
  id int primary key default 1 check (id = 1),
  invoice_ai boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into public.ops_settings (id) values (1) on conflict (id) do nothing;

alter table public.ops_settings enable row level security;
drop policy if exists ops_settings_select on public.ops_settings;
create policy ops_settings_select on public.ops_settings for select to authenticated using ((select public.is_admin()));
drop policy if exists ops_settings_update on public.ops_settings;
create policy ops_settings_update on public.ops_settings for update to authenticated
  using ((select public.is_manager())) with check ((select public.is_manager()));
grant select, update (invoice_ai, updated_at) on public.ops_settings to authenticated;
