-- The business moves a client's booking to another time or master (step A4; docs/BOOKING_CANCELLATION.md).
-- Owner decision of 16 Dec 2026: the owner, admins, managers and the branch's admin may do it, with a reason from the same
-- list as a cancellation. The client is told at once what it was and what it is now, and may refuse: they cancel in one
-- tap. A master does not move bookings, whatever the setting «Кто может отменять» says.
--
-- 1. public.move_booking_by_business, service role only: the checks of the client's own move (reschedule_booking_request:
--    receipt by request id, schedule with breaks and time off, branch, horizon, overlap) for the chosen master, who must
--    perform every service of the visit. The branch, the services and the length stay. Refused: a paid, started, held or
--    cancelled booking, a queue ticket, one with a benefit or a shift line, and a date on which the client would pay more
--    (their package or promotion does not cover it). Refused until the salon says it told the client itself: no message
--    can reach them, or the old or the new time is less than two hours away.
-- 2. public.booking_move_options: one day of free starts for every master of the branch who can do the visit.
-- 3. public.booking_move_notice: what the messages and the client's page say, only while the booking is still where the
--    business put it. Several moves before the client heard of the first are one: from the time they know. Heard means a
--    message to the client's own address, chat, number or install; one to the team, or one that failed, does not count.
-- 4. No new message type: the booking's new revision queues its ordinary 'confirm', and the new site writes it as a move.
--    claim_booking_notification (body of 20261231200000) may send that one at once.
-- 5. booking_events_record, booking_cancellation (bodies of 20261231160000) and booking_history (20261231200000): the
--    reason of a move, who told the client, «can_move», and «after the move» on a client's cancellation that directly
--    follows one. The open «Не смогу принять» is closed by booking_cancel_requests_follow, as before.
--
-- ORDER: after 20261231200000, before the new site. The live site keeps working: it calls nothing of this and ignores the
-- new fields. A move made by the new site and sent by an old worker reaches the client as an ordinary confirmation with the
-- new time, so nothing has to be cleaned in the queue before a rollback of the site.
--
-- Locks, until commit: ACCESS EXCLUSIVE on booking_events only (a nullable column without a default: no rewrite, no scan).
-- A booking command that writes its history waits for the commit, milliseconds. lock_timeout 800 ms: the file gives up
-- first, changes nothing and may be run again. No data is changed.
--
-- Rollback (the site first; the moves stay, who told the client is lost):
--   drop function public.move_booking_by_business(uuid, uuid, uuid, uuid, uuid, timestamptz, text, text, uuid, boolean, boolean),
--     public.booking_move_options(uuid, uuid, date), public.booking_move_notice(uuid);
--   re-run booking_history and claim_booking_notification from 20261231200000, private.booking_events_record and
--   booking_cancellation from 20261231160000;
--   drop function private.booking_move_refusal(public.bookings), private.booking_expected_amount(uuid),
--     private.booking_event_after_move(uuid, text, text, bigint), private.booking_staff_fits(uuid, uuid),
--     private.booking_move_starts(public.bookings, uuid, date, text), private.booking_client_heard(uuid, uuid);
--   alter table public.booking_events drop column client_told;
begin;
-- Below deadlock_timeout (1 s): see «Locks» above.
set local lock_timeout = '800ms';

alter table public.booking_events add column client_told boolean;
comment on column public.booking_events.client_told is
    'A move by the business: the salon said it told the client itself, because no message reaches them or the visit is close. 20261231220000.';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Rules shared by the command, the list of times and the buttons
-- ---------------------------------------------------------------------------------------------------------------

-- Null: the business may move it now. The money refusals are those of the client's own move and of a cancellation.
create function private.booking_move_refusal(p_booking public.bookings) returns text
language sql stable security definer set search_path = pg_catalog, public
as $$
    select case
        when p_booking.source = 'walk_in' then 'WALK_IN_RESCHEDULE_NOT_ALLOWED'
        when p_booking.status = 'paid' or p_booking.promotion_applied is not null or p_booking.subscription_applied is not null
            or exists (select 1 from public.staff_shift_items i where i.booking_id = p_booking.id)
            or exists (select 1 from public.client_visit_package_uses u where u.booking_id = p_booking.id and u.reverted_at is null) then 'BOOKING_FINANCIAL_REVERSAL_REQUIRED'
        when p_booking.status <> 'confirmed' then 'BOOKING_STATUS_NOT_RESCHEDULABLE'
        when p_booking.start_at <= now() then 'BOOKING_ALREADY_STARTED'
    end;
