-- The agency's hotel confirmation runs on a fixed schedule, counted back from the departure (first check-in):
--  * D-40: every hotel of the group should be booked (block secured) by staff. January 2027 departures are
--    exempt (the first month). Operations are warned once when a group gets there with hotels missing.
--  * D-32: once every hotel is booked with this booking's quote, one email asks the agency to confirm them
--    (sent by the app server from the mailbox of the staff member who handles most of the group's stays,
--    to the agency's confirmation addresses). Operations are warned once if the hotels are not ready by then.
--  * D-30: whatever the agency has not answered is confirmed automatically: the departure (출확) and every
--    booked hotel with a quote that the agency did not turn down. Later bookings are confirmed the same way.
-- Groups that were already within 32 days of departure when this started (departures before 2027-01-17)
-- are left to the agency.
-- run_confirm_schedule() does the daily work; pg_cron runs it every morning and the app calls it on open.

alter table public.agencies add column if not exists confirm_emails text[] not null default '{}';

-- One confirmation request per booking; the app server sends it.
create table if not exists public.hotel_confirm_mails (
  reservation_id text primary key references public.reservations (id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed')),
  attempts integer not null default 0,
  queued_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz,
  from_email text,
  to_emails text[],
  error text
);
alter table public.hotel_confirm_mails enable row level security;
create policy hotel_confirm_mails_select on public.hotel_confirm_mails for select to authenticated
  using ((select public.is_admin()));
grant select on public.hotel_confirm_mails to authenticated;

-- The schedule's marks on the booking are written by the server only.
do $patch$
declare
  d text := pg_get_functiondef('public.guard_reservation_update()'::regprocedure);
begin
  if position('confirmMail' in d) = 0 then
    d := replace(d,
      $old$- 'hotelApprovals' - 'hotelRejections')$old$,
      $new$- 'hotelApprovals' - 'hotelRejections' - 'confirmMail' - 'autoConfirmed')$new$);
    d := replace(d,
      $old$'hotelRejections', old.data -> 'hotelRejections'$old$,
      $new$'hotelRejections', old.data -> 'hotelRejections',
                                              'confirmMail', old.data -> 'confirmMail',
                                              'autoConfirmed', old.data -> 'autoConfirmed'$new$);
    if position($q$'autoConfirmed', old.data -> 'autoConfirmed'$q$ in d) = 0 then
      raise exception 'guard_reservation_update was not patched';
    end if;
    execute d;
  end if;
end
$patch$;

-- The server's own writes (app.system on) may confirm the departure; otherwise only operations and agencies can.
do $patch$
declare
  d text := pg_get_functiondef('public.guard_departure_fields()'::regprocedure);
begin
  if position('app.system' in d) = 0 then
    d := replace(d, $old$  if public.is_admin() then$old$,
      $new$  if public.is_admin() or coalesce(current_setting('app.system', true), '') = 'on' then$new$);
    if position('app.system' in d) = 0 then
      raise exception 'guard_departure_fields was not patched';
    end if;
    execute d;
  end if;
end
$patch$;

-- Automatic confirmations are announced once per booking (hotel_auto_confirmed), not once per hotel.
do $patch$
declare
  d text := pg_get_functiondef('public.reservation_notify_hotel_confirm()'::regprocedure);
begin
  if position($q$->> 'auto'$q$ in d) = 0 then
    d := replace(d,
      $old$       and new.data -> 'hotelApprovals' -> v_sid is not null then$old$,
      $new$       and new.data -> 'hotelApprovals' -> v_sid is not null
       and not coalesce((new.data -> 'hotelApprovals' -> v_sid ->> 'auto')::boolean, false) then$new$);
    if position($q$->> 'auto'$q$ in d) = 0 then
      raise exception 'reservation_notify_hotel_confirm was not patched';
    end if;
    execute d;
  end if;
end
$patch$;

