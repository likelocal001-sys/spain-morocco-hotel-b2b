-- Head counts move a lot until a month before departure. The agency's weekly status sheet (모객현황표) changes
-- no rooms before 32 days before departure (unless the departure is confirmed, 출확); from then on twins follow
-- it both ways. The core block rule moves with it: twins held are never reduced more than 32 days out.
-- Same as STATUS_FROM_DAYS / REDUCE_FROM_DAYS in lib/pax-files.ts.
do $$
declare
  d text := pg_get_functiondef('public.guard_reservation_update()'::regprocedure);
  a text := '    if v_to_twin < v_ref_twin and v_days > 30 and not v_confirmed then
      raise exception ''room_rule:reduce_too_early'' using errcode = ''P0001'';
    end if;';
  b text := '    if v_to_twin < v_ref_twin and v_days > 32 and not v_confirmed then
      raise exception ''room_rule:reduce_too_early'' using errcode = ''P0001'';
    end if;
    if new.data -> ''roomChange'' ->> ''source'' = ''status'' and v_days > 32 and not v_confirmed then
      raise exception ''room_rule:status_too_early'' using errcode = ''P0001'';
    end if;';
  c text := '         - (now() at time zone ''Europe/Madrid'')::date > 30 then';
  e text := '         - (now() at time zone ''Europe/Madrid'')::date > 32 then';
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1
     or (length(d) - length(replace(d, c, ''))) / length(c) <> 1 then
    raise exception 'guard_reservation_update was not patched';
  end if;
  d := replace(replace(d, a, b), c, e);
  d := replace(d, '  --  * twins held (or already asked for) are never reduced more than 30 days before departure,',
                  '  --  * twins held (or already asked for) are never reduced more than 32 days before departure,');
  execute d;
end;
$$;
