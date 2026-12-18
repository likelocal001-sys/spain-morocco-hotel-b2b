-- Status sheet rule, as decided: more guests add rooms whenever it is; twins are only reduced from 32 days
-- before departure (or once the departure is confirmed, 출확). Drops the "no status-sheet change before D-32"
-- check added in 20270102; the 32-day reduction rule stays.
do $$
declare
  d text := pg_get_functiondef('public.guard_reservation_update()'::regprocedure);
  a text := '
    if new.data -> ''roomChange'' ->> ''source'' = ''status'' and v_days > 32 and not v_confirmed then
      raise exception ''room_rule:status_too_early'' using errcode = ''P0001'';
    end if;';
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then
    raise exception 'guard_reservation_update was not patched';
  end if;
  execute replace(d, a, '');
end;
$$;