/** The departure: the first check-in of the stays (the booking's own check-in when it has none). */
create or replace function public.departure_date(d jsonb)
 returns date
 language sql
 immutable
 set search_path to ''
as $$
  select coalesce(
    (select min((s ->> 'checkIn')::date)
       from jsonb_array_elements(case when jsonb_typeof(d -> 'stays') = 'array' then d -> 'stays' else '[]'::jsonb end) s
      where coalesce(s ->> 'checkIn', '') ~ '^\d{4}-\d{2}-\d{2}$'),
    case when coalesce(d ->> 'checkIn', '') ~ '^\d{4}-\d{2}-\d{2}$' then (d ->> 'checkIn')::date end);
$$;

/** This stay's hotel is booked: the booking is confirmed or the stay's block is secured. */
create or replace function public.stay_booked(p_status text, d jsonb, stay jsonb)
 returns boolean
 language sql
 immutable
 set search_path to ''
as $$
  select coalesce(stay ->> 'hotelId', '') <> ''
     and (p_status = 'confirmed' or coalesce(d -> 'negotiation' -> (stay ->> 'id') -> 'steps', '[]'::jsonb) ? 'optionHeld');
$$;

/** The agency turned down this stay's current hotel and quote. */
create or replace function public.stay_rejected(d jsonb, stay jsonb)
 returns boolean
 language sql
 immutable
 set search_path to ''
as $$
  select coalesce(
    d -> 'hotelRejections' -> (stay ->> 'id') ->> 'hotelId' = stay ->> 'hotelId'
    and d -> 'hotelRejections' -> (stay ->> 'id') ->> 'quotePath'
        is not distinct from d -> 'negotiation' -> (stay ->> 'id') -> 'quote' -> 'evidence' ->> 'path', false);
$$;

-- The day's work as of p_today (a parameter so the schedule can be tested; only the server calls it).
create or replace function public.confirm_schedule_at(p_today date)
 returns integer
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_today date := p_today;
  v_at text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  r record;
  v_dep date;
  v_days int;
  v_stay jsonb;
  v_sid text;
  v_neg jsonb;
  v_hotel jsonb;
  v_n int;
  v_booked int;
  v_ready int;
  v_add jsonb;
  v_missing text[];
  v_note text;
  v_count int := 0;
