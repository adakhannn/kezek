-- Review requests after a visit (docs/REVIEW_REQUESTS.md, owner decision of 4 December 2026).
--
-- When a booking becomes `paid` (the business marked the visit done), an outbox event 'review_request' of
-- the current booking revision is queued (booking_notification_outbox, 20261110090000) with available_at =
-- max(now, end_at) + 2 h, moved out of the quiet hours 22:00-09:00 of the business time zone to 10:00.
-- The booking-notification worker sends it like other events: it asks review_request_skip_reason() first and
-- closes the event as obsolete with that reason; a cancellation or another change after `paid` changes the
-- revision and makes the event obsolete as for every booking event. enqueue_review_reminders() (called by
-- the worker each run) queues one 'review_reminder' 24 h after a sent request when there is still no review.
--
-- No request (skip reasons): the booking is not paid or (at send time) has not started; the visit ended more
-- than 7 days ago (visit_too_old, at queueing and at sending); a review exists; a
-- request was already queued for this booking (any revision); the business turned requests off
-- (businesses.review_requests_enabled); the client opted out (review_request_opt_outs, by account or E.164
-- phone); the client is the business's team (private.is_business_team_member, 20261212090000); the booking
-- has neither an account nor a plausible phone; this client (account, or phone of a guest booking) already
-- has a request of this business queued or sent in the last 7 days. At send time a request of the same client
-- and business that was queued earlier and is being sent right now (status processing, two events of one
-- worker batch) also blocks the later one, so a concurrent batch sends one. Bookings that were paid before
-- this migration get nothing (no backfill).
--
-- Quiet hours are checked again at send time: a request or reminder claimed late (backlog, retry backoff)
-- inside 22:00-09:00 of the business is put back to pending until 10:00 (defer_review_request_quiet_hours)
-- without spending an attempt. WhatsApp is decided by the web planner; review_request_whatsapp_allowed()
-- says whether the business still has at least 20% of its monthly WhatsApp quota.
--
-- The link /r/<token>: the web server makes 32 random bytes; review_request_tokens keeps only their SHA-256
-- hex (issue_review_request_token), bound to one booking, valid 14 days. The raw link is part of the prepared
-- delivery payload (booking_notification_deliveries) only while the event is being sent: when the event
-- ends (sent, failed or obsolete) the trigger booking_notification_outbox_redact_review_links replaces the
-- token there with [redacted]. review_request_by_token() reads what the
-- page shows; submit_review_by_token() writes the review (one per booking, the token is marked used) for an
-- account (client_id of the booking) or a guest (guest_phone, 20261212090000); opt_out_review_requests_by_token()
-- records «Больше не присылать». An unknown, expired or foreign token gives {"state":"invalid"} and nothing else.
-- review_request_stats() is the «попросили N, ответили M» of the cabinet home.
--
-- Default privileges are closed (20261119030000): every function is service-role only (the web API calls
-- them after its own checks); the two new tables are read by the service role only and written by the
-- definer functions.
--
-- Rollback: drop triggers bookings_enqueue_review_request and bookings_enqueue_review_request_insert on
-- public.bookings and booking_notification_outbox_redact_review_links on public.booking_notification_outbox;
-- drop the functions of this file; delete from public.booking_notification_outbox where
-- event_type in ('review_request', 'review_reminder') (deliveries cascade) and restore the event_type check
-- of 20261125160000; drop table public.review_request_tokens, public.review_request_opt_outs; drop trigger
-- businesses_guard_review_request_column on public.businesses; alter table public.businesses drop column
-- review_requests_enabled. Re-running this file changes nothing.
begin;

set local lock_timeout = '5s';

alter table public.businesses add column if not exists review_requests_enabled boolean not null default true;
comment on column public.businesses.review_requests_enabled is
    'Ask clients for a review after the visit (docs/REVIEW_REQUESTS.md). Written only by POST /api/dashboard/contact-settings.';
drop trigger if exists businesses_guard_review_request_column on public.businesses;
create trigger businesses_guard_review_request_column before insert or update on public.businesses
    for each row execute function private.guard_server_only_columns('review_requests_enabled=true');

alter table public.booking_notification_outbox drop constraint if exists booking_notification_outbox_event_type_check;
alter table public.booking_notification_outbox add constraint booking_notification_outbox_event_type_check
    check (event_type in ('hold','confirm','cancel','reminder_24h','reminder_2h','review_request','review_reminder'));

