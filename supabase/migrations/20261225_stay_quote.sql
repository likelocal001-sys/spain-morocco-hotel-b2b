-- Each booking's own quote from the hotel: rates for these dates, the deposit % and the hotel's email
-- (data.negotiation.<stay>.rates / .deposit / .quote.evidence). The agency may open that email once the
-- hotel is booked for the stay (block secured or booking confirmed), and its approval of a hotel now also
-- covers the deposit and the email, so a change of either asks again.

create or replace function public.attachments_agency_can_read(object_name text)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select exists (
    select 1
    from public.reservations r
    join public.profiles p on p.agency_id = r.agency_id
    where p.id = auth.uid()
      and (
        r.data -> 'roomingList' ->> 'path' = object_name
        or r.data -> 'voucherFile' ->> 'path' = object_name
        or r.data -> 'orderFile' ->> 'path' = object_name
        or exists (
          select 1 from jsonb_each(coalesce(r.data -> 'negotiation', '{}'::jsonb)) n
          where public.shared_proof_path(n.value) = object_name
             or public.invoice_path(n.value) = object_name
             or (n.value -> 'quote' -> 'evidence' ->> 'path' = object_name
                 and (r.status = 'confirmed' or coalesce(n.value -> 'steps', '[]'::jsonb) ? 'optionHeld'))
        )
      )
  );
$function$;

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
      'deposit', case when v_neg ? 'quote' then coalesce(v_neg -> 'deposit', '0'::jsonb) end,
      'quotePath', v_neg -> 'quote' -> 'evidence' -> 'path',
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
