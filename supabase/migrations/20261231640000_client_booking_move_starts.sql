-- A client moves their own booking a little: 10:00–11:00 to 10:15 (B-047, the outside review of the app, row 16).
--
-- «Перенести запись» on the site, in the app and under a reminder in Telegram read the free times from
-- get_free_slots_complex_day_v1, where the booking being moved counts as taken: the visit itself hid every start that
-- overlapped it. The command that moves the booking (reschedule_booking_request) has always left it out.
-- The business's own window of a move already reads the starts from private.booking_move_starts, which leaves the booking
-- out. This function gives the same starts to the client: same master, same branch, same length, no other masters.
--
-- Who may ask: the client of the booking, and the server (the buttons in Telegram, after it has checked the person).
-- Anybody else is told there is no such booking. As before, a master over the plan's limit takes no online bookings and
-- has no starts here. Nothing is written; the command checks everything again.
--
-- Rollback: drop function public.client_booking_move_starts(uuid, date); (the old site and app do not call it).
-- Checks: scripts/booking-move-checks.sql, «The client's own times».
begin;
set local lock_timeout = '2s';
set local statement_timeout = '60s';

create function public.client_booking_move_starts(p_booking_id uuid, p_day date)
returns jsonb
language plpgsql
stable security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
    v_booking public.bookings;
    v_tz text;
begin
    select * into v_booking from public.bookings where id = p_booking_id;
    if not found or not (coalesce(auth.role(), '') = 'service_role' or coalesce(v_booking.client_id = auth.uid(), false)) then
        raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND';
    end if;
    if v_booking.staff_id = any(private.online_hidden_staff(v_booking.biz_id, auth.uid())) then return '[]'::jsonb; end if;
    select coalesce(nullif(btrim(z.tz), ''), 'Asia/Bishkek') into v_tz from public.businesses z where z.id = v_booking.biz_id;
    return private.booking_move_starts(v_booking, v_booking.staff_id, p_day, v_tz);
end;
$function$;

revoke all on function public.client_booking_move_starts(uuid, date) from public, anon;
grant execute on function public.client_booking_move_starts(uuid, date) to authenticated, service_role;

commit;