-- The 7-day rule reads recent requests; the reminder scan and the cabinet numbers read sent ones.
create index if not exists booking_notification_outbox_review_created_idx
    on public.booking_notification_outbox (created_at) where event_type = 'review_request';
create index if not exists booking_notification_outbox_review_sent_idx
    on public.booking_notification_outbox (completed_at) where event_type = 'review_request' and status = 'sent';

create table if not exists public.review_request_tokens (
    token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
    booking_id uuid not null references public.bookings(id) on delete cascade,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null,
    opened_at timestamptz,
    used_at timestamptz,
    check (expires_at > created_at)
);
create index if not exists review_request_tokens_booking_idx on public.review_request_tokens (booking_id);
create index if not exists review_request_tokens_expires_idx on public.review_request_tokens (expires_at);
alter table public.review_request_tokens enable row level security;
comment on table public.review_request_tokens is
    'Review links /r/<token> (docs/REVIEW_REQUESTS.md): SHA-256 of the token, one booking, 14 days, one review. Definer functions only.';

create table if not exists public.review_request_opt_outs (
    id uuid primary key default gen_random_uuid(),
    client_id uuid unique references auth.users(id) on delete cascade,
    phone text unique check (phone ~ '^\+[1-9][0-9]{7,14}$'),
    created_at timestamptz not null default now(),
    check (client_id is not null or phone is not null)
);
alter table public.review_request_opt_outs enable row level security;
comment on table public.review_request_opt_outs is
    '«Больше не присылать» of a review link: no review requests to this account or (guest) E.164 phone from any business.';

revoke all on table public.review_request_tokens, public.review_request_opt_outs from public, anon, authenticated, service_role;
grant select on table public.review_request_tokens, public.review_request_opt_outs to service_role;

-- A send time out of the quiet hours 22:00-09:00 of the zone: 22:00..23:59 -> 10:00 next day, 00:00..08:59 -> 10:00.
create or replace function private.review_request_send_at(p_at timestamptz, p_tz text)
returns timestamptz
language plpgsql
stable
set search_path = pg_catalog
as $$
declare
    v_tz text := coalesce(nullif(p_tz, ''), 'Asia/Bishkek');
    v_local timestamp := p_at at time zone v_tz;
begin
    if v_local::time >= time '22:00' then
        return ((v_local::date + 1) + time '10:00') at time zone v_tz;
    elsif v_local::time < time '09:00' then
        return (v_local::date + time '10:00') at time zone v_tz;
    end if;
    return p_at;
end;
$$;

-- Why a review request (p_event_type 'review_request' or 'review_reminder') of the booking is not sent, or
-- NULL when it may be. p_stage 'enqueue' (the paid trigger and the reminder scan) or 'send' (the worker).
create or replace function private.review_request_skip_reason(p_booking_id uuid, p_event_type text, p_stage text)
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_booking public.bookings;
    v_enabled boolean;
    v_phone text;
    v_own_created timestamptz;
    v_own_id uuid;
