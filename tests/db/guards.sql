-- Database rule tests. Run against a database with all migrations applied:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=0 -f tests/db/guards.sql
-- Everything happens inside one DO block that always ends with an exception, so nothing is ever kept,
-- even on the production database. Success prints "ALL DB TESTS PASSED"; a failure prints "FAIL: ...".
--
-- It needs one operations user (admin), one agency user and one of that agency's reservations; it picks them
-- from the data, and creates a temporary hotel.

do $t$
declare
  adm uuid;
  ag uuid;
  ag_agency text;
  res text;
  r record;
  v_count int;
  v_ver int;

begin
  select id into adm from public.profiles where role = 'admin' order by created_at limit 1;
  select rv.id, pf.id, pf.agency_id into res, ag, ag_agency
    from public.reservations rv join public.profiles pf on pf.agency_id = rv.agency_id and pf.role = 'client'
   where rv.status in ('pending', 'in_progress') order by rv.created_at, pf.created_at limit 1;
  if adm is null or ag is null or res is null then raise exception 'FAIL: test needs an admin, an agency user and an open reservation of that agency'; end if;

  -- iban_valid / hotel_gaps
  if not public.iban_valid('ES91 2100 0418 4502 0005 1332') then raise exception 'FAIL: valid IBAN rejected'; end if;
  if public.iban_valid('ES76 2100 0418 4502 0005 1332') then raise exception 'FAIL: bad check digits accepted'; end if;
  if public.iban_valid('ES91 2100 0418') then raise exception 'FAIL: short IBAN accepted'; end if;
  if public.hotel_gaps('{"address":"a","phone":"1","contacts":[{"email":"x@y.z"}],"bank":{"bankName":"b","holder":"h","iban":"ES91 2100 0418 4502 0005 1332"}}') <> '{}' then
    raise exception 'FAIL: complete hotel reported as incomplete'; end if;
  if public.hotel_gaps('{}') <> array['address', 'phone', 'email', 'bank'] then raise exception 'FAIL: empty hotel gaps %', public.hotel_gaps('{}'); end if;

  insert into public.hotels (id, data) values ('h-dbtest', '{"id":"h-dbtest","nameEs":"DB Test","city":"Madrid","stars":4,"address":"C/1","phone":"+34","contacts":[{"id":"c","name":"","email":"a@b.es","phone":""}],"bank":{"bankName":"B","holder":"H","iban":"ES91 2100 0418 4502 0005 1332","bic":""},"feeRate":4,"busParking":true,"notes":""}');

  -- Row versions go up on every update and never live inside data.
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  select version into v_ver from public.reservations where id = res;
  update public.reservations set data = data || '{"rowVersion": 999}' where id = res;
  select version, data ? 'rowVersion' as leaked into r from public.reservations where id = res;
  if r.version <> v_ver + 1 then raise exception 'FAIL: version did not go up (% -> %)', v_ver, r.version; end if;
  if r.leaked then raise exception 'FAIL: rowVersion stored inside data'; end if;
  update public.reservations set data = data where id = res and version = v_ver;
  get diagnostics v_count = row_count;
  if v_count <> 0 then raise exception 'FAIL: stale version was allowed to save'; end if;

  -- Final confirmation is refused until every rule holds.
  begin
    update public.reservations set data = data || jsonb_build_object('status', 'confirmed', 'assignee', null) where id = res;
    raise exception 'FAIL: bare confirm allowed';
  exception when others then
    if sqlerrm not like 'confirm_blocked:%not_assignee%' then raise; end if;
  end;

  update public.reservations set data = data || jsonb_build_object(
      'assignee', jsonb_build_object('id', adm, 'name', 'A'),
      'stays', '[{"id":"s1","city":"Madrid","checkIn":"2027-01-10","checkOut":"2027-01-11","stars":4,"hotelId":"h-dbtest"}]'::jsonb,
      'revisions', '[]'::jsonb, 'roomChange', null, 'cancelRequest', null,
      'negotiation', '{"s1":{"steps":["optionHeld"],"checks":{"optionHeld":{"at":"2026-12-01T00:00:00Z","byId":"a","byName":"b","evidence":{"name":"e","size":1,"path":"evidence/dbtest.png"}}},"clientProof":{"shareOriginal":true,"sharedAt":"2026-12-02T00:00:00Z"}}}'::jsonb)
   where id = res;

  -- Sharing the proof notified the agency.
  select count(*) into v_count from public.notifications where reservation_id = res and user_id = ag and kind = 'proof_shared' and detail ->> 'stay' = 's1';
  if v_count <> 1 then raise exception 'FAIL: agency not notified of shared proof (%)', v_count; end if;

  begin
    update public.reservations set data = jsonb_set(data, '{status}', '"confirmed"') where id = res;
    raise exception 'FAIL: confirm allowed before the agency checked';
  exception when others then
    if sqlerrm <> 'confirm_blocked:agency_not_checked:s1' then raise; end if;
  end;

  -- The agency checks the confirmation; operations (the assignee) are notified.
  perform set_config('request.jwt.claims', json_build_object('sub', ag, 'role', 'authenticated')::text, true);
  if (public.ack_hotel_proof(res, 's1', 'ok') ->> 'rowVersion') is null then raise exception 'FAIL: ack did not return rowVersion'; end if;
  -- A user sees only their own notifications.
  execute 'set local role authenticated';
  select count(*) into v_count from public.notifications where user_id <> ag;
  execute 'reset role';
  if v_count > 0 then raise exception 'FAIL: notifications of other users visible (%)', v_count; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  select count(*) into v_count from public.notifications where reservation_id = res and user_id = adm and kind = 'proof_ok';
  if v_count <> 1 then raise exception 'FAIL: assignee not notified of the agency check (%)', v_count; end if;

  -- Someone else is the assignee: refused.
  update public.reservations set data = data || '{"assignee":{"id":"00000000-0000-0000-0000-000000000000","name":"X"}}' where id = res;
  begin
    update public.reservations set data = jsonb_set(data, '{status}', '"confirmed"') where id = res;
    raise exception 'FAIL: confirm allowed for a non-assignee';
  exception when others then
    if sqlerrm <> 'confirm_blocked:not_assignee' then raise; end if;
  end;

  -- An open cancel request blocks it too.
  update public.reservations set data = data || jsonb_build_object('assignee', jsonb_build_object('id', adm, 'name', 'A'),
    'cancelRequest', '{"status":"open","requestedAt":"2026-12-01T00:00:00Z"}'::jsonb) where id = res;
  begin
    update public.reservations set data = jsonb_set(data, '{status}', '"confirmed"') where id = res;
    raise exception 'FAIL: confirm allowed with an open cancel request';
  exception when others then
    if sqlerrm <> 'confirm_blocked:open_cancel_request' then raise; end if;
  end;

  -- Everything in place: confirmed, and the agency is told.
  update public.reservations set data = (data - 'cancelRequest') || '{"status":"confirmed"}' where id = res;
  select status into r from public.reservations where id = res;
  if r.status <> 'confirmed' then raise exception 'FAIL: confirm refused when all rules hold'; end if;
  select count(*) into v_count from public.notifications where reservation_id = res and user_id = ag and kind = 'confirmed';
  if v_count <> 1 then raise exception 'FAIL: agency not notified of confirmation (%)', v_count; end if;
  -- The person who made a change is not notified of it.
  select count(*) into v_count from public.notifications where reservation_id = res and user_id = adm and kind in ('confirmed', 'assigned');
  if v_count <> 0 then raise exception 'FAIL: actor notified of own change'; end if;

  raise exception 'ALL DB TESTS PASSED';
end $t$;
