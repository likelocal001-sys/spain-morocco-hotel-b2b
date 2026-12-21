-- Images and files in the chat between the agency and operations (hotelTalk). Both sides upload into the
-- "talk/" folder of the attachments bucket; post_hotel_talk() attaches only files the sender uploaded, and the
-- agency may read a talk file once it is in one of its own bookings' chat.

-- More kinds of files people send in a chat (Word, PowerPoint, 한글, text, CSV, GIF).
update storage.buckets
   set allowed_mime_types = (
     select array_agg(distinct m) from unnest(coalesce(allowed_mime_types, '{}'::text[]) || array[
       'image/gif', 'text/plain', 'text/csv',
       'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
       'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
       'application/x-hwp', 'application/haansofthwp', 'application/vnd.hancom.hwp', 'application/vnd.hancom.hwpx'
     ]) m)
 where id = 'attachments';

drop policy if exists attachments_insert on storage.objects;
create policy attachments_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'attachments'
    and (
      public.attachments_is_operator()
      or (storage.foldername(name))[1] = any (array['rooming', 'order', 'talk'])
      or ((storage.foldername(name))[1] = 'finance' and public.is_finance())
    )
  );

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
             or (public.quote_has_file(n.value -> 'quote', object_name)
                 and (r.status = 'confirmed' or coalesce(n.value -> 'steps', '[]'::jsonb) ? 'optionHeld'))
        )
        or (object_name like 'talk/%' and exists (
          select 1 from jsonb_array_elements(case when jsonb_typeof(r.data -> 'hotelTalk') = 'array' then r.data -> 'hotelTalk' else '[]'::jsonb end) e
          where jsonb_typeof(e -> 'files') = 'array' and e -> 'files' @> jsonb_build_array(jsonb_build_object('path', object_name))
        ))
      )
  )
  or (public.is_finance() and exists (
    select 1 from public.hotel_ledger l
     where l.agency_id = public.my_agency()
       and (l.files @> jsonb_build_array(jsonb_build_object('path', object_name))
            or l.agreement_files @> jsonb_build_array(jsonb_build_object('path', object_name)))
  ));
$function$;

-- A message with files: the text may be empty when files are attached. Files are { name, size, path } of objects
-- the sender uploaded to talk/ (at most 10).
drop function if exists public.post_hotel_talk(text, text, text);
create or replace function public.post_hotel_talk(p_reservation text, p_stay text, p_text text, p_files jsonb default '[]'::jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_row public.reservations%rowtype;
  v_ops boolean := public.is_admin();
  v_name text;
  v_text text := btrim(coalesce(p_text, ''));
  v_stay jsonb;
  v_files jsonb := '[]'::jsonb;
  v_f jsonb;
  v_path text;
  v_fname text;
  v_at text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select * into v_row from public.reservations where id = p_reservation for update;
  if not found or not (v_ops or v_row.agency_id is not distinct from public.my_agency() and v_row.agency_id is not null) then
    raise exception 'not allowed';
  end if;
  if jsonb_typeof(coalesce(p_files, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_files, '[]'::jsonb)) > 10 then
    raise exception 'talk_files_invalid';
  end if;
  for v_f in select * from jsonb_array_elements(coalesce(p_files, '[]'::jsonb)) loop
    v_path := v_f ->> 'path';
    v_fname := left(btrim(coalesce(v_f ->> 'name', '')), 200);
    if v_path is null or v_path !~ '^talk/[0-9a-f-]{36}\.[a-z0-9]{1,5}$' or v_fname = '' then
      raise exception 'talk_files_invalid';
    end if;
    -- Only a file this person uploaded: no one can reach another chat's file by naming its path.
    if not exists (select 1 from storage.objects o
                    where o.bucket_id = 'attachments' and o.name = v_path and o.owner_id = auth.uid()::text) then
      raise exception 'talk_files_invalid';
    end if;
    v_files := v_files || jsonb_build_array(jsonb_build_object(
      'name', v_fname, 'path', v_path, 'size', greatest(0, coalesce((v_f ->> 'size')::bigint, 0))));
  end loop;
  if (v_text = '' and jsonb_array_length(v_files) = 0) or length(v_text) > 2000 then raise exception 'a message is required'; end if;
  if nullif(p_stay, '') is not null then
    select s into v_stay
      from jsonb_array_elements(case when jsonb_typeof(v_row.data -> 'stays') = 'array' then v_row.data -> 'stays' else '[]'::jsonb end) s
     where s ->> 'id' = p_stay;
    if v_stay is null then raise exception 'no such stay'; end if;
  end if;
  select coalesce(nullif(p.full_name, ''), p.email) into v_name from public.profiles p where p.id = auth.uid();

  perform set_config('app.talk', 'on', true);
  update public.reservations
     set data = jsonb_set(data, '{hotelTalk}', coalesce(data -> 'hotelTalk', '[]'::jsonb) || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
           'id', gen_random_uuid(), 'stay', nullif(p_stay, ''), 'hotelId', v_stay ->> 'hotelId', 'kind', 'message',
           'side', case when v_ops then 'ops' else 'agency' end,
           'text', nullif(v_text, ''), 'files', case when jsonb_array_length(v_files) > 0 then v_files end,
           'at', v_at, 'byId', auth.uid(), 'byName', v_name))))
   where id = p_reservation
   returning data into v_row.data;
  perform set_config('app.talk', '', true);

  perform public.notify_users(
    case when v_ops then public.agency_recipients(v_row.agency_id) else public.ops_recipients(v_row.data) end,
    p_reservation, 'hotel_talk',
    jsonb_strip_nulls(jsonb_build_object('group', v_row.data ->> 'groupName', 'stay', nullif(p_stay, ''),
      'city', v_stay ->> 'city', 'checkIn', v_stay ->> 'checkIn',
      'note', left(coalesce(nullif(v_text, ''), (select '📎 ' || string_agg(f ->> 'name', ', ') from jsonb_array_elements(v_files) f)), 300))));
  return v_row.data;
end;
$function$;

revoke all on function public.post_hotel_talk(text, text, text, jsonb) from public, anon;
grant execute on function public.post_hotel_talk(text, text, text, jsonb) to authenticated;
