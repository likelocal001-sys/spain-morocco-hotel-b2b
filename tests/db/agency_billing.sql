-- Agency billing details: the agency submits, operations approve or send back. Always rolled back.
-- Success prints "ALL AGENCY BILLING TESTS PASSED".
do $t$
declare
  adm uuid;
  ag uuid;
  ag_agency text;
  v jsonb;
  v_count int;
  good jsonb := '{"legalName":"TEST TRAVEL CO., LTD.","taxId":"123-45-67891","address":"1 Jongno, Seoul, Korea","phone":"+82 2 1234 5678","billingEmail":"Bill@Test.kr"}';
begin
  select id into adm from public.profiles where role = 'admin' order by created_at limit 1;
  select id, agency_id into ag, ag_agency from public.profiles where role = 'client' and agency_id is not null order by created_at limit 1;
  if adm is null or ag is null then raise exception 'FAIL: test needs an admin and an agency user'; end if;

  if not public.kr_business_no_valid('123-45-67891') or public.kr_business_no_valid('123-45-67890') then
    raise exception 'FAIL: business number check'; end if;

  -- Agency: bad details are refused with the reasons.
  perform set_config('request.jwt.claims', json_build_object('sub', ag, 'role', 'authenticated')::text, true);
  begin
    perform public.submit_agency_billing(good || '{"legalName":"테스트여행사","taxId":"123"}');
    raise exception 'FAIL: invalid details accepted';
  exception when others then
    if sqlerrm <> 'billing_invalid:legalNameLatin|taxId' then raise; end if;
  end;

  v := public.submit_agency_billing(good);
  if v -> 'billing_pending' ->> 'taxId' <> '1234567891' or v -> 'billing_pending' ->> 'billingEmail' <> 'bill@test.kr' then
    raise exception 'FAIL: submission not normalised: %', v -> 'billing_pending'; end if;
  if v -> 'billing_pending' ->> 'byId' <> ag::text then raise exception 'FAIL: submitter not stamped'; end if;
  -- An agency cannot approve itself.
  begin
    perform public.review_agency_billing(ag_agency, true);
    raise exception 'FAIL: agency approved its own details';
  exception when others then
    if sqlerrm <> 'not allowed' then raise; end if;
  end;

  -- Operations were told.
  select count(*) into v_count from public.notifications where user_id = adm and kind = 'agency_billing_submitted';
  if v_count < 1 then raise exception 'FAIL: operations not notified'; end if;

  -- Operations: sending back needs a reason; approving makes the details current.
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  begin
    perform public.review_agency_billing(ag_agency, false, ' ');
    raise exception 'FAIL: sent back without a reason';
  exception when others then
    if sqlerrm not like 'a reason is required%' then raise; end if;
  end;
  v := public.review_agency_billing(ag_agency, false, 'Address does not match the certificate');
  if v -> 'billing_pending' -> 'rejected' ->> 'note' is null then raise exception 'FAIL: rejection not kept'; end if;
  begin
    perform public.review_agency_billing(ag_agency, true);
    raise exception 'FAIL: approved a submission that was sent back';
  exception when others then
    if sqlerrm <> 'nothing to review' then raise; end if;
  end;

  perform set_config('request.jwt.claims', json_build_object('sub', ag, 'role', 'authenticated')::text, true);
  perform public.submit_agency_billing(good || '{"address":"2 Jongno, Seoul, Korea"}');
  select count(*) into v_count from public.notifications where user_id = ag and kind = 'agency_billing_rejected';
  if v_count < 1 then raise exception 'FAIL: agency not told about the rejection'; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  v := public.review_agency_billing(ag_agency, true);
  if v ->> 'billing_pending' is not null or v -> 'billing' ->> 'address' <> '2 Jongno, Seoul, Korea' or v -> 'billing' ->> 'verifiedAt' is null then
    raise exception 'FAIL: approval: %', v; end if;
  if jsonb_array_length(v -> 'billing_log') < 4 then raise exception 'FAIL: log %', v -> 'billing_log'; end if;

  -- Agencies cannot write the table directly.
  perform set_config('request.jwt.claims', json_build_object('sub', ag, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  update public.agencies set billing = '{}'::jsonb where id = ag_agency;
  get diagnostics v_count = row_count;
  execute 'reset role';
  if v_count <> 0 then raise exception 'FAIL: agency changed its checked details directly'; end if;

  raise exception 'ALL AGENCY BILLING TESTS PASSED';
end $t$;
