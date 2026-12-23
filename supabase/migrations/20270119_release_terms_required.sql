-- A hotel block (step 4) is secured with the hotel's email; its release days and cancellation terms are typed from
-- that email every time (negotiation.<stay>.release). A stay cannot reach step 4 without them. The trigger runs after
-- reservations_guard (by name), so an agency's write is already reduced to what it may change.
create or replace function public.require_release_terms()
returns trigger
language plpgsql
set search_path to ''
as $$
declare
  v_stay text;
  v_neg jsonb;
begin
  for v_stay, v_neg in select key, value from jsonb_each(coalesce(new.data -> 'negotiation', '{}'::jsonb)) loop
    if coalesce(v_neg -> 'steps', '[]'::jsonb) ? 'optionHeld'
       and not coalesce(old.data -> 'negotiation' -> v_stay -> 'steps', '[]'::jsonb) ? 'optionHeld'
       and (jsonb_typeof(v_neg -> 'release' -> 'days') is distinct from 'number'
            or length(btrim(coalesce(v_neg -> 'release' ->> 'policy', ''))) < 3) then
      raise exception 'release_terms_required' using errcode = 'P0001', detail = v_stay;
    end if;
  end loop;
  return new;
end;
$$;
revoke execute on function public.require_release_terms() from public, anon, authenticated;

drop trigger if exists require_release_terms on public.reservations;
drop trigger if exists reservations_release_terms on public.reservations;
create trigger reservations_release_terms
  before update on public.reservations
  for each row
  when (new.data -> 'negotiation' is distinct from old.data -> 'negotiation')
  execute function public.require_release_terms();
