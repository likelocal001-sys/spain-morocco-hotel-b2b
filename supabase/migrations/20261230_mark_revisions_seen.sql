-- "Marcar como revisado" on the agency's changes: written by the database in one step, on the row as it is
-- now. Sending the whole booking back (with the version the screen loaded) was refused whenever the row had
-- been saved meanwhile (a colleague typing in the same booking, a refresh crossing a save), so the click
-- seemed to do nothing.
create or replace function public.mark_revisions_seen(p_reservation text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_row public.reservations%rowtype;
begin
  if not public.is_admin() then raise exception 'staff only'; end if;
  update public.reservations
     set data = jsonb_set(data, '{revisions}', (
           select coalesce(jsonb_agg(case when x.v ->> 'status' = 'pending' then x.v else x.v || '{"seen": true}'::jsonb end order by x.o), '[]'::jsonb)
             from jsonb_array_elements(data -> 'revisions') with ordinality x(v, o)))
   where id = p_reservation and jsonb_typeof(data -> 'revisions') = 'array'
  returning * into v_row;
  if v_row.id is null then raise exception 'not found'; end if;
  return jsonb_build_object('revisions', v_row.data -> 'revisions', 'version', v_row.version);
end;
$function$;

revoke all on function public.mark_revisions_seen(text) from public, anon;
grant execute on function public.mark_revisions_seen(text) to authenticated;