begin
    if p_event_type not in ('review_request', 'review_reminder') or p_stage not in ('enqueue', 'send') then
        raise exception 'INVALID_REVIEW_REQUEST_CHECK' using errcode = '22023';
    end if;
    select * into v_booking from public.bookings where id = p_booking_id;
    if not found then return 'booking_removed'; end if;
    if v_booking.status <> 'paid' then return 'booking_not_paid'; end if;
    if p_stage = 'send' and v_booking.start_at > now() then return 'visit_not_started'; end if;
    -- Nobody is asked about a visit more than a week old (a late «paid», a long backlog).
    if v_booking.end_at < now() - interval '7 days' then return 'visit_too_old'; end if;
    if exists (select 1 from public.reviews r where r.booking_id = p_booking_id) then return 'review_exists'; end if;
    select z.review_requests_enabled into v_enabled from public.businesses z where z.id = v_booking.biz_id;
    if v_enabled is not true then return 'business_disabled'; end if;
    v_phone := public.normalize_booking_phone(v_booking.client_phone);
    if v_booking.client_id is null and v_phone is null then return 'no_recipient'; end if;
    if exists (select 1 from public.review_request_opt_outs x
                where x.client_id = v_booking.client_id or (v_phone is not null and x.phone = v_phone)) then
        return 'client_opted_out';
    end if;
    if private.is_business_team_member(v_booking.biz_id, v_booking.client_id,
                                       case when v_booking.client_id is null then v_phone end) then
        return 'team_member';
    end if;
    if p_event_type = 'review_reminder' then
        -- The reminder follows a request of this booking that went out.
        if not exists (select 1 from public.booking_notification_outbox o
                        where o.booking_id = p_booking_id and o.event_type = 'review_request' and o.status = 'sent') then
            return 'request_not_sent';
        end if;
        return null;
    end if;
    if p_stage = 'enqueue' and exists (select 1 from public.booking_notification_outbox o
                                        where o.booking_id = p_booking_id and o.event_type = 'review_request') then
        return 'already_requested';
    end if;
    -- One request per client and business in 7 days: queued ones count when queueing, sent ones always; at
    -- send time an earlier-queued request (created_at, id) that is being sent right now blocks this one, so
    -- two requests of one client in the same worker batch send only the earlier.
    if p_stage = 'send' then
        select o.created_at, o.id into v_own_created, v_own_id
          from public.booking_notification_outbox o
         where o.booking_id = p_booking_id and o.event_type = 'review_request'
         order by o.created_at desc, o.id desc
         limit 1;
    end if;
    if exists (
        select 1
          from public.booking_notification_outbox o
          join public.bookings b2 on b2.id = o.booking_id
         where o.event_type = 'review_request'
           and o.created_at > now() - interval '21 days'
           and o.booking_id <> p_booking_id
           and b2.biz_id = v_booking.biz_id
           and ((v_booking.client_id is not null and b2.client_id = v_booking.client_id)
                or (v_booking.client_id is null and b2.client_id is null
                    and public.normalize_booking_phone(b2.client_phone) = v_phone))
           and ((o.status = 'sent' and o.completed_at > now() - interval '7 days')
                or (p_stage = 'enqueue' and o.status in ('pending', 'processing') and o.created_at > now() - interval '7 days')
                or (p_stage = 'send' and o.status = 'processing' and v_own_id is not null
                    and (o.created_at, o.id) < (v_own_created, v_own_id)))) then
        return 'recent_request';
    end if;
    return null;
end;
$$;

-- The worker's check before it prepares a review request or reminder (stage 'send').
create or replace function public.review_request_skip_reason(p_booking_id uuid, p_event_type text)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select private.review_request_skip_reason(p_booking_id, p_event_type, 'send');
$$;

create or replace function private.bookings_enqueue_review_request()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_tz text;
begin
    -- Marking a visit done must never fail because of a review request: a failure is a warning only.
    begin
        if private.review_request_skip_reason(new.id, 'review_request', 'enqueue') is null then
            select z.tz into v_tz from public.businesses z where z.id = new.biz_id;
            insert into public.booking_notification_outbox (booking_id, booking_revision, event_type, available_at)
            values (new.id, new.notification_revision, 'review_request',
                    private.review_request_send_at(greatest(now(), new.end_at) + interval '2 hours', v_tz))
            on conflict (booking_id, booking_revision, event_type) do nothing;
        end if;
    exception when others then
        raise warning 'REVIEW_REQUEST_ENQUEUE_FAILED booking % sqlstate %', new.id, sqlstate;
    end;
    return null;
end;
$$;

drop trigger if exists bookings_enqueue_review_request on public.bookings;
create trigger bookings_enqueue_review_request after update of status on public.bookings
    for each row when (new.status = 'paid' and old.status is distinct from 'paid')
    execute function private.bookings_enqueue_review_request();
drop trigger if exists bookings_enqueue_review_request_insert on public.bookings;
create trigger bookings_enqueue_review_request_insert after insert on public.bookings
    for each row when (new.status = 'paid')
    execute function private.bookings_enqueue_review_request();

-- One reminder 24 h after a sent request (worker, each run); also removes tokens 30 days past expiry.
create or replace function public.enqueue_review_reminders(p_limit integer default 200)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_count integer;
begin
    if p_limit is null or p_limit not between 1 and 1000 then
        raise exception 'INVALID_REMINDER_LIMIT' using errcode = '22023';
    end if;
    with due as (
        select o.booking_id, b.notification_revision, z.tz
          from public.booking_notification_outbox o
          join public.bookings b on b.id = o.booking_id and b.notification_revision = o.booking_revision
          join public.businesses z on z.id = b.biz_id
         where o.event_type = 'review_request' and o.status = 'sent'
           and o.completed_at <= now() - interval '24 hours' and o.completed_at > now() - interval '72 hours'
           and not exists (select 1 from public.booking_notification_outbox r
                            where r.booking_id = o.booking_id and r.event_type = 'review_reminder')
           and private.review_request_skip_reason(o.booking_id, 'review_reminder', 'enqueue') is null
         order by o.completed_at
         limit p_limit
    )
    insert into public.booking_notification_outbox (booking_id, booking_revision, event_type, available_at)
    select due.booking_id, due.notification_revision, 'review_reminder', private.review_request_send_at(now(), due.tz)
      from due
    on conflict (booking_id, booking_revision, event_type) do nothing;
    get diagnostics v_count = row_count;
    delete from public.review_request_tokens
     where token_hash in (select t.token_hash from public.review_request_tokens t
                           where t.expires_at < now() - interval '30 days' limit 500);
    return v_count;