$$;

-- What the client would pay at the salon if the visit took place as the booking stands now: the rules of «Пришёл»
-- (update_booking_status_with_promotion). The benefits depend on the date of the visit; the catalog price does not.
create function private.booking_expected_amount(p_booking_id uuid) returns numeric
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
    v_package uuid := private.visit_package_pick(p_booking_id);
    v_quote jsonb;
    v_promotion jsonb;
    v_rest numeric;
begin
    if v_package is not null then v_quote := private.visit_package_quote(p_booking_id, v_package); end if;
    if v_quote is null then
        v_promotion := private.promotion_candidate(p_booking_id);
        return coalesce((v_promotion ->> 'final_amount')::numeric, private.booking_catalog_amount(p_booking_id), 0);
    end if;
    v_rest := greatest(coalesce((v_quote ->> 'uncovered_amount')::numeric, 0), 0);
    if v_rest > 0 then
        v_promotion := private.promotion_candidate_on_base(p_booking_id, v_rest);
        v_rest := coalesce((v_promotion ->> 'final_amount')::numeric, v_rest);
    end if;
    return v_rest + case when v_quote ->> 'kind' = 'prepaid' then 0 else coalesce((v_quote ->> 'final_covered')::numeric, 0) end;
end;
$$;

-- The client cancelled a booking that nothing had touched since the business moved it.
create function private.booking_event_after_move(p_booking_id uuid, p_kind text, p_role text, p_revision bigint) returns boolean
language sql stable security definer set search_path = pg_catalog, public
as $$
    select p_kind = 'cancelled' and p_role = 'client' and exists (
        select 1 from public.booking_events m where m.booking_id = p_booking_id and m.kind in ('moved', 'staff_changed')
           and m.reason_code is not null and m.notification_revision = p_revision - 1);
$$;

