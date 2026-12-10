-- Return reminders («Пора вернуться»): fixes from the code review of 20261226090200 (S4, S5). Functions only, no
-- table or index changes; CREATE OR REPLACE keeps the grants of the replaced functions.
--
-- S4. An account and its phone-only bookings. A master often books a known client by phone, leaving client_id
-- NULL. For an account anchor, a newer paid visit (newer_visit) or a booking ahead (future_booking) of the same
-- business now also counts when the booking has no client_id and its normalized phone is one the account has
-- verified: the confirmed Auth phone (auth.users.phone_confirmed_at, as public.find_accounts_by_contact) or the
-- WhatsApp number linked by OTP (profiles.whatsapp_verified, as findWhatsAppOwnerByPhone). An unconfirmed
-- profiles.phone never counts. The matching only suppresses a reminder; it never sends one to a phone.
--
-- S5. A term that got longer after queueing. return_reminder_check deferred the event to the new due time, up to a
-- year ahead; the pending row then blocked the client's next cycle (enqueue-stage throttle) and expired as a dead
-- letter after 30 days. Now: a new due time within 3 days -> defer as before; further away -> skip with reason
-- not_due (the event ends obsolete / not_due). enqueue_return_reminders re-arms such a row (back to pending, fresh
-- created_at, attempts and payload pruning reset) when the cycle becomes due, since the anchor keeps its single
-- outbox row (booking_notification_outbox_return_cycle_uq). The throttles no longer count an unprepared queued or
-- processing reminder whose anchor already has a newer visit (it will end newer_visit), so a superseded event never
-- blocks the new cycle; a prepared one (decision taken) still counts.
--
-- Rollback: drop function private.return_reminder_newer_visit(uuid), private.return_reminder_account_phones(uuid);
--   then re-run the three function definitions of 20261226090200_return_reminders_rpcs.sql
--   (private.return_reminder_skip_reason, public.enqueue_return_reminders, public.return_reminder_check) — the file is
--   re-runnable. Rows ended obsolete / not_due stay obsolete (the cycle is not re-armed by the old enqueue).
-- Re-running this file changes nothing.
begin;
set local lock_timeout = '5s';

-- The account's verified phones in E.164 (normalize_booking_phone), possibly empty.
create or replace function private.return_reminder_account_phones(p_user_id uuid)
returns text[]
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select coalesce(array_agg(distinct x.phone) filter (where x.phone is not null), '{}'::text[])
      from (select public.normalize_booking_phone(u.phone::text) as phone
              from auth.users u
             where u.id = p_user_id and u.deleted_at is null and u.phone_confirmed_at is not null
            union all
            select public.normalize_booking_phone(p.whatsapp_phone)
              from public.profiles p
             where p.id = p_user_id and p.whatsapp_verified is true) x
$$;