end;
$$;

-- A new link for the booking (the web server hashes the token). At most 5 per booking.
create or replace function public.issue_review_request_token(p_booking_id uuid, p_token_hash text)
returns timestamptz
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_expires timestamptz := now() + interval '14 days';
begin
    if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
        raise exception 'INVALID_REVIEW_TOKEN' using errcode = '22023';
    end if;
    perform 1 from public.bookings where id = p_booking_id for share;
    if not found then
        raise exception 'REVIEW_BOOKING_NOT_FOUND' using errcode = 'P0002';
    end if;
    if (select count(*) from public.review_request_tokens where booking_id = p_booking_id) >= 5 then
        raise exception 'REVIEW_TOKEN_LIMIT' using errcode = '22023';
    end if;
    insert into public.review_request_tokens (token_hash, booking_id, expires_at) values (p_token_hash, p_booking_id, v_expires);
    return v_expires;
end;
$$;

-- The booking of a valid link, or NULL (unknown, expired, booking no longer a paid visit that started).
create or replace function private.review_request_booking(p_token_hash text, p_lock boolean)
returns public.bookings
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_token public.review_request_tokens;
    v_booking public.bookings;
begin
    if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then return null; end if;
    if p_lock then
        select * into v_token from public.review_request_tokens where token_hash = p_token_hash for update;
    else
        select * into v_token from public.review_request_tokens where token_hash = p_token_hash;
    end if;
    if not found or v_token.expires_at <= now() then return null; end if;
    select * into v_booking from public.bookings where id = v_token.booking_id;
    if not found or v_booking.status <> 'paid' or v_booking.start_at > now() then return null; end if;
    return v_booking;
end;
$$;