revoke all on function private.booking_move_refusal(public.bookings), private.booking_expected_amount(uuid),
    private.booking_event_after_move(uuid, text, text, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. The history, the reason of a cancellation, sending at once
-- ---------------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.booking_events_record()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_stack text;
    v_kind text;
    v_via text;
    v_actor uuid;
    v_role text := 'system';
    v_reason jsonb;
begin
    get diagnostics v_stack = pg_context;
    if new.status is distinct from old.status then
        v_kind := case new.status::text
            when 'cancelled' then 'cancelled' when 'no_show' then 'no_show' when 'paid' then 'attended'
            when 'confirmed' then case when old.status::text in ('cancelled', 'no_show', 'paid') then 'restored' else 'confirmed' end end;
        -- A client's new booking is a hold confirmed in the same command: it was made, nothing happened to it yet.
        if v_kind = 'confirmed' and v_stack ~ '\mcreate_confirmed_booking\(' then return new; end if;
    elsif new.start_at is distinct from old.start_at and new.source is distinct from 'walk_in' then
        v_kind := 'moved';
    elsif new.staff_id is distinct from old.staff_id then
        v_kind := 'staff_changed';
    end if;
    if v_kind is null then return new; end if;

    if v_stack ~ '\m(release_expired_overlapping_holds|purge_expired_holds)\(' then
        v_via := 'job';
    elsif v_stack ~ '\m(walk_in_expire_due|walk_in_close_staff_day)\(' then
        v_via := 'queue';
    elsif v_stack ~ '\mprocess_whatsapp_inbox\(' then
        -- The person who writes from the booking's own number; a guest has no account.
        v_via := 'whatsapp';
        v_actor := new.client_id;
        v_role := 'client';
    elsif v_stack ~ '\mreschedule_booking_request\(' then
        v_via := 'client';
        v_actor := new.client_id;
        v_role := 'client';
    else
        v_actor := coalesce(nullif(current_setting('kezek.booking_actor', true), '')::uuid, auth.uid());
        if v_stack ~ '\mwalk_in_command\(' then v_via := 'queue';
        elsif v_stack ~ '\m(save|close)_staff_shift_command' then v_via := 'shift'; end if;
        -- A client acts as one only for themselves: a manager working in the cabinet or the queue keeps their role.
        v_role := private.booking_actor_role(v_actor, new.biz_id, new.branch_id,
            case when v_stack ~ '\m(cancel_booking_by_business|move_booking_by_business|mark_booking_attendance_command|(save|close)_staff_shift_command)' then null else new.client_id end);
        v_via := coalesce(v_via, case v_role when 'client' then 'client' when 'system' then 'job' else 'cabinet' end);
    end if;

    -- 20261231220000: a move by the business has a reason too.
    if v_kind in ('cancelled', 'moved', 'staff_changed') then
        v_reason := nullif(current_setting('kezek.booking_reason', true), '')::jsonb;
        if v_reason ->> 'booking_id' is distinct from new.id::text then v_reason := null; end if;
    end if;

    insert into public.booking_events (biz_id, booking_id, kind, actor_id, actor_role, via, reason_code, reason_text,
        old_status, new_status, old_start_at, new_start_at, old_staff_id, new_staff_id, notification_revision, client_told)
    values (new.biz_id, new.id, v_kind, (select u.id from auth.users u where u.id = v_actor), v_role, v_via,
        v_reason ->> 'code', v_reason ->> 'text', old.status::text, new.status::text,
        case when new.start_at is distinct from old.start_at then old.start_at end,
        case when new.start_at is distinct from old.start_at then new.start_at end,
        case when new.staff_id is distinct from old.staff_id then old.staff_id end,
        case when new.staff_id is distinct from old.staff_id then new.staff_id end,
        new.notification_revision, (v_reason ->> 'client_told')::boolean);
    return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.booking_history(p_booking_id uuid, p_actor_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_booking public.bookings;
    v_request public.booking_cancel_requests;
    v_team boolean;
    v_master boolean;
    v_open boolean;
    v_may_cancel boolean;
    v_mine boolean;
begin
    select * into v_booking from public.bookings where id = p_booking_id;
    if not found then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
    v_team := private.booking_team_access(p_actor_id, v_booking.biz_id, v_booking.branch_id);
    v_master := private.booking_own_master(p_actor_id, v_booking.biz_id, v_booking.staff_id);
    if not v_team and not v_master then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    v_open := private.booking_cancel_open(v_booking);
    if v_open then
        select r.* into v_request from public.booking_cancel_requests r where r.booking_id = p_booking_id and r.status = 'open';
    end if;
    v_mine := v_request.id is not null and v_request.requested_by is not distinct from p_actor_id;
    v_may_cancel := v_open and (v_team or private.booking_master_may_cancel(p_actor_id, v_booking.biz_id, v_booking.staff_id));
    return jsonb_build_object('created_at', v_booking.created_at, 'created_via', v_booking.created_via,
        'request', case when v_request.id is not null then jsonb_build_object('id', v_request.id, 'at', v_request.created_at,
            'staff_name', private.booking_actor_name(v_request.requested_by, v_booking.biz_id), 'mine', v_mine,
            'reason_code', v_request.reason_code, 'reason_text', v_request.reason_text) end,
        'actions', jsonb_build_object('can_cancel', v_may_cancel, 'can_decide', v_team and v_request.id is not null,
            -- 20261231220000: the team moves the booking.
            'can_move', v_team and private.booking_move_refusal(v_booking) is null, 'can_withdraw', v_mine,
            'can_request', v_open and v_master and not v_may_cancel and v_request.id is null
                and (select count(*) from public.booking_cancel_requests r where r.booking_id = p_booking_id and r.status in ('declined', 'withdrawn')) < 3),
        'events', coalesce((
            select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'at', e.created_at,
                       'actor_role', e.actor_role, 'actor_name', case when e.actor_role <> 'client' then private.booking_actor_name(e.actor_id, e.biz_id) end,
                       'via', e.via, 'reason_code', e.reason_code, 'reason_text', e.reason_text, 'client_told', e.client_told,
                       'after_move', private.booking_event_after_move(e.booking_id, e.kind, e.actor_role, e.notification_revision),
                       'old_start_at', e.old_start_at, 'new_start_at', e.new_start_at,
                       'old_staff_name', (select s.full_name from public.staff s where s.id = e.old_staff_id),
                       'new_staff_name', (select s.full_name from public.staff s where s.id = e.new_staff_id)) order by e.created_at, e.id)
              from (select * from public.booking_events x where x.booking_id = p_booking_id order by x.created_at desc, x.id limit 100) e), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.booking_cancellation(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select jsonb_build_object('actor_role', e.actor_role, 'actor_id', e.actor_id,
               'actor_name', private.booking_actor_name(e.actor_id, e.biz_id), 'via', e.via,
               'reason_code', e.reason_code, 'reason_text', e.reason_text,
               'after_move', private.booking_event_after_move(e.booking_id, e.kind, e.actor_role, e.notification_revision), 'at', e.created_at, 'biz_slug', z.slug)
      from public.bookings b
      join public.booking_events e on e.booking_id = b.id and e.kind = 'cancelled'
      join public.businesses z on z.id = b.biz_id
     where b.id = p_booking_id and b.status = 'cancelled'
     order by e.created_at desc limit 1;
$function$;

CREATE OR REPLACE FUNCTION public.claim_booking_notification(p_event_id uuid, p_lease_seconds integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_event public.booking_notification_outbox;
begin
    if p_event_id is null or p_lease_seconds is null or p_lease_seconds not between 30 and 300 then
        raise exception using errcode = '22023', message = 'INVALID_OUTBOX_CLAIM';
    end if;
    update public.booking_notification_outbox o
       set status = 'processing', attempts = o.attempts + 1, lease_token = gen_random_uuid(),
           lease_until = now() + make_interval(secs => p_lease_seconds)
     where o.id = (select c.id from public.booking_notification_outbox c
                    where c.id = p_event_id
                      and (c.event_type in ('queue_joined', 'queue_next', 'queue_called', 'queue_closed',
                                            'cancel_request', 'cancel_request_declined')
                           -- 20261231220000: a booking the business moved is told at once; other confirmations wait for the cron.
                           or (c.event_type = 'confirm' and exists (select 1 from public.booking_events e
                                where e.booking_id = c.booking_id and e.notification_revision = c.booking_revision
                                  and e.kind in ('moved', 'staff_changed') and e.reason_code is not null)))
                      and c.created_at >= now() - interval '30 days' and c.attempts < 8 and c.available_at <= now()
                      and (c.status = 'pending' or (c.status = 'processing' and c.lease_until <= now()))
                    for update skip locked)
    returning o.* into v_event;
    if not found then return null; end if;
    return to_jsonb(v_event);
end;
$function$;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. The move
-- ---------------------------------------------------------------------------------------------------------------

create function public.move_booking_by_business(
    p_request_id uuid, p_booking_id uuid, p_biz_id uuid, p_actor_id uuid, p_new_staff uuid, p_new_start timestamptz,
    p_reason_code text, p_reason_text text default null, p_cancel_request_id uuid default null,
    p_client_told boolean default false, p_client_reachable boolean default true)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare
    v_caller_hash text;
    v_payload_hash text;
    v_receipt public.booking_creation_requests;
    v_seen public.bookings;
    v_booking public.bookings;
    v_reason text;
    v_refusal text;
    v_end timestamptz;
    v_before numeric;
    v_response jsonb;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    if p_request_id is null or p_new_staff is null or p_new_start is null or not isfinite(p_new_start) then
        raise exception using errcode = '22023', message = 'INVALID_RESCHEDULE_REQUEST';
    end if;
    select * into v_seen from public.bookings where id = p_booking_id and biz_id = p_biz_id;
    if not found then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
    if not private.booking_team_access(p_actor_id, p_biz_id, v_seen.branch_id) then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    if p_reason_code is null then raise exception using errcode = '22023', message = 'BOOKING_REASON_INVALID'; end if;
    v_reason := private.booking_reason_setting(p_booking_id, p_reason_code, p_reason_text);

    -- A repeat of the same request answers what the first one did. p_client_reachable is the server's, not the request's.
    v_caller_hash := encode(sha256(convert_to('move:' || p_actor_id::text, 'UTF8')), 'hex');
    v_payload_hash := encode(sha256(convert_to(jsonb_build_object('kind', 'move', 'booking_id', p_booking_id, 'staff_id', p_new_staff,
        'start_at', extract(epoch from p_new_start), 'reason', v_reason, 'cancel_request', p_cancel_request_id,
        'client_told', coalesce(p_client_told, false))::text, 'UTF8')), 'hex');
    insert into public.booking_creation_requests (request_id, caller_hash, payload_hash)
    values (p_request_id, v_caller_hash, v_payload_hash) on conflict (request_id) do nothing;
    select * into strict v_receipt from public.booking_creation_requests where request_id = p_request_id for update;
    if v_receipt.caller_hash <> v_caller_hash or v_receipt.payload_hash <> v_payload_hash then
        raise exception using errcode = 'P0001', message = 'BOOKING_REQUEST_CONFLICT';
    end if;
    if v_receipt.response is not null then return v_receipt.response; end if;

    -- Staff before the booking, as every booking command; both masters in one order, so two moves never wait in a circle.
    perform s.id from public.staff s where s.id in (v_seen.staff_id, p_new_staff) order by s.id for update;
    select * into v_booking from public.bookings where id = p_booking_id for update;
    if not found or row(v_booking.client_id, v_booking.biz_id, v_booking.branch_id, v_booking.staff_id, v_booking.start_at)
        is distinct from row(v_seen.client_id, v_seen.biz_id, v_seen.branch_id, v_seen.staff_id, v_seen.start_at) then
        raise exception using errcode = 'PT409', message = 'BOOKING_CHANGED';
    end if;
    v_refusal := private.booking_move_refusal(v_booking);
    if v_refusal is not null then raise exception using errcode = 'P0001', message = v_refusal; end if;
    if p_cancel_request_id is not null and not exists (select 1 from public.booking_cancel_requests r
        where r.id = p_cancel_request_id and r.booking_id = p_booking_id and r.status = 'open') then
        raise exception using errcode = 'PT409', message = 'CANCEL_REQUEST_CLOSED';
    end if;

    if p_new_start = v_booking.start_at and p_new_staff = v_booking.staff_id then
        raise exception using errcode = '22023', message = 'RESCHEDULE_SAME_TIME';
    end if;
    if p_new_start <= now() then raise exception using errcode = '22023', message = 'SLOT_IN_PAST'; end if;
    perform public.assert_booking_within_horizon(p_biz_id, p_new_start);
    if not exists (select 1 from public.branches where id = v_booking.branch_id and is_active) then
        raise exception using errcode = '22023', message = 'branch not found or inactive';
    end if;
    if not exists (select 1 from public.staff where id = p_new_staff and biz_id = p_biz_id and is_active) then
        raise exception using errcode = '22023', message = 'staff not found or inactive';
    end if;
    if p_new_staff is distinct from v_booking.staff_id and not private.booking_staff_fits(p_booking_id, p_new_staff) then
        raise exception using errcode = '22023', message = 'STAFF_DOES_NOT_PERFORM_SERVICE';
    end if;
    v_end := p_new_start + (v_booking.end_at - v_booking.start_at);
    if not public.schedule_contains_booking(p_new_staff, v_booking.branch_id, p_new_start, v_end) then
        raise exception using errcode = '22023', message = 'SCHEDULE_OUTSIDE_WORKING_HOURS';
    end if;
    if exists (select 1 from public.bookings b where b.staff_id = p_new_staff and b.id <> p_booking_id
        and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()))
        and tstzrange(b.start_at, b.end_at, '[)') && tstzrange(p_new_start, v_end, '[)')) then
        raise exception 'time slot is already booked';
    end if;

    -- Nobody comes at the wrong time without knowing: the salon tells the client itself when a message cannot, or may be too late.
    if not coalesce(p_client_told, false) then
        if not coalesce(p_client_reachable, false) then
            raise exception using errcode = 'PT409', message = 'BOOKING_MOVE_CLIENT_UNREACHABLE';
        end if;
        if p_new_start <> v_booking.start_at and least(p_new_start, v_booking.start_at) < now() + interval '2 hours' then
            raise exception using errcode = 'PT409', message = 'BOOKING_MOVE_CLIENT_SOON';
        end if;
    end if;

    v_before := private.booking_expected_amount(p_booking_id);
    perform set_config('kezek.booking_actor', p_actor_id::text, true);
    perform set_config('kezek.booking_reason', (v_reason::jsonb || jsonb_build_object('client_told', coalesce(p_client_told, false)))::text, true);
    update public.bookings set staff_id = p_new_staff, start_at = p_new_start, end_at = v_end where id = p_booking_id returning * into v_booking;
    perform set_config('kezek.booking_reason', '', true);
    perform set_config('kezek.booking_actor', '', true);
    if private.booking_expected_amount(p_booking_id) > v_before then
        raise exception using errcode = 'PT409', message = 'BOOKING_MOVE_PRICE_RISES';
    end if;
    -- Closed by booking_cancel_requests_follow in the update above; here is who settled it.
    update public.booking_cancel_requests set decided_by = p_actor_id
     where booking_id = p_booking_id and status = 'closed' and decided_by is null and decided_at = now();

    v_response := jsonb_build_object('booking_id', p_booking_id, 'moved', true, 'start_at', v_booking.start_at, 'end_at', v_booking.end_at,
        'staff_id', v_booking.staff_id, 'event_id', public.enqueue_booking_notification(p_booking_id, 'confirm'));
    update public.booking_creation_requests set booking_id = p_booking_id, response = v_response where request_id = p_request_id;
    return v_response;
end;
$$;
comment on function public.move_booking_by_business(uuid, uuid, uuid, uuid, uuid, timestamptz, text, text, uuid, boolean, boolean) is
    'The team moves a confirmed booking to another time or master of the same branch, with a reason. Service role only. 20261231220000.';

-- The master performs every service of the visit in its branch.
create function private.booking_staff_fits(p_booking_id uuid, p_staff uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public
as $$
    select not exists (
        select 1 from public.bookings b
         cross join lateral (select bs.service_id from public.booking_services bs where bs.booking_id = b.id
            union select b.service_id where not exists (select 1 from public.booking_services bs where bs.booking_id = b.id)) x
         where b.id = p_booking_id and not public._staff_performs_service(p_staff, x.service_id, b.branch_id));
$$;

-- Free starts of one master on one day: every 15 minutes from the start of a working interval, and the booking's own time
-- for another master. The booking itself does not count as taken.
create function private.booking_move_starts(p_booking public.bookings, p_staff uuid, p_day date, p_tz text) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public
as $$
declare
    v_day jsonb := public.schedule_effective_day(p_staff, p_day);
    v_length interval := p_booking.end_at - p_booking.start_at;
    v_starts jsonb;
begin
    if (v_day ->> 'branch_id')::uuid is distinct from p_booking.branch_id then return '[]'::jsonb; end if;
    select jsonb_agg(c.at at time zone p_tz order by c.at) into v_starts
      from (select generate_series(p_day + (w ->> 'start')::time, p_day + (w ->> 'end')::time - v_length, interval '15 minutes') as at
              from jsonb_array_elements(coalesce(v_day -> 'intervals', '[]'::jsonb)) w
            union select p_booking.start_at at time zone p_tz) c
     where c.at at time zone p_tz > now()
       and not (p_staff = p_booking.staff_id and c.at at time zone p_tz = p_booking.start_at)
       and c.at::date = p_day and (c.at + v_length)::date = p_day
       and exists (select 1 from jsonb_array_elements(coalesce(v_day -> 'intervals', '[]'::jsonb)) w
            where p_day + (w ->> 'start')::time <= c.at and p_day + (w ->> 'end')::time >= c.at + v_length)
       and not exists (select 1 from jsonb_array_elements(coalesce(v_day -> 'breaks', '[]'::jsonb)) k
            where tsrange(p_day + (k ->> 'start')::time, p_day + (k ->> 'end')::time, '[)') && tsrange(c.at, c.at + v_length, '[)'))
       and not exists (select 1 from public.bookings b where b.staff_id = p_staff and b.id <> p_booking.id
            and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()))
            and tstzrange(b.start_at, b.end_at, '[)') && tstzrange(c.at at time zone p_tz, (c.at + v_length) at time zone p_tz, '[)'));
    return coalesce(v_starts, '[]'::jsonb);
end;
$$;
revoke all on function private.booking_staff_fits(uuid, uuid), private.booking_move_starts(public.bookings, uuid, date, text)
    from public, anon, authenticated, service_role;

create function public.booking_move_options(p_booking_id uuid, p_actor_id uuid, p_day date) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public
as $$
declare
    v_booking public.bookings;
    v_refusal text;
    v_tz text;
begin
    select * into v_booking from public.bookings where id = p_booking_id;
    if not found then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
    if not private.booking_team_access(p_actor_id, v_booking.biz_id, v_booking.branch_id) then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    v_refusal := private.booking_move_refusal(v_booking);
    if v_refusal is not null then raise exception using errcode = 'P0001', message = v_refusal; end if;
    select coalesce(nullif(btrim(z.tz), ''), 'Asia/Bishkek') into v_tz from public.businesses z where z.id = v_booking.biz_id;
    return jsonb_build_object('day', p_day, 'tz', v_tz, 'start_at', v_booking.start_at, 'end_at', v_booking.end_at,
        'staff', coalesce((
            select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.full_name, 'current', m.id = v_booking.staff_id, 'starts', m.starts)
                             order by (m.id = v_booking.staff_id) desc, m.full_name, m.id)
              from (select s.id, s.full_name, private.booking_move_starts(v_booking, s.id, p_day, v_tz) as starts
                      from public.staff s
                     where s.biz_id = v_booking.biz_id and s.is_active
                       and (s.id = v_booking.staff_id or private.booking_staff_fits(v_booking.id, s.id))) m
             -- A master who has no time that day is not offered; the booking's own one is always named.
             where m.id = v_booking.staff_id or m.starts <> '[]'::jsonb), '[]'::jsonb));
