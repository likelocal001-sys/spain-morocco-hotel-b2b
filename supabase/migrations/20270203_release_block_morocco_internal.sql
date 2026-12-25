-- Releasing the block of a Moroccan hotel is internal: agencies see only a Moroccan hotel's name, so the reason
-- is not posted in the agency's hotel chat and the agency gets no alert. The reason is kept on the stay's
-- negotiation (stripped from the agency's copy by agency_view) and the manager is told.
create or replace function public.release_block(p_reservation text, p_stay text, p_reason text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $$
declare
  v_row public.reservations%rowtype; v_name text; v_stay jsonb; v_neg jsonb; v_morocco boolean;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_at text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  if length(v_reason) < 3 or length(v_reason) > 1000 then raise exception 'a reason is required'; end if;
  select * into v_row from public.reservations where id = p_reservation for update;
  if not found then raise exception 'not allowed'; end if;
  select s into v_stay
    from jsonb_array_elements(case when jsonb_typeof(v_row.data -> 'stays') = 'array' then v_row.data -> 'stays' else '[]'::jsonb end) s
   where s ->> 'id' = p_stay;
  v_neg := v_row.data -> 'negotiation' -> p_stay;
  if v_stay is null or not coalesce(v_neg -> 'steps', '[]'::jsonb) ? 'optionHeld' then raise exception 'not blocked'; end if;
  v_morocco := public.is_morocco_city(v_stay ->> 'city');
  select coalesce(nullif(p.full_name, ''), p.email) into v_name from public.profiles p where p.id = auth.uid();
  perform set_config('app.release_block', 'on', true);
  perform set_config('app.talk', 'on', true);
  if v_morocco then
    update public.reservations
       set data = jsonb_set(data, array['negotiation', p_stay],
             v_neg || jsonb_build_object(
               'steps', (v_neg -> 'steps') - 'optionHeld',
               'checks', coalesce(v_neg -> 'checks', '{}'::jsonb) - 'optionHeld',
               'releaseLog', coalesce(v_neg -> 'releaseLog', '[]'::jsonb) || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
                 'hotelId', v_stay ->> 'hotelId', 'reason', v_reason, 'at', v_at, 'byId', auth.uid(), 'byName', v_name)))))
     where id = p_reservation returning data into v_row.data;
  else
    update public.reservations
       set data = jsonb_set(
             jsonb_set(data, array['negotiation', p_stay],
               v_neg || jsonb_build_object('steps', (v_neg -> 'steps') - 'optionHeld', 'checks', coalesce(v_neg -> 'checks', '{}'::jsonb) - 'optionHeld')),
             '{hotelTalk}', coalesce(data -> 'hotelTalk', '[]'::jsonb) || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
               'id', gen_random_uuid(), 'stay', p_stay, 'hotelId', v_stay ->> 'hotelId', 'kind', 'unblock', 'side', 'ops',
               'text', v_reason, 'at', v_at, 'byId', auth.uid(), 'byName', v_name))))
     where id = p_reservation returning data into v_row.data;
  end if;
  perform set_config('app.talk', '', true);
  perform set_config('app.release_block', '', true);
  perform public.notify_users(
    case when v_morocco then public.manager_recipients() else public.agency_recipients(v_row.agency_id) end,
    p_reservation, 'hotel_unblocked',
    jsonb_strip_nulls(jsonb_build_object('group', v_row.data ->> 'groupName', 'stay', p_stay, 'city', v_stay ->> 'city',
      'checkIn', v_stay ->> 'checkIn', 'note', left(v_reason, 300))));
  return v_row.data;
end;
$$;
