-- A booking of a living account must not carry the word «Anonymized» as the client's name (B-038, the rest of it).
--
-- Before 20261231590000 the clean-up of profiles unused for three years wrote that word instead of the name. Whoever came
-- back booked under it, and the salon still sees «Удалённый клиент» next to the contacts of a living person. Without a
-- stored name the cabinet shows the name of the account. In production this is one booking.
--
-- Not touched: bookings without an account (really deleted people keep the marker) and the old ones the seven-year
-- clean-up anonymised itself (anonymize_old_bookings_pii).
-- Only the name changes, so no notification is queued and no history row is written. Nothing to roll back.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '60s';

update public.bookings
   set client_name = null
 where client_name = 'Anonymized'
   and client_id is not null
   and start_at > now() - interval '2555 days';

commit;
