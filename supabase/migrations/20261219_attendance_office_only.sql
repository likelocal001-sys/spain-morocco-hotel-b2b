-- Clock in / out only from the office: the office network (by the address Cloudflare sees, which the
-- browser cannot fake) and a PC registered for that staff member. Attempts that are refused are kept so the
-- manager can allow a new office address or approve a PC in one click.

alter table public.attendance_settings
  add column if not exists allowed_networks text[] not null default '{}',
  add column if not exists require_device boolean not null default false;

alter table public.attendance
  add column if not exists check_in_ip text,
  add column if not exists check_out_ip text;

create table if not exists public.attendance_devices (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  token_hash text not null unique,
  user_agent text,
  ip text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'revoked')),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  decided_by_email text,
  decided_at timestamptz
);
create index if not exists attendance_devices_user on public.attendance_devices (user_id);
alter table public.attendance_devices enable row level security;
create policy att_devices_select on public.attendance_devices for select to authenticated
  using ((user_id = (select auth.uid()) and (select public.is_admin())) or (select public.is_manager()));
create policy att_devices_manage on public.attendance_devices for update to authenticated
  using ((select public.is_manager())) with check ((select public.is_manager()));
create policy att_devices_delete on public.attendance_devices for delete to authenticated
  using ((select public.is_manager()));

create table if not exists public.attendance_rejections (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  at timestamptz not null default now(),
  action text not null,
  reason text not null,
  ip text,
  user_agent text,
  device_id bigint references public.attendance_devices (id) on delete set null
);
alter table public.attendance_rejections enable row level security;
create policy att_rejections_select on public.attendance_rejections for select to authenticated
  using ((select public.is_manager()));
create policy att_rejections_delete on public.attendance_rejections for delete to authenticated
  using ((select public.is_manager()));

-- The caller's address as Cloudflare saw it. x-forwarded-for is not used: its first entry is whatever the client sent.
create or replace function public.request_ip()
returns text
language sql
stable
set search_path to ''
as $$
  select nullif(trim(current_setting('request.headers', true)::json ->> 'cf-connecting-ip'), '')
$$;

create or replace function public.ip_in_networks(p_ip text, p_networks text[])
returns boolean
language plpgsql
immutable
set search_path to ''
as $$
declare n text;
begin
  if p_ip is null then return false; end if;
  foreach n in array coalesce(p_networks, '{}') loop
    begin
      if p_ip::inet <<= n::inet then return true; end if;
    exception when others then null; -- a badly written entry never matches
    end;
  end loop;
  return false;
end;
$$;

-- Checks the network and the PC, records a refusal, and returns the IP to stamp on the record.
create or replace function public.attendance_gate(p_action text, p_device text)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_settings public.attendance_settings;
  v_ip text := public.request_ip();
  v_ua text := left(current_setting('request.headers', true)::json ->> 'user-agent', 300);
  v_hash text;
  v_device public.attendance_devices;
  v_mobile boolean;