begin
  for r in
    select res.id, res.agency_id, res.status, res.data from public.reservations res
     where res.status in ('pending', 'in_progress', 'confirmed')
  loop
    v_dep := public.departure_date(r.data);
    continue when v_dep is null or v_dep < v_today;
    v_days := v_dep - v_today;
    continue when v_days > 40;

    select count(*),
           count(*) filter (where public.stay_booked(r.status, r.data, s)),
           count(*) filter (where public.stay_booked(r.status, r.data, s) and coalesce(r.data -> 'negotiation' -> (s ->> 'id') ? 'quote', false))
      into v_n, v_booked, v_ready
      from jsonb_array_elements(case when jsonb_typeof(r.data -> 'stays') = 'array' then r.data -> 'stays' else '[]'::jsonb end) s;
    continue when v_n = 0;

    -- D-40: hotels still to book (January 2027 departures are exempt).
    if v_days > 32 and v_dep >= date '2027-02-01' and v_booked < v_n
       and not exists (select 1 from public.notifications x where x.reservation_id = r.id and x.kind = 'hotel_block_due') then
      perform public.notify_users(public.ops_recipients(r.data), r.id, 'hotel_block_due', jsonb_build_object(
        'group', r.data ->> 'groupName', 'checkIn', v_dep::text));
      v_count := v_count + 1;
    end if;

    continue when v_dep < date '2027-01-17';

    -- D-32: ask the agency once every hotel is booked with its quote.
    if v_days between 31 and 32 then
      if v_ready = v_n then
        if not exists (select 1 from public.hotel_confirm_mails m where m.reservation_id = r.id)
           and exists (select 1 from public.agencies a where a.id = r.agency_id and cardinality(a.confirm_emails) > 0)
           and exists (select 1 from jsonb_array_elements(r.data -> 'stays') s where not public.hotel_confirmed(r.data, s)) then
          insert into public.hotel_confirm_mails (reservation_id) values (r.id);
          perform set_config('app.proof_ack', 'on', true);
          perform set_config('app.system', 'on', true);
          update public.reservations
             set data = data || jsonb_build_object('confirmMail', jsonb_build_object('queuedAt', v_at, 'autoOn', (v_dep - 30)::text))
           where id = r.id;
          perform set_config('app.proof_ack', '', true);
          perform set_config('app.system', '', true);
          v_count := v_count + 1;
        end if;
      elsif not exists (select 1 from public.notifications x where x.reservation_id = r.id and x.kind = 'hotel_confirm_mail_blocked') then
        perform public.notify_users(public.ops_recipients(r.data), r.id, 'hotel_confirm_mail_blocked', jsonb_build_object(
          'group', r.data ->> 'groupName', 'checkIn', v_dep::text));
        v_count := v_count + 1;
      end if;
    end if;

    -- D-30: confirm what the agency left unanswered.
    if v_days <= 30 then
      v_add := '{}'::jsonb;
      v_missing := '{}';
      for v_stay in
        select s from jsonb_array_elements(r.data -> 'stays') s
      loop
        v_sid := v_stay ->> 'id';
        continue when public.hotel_confirmed(r.data, v_stay);
        v_neg := r.data -> 'negotiation' -> v_sid;
        if not public.stay_booked(r.status, r.data, v_stay) or not coalesce(v_neg ? 'quote', false)
           or public.stay_rejected(r.data, v_stay) then
          v_missing := v_missing || v_sid;
          continue;
        end if;
        select h.data into v_hotel from public.hotels h where h.id = v_stay ->> 'hotelId';
        v_add := v_add || jsonb_build_object(v_sid, jsonb_strip_nulls(jsonb_build_object(
          'hotelId', v_stay ->> 'hotelId',
          'single', coalesce(v_neg -> 'rates' -> 'single', v_neg -> 'rate', v_hotel -> 'rates' -> 'single'),
          'twin', coalesce(v_neg -> 'rates' -> 'twin', v_neg -> 'rate', v_hotel -> 'rates' -> 'twin'),
          'deposit', coalesce(v_neg -> 'deposit', '0'::jsonb),
          'quotePath', v_neg -> 'quote' -> 'evidence' -> 'path',
          'auto', true,
          'at', v_at, 'byName', '자동 확정 (D-30)')));
      end loop;

      if v_add <> '{}'::jsonb or jsonb_typeof(r.data -> 'departureConfirmed') is distinct from 'object' then
        perform set_config('app.proof_ack', 'on', true);
        perform set_config('app.system', 'on', true);
        update public.reservations
           set data = data
             || jsonb_build_object('hotelApprovals', coalesce(data -> 'hotelApprovals', '{}'::jsonb) || v_add)
             || case when jsonb_typeof(data -> 'departureConfirmed') = 'object' then '{}'::jsonb
                     else jsonb_build_object('departureConfirmed', jsonb_build_object('at', v_at, 'by', 'auto')) end
             || jsonb_build_object('autoConfirmed', jsonb_build_object(
                  'at', v_at,
                  'stays', coalesce(data -> 'autoConfirmed' -> 'stays', '[]'::jsonb)
                           || coalesce((select jsonb_agg(k) from jsonb_object_keys(v_add) k), '[]'::jsonb)))
         where id = r.id;
        perform set_config('app.proof_ack', '', true);
        perform set_config('app.system', '', true);
        if v_add <> '{}'::jsonb then
          perform public.notify_users(public.agency_recipients(r.agency_id) || public.ops_recipients(r.data), r.id, 'hotel_auto_confirmed', jsonb_build_object(
            'group', r.data ->> 'groupName', 'checkIn', v_dep::text));
        end if;
        v_count := v_count + 1;
      end if;

      -- Hotels that could not be confirmed: operations are told once per set of stays.
      if cardinality(v_missing) > 0 then
        v_note := array_to_string(v_missing, ',');
        if not exists (select 1 from public.notifications x where x.reservation_id = r.id
                         and x.kind = 'hotel_auto_confirm_blocked' and x.detail ->> 'stays' = v_note) then
          perform public.notify_users(public.ops_recipients(r.data), r.id, 'hotel_auto_confirm_blocked', jsonb_build_object(
            'group', r.data ->> 'groupName', 'checkIn', v_dep::text, 'stays', v_note));
        end if;
      end if;
    end if;
  end loop;
  return v_count;
