-- Return reminders («Пора вернуться»), part 2 of 2: functions (return reminders CONTRACT §2B, SPEC B). Tables and
-- columns are in 20261226090100.
--
-- Cycle. The anchor is the client's latest `paid` booking in the business; the client key is client_id, else the
-- E.164 phone of a guest booking (normalize_booking_phone). hold / confirmed / cancelled / no_show never anchor
-- anything. The cycle's outbox event is (booking_id = anchor, 'return_reminder'); one per anchor (unique index).
--
-- Term (private.return_reminder_due): the minimum over the visit's services (booking_services, else
-- bookings.service_id) that are not 'off': the client's own rhythm for the service group (biz_id, name_ru) — the
-- median gap between the latest 7 distinct local visit days within 730 days up to the anchor, at least 2 gaps,
-- clamped to 7..120 — but only for a service that has a term otherwise; else the service term ('days'); else the
-- business default ('business'; NULL = no term). No term -> no reminder. due_on = anchor local day + days; the
-- reminder is due at 11:00 business time that day.
--
-- Skip reasons (private.return_reminder_skip_reason, NULL = send), in order: booking_removed, booking_not_paid,
-- no_recipient, newer_visit, feature_off, business_not_bookable, branch_inactive, no_due, before_enabled (due before
-- the business turned the feature on), not_due, due_too_old (more than 3 days late), future_booking (hold or
-- confirmed in the business, any branch), opted_out (this business or all), account_deleting, team_member,
-- throttled_business (a reminder from this business in 30 days), throttled_global (two reminders from any business
-- in 7 days). At send time an earlier-queued reminder being sent right now also counts for both throttles.
--
-- Flow. enqueue_return_reminders() (the booking worker, each run; at most every 10 minutes, businesses between
-- 11:00 and 21:00 local) queues due cycles. return_reminder_check() runs on every claim: quiet hours 22:00-09:00 ->
-- back to 11:00; a prepared event is sent; not_due (a term got longer) -> back to the new due time; a throttle ->
-- back to the next 11:00 (the 3-day window then ends it); any other reason -> skip (obsolete). The planner then
-- sends push / Telegram / WhatsApp with /rr/<token> (issue_return_reminder_token; SHA-256 only, 30 days, 3 per
-- anchor). The page reads return_reminder_by_token (no writes); opt_out_return_reminders_by_token records
-- «Больше не напоминать». The raw link is redacted from the delivery payloads when the event ends.
--
-- Clock: private.return_reminder_now() is now(); the isolated SQL suite replaces it to walk the days.
-- Default privileges are closed (20261119030000): every public function is service-role only.
--
-- Rollback: drop trigger booking_notification_outbox_redact_return_links on public.booking_notification_outbox;
--   drop function public.return_reminder_due(uuid), public.enqueue_return_reminders(integer, boolean),
--   public.return_reminder_check(uuid, uuid), public.issue_return_reminder_token(uuid, text),
--   public.return_reminder_by_token(text), public.opt_out_return_reminders_by_token(text, text),
--   public.update_return_reminder_settings(uuid, boolean, integer, boolean),
--   public.set_service_group_return_reminder(uuid, uuid, text, integer), public.return_reminders_account(uuid),
--   public.set_return_reminders_account(uuid, boolean), public.return_reminder_stats(uuid, integer),
--   private.return_reminder_now(), private.return_reminder_due(uuid), private.return_reminder_skip_reason(uuid, text),
--   private.return_reminder_next_11(timestamptz, text), private.return_reminder_defer(uuid, timestamptz, text),
--   private.return_reminder_token_booking(text), private.redact_return_reminder_deliveries();
--   then 20261226090100's rollback. Re-running this file changes nothing.
begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------- private helpers (no grants)
create or replace function private.return_reminder_now()
returns timestamptz
language sql
stable
set search_path = pg_catalog
as $$ select now() $$;

-- The next 11:00 of the zone after p_at (today when p_at is before 11:00 local).
create or replace function private.return_reminder_next_11(p_at timestamptz, p_tz text)
returns timestamptz
language sql
stable
set search_path = pg_catalog
as $$
    select case when (p_at at time zone p_tz)::time < time '11:00'
                then ((p_at at time zone p_tz)::date + time '11:00') at time zone p_tz
                else (((p_at at time zone p_tz)::date + 1) + time '11:00') at time zone p_tz end
