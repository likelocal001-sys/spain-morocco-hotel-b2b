-- The order-file import used to put the title line (the tour's product page link) into the general
-- requests, so it went out to hotels as "Observaciones". It now has its own field, productUrl.
-- Move the links already saved: only requests that are nothing but a single http(s) address.
update public.reservations
   set data = data || jsonb_build_object('requests', '', 'productUrl', btrim(data->>'requests')),
       version = version + 1
 where data->>'requests' ~ '^\s*https?://\S+\s*$'
   and coalesce(data->>'productUrl', '') = '';
