-- The booking's rooms now follow the agency's latest document at once (status sheet, rooming list, order); each
-- hotel is then asked for them and holds roomChange.from until it accepts (the app works each hotel's figures on
-- what it holds). Bookings whose change was open before this rule move to the change's rooms. No trigger runs:
-- nothing new is asked of anyone, the hotels' work on the change is kept as it is.
set local session_replication_role = replica;
update public.reservations
   set data = jsonb_set(data, '{rooms}', data -> 'roomChange' -> 'to')
 where status <> 'cancelled'
   and data -> 'roomChange' ->> 'status' = 'open'
   and jsonb_typeof(data -> 'roomChange' -> 'to') = 'object'
   and data -> 'rooms' is distinct from data -> 'roomChange' -> 'to';