$$;

-- The term of the cycle anchored at p_booking_id: 0 or 1 row.
create or replace function private.return_reminder_due(p_booking_id uuid)
returns table (due_on date, days integer, service_id uuid, source text)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_booking public.bookings;
    v_tz text;
    v_default integer;
    v_phone text;
begin
    select * into v_booking from public.bookings b where b.id = p_booking_id;
    if not found or v_booking.status <> 'paid' then return; end if;
    select coalesce(nullif(z.tz, ''), 'Asia/Bishkek'), z.return_reminders_default_days into v_tz, v_default
      from public.businesses z where z.id = v_booking.biz_id;
    if v_tz is null then return; end if;
    v_phone := case when v_booking.client_id is null then public.normalize_booking_phone(v_booking.client_phone) end;
    if v_booking.client_id is null and v_phone is null then return; end if;

    return query
    with visit as (
        select s.id, s.name_ru, s.return_reminder_mode as mode, s.return_after_days, vs.ord
          from (select bs.service_id, bs.order_index as ord
                  from public.booking_services bs where bs.booking_id = v_booking.id
                union all
                select v_booking.service_id, 0
                 where not exists (select 1 from public.booking_services bs where bs.booking_id = v_booking.id)) vs
          join public.services s on s.id = vs.service_id
         where s.return_reminder_mode <> 'off'
    ),
    term as (
        select v.id, v.ord, v.mode,
               case v.mode when 'days' then v.return_after_days else v_default end as base,
               (select case when count(*) >= 2
                            then least(120, greatest(7, round(percentile_cont(0.5) within group (order by g.gap))::integer)) end
                  from (select d.day - lag(d.day) over (order by d.day) as gap
                          from (select distinct (b2.start_at at time zone v_tz)::date as day
                                  from public.bookings b2
                                 where b2.biz_id = v_booking.biz_id and b2.status = 'paid'
                                   and b2.start_at <= v_booking.start_at
                                   and b2.start_at > v_booking.start_at - interval '730 days'
                                   and ((v_booking.client_id is not null and b2.client_id = v_booking.client_id)
                       or (v_booking.client_id is null and b2.client_id is null and public.normalize_booking_phone(b2.client_phone) = v_phone))
                                   and (exists (select 1 from public.booking_services x join public.services s2 on s2.id = x.service_id
                                                 where x.booking_id = b2.id and s2.biz_id = v_booking.biz_id and s2.name_ru = v.name_ru)
                                        or (not exists (select 1 from public.booking_services x where x.booking_id = b2.id)
                                            and exists (select 1 from public.services s2
                                                         where s2.id = b2.service_id and s2.biz_id = v_booking.biz_id and s2.name_ru = v.name_ru)))
                                 order by day desc
                                 limit 7) d) g
                 where g.gap is not null) as rhythm
          from visit v
    )
    select ((v_booking.start_at at time zone v_tz)::date + t.chosen)::date, t.chosen, t.id, t.src
      from (select term.id, term.ord,
                   case when term.base is null then null else coalesce(term.rhythm, term.base) end as chosen,
                   case when term.rhythm is not null then 'rhythm' when term.mode = 'days' then 'service' else 'business' end as src
              from term) t
     where t.chosen is not null
     order by t.chosen, t.ord, t.id
     limit 1;
end;
$$;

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
    if exists (select 1 from public.bookings b2
                where b2.biz_id = v_booking.biz_id and b2.status = 'paid' and b2.id <> v_booking.id
                  and (b2.start_at > v_booking.start_at or (b2.start_at = v_booking.start_at and b2.id > v_booking.id))
                  and ((v_booking.client_id is not null and b2.client_id = v_booking.client_id)
                       or (v_booking.client_id is null and b2.client_id is null and public.normalize_booking_phone(b2.client_phone) = v_phone))) then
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
    -- of one worker batch send only the earlier.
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
                or (p_stage = 'enqueue' and o.status in ('pending', 'processing'))
                or (p_stage = 'send' and o.status = 'processing' and v_own_id is not null
                    and (o.created_at, o.id) < (v_own_created, v_own_id)))) then
        return 'throttled_business';
    end if;
    if (select count(*)
          from public.booking_notification_outbox o
          join public.bookings b2 on b2.id = o.booking_id
         where o.event_type = 'return_reminder' and o.booking_id <> p_booking_id
           and ((v_booking.client_id is not null and b2.client_id = v_booking.client_id)
                       or (v_booking.client_id is null and b2.client_id is null and public.normalize_booking_phone(b2.client_phone) = v_phone))
           and ((o.status = 'sent' and o.completed_at > v_now - interval '7 days')
                or (p_stage = 'enqueue' and o.status in ('pending', 'processing'))
                or (p_stage = 'send' and o.status = 'processing' and v_own_id is not null
                    and (o.created_at, o.id) < (v_own_created, v_own_id)))) >= 2 then
        return 'throttled_global';
    end if;
    return null;
