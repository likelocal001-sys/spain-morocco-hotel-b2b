-- A block the agency was already asked to confirm (hotel + its quote + step 4 "optionHeld") is released only
-- through release_block(), with a reason that goes to the hotel chat and to the agency. A plain save that
-- drops the step is refused, so a stale screen or a stray click cannot silently take the hotel away.
-- Still allowed without it: the stay moved to another hotel or was removed (a change request), the agency
-- turned the hotel down (reopen_rejected_hotel), or the booking is cancelled.

create or replace function public.guard_block_release()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $$
declare
  v_old jsonb; v_new jsonb; v_sid text;
begin
  if coalesce(current_setting('app.release_block', true), '') = 'on' or new.status = 'cancelled' then
    return new;
  end if;
  for v_old in
    select s from jsonb_array_elements(case when jsonb_typeof(old.data -> 'stays') = 'array' then old.data -> 'stays' else '[]'::jsonb end) s
  loop
    v_sid := v_old ->> 'id';
    continue when coalesce(v_old ->> 'hotelId', '') = '';
    continue when not coalesce(old.data -> 'negotiation' -> v_sid -> 'steps', '[]'::jsonb) ? 'optionHeld';
    continue when not coalesce(old.data -> 'negotiation' -> v_sid ? 'quote', false);
    select s into v_new
      from jsonb_array_elements(case when jsonb_typeof(new.data -> 'stays') = 'array' then new.data -> 'stays' else '[]'::jsonb end) s
     where s ->> 'id' = v_sid;
    continue when v_new is null or v_new ->> 'hotelId' is distinct from v_old ->> 'hotelId';
    continue when new.data -> 'hotelRejections' -> v_sid ->> 'hotelId' is not distinct from v_old ->> 'hotelId';
    if not coalesce(new.data -> 'negotiation' -> v_sid -> 'steps', '[]'::jsonb) ? 'optionHeld' then
      raise exception 'block_release_needs_reason';
    end if;
  end loop;
  return new;
end;
$$;

drop trigger if exists reservations_block_release_guard on public.reservations;
create trigger reservations_block_release_guard
  before update on public.reservations
  for each row execute function public.guard_block_release();

create or replace function public.release_block(p_reservation text, p_stay text, p_reason text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $$
declare
  v_row public.reservations%rowtype; v_name text; v_stay jsonb; v_neg jsonb;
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
  select coalesce(nullif(p.full_name, ''), p.email) into v_name from public.profiles p where p.id = auth.uid();
  perform set_config('app.release_block', 'on', true);
  perform set_config('app.talk', 'on', true);
  update public.reservations
     set data = jsonb_set(
           jsonb_set(data, array['negotiation', p_stay],
             v_neg || jsonb_build_object('steps', (v_neg -> 'steps') - 'optionHeld', 'checks', coalesce(v_neg -> 'checks', '{}'::jsonb) - 'optionHeld')),
           '{hotelTalk}', coalesce(data -> 'hotelTalk', '[]'::jsonb) || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
             'id', gen_random_uuid(), 'stay', p_stay, 'hotelId', v_stay ->> 'hotelId', 'kind', 'unblock', 'side', 'ops',
             'text', v_reason, 'at', v_at, 'byId', auth.uid(), 'byName', v_name))))
   where id = p_reservation returning data into v_row.data;
  perform set_config('app.talk', '', true);
  perform set_config('app.release_block', '', true);
  perform public.notify_users(public.agency_recipients(v_row.agency_id), p_reservation, 'hotel_unblocked',
    jsonb_strip_nulls(jsonb_build_object('group', v_row.data ->> 'groupName', 'stay', p_stay, 'city', v_stay ->> 'city',
      'checkIn', v_stay ->> 'checkIn', 'note', left(v_reason, 300))));
  return v_row.data;
end;
$$;

revoke all on function public.release_block(text, text, text) from public, anon;
grant execute on function public.release_block(text, text, text) to authenticated;
