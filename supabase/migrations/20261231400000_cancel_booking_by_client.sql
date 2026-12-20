-- The client cancels their own booking from a messenger (docs/BOOKING_CANCELLATION.md, «Кнопки под напоминанием»).
--
-- The Telegram bot knows the client by a verified link to the account, there is no browser session, and public.cancel_booking
-- without a session writes «cancelled automatically» to the history. This command names the client: the history and the
-- team's message then read as for a cancellation on the site. The caller (service role only) has proven who the client is.
-- Locks, money refusals and the status change stay in public.cancel_booking; the status change queues the messages.
--
-- Locks: CREATE FUNCTION only; no table is locked and no data is changed. Old code does not call it.
-- Rollback: drop function public.cancel_booking_by_client(uuid, uuid);
begin;
set local lock_timeout = '5s';

create function public.cancel_booking_by_client(p_booking_id uuid, p_actor_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_booking public.bookings;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    -- Somebody else's booking answers like one that does not exist.
    if p_actor_id is null or not exists (select 1 from public.bookings b where b.id = p_booking_id and b.client_id = p_actor_id) then
        raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND';
    end if;
    -- Locks staff, then the booking: the repeat and the start are read under them.
    v_booking := public._assert_booking_transition_access(p_booking_id);
    if v_booking.status = 'cancelled' then return jsonb_build_object('ok', true, 'already_cancelled', true); end if;
    if v_booking.start_at <= now() then
        raise exception using errcode = 'P0001', message = 'BOOKING_ALREADY_STARTED';
    end if;
    perform set_config('kezek.booking_actor', p_actor_id::text, true);
    perform public.cancel_booking(p_booking_id);
    perform set_config('kezek.booking_actor', '', true);
    return jsonb_build_object('ok', true, 'already_cancelled', false);
end;
$$;
revoke all on function public.cancel_booking_by_client(uuid, uuid) from public, anon, authenticated;
grant execute on function public.cancel_booking_by_client(uuid, uuid) to service_role;
comment on function public.cancel_booking_by_client(uuid, uuid) is
    'The client cancels from a messenger: the caller has proven the account (docs/BOOKING_CANCELLATION.md). Service role. 20261231400000.';

commit;
