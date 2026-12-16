-- The agency approves each booked hotel (name, category and single/twin rates) from its list, one by one
-- or all at once. Approvals are written only by approve_hotels(), stamped by the server, and kept in
-- data.hotelApprovals.<stay> with the hotel and rates they were given for, so a later change asks again.
-- The guard keeps them like the proof acknowledgements (same app.proof_ack switch).

do $patch$
declare
  d text := pg_get_functiondef('public.guard_reservation_update()'::regprocedure);
begin
  if position('hotelApprovals' in d) = 0 then
    d := replace(d,
      $old$new.data := (new.data - 'proofAcks' - 'proofAckLog')
      || jsonb_strip_nulls(jsonb_build_object('proofAcks', old.data -> 'proofAcks', 'proofAckLog', old.data -> 'proofAckLog'));$old$,
      $new$new.data := (new.data - 'proofAcks' - 'proofAckLog' - 'hotelApprovals')
      || jsonb_strip_nulls(jsonb_build_object('proofAcks', old.data -> 'proofAcks', 'proofAckLog', old.data -> 'proofAckLog',
                                              'hotelApprovals', old.data -> 'hotelApprovals'));$new$);
    if position('hotelApprovals' in d) = 0 then
      raise exception 'guard_reservation_update was not patched';
    end if;
    execute d;
  end if;
end
$patch$;

create or replace function public.approve_hotels(p_reservation text, p_stays text[])
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_row public.reservations%rowtype;
  v_name text;
  v_stay jsonb;
  v_neg jsonb;
  v_hotel jsonb;
  v_add jsonb := '{}'::jsonb;
  v_at text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select * into v_row from public.reservations where id = p_reservation for update;
  if not found or v_row.agency_id is distinct from public.my_agency() then raise exception 'not allowed'; end if;
  if v_row.status = 'cancelled' then raise exception 'reservation is cancelled'; end if;
  select coalesce(nullif(p.full_name, ''), p.email) into v_name from public.profiles p where p.id = auth.uid();

  for v_stay in
    select s from jsonb_array_elements(case when jsonb_typeof(v_row.data -> 'stays') = 'array' then v_row.data -> 'stays' else '[]'::jsonb end) s
    where s ->> 'id' = any (p_stays)
  loop
    v_neg := v_row.data -> 'negotiation' -> (v_stay ->> 'id');
    -- Only a booked hotel: the reservation is confirmed or this stay's block is secured.
    if coalesce(v_stay ->> 'hotelId', '') = ''
       or not (v_row.status = 'confirmed' or coalesce(v_neg -> 'steps', '[]'::jsonb) ? 'optionHeld') then
      raise exception 'hotel not booked yet';
    end if;
    select h.data into v_hotel from public.hotels h where h.id = v_stay ->> 'hotelId';
    v_add := v_add || jsonb_build_object(v_stay ->> 'id', jsonb_strip_nulls(jsonb_build_object(
      'hotelId', v_stay ->> 'hotelId',
      'single', coalesce(v_neg -> 'rates' -> 'single', v_neg -> 'rate', v_hotel -> 'rates' -> 'single'),
      'twin', coalesce(v_neg -> 'rates' -> 'twin', v_neg -> 'rate', v_hotel -> 'rates' -> 'twin'),
      'at', v_at, 'byId', auth.uid(), 'byName', v_name)));
  end loop;
  if v_add = '{}'::jsonb then raise exception 'nothing to approve'; end if;

  perform set_config('app.proof_ack', 'on', true);
  update public.reservations
     set data = data || jsonb_build_object('hotelApprovals', coalesce(data -> 'hotelApprovals', '{}'::jsonb) || v_add)
   where id = p_reservation
   returning data into v_row.data;
  perform set_config('app.proof_ack', '', true);
  return v_row.data;
end;
$function$;

revoke all on function public.approve_hotels(text, text[]) from public, anon;
grant execute on function public.approve_hotels(text, text[]) to authenticated;