end;
$function$;
revoke all on function public.confirm_schedule_at(date) from public, anon, authenticated;

create or replace function public.run_confirm_schedule()
 returns integer
 language sql
 security definer
 set search_path to ''
as $$
  select public.confirm_schedule_at((now() at time zone 'Europe/Madrid')::date);
$$;
revoke all on function public.run_confirm_schedule() from public, anon;
grant execute on function public.run_confirm_schedule() to authenticated, service_role;

-- The app server takes the waiting requests (service role only).
create or replace function public.claim_confirm_mails(p_limit integer default 20)
 returns setof public.hotel_confirm_mails
 language sql
 security definer
 set search_path to ''
as $$
  update public.hotel_confirm_mails m
     set status = 'sending', attempts = m.attempts + 1, claimed_at = now()
   where m.reservation_id in (
     select x.reservation_id from public.hotel_confirm_mails x
      where x.status = 'queued'
         -- a failed send is tried again an hour later (five times in all); a send cut off midway, after ten minutes
         or (x.status = 'failed' and x.attempts < 5 and x.claimed_at < now() - interval '1 hour')
         or (x.status = 'sending' and x.attempts < 5 and x.claimed_at < now() - interval '10 minutes')
      order by x.queued_at
      limit p_limit
      for update skip locked)
  returning m.*;
$$;
revoke all on function public.claim_confirm_mails(integer) from public, anon, authenticated;
grant execute on function public.claim_confirm_mails(integer) to service_role;

create or replace function public.finish_confirm_mail(p_reservation text, p_ok boolean, p_from text, p_from_name text,
                                                      p_to text[], p_error text)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_at text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_data jsonb;
begin
  update public.hotel_confirm_mails
     set status = case when p_ok then 'sent' else 'failed' end,
         sent_at = case when p_ok then now() end,
         from_email = p_from, to_emails = p_to, error = left(p_error, 500)
   where reservation_id = p_reservation;
  if not p_ok then return; end if;
  perform set_config('app.proof_ack', 'on', true);
  perform set_config('app.system', 'on', true);
  update public.reservations
     set data = data || jsonb_build_object('confirmMail', coalesce(data -> 'confirmMail', '{}'::jsonb)
           || jsonb_build_object('sentAt', v_at, 'from', p_from, 'fromName', p_from_name, 'to', to_jsonb(p_to)))
   where id = p_reservation
   returning data into v_data;
  perform set_config('app.proof_ack', '', true);
  perform set_config('app.system', '', true);
  perform public.notify_users(public.ops_recipients(v_data), p_reservation, 'hotel_confirm_mail_sent', jsonb_build_object(
    'group', v_data ->> 'groupName', 'checkIn', public.departure_date(v_data)::text, 'note', p_from));
end;
$function$;
revoke all on function public.finish_confirm_mail(text, boolean, text, text, text[], text) from public, anon, authenticated;
grant execute on function public.finish_confirm_mail(text, boolean, text, text, text[], text) to service_role;

-- Every morning (07:00–08:00 in Madrid).
create extension if not exists pg_cron;
select cron.unschedule(jobid) from cron.job where jobname = 'run-confirm-schedule';
select cron.schedule('run-confirm-schedule', '0 6 * * *', 'select public.run_confirm_schedule()');