end;
$$;
comment on function public.booking_move_options(uuid, uuid, date) is
    'Masters and free starts of one day for moving a booking by the team. Service role only. 20261231220000.';

-- ---------------------------------------------------------------------------------------------------------------
-- 4. What the messages and the client's page say
-- ---------------------------------------------------------------------------------------------------------------

-- Null: the business did not move it, the booking changed again, or it is back where the client knows it to be.
-- Whether an outbox event reached the client itself: a delivery to one of their addresses (or one whose outcome is not
-- known). The key is the sha256 of the recipient (deliveryKey, src/lib/notifications/teamDeliveries.ts). An address the client
-- dropped since is not found: they are told from the earlier time, which is also true. Payloads are pruned after 30 days.
create function private.booking_client_heard(p_event_id uuid, p_client_id uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public
as $$
    select case when o.payloads_pruned_at is not null then o.status = 'sent' else exists (
        select 1 from public.booking_notification_deliveries d
         where d.event_id = o.id and d.status in ('sending', 'sent', 'ambiguous') and d.delivery_key in (
            select c.channel || ':' || encode(sha256(convert_to(c.recipient, 'UTF8')), 'hex') from (
                select 'push' as channel, t.token as recipient from public.push_tokens t where t.user_id = p_client_id
                union all select 'email', lower(btrim(m.email)) from public.user_notification_emails m where m.user_id = p_client_id
                union all select 'telegram', p.telegram_id::text from public.profiles p where p.id = p_client_id
                union all select 'whatsapp', regexp_replace(p.whatsapp_phone, '\D', '', 'g') from public.profiles p where p.id = p_client_id) c
             where c.recipient is not null)) end
      from public.booking_notification_outbox o where o.id = p_event_id;
$$;
revoke all on function private.booking_client_heard(uuid, uuid) from public, anon, authenticated, service_role;

create function public.booking_move_notice(p_booking_id uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public
as $$
declare
    v_booking public.bookings;
    v_last public.booking_events;
    v_step public.booking_events;
    v_old_start timestamptz;
    v_old_staff uuid;
begin
    select * into v_booking from public.bookings where id = p_booking_id and status = 'confirmed';
    if not found then return null; end if;
    select e.* into v_last from public.booking_events e
     where e.booking_id = p_booking_id and e.notification_revision = v_booking.notification_revision
       and e.kind in ('moved', 'staff_changed') and e.reason_code is not null
     order by e.created_at desc limit 1;
    if not found then return null; end if;
    v_old_start := coalesce(v_last.old_start_at, v_booking.start_at);
    v_old_staff := coalesce(v_last.old_staff_id, v_booking.staff_id);
    v_step := v_last;
    loop
        -- The move before, when its message never reached the client: they still know the place it started from.
        select e.* into v_step from public.booking_events e
          join public.booking_notification_outbox o on o.booking_id = e.booking_id and o.booking_revision = e.notification_revision and o.event_type = 'confirm'
         where e.booking_id = p_booking_id and e.notification_revision = v_step.notification_revision - 1
           and e.kind in ('moved', 'staff_changed') and e.reason_code is not null and not coalesce(e.client_told, false)
           and not private.booking_client_heard(o.id, v_booking.client_id);
        exit when not found;
        v_old_start := coalesce(v_step.old_start_at, v_old_start);
        v_old_staff := coalesce(v_step.old_staff_id, v_old_staff);
    end loop;
    if v_old_start = v_booking.start_at and v_old_staff = v_booking.staff_id then return null; end if;
    return jsonb_build_object('old_start_at', v_old_start, 'old_end_at', v_old_start + (v_booking.end_at - v_booking.start_at),
        'start_at', v_booking.start_at, 'end_at', v_booking.end_at, 'staff_changed', v_old_staff is distinct from v_booking.staff_id,
        'old_staff_name', (select s.full_name from public.staff s where s.id = v_old_staff),
        'new_staff_name', (select s.full_name from public.staff s where s.id = v_booking.staff_id),
        'reason_code', v_last.reason_code, 'reason_text', v_last.reason_text, 'client_told', coalesce(v_last.client_told, false),
        'actor_id', v_last.actor_id, 'actor_role', v_last.actor_role, 'actor_name', private.booking_actor_name(v_last.actor_id, v_last.biz_id),
        -- Their account, or the contacts of the card when they have none. The new master is the booking's own.
        'old_master', case when v_old_staff is distinct from v_booking.staff_id then (
            select jsonb_build_object('user_id', s.user_id, 'full_name', s.full_name, 'email', s.email) from public.staff s where s.id = v_old_staff and s.is_active) end,
        'manager_ids', coalesce((select jsonb_agg(distinct p.id) from (
            select z.owner_id as id from public.businesses z where z.id = v_booking.biz_id
            union all select u.user_id from public.user_roles u join public.roles k on k.id = u.role_id
                where u.biz_id = v_booking.biz_id and k.key in ('owner', 'admin', 'manager')
            union all select a.user_id from public.branch_admins a where a.branch_id = v_booking.branch_id) p where p.id is not null), '[]'::jsonb));
end;
$$;
comment on function public.booking_move_notice(uuid) is
    'What the business changed in the booking, for its messages and the client''s page. Service role only. 20261231220000.';

revoke all on function public.move_booking_by_business(uuid, uuid, uuid, uuid, uuid, timestamptz, text, text, uuid, boolean, boolean),
    public.booking_move_options(uuid, uuid, date), public.booking_move_notice(uuid) from public, anon, authenticated;
grant execute on function public.move_booking_by_business(uuid, uuid, uuid, uuid, uuid, timestamptz, text, text, uuid, boolean, boolean),
    public.booking_move_options(uuid, uuid, date), public.booking_move_notice(uuid) to service_role;

commit;