end;
$$;

-- A claimed event back to pending until p_until: lease released, the claim's attempt given back.
create or replace function private.return_reminder_defer(p_event_id uuid, p_until timestamptz, p_code text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    update public.booking_notification_outbox
       set status = 'pending', lease_token = null, lease_until = null,
           attempts = greatest(attempts - 1, 0), last_error_code = p_code, available_at = p_until
     where id = p_event_id;
    return jsonb_build_object('action', 'defer', 'until', p_until, 'reason', p_code);
end;
$$;

-- The anchor booking of a valid link, or NULL (unknown, expired, the visit is no longer paid).
create or replace function private.return_reminder_token_booking(p_token_hash text)
returns public.bookings
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_token public.return_reminder_tokens;
    v_booking public.bookings;
begin
    if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then return null; end if;
    select * into v_token from public.return_reminder_tokens t where t.token_hash = p_token_hash;
    if not found or v_token.expires_at <= private.return_reminder_now() then return null; end if;
    select * into v_booking from public.bookings b where b.id = v_token.booking_id;
    if not found or v_booking.status <> 'paid' then return null; end if;
    return v_booking;
end;
$$;

-- The raw /rr/ link lives in the prepared delivery payload only while the event is being sent.
create or replace function private.redact_return_reminder_deliveries()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    update public.booking_notification_deliveries d
       set payload = regexp_replace(
                         regexp_replace(d.payload::text, '/rr/[A-Za-z0-9_-]{43}', '/rr/[redacted]', 'g'),
                         '"token": "[A-Za-z0-9_-]{43}"', '"token": "[redacted]"', 'g')::jsonb
     where d.event_id = new.id
       and d.payload::text ~ '(/rr/|"token": ")[A-Za-z0-9_-]{43}';
    return null;
end;
$$;

drop trigger if exists booking_notification_outbox_redact_return_links on public.booking_notification_outbox;
create trigger booking_notification_outbox_redact_return_links after update of status on public.booking_notification_outbox
    for each row when (new.event_type = 'return_reminder'
                       and new.status in ('sent', 'failed', 'obsolete') and old.status is distinct from new.status)
    execute function private.redact_return_reminder_deliveries();

-- ---------------------------------------------------------------- service-role functions
-- The term of a cycle for the planner: {due_on, days, service_id, source} or NULL.
create or replace function public.return_reminder_due(p_booking_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select to_jsonb(d) from private.return_reminder_due(p_booking_id) d limit 1;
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
           and not exists (select 1 from public.booking_notification_outbox o
                            where o.booking_id = l.id and o.event_type = 'return_reminder')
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
    due as (
        select t.id, t.notification_revision
          from timed t
         where private.return_reminder_skip_reason(t.id, 'enqueue') is null
         order by t.start_at, t.id
         limit p_limit
    )
    insert into public.booking_notification_outbox (booking_id, booking_revision, event_type, available_at)
    select due.id, due.notification_revision, 'return_reminder', v_now from due
    on conflict do nothing;
    get diagnostics v_count = row_count;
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
        -- The term got longer after queueing: wait for the new due time.
        select * into v_due from private.return_reminder_due(v_event.booking_id) d limit 1;
        return private.return_reminder_defer(p_event_id, (v_due.due_on + time '11:00') at time zone v_tz, 'not_due');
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

-- A new link of the cycle (the web server hashes the token): 30 days, at most 3 per anchor.
create or replace function public.issue_return_reminder_token(p_booking_id uuid, p_token_hash text)
returns timestamptz
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_now timestamptz := private.return_reminder_now();
    v_expires timestamptz := v_now + interval '30 days';
begin
    if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
        raise exception 'INVALID_RETURN_REMINDER_TOKEN' using errcode = '22023';
    end if;
    perform 1 from public.bookings where id = p_booking_id for share;
    if not found then
        raise exception 'RETURN_REMINDER_BOOKING_NOT_FOUND' using errcode = 'P0002';
    end if;
    if (select count(*) from public.return_reminder_tokens where booking_id = p_booking_id) >= 3 then
        raise exception 'RETURN_REMINDER_TOKEN_LIMIT' using errcode = '22023';
    end if;
    insert into public.return_reminder_tokens (token_hash, booking_id, created_at, expires_at)
    values (p_token_hash, p_booking_id, least(now(), v_now), v_expires);
    return v_expires;
end;
$$;

-- What the /rr/<token> page shows; never writes. {state:'invalid'} or {state:'open', …}.
create or replace function public.return_reminder_by_token(p_token_hash text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_booking public.bookings := private.return_reminder_token_booking(p_token_hash);
    v_phone text;
    v_due record;
    v_result jsonb;
begin
    if v_booking.id is null then
        return jsonb_build_object('state', 'invalid');
    end if;
    v_phone := case when v_booking.client_id is null then public.normalize_booking_phone(v_booking.client_phone) end;
    select * into v_due from private.return_reminder_due(v_booking.id) d limit 1;
    select jsonb_build_object(
               'state', 'open',
               'booking_id', v_booking.id,
               'biz_id', z.id,
               'business_name', z.name,
               'business_slug', z.slug,
               'business_tz', coalesce(nullif(z.tz, ''), 'Asia/Bishkek'),
               'branch_id', v_booking.branch_id,
               'branch_name', br.name,
               'staff_id', v_booking.staff_id,
               'staff_name', st.full_name,
               'start_at', v_booking.start_at,
               'service_ids', coalesce((select jsonb_agg(bs.service_id order by bs.order_index, bs.id)
                                          from public.booking_services bs where bs.booking_id = v_booking.id),
                                       jsonb_build_array(v_booking.service_id)),
               'driving_service', (select jsonb_build_object('name_ru', s.name_ru, 'name_ky', s.name_ky, 'name_en', s.name_en)
                                     from public.services s where s.id = v_due.service_id),
               'elapsed_days', ((private.return_reminder_now() at time zone coalesce(nullif(z.tz, ''), 'Asia/Bishkek'))::date
                                - (v_booking.start_at at time zone coalesce(nullif(z.tz, ''), 'Asia/Bishkek'))::date),
               'opted_out', case
                   when exists (select 1 from public.return_reminder_opt_outs x where x.biz_id is null
                                   and (case when v_booking.client_id is not null then x.client_id = v_booking.client_id else x.phone = v_phone end))
                       then 'all'
                   when exists (select 1 from public.return_reminder_opt_outs x where x.biz_id = v_booking.biz_id
                                   and (case when v_booking.client_id is not null then x.client_id = v_booking.client_id else x.phone = v_phone end))
                       then 'business'
                   else 'none' end)
      into v_result
      from public.businesses z
      left join public.branches br on br.id = v_booking.branch_id
      left join public.staff st on st.id = v_booking.staff_id
     where z.id = v_booking.biz_id;
    return coalesce(v_result, jsonb_build_object('state', 'invalid'));
end;
$$;

-- «Больше не напоминать» of a link: p_scope 'business' (this salon) or 'all'. {state:'opted_out'|'invalid'}.
create or replace function public.opt_out_return_reminders_by_token(p_token_hash text, p_scope text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_booking public.bookings;
    v_phone text;
    v_biz uuid;
begin
    if p_scope is null or p_scope not in ('business', 'all') then
        raise exception 'INVALID_RETURN_REMINDER_SCOPE' using errcode = '22023';
    end if;
    v_booking := private.return_reminder_token_booking(p_token_hash);
    if v_booking.id is null then
        return jsonb_build_object('state', 'invalid');
    end if;
    v_biz := case when p_scope = 'business' then v_booking.biz_id end;
    if v_booking.client_id is not null then
        insert into public.return_reminder_opt_outs (client_id, biz_id) values (v_booking.client_id, v_biz) on conflict do nothing;
    else
        v_phone := public.normalize_booking_phone(v_booking.client_phone);
        if v_phone is null then
            return jsonb_build_object('state', 'invalid');
        end if;
        insert into public.return_reminder_opt_outs (phone, biz_id) values (v_phone, v_biz) on conflict do nothing;
    end if;
    return jsonb_build_object('state', 'opted_out');
end;
$$;

-- The owner's settings. NULL arguments keep the value; p_set_default writes p_default_days (NULL clears it).
-- Turning the feature on again sets enabled_at = now(): the off period is not caught up.
create or replace function public.update_return_reminder_settings(
    p_biz uuid, p_enabled boolean default null, p_default_days integer default null, p_set_default boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_biz public.businesses;
begin
    if p_biz is null or (coalesce(p_set_default, false) and p_default_days is not null and p_default_days not between 7 and 365) then
        raise exception 'INVALID_RETURN_REMINDER_SETTINGS' using errcode = '22023';
    end if;
    select * into v_biz from public.businesses where id = p_biz for update;
    if not found then
        raise exception 'RETURN_REMINDER_BUSINESS_NOT_FOUND' using errcode = 'P0002';
    end if;
    update public.businesses
       set return_reminders_enabled = coalesce(p_enabled, v_biz.return_reminders_enabled),
           return_reminders_enabled_at = case
               when p_enabled is true and v_biz.return_reminders_enabled is not true then private.return_reminder_now()
               when p_enabled is true and v_biz.return_reminders_enabled_at is null then private.return_reminder_now()
               else v_biz.return_reminders_enabled_at end,
           return_reminders_default_days = case when coalesce(p_set_default, false) then p_default_days
                                                else v_biz.return_reminders_default_days end
     where id = p_biz
    returning * into v_biz;
    return jsonb_build_object('enabled', v_biz.return_reminders_enabled, 'default_days', v_biz.return_reminders_default_days,
                              'enabled_at', v_biz.return_reminders_enabled_at);
end;
$$;

-- The service group's setting (every copy with the same name_ru in the business).
create or replace function public.set_service_group_return_reminder(p_biz uuid, p_service uuid, p_mode text, p_days integer)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_name text;
    v_updated integer;
begin
    if p_mode is null or p_mode not in ('business', 'days', 'off')
       or (p_mode = 'days' and (p_days is null or p_days not between 7 and 365))
       or (p_mode <> 'days' and p_days is not null) then
        raise exception 'INVALID_RETURN_REMINDER_MODE' using errcode = '22023';
    end if;
    select name_ru into v_name from public.services where id = p_service and biz_id = p_biz;
    if not found then
        raise exception using errcode = '42501', message = 'SERVICE_FORBIDDEN';
    end if;
    -- The same lock order as update_service_group: every copy of the group in id order.
    perform 1 from public.services where biz_id = p_biz and name_ru = v_name order by id for update;
    update public.services set return_reminder_mode = p_mode, return_after_days = p_days
     where biz_id = p_biz and name_ru = v_name;
    get diagnostics v_updated = row_count;
    return jsonb_build_object('mode', p_mode, 'days', p_days, 'updated', v_updated);
end;
$$;

-- The profile switch «Напоминать о повторном визите»: off = the (client_id, all businesses) opt-out row.
create or replace function public.return_reminders_account(p_client uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select jsonb_build_object('enabled', not exists (select 1 from public.return_reminder_opt_outs x
                                                     where x.client_id = p_client and x.biz_id is null));
$$;

create or replace function public.set_return_reminders_account(p_client uuid, p_enabled boolean)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    if p_client is null or p_enabled is null then
        raise exception 'INVALID_RETURN_REMINDER_ACCOUNT' using errcode = '22023';
    end if;
    if p_enabled then
        delete from public.return_reminder_opt_outs where client_id = p_client and biz_id is null;
    else
        insert into public.return_reminder_opt_outs (client_id, biz_id) values (p_client, null) on conflict do nothing;
    end if;
    return jsonb_build_object('enabled', p_enabled);
end;
$$;

-- The owner's numbers: reminders of the business sent in the last p_days days, and how many of those clients
-- created a booking (not cancelled) in the business within 7 days after the reminder.
create or replace function public.return_reminder_stats(p_biz uuid, p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_now timestamptz := private.return_reminder_now();
    v_sent integer;
    v_booked integer;
begin
    if p_biz is null or p_days is null or p_days not between 1 and 365 then
        raise exception 'INVALID_RETURN_REMINDER_STATS' using errcode = '22023';
    end if;
    select count(*)::integer,
           count(*) filter (where exists (
               select 1 from public.bookings n
                where n.biz_id = b.biz_id and n.id <> b.id and n.status <> 'cancelled'
                  and n.created_at > o.completed_at and n.created_at <= o.completed_at + interval '7 days'
                  and (case when b.client_id is not null then n.client_id = b.client_id
                            else n.client_id is null
                                 and public.normalize_booking_phone(n.client_phone) = public.normalize_booking_phone(b.client_phone) end)))::integer
      into v_sent, v_booked
      from public.booking_notification_outbox o
      join public.bookings b on b.id = o.booking_id
     where o.event_type = 'return_reminder' and o.status = 'sent'
       and o.completed_at >= v_now - make_interval(days => p_days)
       and b.biz_id = p_biz;
    return jsonb_build_object('sent', v_sent, 'booked', v_booked, 'days', p_days);
end;
$$;

-- ---------------------------------------------------------------- grants
revoke all on function private.return_reminder_now(), private.return_reminder_next_11(timestamptz, text),
    private.return_reminder_due(uuid), private.return_reminder_skip_reason(uuid, text),
    private.return_reminder_defer(uuid, timestamptz, text), private.return_reminder_token_booking(text),
    private.redact_return_reminder_deliveries()
    from public, anon, authenticated, service_role;
revoke all on function public.return_reminder_due(uuid), public.enqueue_return_reminders(integer, boolean),
    public.return_reminder_check(uuid, uuid), public.issue_return_reminder_token(uuid, text),
    public.return_reminder_by_token(text), public.opt_out_return_reminders_by_token(text, text),
    public.update_return_reminder_settings(uuid, boolean, integer, boolean),
    public.set_service_group_return_reminder(uuid, uuid, text, integer), public.return_reminders_account(uuid),
    public.set_return_reminders_account(uuid, boolean), public.return_reminder_stats(uuid, integer)
    from public, anon, authenticated, service_role;
grant execute on function public.return_reminder_due(uuid), public.enqueue_return_reminders(integer, boolean),
    public.return_reminder_check(uuid, uuid), public.issue_return_reminder_token(uuid, text),
    public.return_reminder_by_token(text), public.opt_out_return_reminders_by_token(text, text),
    public.update_return_reminder_settings(uuid, boolean, integer, boolean),
    public.set_service_group_return_reminder(uuid, uuid, text, integer), public.return_reminders_account(uuid),
    public.set_return_reminders_account(uuid, boolean), public.return_reminder_stats(uuid, integer)
    to service_role;

comment on function public.return_reminder_due(uuid) is
    'The return reminder term of the cycle anchored at the paid booking: {due_on, days, service_id, source} or NULL. Service role only.';
comment on function public.enqueue_return_reminders(integer, boolean) is
    'Queues due return reminders (at most every 10 minutes, businesses at 11:00-21:00 local); prunes old links. Booking worker; service role only.';
comment on function public.return_reminder_check(uuid, uuid) is
    'Send-time check of a claimed return reminder: defer (quiet hours, not due, throttled), skip with a reason, or send with the term. Worker; service role only.';
comment on function public.issue_return_reminder_token(uuid, text) is
    'Stores the SHA-256 of a new /rr/ link of the cycle (30 days, 3 per anchor); returns the expiry. Service role only.';
comment on function public.return_reminder_by_token(text) is
    'The /rr/ page of a link (salon, branch, master, services, elapsed days, opt-out state) or {"state":"invalid"}; read-only. Service role only.';
comment on function public.opt_out_return_reminders_by_token(text, text) is
    'Records «Больше не напоминать» (this business or all) for the account or guest phone of the link. Service role only.';
comment on function public.update_return_reminder_settings(uuid, boolean, integer, boolean) is
    'The owner''s return reminder switch and default term; re-enabling resets enabled_at. Service role only.';
comment on function public.set_service_group_return_reminder(uuid, uuid, text, integer) is
    'Sets the return reminder of a service group (every copy with the same name_ru). Service role only.';
comment on function public.return_reminders_account(uuid) is
    'The profile switch «Напоминать о повторном визите» of the client. Service role only.';
comment on function public.set_return_reminders_account(uuid, boolean) is
    'Sets the profile switch «Напоминать о повторном визите» (off = opt out of every business). Service role only.';
comment on function public.return_reminder_stats(uuid, integer) is
    'Return reminders of the business sent in p_days days, and how many of those clients booked within 7 days. Service role only.';

commit;