-- What the review page shows. state: open | reviewed | invalid (nothing else for invalid).
create or replace function public.review_request_by_token(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_booking public.bookings := private.review_request_booking(p_token_hash, false);
    v_result jsonb;
begin
    if v_booking.id is null then
        return jsonb_build_object('state', 'invalid');
    end if;
    update public.review_request_tokens set opened_at = now() where token_hash = p_token_hash and opened_at is null;
    select jsonb_build_object(
               'state', case when exists (select 1 from public.reviews r where r.booking_id = v_booking.id) then 'reviewed' else 'open' end,
               'booking_id', v_booking.id,
               'start_at', v_booking.start_at,
               'end_at', v_booking.end_at,
               'timezone', coalesce(z.tz, 'Asia/Bishkek'),
               'business_name', z.name,
               'branch_name', br.name,
               'staff_name', s.full_name,
               'service', case when sv.id is null then null
                               else jsonb_build_object('name_ru', sv.name_ru, 'name_ky', sv.name_ky, 'name_en', sv.name_en) end)
      into v_result
      from public.businesses z
      left join public.branches br on br.id = v_booking.branch_id
      left join public.staff s on s.id = v_booking.staff_id
      left join public.services sv on sv.id = v_booking.service_id
     where z.id = v_booking.biz_id;
    return coalesce(v_result, jsonb_build_object('state', 'invalid'));
end;
$$;

-- Writes the review of a valid link. state: submitted | reviewed (the booking has one) | invalid.
create or replace function public.submit_review_by_token(p_token_hash text, p_rating integer, p_comment text default null)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_booking public.bookings;
    v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
    v_phone text;
    v_id uuid;
begin
    if p_rating is null or p_rating not between 1 and 5 then
        raise exception 'INVALID_REVIEW_RATING' using errcode = '22023';
    end if;
    if char_length(coalesce(v_comment, '')) > 1000 then
        raise exception 'REVIEW_COMMENT_TOO_LONG' using errcode = '22023';
    end if;
    v_booking := private.review_request_booking(p_token_hash, true);
    if v_booking.id is null then
        return jsonb_build_object('state', 'invalid');
    end if;
    if exists (select 1 from public.reviews r where r.booking_id = v_booking.id) then
        return jsonb_build_object('state', 'reviewed');
    end if;
    if exists (select 1 from public.review_request_tokens where token_hash = p_token_hash and used_at is not null) then
        return jsonb_build_object('state', 'invalid');
    end if;
    if v_booking.client_id is null then
        v_phone := public.normalize_booking_phone(v_booking.client_phone);
        if v_phone is null then
            return jsonb_build_object('state', 'invalid');
        end if;
    end if;
    insert into public.reviews (booking_id, client_id, guest_phone, rating, comment)
    values (v_booking.id, v_booking.client_id, v_phone, p_rating, v_comment)
    on conflict (booking_id) do nothing
    returning id into v_id;
    if v_id is null then
        return jsonb_build_object('state', 'reviewed');
    end if;
    update public.review_request_tokens set used_at = now() where token_hash = p_token_hash;
    return jsonb_build_object('state', 'submitted');
end;
$$;

-- «Больше не присылать». state: opted_out | invalid.
create or replace function public.opt_out_review_requests_by_token(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_booking public.bookings := private.review_request_booking(p_token_hash, false);
    v_phone text;
begin
    if v_booking.id is null then
        return jsonb_build_object('state', 'invalid');
    end if;
    if v_booking.client_id is not null then
        insert into public.review_request_opt_outs (client_id) values (v_booking.client_id) on conflict (client_id) do nothing;
    else
        v_phone := public.normalize_booking_phone(v_booking.client_phone);
        if v_phone is null then
            return jsonb_build_object('state', 'invalid');
        end if;
        insert into public.review_request_opt_outs (phone) values (v_phone) on conflict (phone) do nothing;
    end if;
    return jsonb_build_object('state', 'opted_out');
end;
$$;

-- The cabinet home: bookings of the business whose request went out in the last p_days days (asked) and how
-- many of them have a review now (answered).
create or replace function public.review_request_stats(p_biz_id uuid, p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_asked integer;
    v_answered integer;
begin
    if p_biz_id is null or p_days is null or p_days not between 1 and 365 then
        raise exception 'INVALID_REVIEW_STATS' using errcode = '22023';
    end if;
    select count(distinct o.booking_id)::integer,
           count(distinct o.booking_id) filter (where exists (select 1 from public.reviews r where r.booking_id = o.booking_id))::integer
      into v_asked, v_answered
      from public.booking_notification_outbox o
      join public.bookings b on b.id = o.booking_id
     where o.event_type = 'review_request' and o.status = 'sent'
       and o.completed_at >= now() - make_interval(days => p_days)
       and b.biz_id = p_biz_id;
    return jsonb_build_object('asked', v_asked, 'answered', v_answered, 'days', p_days);
end;
$$;

-- The worker, after claiming a review request or reminder: when now() is inside the quiet hours of the
-- business, the event goes back to pending until 10:00 (lease released, the claim's attempt given back) and
-- the new time is returned; NULL when it may be sent now. The lease is checked as in finish_booking_notification.
create or replace function public.defer_review_request_quiet_hours(p_event_id uuid, p_lease_token uuid)
returns timestamptz
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_event public.booking_notification_outbox;
    v_tz text;
    v_at timestamptz;
begin
    select * into v_event from public.booking_notification_outbox where id = p_event_id for update;
    if not found or v_event.status <> 'processing' or v_event.lease_token is distinct from p_lease_token
       or v_event.lease_until <= clock_timestamp() then
        raise exception 'OUTBOX_LEASE_LOST' using errcode = '40001';
    end if;
    if v_event.event_type not in ('review_request', 'review_reminder') then
        raise exception 'INVALID_REVIEW_REQUEST_EVENT' using errcode = '22023';
    end if;
    select z.tz into v_tz
      from public.bookings b join public.businesses z on z.id = b.biz_id
     where b.id = v_event.booking_id;
    v_at := private.review_request_send_at(now(), v_tz);
    if v_at <= now() then return null; end if;
    update public.booking_notification_outbox
       set status = 'pending', lease_token = null, lease_until = null,
           attempts = greatest(attempts - 1, 0), last_error_code = 'quiet_hours', available_at = v_at
     where id = p_event_id;
    return v_at;
end;
$$;

-- WhatsApp review requests only while the business keeps at least 20% of its monthly WhatsApp quota (the
-- booking messages need it more). No plan row: false; no quota (unlimited): true.
create or replace function public.review_request_whatsapp_allowed(p_biz_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_quota integer;
begin
    select e.whatsapp_monthly_quota into v_quota from private.business_effective_plan(p_biz_id) e;
    if not found then return false; end if;
    if v_quota is null then return true; end if;
    if v_quota <= 0 then return false; end if;
    return (v_quota - private.business_whatsapp_used(p_biz_id, now())) >= v_quota * 0.2;
end;
$$;

-- The raw review link lives in the prepared delivery payload only while the event is sent.
create or replace function private.redact_review_request_deliveries()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    update public.booking_notification_deliveries d
       set payload = regexp_replace(
                         regexp_replace(d.payload::text, '/r/[A-Za-z0-9_-]{43}', '/r/[redacted]', 'g'),
                         '"token": "[A-Za-z0-9_-]{43}"', '"token": "[redacted]"', 'g')::jsonb
     where d.event_id = new.id
       and d.payload::text ~ '(/r/|"token": ")[A-Za-z0-9_-]{43}';
    return null;
end;
$$;

drop trigger if exists booking_notification_outbox_redact_review_links on public.booking_notification_outbox;
create trigger booking_notification_outbox_redact_review_links after update of status on public.booking_notification_outbox
    for each row when (new.event_type in ('review_request', 'review_reminder')
                       and new.status in ('sent', 'failed', 'obsolete') and old.status is distinct from new.status)
    execute function private.redact_review_request_deliveries();

revoke all on function private.review_request_send_at(timestamptz, text),
    private.review_request_skip_reason(uuid, text, text),
    private.bookings_enqueue_review_request(),
    private.review_request_booking(text, boolean),
    private.redact_review_request_deliveries()
    from public, anon, authenticated;
revoke all on function public.review_request_skip_reason(uuid, text),
    public.enqueue_review_reminders(integer),
    public.issue_review_request_token(uuid, text),
    public.review_request_by_token(text),
    public.submit_review_by_token(text, integer, text),
    public.opt_out_review_requests_by_token(text),
    public.review_request_stats(uuid, integer),
    public.defer_review_request_quiet_hours(uuid, uuid),
    public.review_request_whatsapp_allowed(uuid)
    from public, anon, authenticated, service_role;
grant execute on function public.review_request_skip_reason(uuid, text),
    public.enqueue_review_reminders(integer),
    public.issue_review_request_token(uuid, text),
    public.review_request_by_token(text),
    public.submit_review_by_token(text, integer, text),
    public.opt_out_review_requests_by_token(text),
    public.review_request_stats(uuid, integer),
    public.defer_review_request_quiet_hours(uuid, uuid),
    public.review_request_whatsapp_allowed(uuid)
    to service_role;

comment on function public.review_request_skip_reason(uuid, text) is
    'Why the review request/reminder of the booking is not sent now (NULL = send). Booking-notification worker; service role only.';
comment on function public.enqueue_review_reminders(integer) is
    'Queues one review reminder 24 h after a sent review request without a review; prunes expired review links. Worker; service role only.';
comment on function public.issue_review_request_token(uuid, text) is
    'Stores the SHA-256 of a new review link of the booking (14 days); returns the expiry. Service role only.';
comment on function public.review_request_by_token(text) is
    'The review page of a link: state open/reviewed with salon, master, service and time, or {"state":"invalid"}. Service role only.';
comment on function public.submit_review_by_token(text, integer, text) is
    'Writes the review of a valid link (account or guest author): state submitted/reviewed/invalid. Service role only.';
comment on function public.opt_out_review_requests_by_token(text) is
    'Records «Больше не присылать» for the account or guest phone of the link: state opted_out/invalid. Service role only.';
comment on function public.review_request_stats(uuid, integer) is
    'Review requests of the business sent in the last p_days days (asked) and how many have a review (answered). Service role only.';
comment on function public.defer_review_request_quiet_hours(uuid, uuid) is
    'Puts a claimed review request/reminder back to pending until 10:00 when now() is in the quiet hours 22:00-09:00 of the business; returns that time or NULL. Worker; service role only.';
comment on function public.review_request_whatsapp_allowed(uuid) is
    'Whether the business keeps at least 20% of its monthly WhatsApp quota for a review request over WhatsApp. Worker; service role only.';

commit;
