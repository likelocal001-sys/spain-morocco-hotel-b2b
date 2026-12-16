-- Per-inquiry hotel prices are withdrawn: a hotel's rates are entered once, in the hotel record.
drop trigger if exists hotel_inquiries_quote on public.hotel_inquiries;
drop function if exists public.hotel_inquiries_quote();
drop function if exists public.hotel_quote_problem(jsonb, text, text);
alter table public.hotel_inquiries
  drop column if exists quote,
  drop column if exists quoted_at,
  drop column if exists quoted_by,
  drop column if exists quoted_by_name;
