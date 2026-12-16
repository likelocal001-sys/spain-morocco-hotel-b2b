-- One agency-visible hotel email per stay: the conditions email (rates, deposit) recorded with the booking's quote.
-- Once the block is secured, that capture is what the agency sees, and confirming the hotel (or the D-30 automatic
-- confirmation) is the agency's check of it. Captures shared before quotes existed keep working as before.

create or replace function public.shared_proof_path(neg jsonb)
 returns text
 language sql
 immutable
 set search_path to ''
as $function$
  select coalesce(
    case when coalesce(neg -> 'steps', '[]'::jsonb) ? 'optionHeld'
      then nullif(neg -> 'quote' -> 'evidence' ->> 'path', '') end,
    case when neg -> 'checks' -> 'optionHeld' ->> 'at' is null
           or neg -> 'clientProof' ->> 'sharedAt' is null
           or neg -> 'clientProof' ->> 'sharedAt' >= neg -> 'checks' -> 'optionHeld' ->> 'at'
      then neg -> 'clientProof' -> 'file' ->> 'path' end,
    case when coalesce((neg -> 'clientProof' ->> 'shareOriginal')::boolean, false)
      then neg -> 'checks' -> 'optionHeld' -> 'evidence' ->> 'path' end
  );
$function$;

-- The final confirmation: a stay shared through its quote is checked by the agency's confirmation of the hotel
-- (hotel_not_confirmed already covers it); only older captures still need their own check.
do $$
declare
  v_def text := pg_get_functiondef('public.confirm_blockers(text, jsonb, uuid)'::regprocedure);
  v_old text := 'if v_path is null or v_ack ->> ''status'' is distinct from ''ok'' or v_ack ->> ''path'' is distinct from v_path then';
  v_new text := 'if v_path is null or (v_path is distinct from v_neg -> ''quote'' -> ''evidence'' ->> ''path''
       and (v_ack ->> ''status'' is distinct from ''ok'' or v_ack ->> ''path'' is distinct from v_path)) then';
begin
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'confirm_blockers: expected text not found exactly once';
  end if;
  execute replace(v_def, v_old, v_new);
end $$;

-- No separate "check the hotel's email" notification when it is the quote's: hotel_confirm_requested covers it.
do $$
declare
  v_def text := pg_get_functiondef('public.reservation_notify()'::regprocedure);
  v_old text := 'if v_path is not null and v_path is distinct from public.shared_proof_path(o -> ''negotiation'' -> v_key) then';
  v_new text := 'if v_path is not null and v_path is distinct from public.shared_proof_path(o -> ''negotiation'' -> v_key)
       and v_path is distinct from d -> ''negotiation'' -> v_key -> ''quote'' -> ''evidence'' ->> ''path'' then';
begin
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'reservation_notify: expected text not found exactly once';
  end if;
  execute replace(v_def, v_old, v_new);
end $$;
