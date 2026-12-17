-- A hotel email may take several screenshots: a capture record keeps the first file in `evidence` and the
-- rest, in order, in `extra`. For the quote (the conditions email the agency sees):
--   * the agency may open every screenshot once the block is secured, like the first one;
--   * its confirmation (or refusal) is tied to the whole set: quote_key() joins the paths, so adding,
--     removing or replacing a screenshot asks it again. With one file the key is that file's path, as before,
--     so answers already given stay valid.

create or replace function public.quote_key(q jsonb)
 returns text
 language sql
 immutable
 set search_path to ''
as $function$
  select case when coalesce(q -> 'evidence' ->> 'path', '') = '' then null
    else (q -> 'evidence' ->> 'path') || coalesce((
      select string_agg('|' || (e.value ->> 'path'), '' order by e.ordinality)
        from jsonb_array_elements(case when jsonb_typeof(q -> 'extra') = 'array' then q -> 'extra' else '[]'::jsonb end)
             with ordinality e
       where coalesce(e.value ->> 'path', '') <> ''), '') end;
$function$;

-- One of the quote's screenshots (first or further).
create or replace function public.quote_has_file(q jsonb, p_path text)
 returns boolean
 language sql
 immutable
 set search_path to ''
as $function$
  select q -> 'evidence' ->> 'path' = p_path
      or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(q -> 'extra') = 'array' then q -> 'extra' else '[]'::jsonb end) e
                  where e ->> 'path' = p_path);
$function$;

do $$
declare
  v_fn record;
  v_def text;
begin
  for v_fn in select * from (values
    ('approve_hotels', '''quotePath'', v_neg -> ''quote'' -> ''evidence'' -> ''path'',', '''quotePath'', to_jsonb(public.quote_key(v_neg -> ''quote'')),'),
    ('confirm_schedule_at', '''quotePath'', v_neg -> ''quote'' -> ''evidence'' -> ''path'',', '''quotePath'', to_jsonb(public.quote_key(v_neg -> ''quote'')),'),
    ('reject_hotel', 'v_neg -> ''quote'' -> ''evidence'' ->> ''path''', 'public.quote_key(v_neg -> ''quote'')'),
    ('hotel_confirm_key', 'd -> ''negotiation'' -> (stay ->> ''id'') -> ''quote'' -> ''evidence'' ->> ''path''', 'public.quote_key(d -> ''negotiation'' -> (stay ->> ''id'') -> ''quote'')'),
    ('stay_rejected', 'd -> ''negotiation'' -> (stay ->> ''id'') -> ''quote'' -> ''evidence'' ->> ''path''', 'public.quote_key(d -> ''negotiation'' -> (stay ->> ''id'') -> ''quote'')'),
    ('hotel_confirmed', 'n -> ''quote'' -> ''evidence'' ->> ''path''', 'public.quote_key(n -> ''quote'')'),
    ('notify_hotel_confirm_due', 'r.data -> ''negotiation'' -> v_sid -> ''quote'' -> ''evidence'' ->> ''path''', 'public.quote_key(r.data -> ''negotiation'' -> v_sid -> ''quote'')'),
    ('attachments_agency_can_read', 'n.value -> ''quote'' -> ''evidence'' ->> ''path'' = object_name', 'public.quote_has_file(n.value -> ''quote'', object_name)')
  ) as x(fn, old, new) loop
    select pg_get_functiondef(p.oid) into v_def
      from pg_proc p join pg_namespace s on s.oid = p.pronamespace
     where s.nspname = 'public' and p.proname = v_fn.fn;
    if v_def is null then raise exception '%: not found', v_fn.fn; end if;
    if (length(v_def) - length(replace(v_def, v_fn.old, ''))) / length(v_fn.old) <> 1 then
      raise exception '%: expected text not found exactly once', v_fn.fn;
    end if;
    execute replace(v_def, v_fn.old, v_fn.new);
  end loop;
end $$;

revoke all on function public.quote_key(jsonb) from public, anon;
revoke all on function public.quote_has_file(jsonb, text) from public, anon;
grant execute on function public.quote_key(jsonb) to authenticated;
grant execute on function public.quote_has_file(jsonb, text) to authenticated;