begin
  if not public.is_admin() then raise exception 'staff only'; end if;
  select * into v_settings from public.attendance_settings where id = 1;

  if coalesce(array_length(v_settings.allowed_networks, 1), 0) > 0
     and not public.ip_in_networks(v_ip, v_settings.allowed_networks) then
    insert into public.attendance_rejections (user_id, action, reason, ip, user_agent)
    values (auth.uid(), p_action, 'network', v_ip, v_ua);
    return 'REFUSED:network';
  end if;

  if v_settings.require_device then
    if p_device is null or length(p_device) < 20 then
      insert into public.attendance_rejections (user_id, action, reason, ip, user_agent)
      values (auth.uid(), p_action, 'device', v_ip, v_ua);
      return 'REFUSED:device';
    end if;
    v_hash := encode(extensions.digest(p_device, 'sha256'), 'hex');
    select * into v_device from public.attendance_devices where token_hash = v_hash;
    if v_device.id is not null and v_device.user_id <> auth.uid() then
      -- Another person's PC: refuse, and never move it to this person.
      insert into public.attendance_rejections (user_id, action, reason, ip, user_agent, device_id)
      values (auth.uid(), p_action, 'device', v_ip, v_ua, v_device.id);
      return 'REFUSED:device';
    end if;
    if v_device.id is null then
      v_mobile := coalesce(v_ua, '') ~* '(android|iphone|ipad|ipod|mobile)';
      -- First PC of a person, used from the office network: registered at once. Phones and any further
      -- device wait for the manager.
      insert into public.attendance_devices (user_id, token_hash, user_agent, ip, status, decided_by_email, decided_at)
      values (
        auth.uid(), v_hash, v_ua, v_ip,
        case when not v_mobile and not exists (
          select 1 from public.attendance_devices d where d.user_id = auth.uid() and d.status = 'approved'
        ) then 'approved' else 'pending' end,
        null, null
      )
      returning * into v_device;
    end if;
    if v_device.status <> 'approved' then
      insert into public.attendance_rejections (user_id, action, reason, ip, user_agent, device_id)
      values (auth.uid(), p_action, 'device', v_ip, v_ua, v_device.id);
      return 'REFUSED:device';
    end if;
    update public.attendance_devices set last_used_at = now(), ip = v_ip where id = v_device.id;
  end if;
  return coalesce(v_ip, '');
end;
$$;
revoke all on function public.attendance_gate(text, text) from public, anon, authenticated;

drop function if exists public.clock_in();
drop function if exists public.clock_out();

-- A refusal comes back as {"refused": "network" | "device"} instead of an error: raising would roll back the
-- saved refusal (and a PC registered on its first use).
create or replace function public.clock_in(p_device text default null)
returns json
language plpgsql
security definer
set search_path to ''
as $$
declare v_tz text; v_row public.attendance; v_gate text;
begin
  v_gate := public.attendance_gate('in', p_device);
  if v_gate like 'REFUSED:%' then
    return json_build_object('refused', split_part(v_gate, ':', 2));
  end if;
  select timezone into v_tz from public.attendance_settings where id = 1;
  insert into public.attendance (user_id, work_date, check_in, check_in_ip)
  values (auth.uid(), (now() at time zone coalesce(v_tz, 'UTC'))::date, now(), nullif(v_gate, ''))
  on conflict (user_id, work_date) do update
    set check_in = coalesce(public.attendance.check_in, excluded.check_in),
        check_in_ip = coalesce(public.attendance.check_in_ip, excluded.check_in_ip)
  returning * into v_row;
  return row_to_json(v_row);
end;
$$;

create or replace function public.clock_out(p_device text default null)
returns json
language plpgsql
security definer
set search_path to ''
as $$
declare v_tz text; v_row public.attendance; v_gate text;
begin
  v_gate := public.attendance_gate('out', p_device);
  if v_gate like 'REFUSED:%' then
    return json_build_object('refused', split_part(v_gate, ':', 2));
  end if;
  select timezone into v_tz from public.attendance_settings where id = 1;
  update public.attendance set check_out = now(), check_out_ip = nullif(v_gate, '')
   where user_id = auth.uid() and work_date = (now() at time zone coalesce(v_tz, 'UTC'))::date and check_in is not null
  returning * into v_row;
  if v_row.id is null then raise exception 'not clocked in'; end if;
  return row_to_json(v_row);
end;
$$;

revoke all on function public.clock_in(text) from public, anon;
revoke all on function public.clock_out(text) from public, anon;
grant execute on function public.clock_in(text) to authenticated;
grant execute on function public.clock_out(text) to authenticated;
revoke all on function public.request_ip() from public, anon;
revoke all on function public.ip_in_networks(text, text[]) from public, anon;

update public.attendance_settings
   set allowed_networks = array['41.92.115.23/32', '2c0e:6042:270:148d::/64'],
       require_device = true
 where id = 1;
