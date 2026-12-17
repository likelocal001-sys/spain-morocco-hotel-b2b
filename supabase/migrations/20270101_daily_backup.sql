-- Daily backup of everything the app keeps (the free plan has no automatic backups). Vercel calls
-- /api/cron/backup every night: it saves export_backup() as backups/daily/YYYY-MM-DD.json.gz and copies new
-- attachments to backups/files/, in a private bucket only the server (service role) can read. The manager
-- downloads them from the Members tab.

insert into storage.buckets (id, name, public, file_size_limit)
values ('backups', 'backups', false, 52428800)
on conflict (id) do nothing;

-- Every table of the public schema, row by row, plus the list of stored files.
create or replace function public.export_backup()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_out jsonb := '{}'::jsonb;
  v_rows jsonb;
  v_table text;
begin
  for v_table in
    select table_name from information_schema.tables
     where table_schema = 'public' and table_type = 'BASE TABLE'
     order by table_name
  loop
    execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from public.%I t', v_table) into v_rows;
    v_out := v_out || jsonb_build_object(v_table, v_rows);
  end loop;
  return jsonb_build_object(
    'version', 1,
    'createdAt', now(),
    'tables', v_out,
    'files', (select coalesce(jsonb_agg(jsonb_build_object('bucket', bucket_id, 'name', name, 'size', metadata ->> 'size') order by name), '[]'::jsonb)
                from storage.objects where bucket_id <> 'backups')
  );
end;
$$;

revoke all on function public.export_backup() from public, anon, authenticated;
grant execute on function public.export_backup() to service_role;
