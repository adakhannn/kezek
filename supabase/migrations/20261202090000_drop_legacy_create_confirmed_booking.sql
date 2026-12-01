-- Drop the three-argument create_confirmed_booking (security package 3A, 2 Dec 2026).
--
-- 20261110101000_atomic_booking_requests created public.create_confirmed_booking(uuid, jsonb, text),
-- which reads the actor from the request JWT. 20261110123000_service_only_booking_commands replaced it
-- with the four-argument command (p_actor_id supplied by the authenticated HTTP boundary) and revoked
-- every grant on the old overload, but left the function itself in place. It was never updated after
-- that: it does not check that the business is approved (20261125110100), does not mark guest rows
-- (source = 'guest') and does not enforce the guest booking limits or the booking horizon
-- (20261201090000). Only the owner (postgres) can still call it, and nothing does: the API calls the
-- four-argument version from apps/web/src/lib/bookingRequestService.ts, and no SQL function, script,
-- web or mobile code references the old overload. Dropping it removes a stale copy of the booking
-- command that would bypass those rules if anyone ever granted it again.
--
-- Receipts (booking_creation_requests) written by the old overload stay replayable through the
-- four-argument command: the caller hash and payload hash are computed the same way, which
-- scripts/test-booking-requests-isolated.cjs checks before this migration runs.
--
-- The four-argument command, its grants (service_role only) and its comment are unchanged.
begin;

drop function if exists public.create_confirmed_booking(uuid, jsonb, text);

commit;