-- A paid visit of the same client in the same business after the anchor p_booking_id (the cycle is superseded).
create or replace function private.return_reminder_newer_visit(p_booking_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_booking public.bookings;
    v_phone text;
    v_phones text[] := '{}'::text[];
begin
    select * into v_booking from public.bookings b where b.id = p_booking_id;
    if not found then return false; end if;
    if v_booking.client_id is null then
        v_phone := public.normalize_booking_phone(v_booking.client_phone);
        if v_phone is null then return false; end if;
    else
        v_phones := private.return_reminder_account_phones(v_booking.client_id);
    end if;
    return exists (
        select 1 from public.bookings b2
         where b2.biz_id = v_booking.biz_id and b2.status = 'paid' and b2.id <> v_booking.id
           and (b2.start_at > v_booking.start_at or (b2.start_at = v_booking.start_at and b2.id > v_booking.id))
           and ((v_booking.client_id is not null and b2.client_id = v_booking.client_id)
                or (v_booking.client_id is not null and b2.client_id is null and cardinality(v_phones) > 0
                    and public.normalize_booking_phone(b2.client_phone) = any (v_phones))
                or (v_booking.client_id is null and b2.client_id is null and public.normalize_booking_phone(b2.client_phone) = v_phone)));
end;
$$;

revoke all on function private.return_reminder_account_phones(uuid), private.return_reminder_newer_visit(uuid)
    from public, anon, authenticated, service_role;

-- Why the cycle anchored at p_booking_id gets no reminder now, or NULL. p_stage: 'enqueue' | 'send'.
create or replace function private.return_reminder_skip_reason(p_booking_id uuid, p_stage text)
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_now timestamptz := private.return_reminder_now();
    v_booking public.bookings;
    v_biz public.businesses;
    v_tz text;
    v_phone text;
    v_phones text[] := '{}'::text[];
    v_due record;
    v_due_at timestamptz;
    v_own_created timestamptz;
    v_own_id uuid;
begin
    if p_stage is null or p_stage not in ('enqueue', 'send') then
        raise exception 'INVALID_RETURN_REMINDER_CHECK' using errcode = '22023';
    end if;
    select * into v_booking from public.bookings b where b.id = p_booking_id;
    if not found then return 'booking_removed'; end if;
    if v_booking.status <> 'paid' then return 'booking_not_paid'; end if;
    v_phone := case when v_booking.client_id is null then public.normalize_booking_phone(v_booking.client_phone) end;
    if v_booking.client_id is null and v_phone is null then return 'no_recipient'; end if;
    -- An account: its phone-only bookings (verified phones) are the same client (review S4).
    if v_booking.client_id is not null then
        v_phones := private.return_reminder_account_phones(v_booking.client_id);
    end if;
    if private.return_reminder_newer_visit(p_booking_id) then
        return 'newer_visit';
    end if;
    select * into v_biz from public.businesses z where z.id = v_booking.biz_id;
    if not found or v_biz.return_reminders_enabled is not true or v_biz.return_reminders_enabled_at is null then
        return 'feature_off';
    end if;
    if not public.business_is_bookable(v_booking.biz_id) then return 'business_not_bookable'; end if;
    if not exists (select 1 from public.branches br where br.id = v_booking.branch_id and br.is_active is true) then
        return 'branch_inactive';
    end if;
    select * into v_due from private.return_reminder_due(p_booking_id) d limit 1;
    if v_due.due_on is null then return 'no_due'; end if;
    v_tz := coalesce(nullif(v_biz.tz, ''), 'Asia/Bishkek');
    v_due_at := (v_due.due_on + time '11:00') at time zone v_tz;
    if v_due_at < v_biz.return_reminders_enabled_at then return 'before_enabled'; end if;
    if v_due_at > v_now then return 'not_due'; end if;
    if v_due_at < v_now - interval '3 days' then return 'due_too_old'; end if;
    if exists (select 1 from public.bookings b2
                where b2.biz_id = v_booking.biz_id and b2.start_at > v_now
                  and b2.status::text in ('hold', 'pending_hold', 'confirmed')
                  and (b2.status::text <> 'hold' or b2.expires_at is null or b2.expires_at > v_now)
                  and ((v_booking.client_id is not null and b2.client_id = v_booking.client_id)
                       or (v_booking.client_id is not null and b2.client_id is null and cardinality(v_phones) > 0
                           and public.normalize_booking_phone(b2.client_phone) = any (v_phones))
                       or (v_booking.client_id is null and b2.client_id is null and public.normalize_booking_phone(b2.client_phone) = v_phone))) then
        return 'future_booking';
    end if;
    if exists (select 1 from public.return_reminder_opt_outs x
                where (x.biz_id is null or x.biz_id = v_booking.biz_id)
                  and (case when v_booking.client_id is not null then x.client_id = v_booking.client_id else x.phone = v_phone end)) then
        return 'opted_out';
    end if;
    if v_booking.client_id is not null and exists (select 1 from public.account_deletion_requests r
                                                     where r.user_id = v_booking.client_id and r.status = 'pending') then
        return 'account_deleting';
    end if;
    if private.is_business_team_member(v_booking.biz_id, v_booking.client_id, v_phone) then
        return 'team_member';
    end if;
    -- Throttles: sent reminders count always; when queueing, queued ones too (a later scan re-judges); when
    -- sending, an earlier-queued reminder (created_at, id) being sent right now blocks this one, so two events
    -- of one worker batch send only the earlier. A queued or processing one that is not prepared and whose anchor
    -- has a newer visit will end newer_visit: it does not count (review S5).
    if p_stage = 'send' then
        select o.created_at, o.id into v_own_created, v_own_id
          from public.booking_notification_outbox o
         where o.booking_id = p_booking_id and o.event_type = 'return_reminder';
    end if;
    if exists (
        select 1
          from public.booking_notification_outbox o
          join public.bookings b2 on b2.id = o.booking_id
         where o.event_type = 'return_reminder' and o.booking_id <> p_booking_id
           and b2.biz_id = v_booking.biz_id
           and ((v_booking.client_id is not null and b2.client_id = v_booking.client_id)
                       or (v_booking.client_id is null and b2.client_id is null and public.normalize_booking_phone(b2.client_phone) = v_phone))
           and ((o.status = 'sent' and o.completed_at > v_now - interval '30 days')
                or (((p_stage = 'enqueue' and o.status in ('pending', 'processing'))
                     or (p_stage = 'send' and o.status = 'processing' and v_own_id is not null
                         and (o.created_at, o.id) < (v_own_created, v_own_id)))
                    and (o.prepared_at is not null or not private.return_reminder_newer_visit(o.booking_id))))) then
        return 'throttled_business';
    end if;
    if (select count(*)
          from public.booking_notification_outbox o
          join public.bookings b2 on b2.id = o.booking_id
         where o.event_type = 'return_reminder' and o.booking_id <> p_booking_id
           and ((v_booking.client_id is not null and b2.client_id = v_booking.client_id)
                       or (v_booking.client_id is null and b2.client_id is null and public.normalize_booking_phone(b2.client_phone) = v_phone))
           and ((o.status = 'sent' and o.completed_at > v_now - interval '7 days')
                or (((p_stage = 'enqueue' and o.status in ('pending', 'processing'))
                     or (p_stage = 'send' and o.status = 'processing' and v_own_id is not null
                         and (o.created_at, o.id) < (v_own_created, v_own_id)))
                    and (o.prepared_at is not null or not private.return_reminder_newer_visit(o.booking_id))))) >= 2 then
        return 'throttled_global';
    end if;
    return null;
end;
$$;

-- Queues the reminders that are due now (booking worker, each run). Returns how many were queued.
create or replace function public.enqueue_return_reminders(p_limit integer default 200, p_guest_whatsapp boolean default false)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_now timestamptz := private.return_reminder_now();
    v_go integer;
    v_count integer;
begin
    if p_limit is null or p_limit not between 1 and 1000 then
        raise exception 'INVALID_RETURN_REMINDER_LIMIT' using errcode = '22023';
    end if;
    -- At most one scan per 10 minutes, whatever the cron cadence.
    update private.return_reminder_scan_state set last_scan_at = v_now
     where id = 1 and last_scan_at < v_now - interval '10 minutes'
    returning 1 into v_go;
    if v_go is null then return 0; end if;

    -- Cheap bounds first, the term and the full check only for what is left. A term is 7..max_days (the
    -- longest service term, the business default, or 120 for a rhythm when any term exists), and a reminder is
    -- due at most 3 days late, so only anchors from the last max_days + 4 days can be due now.
    with biz as materialized (
        select z.id, coalesce(nullif(z.tz, ''), 'Asia/Bishkek') as tz, z.return_reminders_enabled_at as enabled_at, t.max_days
          from public.businesses z
          cross join lateral (
              select greatest(coalesce(z.return_reminders_default_days, 0), coalesce(max(s.return_after_days), 0),
                              case when z.return_reminders_default_days is not null or count(s.id) > 0 then 120 else 0 end) as max_days
                from public.services s
               where s.biz_id = z.id and s.return_reminder_mode = 'days') t
         where z.return_reminders_enabled is true and z.return_reminders_enabled_at is not null and z.is_approved is true
           and (v_now at time zone coalesce(nullif(z.tz, ''), 'Asia/Bishkek'))::time >= time '11:00'
           and (v_now at time zone coalesce(nullif(z.tz, ''), 'Asia/Bishkek'))::time < time '21:00'
           and t.max_days > 0
           and public.business_is_bookable(z.id)
    ),
    latest as materialized (
        select distinct on (b.biz_id, coalesce(b.client_id::text, public.normalize_booking_phone(b.client_phone)))
               b.id, b.biz_id, b.client_id, b.client_phone, b.notification_revision, b.start_at, biz.tz, biz.enabled_at
          from biz
          join public.bookings b on b.biz_id = biz.id
         where b.status = 'paid' and b.start_at > v_now - make_interval(days => biz.max_days + 4) and b.start_at <= v_now
           and (b.client_id is not null or public.normalize_booking_phone(b.client_phone) is not null)
         order by b.biz_id, coalesce(b.client_id::text, public.normalize_booking_phone(b.client_phone)), b.start_at desc, b.id desc
    ),
    candidate as materialized (
        select l.id, l.notification_revision, l.start_at, l.tz, l.enabled_at
          from latest l
         where (l.start_at at time zone l.tz)::date + 7 <= (v_now at time zone l.tz)::date
           -- One event per cycle; an event that ended not_due (the term moved more than 3 days ahead) is re-armed.
           and not exists (select 1 from public.booking_notification_outbox o
                            where o.booking_id = l.id and o.event_type = 'return_reminder'
                              and not (o.status = 'obsolete' and o.last_error_code = 'not_due'))
           -- Guests only over WhatsApp, and only where the guest typed the phone into the online form.
           and (l.client_id is not null
                or (p_guest_whatsapp and exists (
                        select 1 from public.bookings g
                         where g.client_id is null and g.source = 'guest' and g.biz_id = l.biz_id
                           and public.normalize_booking_phone(g.client_phone) = public.normalize_booking_phone(l.client_phone))))
           and not exists (select 1 from public.return_reminder_opt_outs x
                            where (x.biz_id is null or x.biz_id = l.biz_id)
                              and (case when l.client_id is not null then x.client_id = l.client_id
                                        else x.phone = public.normalize_booking_phone(l.client_phone) end))
    ),
    timed as materialized (
        select c.id, c.notification_revision, c.start_at
          from candidate c
          cross join lateral private.return_reminder_due(c.id) d
         where (d.due_on + time '11:00') at time zone c.tz <= v_now
           and (d.due_on + time '11:00') at time zone c.tz >= greatest(v_now - interval '3 days', c.enabled_at)
    ),
    due as materialized (
        select t.id, t.notification_revision
          from timed t
         where private.return_reminder_skip_reason(t.id, 'enqueue') is null
         order by t.start_at, t.id
         limit p_limit
    ),
    rearmed as (
        update public.booking_notification_outbox o
           set status = 'pending', booking_revision = due.notification_revision, available_at = v_now, attempts = 0,
               lease_token = null, lease_until = null, prepared_at = null, last_error_code = null, completed_at = null,
               payloads_pruned_at = null, created_at = now()
          from due
         where o.booking_id = due.id and o.event_type = 'return_reminder'
           and o.status = 'obsolete' and o.last_error_code = 'not_due'
        returning o.booking_id
    ),
    inserted as (
        insert into public.booking_notification_outbox (booking_id, booking_revision, event_type, available_at)
        select due.id, due.notification_revision, 'return_reminder', v_now
          from due
         where not exists (select 1 from public.booking_notification_outbox o
                            where o.booking_id = due.id and o.event_type = 'return_reminder')
        on conflict do nothing
        returning 1
    )
    select (select count(*) from rearmed) + (select count(*) from inserted) into v_count;
    -- A full batch: the next run continues without waiting for the guard.
    if v_count >= p_limit then
        update private.return_reminder_scan_state set last_scan_at = '-infinity' where id = 1;
    end if;
    delete from public.return_reminder_tokens
     where token_hash in (select t.token_hash from public.return_reminder_tokens t
                           where t.expires_at < v_now - interval '30 days' limit 500);
    return v_count;
end;
$$;

-- The worker's check on every claim of a return reminder (lease checked as in finish_booking_notification):
-- {action:'defer', until, reason} | {action:'skip', reason} | {action:'send'[, due_on, days, service_id, elapsed_days]}.
create or replace function public.return_reminder_check(p_event_id uuid, p_lease_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_now timestamptz := private.return_reminder_now();
    v_event public.booking_notification_outbox;
    v_tz text;
    v_start timestamptz;
    v_local timestamp;
    v_reason text;
    v_due record;
    v_until timestamptz;
begin
    select * into v_event from public.booking_notification_outbox where id = p_event_id for update;
    if not found or v_event.status <> 'processing' or v_event.lease_token is distinct from p_lease_token
       or v_event.lease_until <= clock_timestamp() then
        raise exception 'OUTBOX_LEASE_LOST' using errcode = '40001';
    end if;
    if v_event.event_type <> 'return_reminder' then
        raise exception 'INVALID_RETURN_REMINDER_EVENT' using errcode = '22023';
    end if;
    select coalesce(nullif(z.tz, ''), 'Asia/Bishkek'), b.start_at into v_tz, v_start
      from public.bookings b join public.businesses z on z.id = b.biz_id
     where b.id = v_event.booking_id;
    if v_tz is null then
        return jsonb_build_object('action', 'skip', 'reason', 'booking_removed');
    end if;
    v_local := v_now at time zone v_tz;
    -- Quiet hours 22:00-09:00 of the business: back to 11:00 (every claim, also for a prepared event).
    if v_local::time >= time '22:00' or v_local::time < time '09:00' then
        return private.return_reminder_defer(p_event_id, private.return_reminder_next_11(v_now, v_tz), 'quiet_hours');
    end if;
    -- Prepared: the decision is taken; a retry does not judge again.
    if v_event.prepared_at is not null then
        return jsonb_build_object('action', 'send');
    end if;
    v_reason := private.return_reminder_skip_reason(v_event.booking_id, 'send');
    if v_reason = 'not_due' then
        -- The term got longer after queueing. Within 3 days: wait for the new due time. Further: end the event
        -- (obsolete / not_due); the scan re-arms it when the cycle is due (review S5).
        select * into v_due from private.return_reminder_due(v_event.booking_id) d limit 1;
        if v_due.due_on is null then
            return jsonb_build_object('action', 'skip', 'reason', 'no_due');
        end if;
        v_until := (v_due.due_on + time '11:00') at time zone v_tz;
        if v_until > v_now + interval '3 days' then
            return jsonb_build_object('action', 'skip', 'reason', 'not_due');
        end if;
        return private.return_reminder_defer(p_event_id, v_until, 'not_due');
    elsif v_reason in ('throttled_business', 'throttled_global') then
        return private.return_reminder_defer(p_event_id, private.return_reminder_next_11(v_now, v_tz), v_reason);
    elsif v_reason is not null then
        return jsonb_build_object('action', 'skip', 'reason', v_reason);
    end if;
    select * into v_due from private.return_reminder_due(v_event.booking_id) d limit 1;
    return jsonb_build_object('action', 'send', 'due_on', v_due.due_on, 'days', v_due.days, 'service_id', v_due.service_id,
        'elapsed_days', (v_local::date - (v_start at time zone v_tz)::date));
end;
$$;

commit;
