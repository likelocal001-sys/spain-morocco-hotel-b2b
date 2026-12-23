-- An agency may cancel a group it entered by mistake itself, not only while it is still pending: also while
-- operations are working on it, as long as no hotel is blocked (step 4) for any stay and nothing is paid.
-- Once a hotel holds rooms, operations must release them (the block rule), so the agency asks to cancel instead.
-- The agency's reason is kept with the cancellation; an open cancel request is closed by it.
do $$
declare
  d text := pg_get_functiondef('public.guard_reservation_update()'::regprocedure);
  a text := '
    if old.status <> ''pending'' or v_any_paid or coalesce((old.data ->> ''paid'')::boolean, false) then';
  b text := '
    if old.status not in (''pending'', ''in_progress'') or v_any_paid or coalesce((old.data ->> ''paid'')::boolean, false)
       or exists (select 1 from jsonb_each(v_old_neg) e
                   where coalesce(e.value -> ''steps'', ''[]''::jsonb) ? ''optionHeld'') then';
  c text := '
    new.data := jsonb_set(old.data, ''{status}'', ''"cancelled"'')
      || jsonb_build_object(''cancelledAt'', now(), ''cancelledBy'', ''agency'');';
  e text := '
    new.data := (jsonb_set(old.data, ''{status}'', ''"cancelled"'') - ''cancelRequest'')
      || jsonb_build_object(''cancelledAt'', now(), ''cancelledBy'', ''agency'')
      || jsonb_strip_nulls(jsonb_build_object(''cancelReason'', nullif(left(btrim(coalesce(new.data ->> ''cancelReason'', '''')), 500), '''')));';
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 or (length(d) - length(replace(d, c, ''))) / length(c) <> 1 then
    raise exception 'guard_reservation_update was not patched';
  end if;
  execute replace(replace(d, a, b), c, e);
end;
$$;
