-- The hotel's price for a group (cotización), recorded from the hotel's email. A wrong price is the costliest
-- mistake in the flow, so the database checks every term again whatever screen sends it:
--   * how the hotel gave the price (per room or per person), breakfast, VAT and city tax are all stated;
--   * there is a price for every room type the group has, in a plausible range per room and night;
--   * the screenshot of the hotel's email is attached and the person confirmed the summary;
--   * the price is for the stay's current dates and rooms.
-- A hotel can only be marked as taking the group once its price is recorded.

alter table public.hotel_inquiries
  add column if not exists quote jsonb,
  add column if not exists quoted_at timestamptz,
  add column if not exists quoted_by uuid,
  add column if not exists quoted_by_name text;

create or replace function public.hotel_quote_problem(p_quote jsonb, p_reservation text, p_stay text)
returns text
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_data jsonb;
  v_stay jsonb;
  v_rooms jsonb;
  v_type text;
  v_people int;
  v_count int;
  v_price numeric;
  v_room numeric;
  v_basis text := p_quote ->> 'basis';
  v_num numeric;
begin
  if jsonb_typeof(p_quote) is distinct from 'object' then return 'shape'; end if;
  if v_basis is null or v_basis not in ('room', 'person') then return 'basis'; end if;
  select r.data into v_data from public.reservations r where r.id = p_reservation;
  if v_data is null then return 'reservation'; end if;
  select s into v_stay from jsonb_array_elements(coalesce(v_data -> 'stays', '[]'::jsonb)) s where s ->> 'id' = p_stay;
  if v_stay is null then
    v_stay := jsonb_build_object('checkIn', v_data ->> 'checkIn', 'checkOut', v_data ->> 'checkOut');
  end if;
  v_rooms := coalesce(v_data -> 'rooms', '{}'::jsonb);

  -- Given for the stay as it is now.
  if p_quote -> 'forStay' ->> 'checkIn' is distinct from v_stay ->> 'checkIn'
     or p_quote -> 'forStay' ->> 'checkOut' is distinct from v_stay ->> 'checkOut' then
    return 'stale';
  end if;

  foreach v_type in array array['single', 'twin', 'triple'] loop
    v_count := coalesce((v_rooms ->> v_type)::int, 0);
    if coalesce((p_quote -> 'forStay' -> 'rooms' ->> v_type)::int, 0) <> v_count then return 'stale'; end if;
    if v_count = 0 and p_quote -> 'perRoom' -> v_type is null then continue; end if;
    if jsonb_typeof(p_quote -> 'prices' -> v_type) is distinct from 'number'
       or jsonb_typeof(p_quote -> 'perRoom' -> v_type) is distinct from 'number' then
      return 'price:' || v_type;
    end if;
    v_people := case v_type when 'single' then 1 when 'twin' then 2 else 3 end;
    v_price := (p_quote -> 'prices' ->> v_type)::numeric;
    v_room := (p_quote -> 'perRoom' ->> v_type)::numeric;
    -- The per-room price must follow from what was typed and how the hotel gave it.
    if abs(v_room - case when v_basis = 'person' then v_price * v_people else v_price end) > 0.01 then
      return 'perRoom:' || v_type;
    end if;
    if v_room < 25 or v_room > 1500 then return 'range:' || v_type; end if;
  end loop;

  if p_quote ->> 'breakfast' is null or p_quote ->> 'breakfast' not in ('included', 'extra') then return 'breakfast'; end if;
  if p_quote ->> 'breakfast' = 'extra' then
    v_num := case when jsonb_typeof(p_quote -> 'breakfastPrice') = 'number' then (p_quote ->> 'breakfastPrice')::numeric end;
    if v_num is null or v_num < 3 or v_num > 60 then return 'breakfastPrice'; end if;
  end if;
  if p_quote ->> 'vat' is null or p_quote ->> 'vat' not in ('included', 'extra') then return 'vat'; end if;
  if p_quote ->> 'cityTax' is null or p_quote ->> 'cityTax' not in ('included', 'extra', 'none') then return 'cityTax'; end if;
  if p_quote ->> 'cityTax' = 'extra' then
    v_num := case when jsonb_typeof(p_quote -> 'cityTaxAmount') = 'number' then (p_quote ->> 'cityTaxAmount')::numeric end;
    if v_num is null or v_num < 0.5 or v_num > 15 then return 'cityTaxAmount'; end if;
  end if;
  if coalesce(p_quote -> 'evidence' ->> 'path', '') not like 'evidence/%' then return 'evidence'; end if;
  if p_quote ? 'mailUrl' and (p_quote ->> 'mailUrl') !~ '^https://\S+$' then return 'mailUrl'; end if;
  if p_quote ? 'optionUntil' and (p_quote ->> 'optionUntil') !~ '^\d{4}-\d{2}-\d{2}$' then return 'optionUntil'; end if;
  if (p_quote ->> 'confirmed') is distinct from 'true' then return 'confirm'; end if;
  return null;
end;
$$;
revoke execute on function public.hotel_quote_problem(jsonb, text, text) from public, anon;

create or replace function public.hotel_inquiries_quote()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_problem text;
begin
  if tg_op = 'INSERT' then
    -- A price comes with the hotel's answer, never with the question.
    new.quote := null;
    new.quoted_at := null;
    new.quoted_by := null;
    new.quoted_by_name := null;
    return new;
  end if;

  if new.quote is distinct from old.quote then
    if new.quote is null then
      raise exception 'quote_invalid:removed' using errcode = 'P0001';
    end if;
    if old.status <> 'asked' then
      raise exception 'quote_invalid:closed' using errcode = 'P0001';
    end if;
    v_problem := public.hotel_quote_problem(new.quote, old.reservation_id, old.stay_id);
    if v_problem is not null then
      raise exception 'quote_invalid:%', v_problem using errcode = 'P0001';
    end if;
    new.quoted_at := now();
    new.quoted_by := auth.uid();
    new.quoted_by_name := coalesce((select coalesce(nullif(p.full_name, ''), p.email) from public.profiles p where p.id = auth.uid()), '');
  else
    new.quoted_at := old.quoted_at;
    new.quoted_by := old.quoted_by;
    new.quoted_by_name := old.quoted_by_name;
  end if;

  -- The hotel takes the group only with its price recorded.
  if new.status = 'accepted' and old.status is distinct from 'accepted' and new.quote is null then
    raise exception 'quote_invalid:required' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function public.hotel_inquiries_quote() from public, anon;

drop trigger if exists hotel_inquiries_quote on public.hotel_inquiries;
create trigger hotel_inquiries_quote before insert or update on public.hotel_inquiries
  for each row execute function public.hotel_inquiries_quote();
