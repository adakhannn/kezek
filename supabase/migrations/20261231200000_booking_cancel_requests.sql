-- «Не смогу принять»: the master's request and who may cancel (step A3; docs/BOOKING_CANCELLATION.md).
-- Owner decision of 16 Dec 2026: the owner, admins and managers cancel a client's booking. A master does not: they ask,
-- with a reason, the managers decide, and until then the booking stays as it is and the client hears nothing. The owner
-- may let masters cancel their own bookings themselves, with the same reason, history and messages.
--
-- 1. businesses.booking_cancel_by: 'managers' (default, today's rule) or 'masters'. Text, so a mode can be added.
--    Browsers cannot write it (guard_server_only_columns); only public.set_booking_cancel_by does, for the owner only.
-- 2. public.booking_cancel_requests: one row per request. open -> accepted (cancelled with a reason) | declined |
--    withdrawn | closed (the booking was cancelled, moved, given to another master or marked another way). An open
--    request of a visit that has started is over without a write: every read and command compares start_at. At most one
--    open request per booking (partial unique index). No rights for anon / authenticated; service_role reads it.
-- 3. private.booking_cancel_requests_follow, AFTER UPDATE ON public.bookings when notification_revision changes: closes
--    the open request, or keeps its unsent message current when the booking only went from «В ожидании» to «Подтверждено».
-- 4. Commands, service role only: request_booking_cancel, withdraw_booking_cancel_request, decide_booking_cancel_request
--    ('decline' | 'accept'; moving the booking, step A4, is one more decision). «accept» runs cancel_booking_by_business,
--    so roles, money refusals, the history line and the messages stay in one place. Each takes the locks of every other
--    booking command in the same order (staff, booking), so a double tap waits and then gets the first answer.
-- 5. cancel_booking_by_business (body of 20261231160000): also the booking's own active master while the setting is
--    'masters': only before the start and only with a reason. Nothing changes for anyone else.
-- 6. booking_history (body of 20261231160000): also what the reader may do now and the open request. New kinds
--    cancel_requested / cancel_declined / cancel_withdrawn in booking_events. booking_cancel_requests_open: the list of a
--    business. booking_cancel_request_notice: what one queued message says and to whom.
-- 7. Outbox events cancel_request (to the owner, admins, managers and the branch's admins, never the author) and
--    cancel_request_declined (to the master); claim_booking_notification may send them at once, as the queue's.
-- 8. close_staff_shift_command (body of 20261227090200 + two lines): the history names who closed the shift.
-- 9. Personal data: the text of a request is erased with the client's data, with the account of the master who typed it
--    and by anonymize_old_bookings_pii (body of 20261231160000 + one statement).
--
-- ORDER: after 20261231160000, before the new site. It does not need 20261231170000 and works with or without it. The
-- live site keeps working: it sends nothing new, ignores the new fields of booking_history and never creates a request.
--
-- Locks, until commit: ACCESS EXCLUSIVE on businesses (a column with a constant default: no rewrite; its check is scanned
-- over the businesses), booking_events and booking_notification_outbox (their check constraints are scanned: both are
-- small); SHARE ROW EXCLUSIVE on bookings and auth.users (trigger, foreign keys: reads go on, writes wait). Milliseconds
-- of work. lock_timeout 800 ms, less than deadlock_timeout (1 s): a booking command holds its booking and then reads
-- businesses, this file holds businesses and then waits for bookings. The file must give up first, or PostgreSQL may kill
-- the user's transaction as the deadlock. It then fails whole and changes nothing: run it again. No data is changed.
--
-- Rollback of the site. An older worker takes a waiting request for an ordinary booking message and would write to the
-- client too: run this before the rollback and once more right after it.
--   update public.booking_notification_outbox set status = 'obsolete', lease_token = null, lease_until = null,
--     completed_at = now(), last_error_code = 'site_rollback'
--    where event_type in ('cancel_request', 'cancel_request_declined') and status in ('pending', 'processing');
--
-- Rollback of this migration (the site first; requests and their history lines are lost):
--   drop trigger booking_cancel_requests_follow on public.bookings;
--   drop function public.request_booking_cancel(uuid, uuid, text, text), public.withdraw_booking_cancel_request(uuid, uuid),
--     public.decide_booking_cancel_request(uuid, uuid, uuid, text, text, text), public.booking_cancel_requests_open(uuid, uuid),
--     public.booking_cancel_request_notice(uuid), public.set_booking_cancel_by(uuid, uuid, text);
--   re-run cancel_booking_by_business, booking_history, private.booking_events_forget and anonymize_old_bookings_pii from
--   20261231160000, claim_booking_notification from 20261213090100 and close_staff_shift_command from 20261227090200;
--   drop function private.booking_cancel_requests_follow(), private.booking_request_event(public.bookings, text, uuid, text, text),
--     private.booking_request_notify(public.bookings, text), private.booking_cancel_open(public.bookings),
--     private.booking_team_access(uuid, uuid, uuid), private.booking_master_may_cancel(uuid, uuid, uuid),
--     private.booking_own_master(uuid, uuid, uuid);
--   drop table public.booking_cancel_requests; drop function private.booking_cancel_requests_forget();
--   delete from public.booking_events where kind in ('cancel_requested', 'cancel_declined', 'cancel_withdrawn');
--   delete from public.booking_notification_outbox where event_type in ('cancel_request', 'cancel_request_declined');
--   restore both check constraints without the new values (20261231160000, 20261226090100);
--   drop trigger businesses_guard_booking_cancel_column on public.businesses; alter table public.businesses drop column booking_cancel_by;
begin;
-- Below deadlock_timeout (1 s): see «Locks» above.
set local lock_timeout = '800ms';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Who may cancel
-- ---------------------------------------------------------------------------------------------------------------

alter table public.businesses add column booking_cancel_by text not null default 'managers'
    constraint businesses_booking_cancel_by_check check (booking_cancel_by in ('managers', 'masters'));
comment on column public.businesses.booking_cancel_by is
    'Who cancels a client''s booking (docs/BOOKING_CANCELLATION.md): managers (owner, admins, managers; a master sends a request) or masters (also the booking''s own master). Written only by set_booking_cancel_by.';
create trigger businesses_guard_booking_cancel_column before insert or update on public.businesses
    for each row execute function private.guard_server_only_columns('booking_cancel_by=managers');

create function private.booking_team_access(p_actor uuid, p_biz uuid, p_branch uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select p_actor is not null and (public.finance_can_manage_business(p_actor, p_biz)
        or exists (select 1 from public.branch_admins a where a.branch_id = p_branch and a.user_id = p_actor));
$$;
revoke all on function private.booking_team_access(uuid, uuid, uuid) from public, anon, authenticated, service_role;

create function private.booking_own_master(p_actor uuid, p_biz uuid, p_staff uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select p_actor is not null and exists (select 1 from public.staff s
        where s.id = p_staff and s.biz_id = p_biz and s.user_id = p_actor and s.is_active);
$$;
revoke all on function private.booking_own_master(uuid, uuid, uuid) from public, anon, authenticated, service_role;

create function private.booking_master_may_cancel(p_actor uuid, p_biz uuid, p_staff uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select private.booking_own_master(p_actor, p_biz, p_staff)
       and exists (select 1 from public.businesses b where b.id = p_biz and b.booking_cancel_by = 'masters');
$$;
revoke all on function private.booking_master_may_cancel(uuid, uuid, uuid) from public, anon, authenticated, service_role;

-- A booking that can still be asked about: not finished, not started. A live queue ticket has its own buttons.
create function private.booking_cancel_open(p_booking public.bookings)
returns boolean
language sql
stable
set search_path = pg_catalog, public
as $$
    select p_booking.status::text in ('hold', 'confirmed') and p_booking.start_at > now() and p_booking.source is distinct from 'walk_in';
$$;
revoke all on function private.booking_cancel_open(public.bookings) from public, anon, authenticated, service_role;

create function public.set_booking_cancel_by(p_biz_id uuid, p_actor_id uuid, p_value text)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
begin
    if p_actor_id is null or private.booking_actor_role(p_actor_id, p_biz_id, null, null) <> 'owner' then
        raise exception using errcode = '42501', message = 'BOOKING_SETTING_OWNER_ONLY';
    end if;
    if p_value is null or p_value not in ('managers', 'masters') then
        raise exception using errcode = '22023', message = 'BOOKING_SETTING_INVALID';
    end if;
    update public.businesses set booking_cancel_by = p_value where id = p_biz_id and booking_cancel_by <> p_value;
    return p_value;
end;
$$;
revoke all on function public.set_booking_cancel_by(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.set_booking_cancel_by(uuid, uuid, text) to service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. The requests
-- ---------------------------------------------------------------------------------------------------------------

create table public.booking_cancel_requests (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null,
    booking_id uuid not null references public.bookings(id) on delete cascade,
    requested_by uuid references auth.users(id) on delete set null,
    reason_code text not null check (reason_code in ('master_unavailable', 'client_asked', 'business_closed', 'mistake', 'other')),
    reason_text text check (length(reason_text) <= 200),
    status text not null default 'open' check (status in ('open', 'accepted', 'declined', 'withdrawn', 'closed')),
    decided_by uuid references auth.users(id) on delete set null,
    decided_at timestamptz,
    created_at timestamptz not null default clock_timestamp(),
    constraint booking_cancel_requests_decided_check check ((status = 'open') = (decided_at is null))
);
comment on table public.booking_cancel_requests is
    'A master''s «Не смогу принять» about their own booking and the managers'' answer (docs/BOOKING_CANCELLATION.md). Written only by the request / withdraw / decide commands and booking_cancel_requests_follow. An open request of a started visit is over.';
comment on column public.booking_cancel_requests.reason_text is
    'Typed reason (reason_code other): read by the managers, never logged, erased with the client''s data or the author''s account.';
create unique index booking_cancel_requests_one_open on public.booking_cancel_requests (booking_id) where status = 'open';
create index booking_cancel_requests_open_idx on public.booking_cancel_requests (biz_id) where status = 'open';
create index booking_cancel_requests_booking_idx on public.booking_cancel_requests (booking_id, created_at);
create index booking_cancel_requests_author_idx on public.booking_cancel_requests (requested_by) where requested_by is not null;
create index booking_cancel_requests_decided_by_idx on public.booking_cancel_requests (decided_by) where decided_by is not null;
alter table public.booking_cancel_requests enable row level security;
revoke all on public.booking_cancel_requests from public, anon, authenticated, service_role;
grant select on public.booking_cancel_requests to service_role;

alter table public.booking_events drop constraint booking_events_kind_check;
alter table public.booking_events add constraint booking_events_kind_check
    check (kind in ('confirmed', 'restored', 'attended', 'no_show', 'cancelled', 'moved', 'staff_changed',
                    'cancel_requested', 'cancel_declined', 'cancel_withdrawn'));
alter table public.booking_notification_outbox drop constraint booking_notification_outbox_event_type_check;
alter table public.booking_notification_outbox add constraint booking_notification_outbox_event_type_check
    check (event_type in ('hold','confirm','cancel','reminder_24h','reminder_2h','review_request','review_reminder',
                          'queue_joined','queue_next','queue_called','queue_closed','return_reminder',
                          'cancel_request','cancel_request_declined'));

-- A line of the history that changes nothing in the booking itself.
create function private.booking_request_event(p_booking public.bookings, p_kind text, p_actor uuid, p_code text, p_text text)
returns void
language sql
security definer
set search_path = pg_catalog, public
as $$
    insert into public.booking_events (biz_id, booking_id, kind, actor_id, actor_role, via, reason_code, reason_text, old_status, new_status, notification_revision)
    values (p_booking.biz_id, p_booking.id, p_kind, p_actor, private.booking_actor_role(p_actor, p_booking.biz_id, p_booking.branch_id, null), 'cabinet',
            p_code, p_text, p_booking.status::text, p_booking.status::text, p_booking.notification_revision);
$$;
revoke all on function private.booking_request_event(public.bookings, text, uuid, text, text) from public, anon, authenticated, service_role;

-- Queues one message. A second request at the same booking revision gets a new event (and so a new provider key) instead of
-- being swallowed by the first one's row; a message still being sent for the old one loses its lease.
create function private.booking_request_notify(p_booking public.bookings, p_type text)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_id uuid;
begin
    delete from public.booking_notification_outbox o
     where o.booking_id = p_booking.id and o.event_type = p_type and o.booking_revision = p_booking.notification_revision;
    insert into public.booking_notification_outbox (booking_id, booking_revision, event_type)
    values (p_booking.id, p_booking.notification_revision, p_type) returning id into v_id;
    return v_id;
end;
$$;
revoke all on function private.booking_request_notify(public.bookings, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. The booking changes under an open request
-- ---------------------------------------------------------------------------------------------------------------

create function private.booking_cancel_requests_follow()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    if new.status::text not in ('hold', 'confirmed') or new.start_at is distinct from old.start_at or new.staff_id is distinct from old.staff_id then
        update public.booking_cancel_requests set status = 'closed', decided_at = now() where booking_id = new.id and status = 'open';
    else
        update public.booking_notification_outbox o set booking_revision = new.notification_revision
         where o.booking_id = new.id and o.booking_revision = old.notification_revision
           and o.event_type in ('cancel_request', 'cancel_request_declined') and o.status in ('pending', 'processing');
    end if;
    return new;
end;
$$;
revoke all on function private.booking_cancel_requests_follow() from public, anon, authenticated, service_role;
create trigger booking_cancel_requests_follow after update on public.bookings
    for each row when (old.notification_revision is distinct from new.notification_revision)
    execute function private.booking_cancel_requests_follow();

-- The client's data leaves the booking: so does everything typed about the visit (body of 20261231160000 + the requests).
create or replace function private.booking_events_forget()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    update public.booking_events set reason_text = null where booking_id = new.id and reason_text is not null;
    update public.booking_cancel_requests set reason_text = null where booking_id = new.id and reason_text is not null;
    return new;
end;
$$;

-- The master's account is deleted: what they typed about themselves goes with it.
create function private.booking_cancel_requests_forget()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    update public.booking_events set reason_text = null
     where booking_id = new.booking_id and kind = 'cancel_requested' and reason_text is not null
       and (actor_id is null or actor_id = old.requested_by);
    new.reason_text := null;
    return new;
end;
$$;
revoke all on function private.booking_cancel_requests_forget() from public, anon, authenticated, service_role;
create trigger booking_cancel_requests_forget before update of requested_by on public.booking_cancel_requests
    for each row when (old.requested_by is not null and new.requested_by is null)
    execute function private.booking_cancel_requests_forget();

-- ---------------------------------------------------------------------------------------------------------------
-- 4. The commands
-- ---------------------------------------------------------------------------------------------------------------

create function public.request_booking_cancel(p_booking_id uuid, p_actor_id uuid, p_reason_code text, p_reason_text text default null)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_booking public.bookings;
    v_reason jsonb;
    v_id uuid;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    -- Locks the master's card, then the booking.
    v_booking := public._assert_booking_transition_access(p_booking_id);
    if not private.booking_own_master(p_actor_id, v_booking.biz_id, v_booking.staff_id) then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    if p_reason_code is null then raise exception using errcode = '22023', message = 'BOOKING_REASON_INVALID'; end if;
    v_reason := private.booking_reason_setting(p_booking_id, p_reason_code, p_reason_text)::jsonb;
    if not private.booking_cancel_open(v_booking) then
        raise exception using errcode = 'PT409', message = 'CANCEL_REQUEST_NOT_POSSIBLE';
    end if;
    select r.id into v_id from public.booking_cancel_requests r where r.booking_id = p_booking_id and r.status = 'open';
    if found then return jsonb_build_object('ok', true, 'already', true, 'request_id', v_id, 'event_id', null); end if;
    -- Three answers are enough: the next one is a conversation.
    if (select count(*) from public.booking_cancel_requests r where r.booking_id = p_booking_id and r.status in ('declined', 'withdrawn')) >= 3 then
        raise exception using errcode = 'PT409', message = 'CANCEL_REQUEST_LIMIT';
    end if;
    insert into public.booking_cancel_requests (biz_id, booking_id, requested_by, reason_code, reason_text)
    values (v_booking.biz_id, p_booking_id, p_actor_id, v_reason ->> 'code', v_reason ->> 'text') returning id into v_id;
    perform private.booking_request_event(v_booking, 'cancel_requested', p_actor_id, v_reason ->> 'code', v_reason ->> 'text');
    return jsonb_build_object('ok', true, 'already', false, 'request_id', v_id, 'event_id', private.booking_request_notify(v_booking, 'cancel_request'));
end;
$$;
revoke all on function public.request_booking_cancel(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.request_booking_cancel(uuid, uuid, text, text) to service_role;

create function public.withdraw_booking_cancel_request(p_booking_id uuid, p_actor_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_booking public.bookings;
    v_request public.booking_cancel_requests;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    v_booking := public._assert_booking_transition_access(p_booking_id);
    select r.* into v_request from public.booking_cancel_requests r
     where r.booking_id = p_booking_id and r.requested_by = p_actor_id order by r.created_at desc limit 1;
    if not found then raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN'; end if;
    if v_request.status = 'withdrawn' then return jsonb_build_object('ok', true, 'already', true); end if;
    if v_request.status <> 'open' or not private.booking_cancel_open(v_booking) then
        raise exception using errcode = 'PT409', message = 'CANCEL_REQUEST_CLOSED';
    end if;
    update public.booking_cancel_requests set status = 'withdrawn', decided_by = p_actor_id, decided_at = now() where id = v_request.id;
    update public.booking_notification_outbox set status = 'obsolete', lease_token = null, lease_until = null, completed_at = now(), last_error_code = 'request_closed'
     where booking_id = p_booking_id and event_type = 'cancel_request' and status in ('pending', 'processing');
    perform private.booking_request_event(v_booking, 'cancel_withdrawn', p_actor_id, null, null);
    return jsonb_build_object('ok', true, 'already', false);
end;
$$;
revoke all on function public.withdraw_booking_cancel_request(uuid, uuid) from public, anon, authenticated;
grant execute on function public.withdraw_booking_cancel_request(uuid, uuid) to service_role;

-- p_request_id: the request the manager read. A repeat of a decision answers as the first time; a decision about a request
-- that is over in any other way is refused, so the screen reads the booking again.
create function public.decide_booking_cancel_request(p_booking_id uuid, p_request_id uuid, p_actor_id uuid, p_decision text,
    p_reason_code text default null, p_reason_text text default null)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_booking public.bookings;
    v_request public.booking_cancel_requests;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    if p_decision is null or p_decision not in ('accept', 'decline') then
        raise exception using errcode = '22023', message = 'CANCEL_REQUEST_DECISION_INVALID';
    end if;
    v_booking := public._assert_booking_transition_access(p_booking_id);
    if not private.booking_team_access(p_actor_id, v_booking.biz_id, v_booking.branch_id) then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    if p_decision = 'accept' and p_reason_code is null then raise exception using errcode = '22023', message = 'BOOKING_REASON_INVALID'; end if;
    select r.* into v_request from public.booking_cancel_requests r where r.id = p_request_id and r.booking_id = p_booking_id;
    if not found then raise exception using errcode = 'P0002', message = 'CANCEL_REQUEST_NOT_FOUND'; end if;
    if v_request.status = (case p_decision when 'accept' then 'accepted' else 'declined' end) then
        return jsonb_build_object('ok', true, 'already', true, 'event_id', null);
    end if;
    if v_request.status <> 'open' or not private.booking_cancel_open(v_booking) then
        raise exception using errcode = 'PT409', message = 'CANCEL_REQUEST_CLOSED';
    end if;
    update public.booking_cancel_requests set status = case p_decision when 'accept' then 'accepted' else 'declined' end,
        decided_by = p_actor_id, decided_at = now() where id = v_request.id;
    if p_decision = 'accept' then
        -- Its refusals (a paid visit, a package) take the decision back with them: the request stays open.
        perform public.cancel_booking_by_business(p_booking_id, v_booking.biz_id, p_actor_id, p_reason_code, p_reason_text);
        return jsonb_build_object('ok', true, 'already', false, 'event_id', null);
    end if;
    update public.booking_notification_outbox set status = 'obsolete', lease_token = null, lease_until = null, completed_at = now(), last_error_code = 'request_closed'
     where booking_id = p_booking_id and event_type = 'cancel_request' and status in ('pending', 'processing');
    perform private.booking_request_event(v_booking, 'cancel_declined', p_actor_id, null, null);
    return jsonb_build_object('ok', true, 'already', false, 'event_id', private.booking_request_notify(v_booking, 'cancel_request_declined'));
end;
$$;
revoke all on function public.decide_booking_cancel_request(uuid, uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.decide_booking_cancel_request(uuid, uuid, uuid, text, text, text) to service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 5. A master cancels, while the owner allows it
-- ---------------------------------------------------------------------------------------------------------------

create or replace function public.cancel_booking_by_business(p_booking_id uuid, p_biz_id uuid, p_actor_id uuid,
    p_reason_code text default null, p_reason_text text default null)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_booking public.bookings;
    v_reason text;
    v_team boolean;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    select * into v_booking from public.bookings where id = p_booking_id and biz_id = p_biz_id;
    if not found then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
    v_team := private.booking_team_access(p_actor_id, p_biz_id, v_booking.branch_id);
    -- 20261231200000: the booking's own master, when the owner lets masters cancel.
    if not v_team and not private.booking_master_may_cancel(p_actor_id, p_biz_id, v_booking.staff_id) then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    if not v_team and p_reason_code is null then raise exception using errcode = '22023', message = 'BOOKING_REASON_INVALID'; end if;
    v_reason := private.booking_reason_setting(p_booking_id, p_reason_code, p_reason_text);

    -- Locks staff, then the booking: the answer about a repeat is read under them.
    v_booking := public._assert_booking_transition_access(p_booking_id);
    if v_booking.status = 'cancelled' then return jsonb_build_object('ok', true, 'already_cancelled', true); end if;
    if not v_team and not private.booking_cancel_open(v_booking) then
        raise exception using errcode = 'PT409', message = 'CANCEL_REQUEST_NOT_POSSIBLE';
    end if;
    perform set_config('kezek.booking_actor', p_actor_id::text, true);
    perform set_config('kezek.booking_reason', v_reason, true);
    perform public.cancel_booking(p_booking_id);
    perform set_config('kezek.booking_reason', '', true);
    perform set_config('kezek.booking_actor', '', true);
    return jsonb_build_object('ok', true, 'already_cancelled', false);
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- 6. What the screens and the messages read
-- ---------------------------------------------------------------------------------------------------------------

create or replace function public.booking_history(p_booking_id uuid, p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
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
        'actions', jsonb_build_object('can_cancel', v_may_cancel, 'can_decide', v_team and v_request.id is not null, 'can_withdraw', v_mine,
            'can_request', v_open and v_master and not v_may_cancel and v_request.id is null
                and (select count(*) from public.booking_cancel_requests r where r.booking_id = p_booking_id and r.status in ('declined', 'withdrawn')) < 3),
        'events', coalesce((
            select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'at', e.created_at,
                       'actor_role', e.actor_role, 'actor_name', case when e.actor_role <> 'client' then private.booking_actor_name(e.actor_id, e.biz_id) end,
                       'via', e.via, 'reason_code', e.reason_code, 'reason_text', e.reason_text,
                       'old_start_at', e.old_start_at, 'new_start_at', e.new_start_at,
                       'old_staff_name', (select s.full_name from public.staff s where s.id = e.old_staff_id),
                       'new_staff_name', (select s.full_name from public.staff s where s.id = e.new_staff_id)) order by e.created_at, e.id)
              from (select * from public.booking_events x where x.booking_id = p_booking_id order by x.created_at desc, x.id limit 100) e), '[]'::jsonb));
end;
$$;

-- The open requests of a business the reader may see, the soonest visit first: all for the owner, admins and managers,
-- the branch's for its admin, their own for a master. Nobody else gets a row.
create function public.booking_cancel_requests_open(p_biz_id uuid, p_actor_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select coalesce(jsonb_agg(to_jsonb(x) order by x.start_at, x.id), '[]'::jsonb) from (
        select r.id, r.booking_id, r.created_at as at, b.start_at, b.end_at, b.client_name, s.full_name as staff_name, br.name as branch_name,
               v.name_ru as service_name_ru, v.name_ky as service_name_ky, v.name_en as service_name_en, r.reason_code, r.reason_text,
               private.booking_team_access(p_actor_id, b.biz_id, b.branch_id) as can_decide,
               r.requested_by is not distinct from p_actor_id as mine
          from public.booking_cancel_requests r
          join public.bookings b on b.id = r.booking_id
          left join public.staff s on s.id = b.staff_id
          left join public.branches br on br.id = b.branch_id
          left join public.services v on v.id = b.service_id
         where r.biz_id = p_biz_id and r.status = 'open' and p_actor_id is not null and private.booking_cancel_open(b)
           and (r.requested_by = p_actor_id or private.booking_team_access(p_actor_id, b.biz_id, b.branch_id))
         order by b.start_at, r.id limit 200) x;
$$;
revoke all on function public.booking_cancel_requests_open(uuid, uuid) from public, anon, authenticated;
grant execute on function public.booking_cancel_requests_open(uuid, uuid) to service_role;

-- One queued message: what it says and who gets it, or null when it has nothing to say any more.
create function public.booking_cancel_request_notice(p_event_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select jsonb_build_object('staff_name', private.booking_actor_name(r.requested_by, r.biz_id), 'reason_code', r.reason_code, 'reason_text', r.reason_text,
        'recipients', case when o.event_type = 'cancel_request_declined' then case when r.requested_by is null then '[]'::jsonb else jsonb_build_array(r.requested_by) end
            else coalesce((select jsonb_agg(distinct p.id) from (
                select z.owner_id as id from public.businesses z where z.id = r.biz_id
                union all select u.user_id from public.user_roles u join public.roles k on k.id = u.role_id
                    where u.biz_id = r.biz_id and k.key in ('owner', 'admin', 'manager')
                union all select a.user_id from public.branch_admins a where a.branch_id = b.branch_id) p
                where p.id is not null and p.id is distinct from r.requested_by), '[]'::jsonb) end)
      from public.booking_notification_outbox o
      join public.bookings b on b.id = o.booking_id
      join lateral (select q.* from public.booking_cancel_requests q where q.booking_id = o.booking_id order by q.created_at desc limit 1) r on true
     where o.id = p_event_id and private.booking_cancel_open(b)
       and r.status = case o.event_type when 'cancel_request' then 'open' when 'cancel_request_declined' then 'declined' end;
$$;
revoke all on function public.booking_cancel_request_notice(uuid) from public, anon, authenticated;
grant execute on function public.booking_cancel_request_notice(uuid) to service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 7. The messages go out at once; 8. who closed the shift; 9. retention
-- ---------------------------------------------------------------------------------------------------------------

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
                      and c.event_type in ('queue_joined', 'queue_next', 'queue_called', 'queue_closed',
                                           'cancel_request', 'cancel_request_declined')
                      and c.created_at >= now() - interval '30 days' and c.attempts < 8 and c.available_at <= now()
                      and (c.status = 'pending' or (c.status = 'processing' and c.lease_until <= now()))
                    for update skip locked)
    returning o.* into v_event;
    if not found then return null; end if;
    return to_jsonb(v_event);
end;
$function$;

CREATE OR REPLACE FUNCTION public.close_staff_shift_command(p_shift_id uuid, p_actor_id uuid, p_expected_revision bigint, p_expected_settings jsonb, p_calculation jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET statement_timeout TO '10s'
 SET lock_timeout TO '2s'
AS $function$
declare v_shift public.staff_shifts%rowtype; v_staff record; v_booking record; v_result jsonb; v_total numeric; v_consumables numeric;
    v_discount numeric; v_settings jsonb; v_closed jsonb;
begin
    -- Only the trusted backend may submit a result computed by core-domain.
    if auth.role() is distinct from 'service_role' then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    select s.* into v_staff from public.staff s join public.staff_shifts sh on sh.staff_id=s.id where sh.id=p_shift_id for update of s;
    select * into v_shift from public.staff_shifts where id=p_shift_id for update;
    if not found then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    perform public.assert_finance_access(v_shift.biz_id,v_shift.staff_id,p_actor_id);
    if v_shift.status='closed' then return jsonb_build_object('ok',true,'action','already_closed','shift',to_jsonb(v_shift)); end if;
    if v_shift.status<>'open' then raise exception using errcode='PT409',message='SHIFT_CLOSED'; end if;
    if p_expected_revision is null or v_shift.ledger_revision<>p_expected_revision then
        raise exception using errcode='PT409',message='SHIFT_STALE';
    end if;
    -- The settings the close snapshot reported (read_staff_shift_close_snapshot): terms frozen at open
    -- (or the split a reopened shift was closed with), otherwise the staff card.
    if private.shift_uses_own_terms(v_shift) then
        v_settings:=jsonb_build_object('percent_master',round(v_shift.percent_master,6),'percent_salon',round(v_shift.percent_salon,6),
            'hourly_rate',v_shift.hourly_rate);
    else
        v_settings:=jsonb_build_object('percent_master',v_staff.percent_master,'percent_salon',v_staff.percent_salon,'hourly_rate',v_staff.hourly_rate);
    end if;
    if v_settings is distinct from p_expected_settings then raise exception using errcode='PT409',message='SHIFT_SETTINGS_CHANGED'; end if;
    if jsonb_typeof(p_calculation) is distinct from 'object' then raise exception using errcode='22023',message='SHIFT_CALCULATION_INVALID'; end if;
    if (p_calculation->>'closedAt')::timestamptz < (v_shift.shift_date::timestamp at time zone public.finance_business_timezone(v_shift.biz_id))
        or (p_calculation->>'closedAt')::timestamptz > ((v_shift.shift_date+1)::timestamp at time zone public.finance_business_timezone(v_shift.biz_id))
        or (v_shift.opened_at is not null and (v_shift.opened_at < (v_shift.shift_date::timestamp at time zone public.finance_business_timezone(v_shift.biz_id))
            or v_shift.opened_at > (p_calculation->>'closedAt')::timestamptz)) then
        raise exception using errcode='22023',message='SHIFT_TIME_OUTSIDE_LOCAL_DAY';
    end if;
    if exists(select 1 from public.staff_shift_items where shift_id=p_shift_id) then
        select sum(service_amount),sum(consumables_amount),sum(discount_amount) into v_total,v_consumables,v_discount
            from public.staff_shift_items where shift_id=p_shift_id;
        if v_total is distinct from (p_calculation->>'totalAmount')::numeric or v_consumables is distinct from (p_calculation->>'totalConsumables')::numeric
            -- The master's share is computed from turnover + discount (20261216090000): a calculation that
            -- carries the discount must have seen the saved one.
            or (p_calculation ? 'totalDiscount' and v_discount is distinct from (p_calculation->>'totalDiscount')::numeric) then
            raise exception using errcode='PT409',message='SHIFT_STALE';
        end if;
    end if;
    -- Validate every persisted relationship under the same transaction before finalizing.
    if exists(select 1 from public.staff_shift_items i left join public.bookings b on b.id=i.booking_id
        where i.shift_id=p_shift_id and i.booking_id is not null and (b.id is null or b.biz_id<>v_shift.biz_id
            or b.staff_id<>v_shift.staff_id or (b.start_at at time zone public.finance_business_timezone(v_shift.biz_id))::date<>v_shift.shift_date)) then
        raise exception using errcode='42501',message='SHIFT_BOOKING_SCOPE';
    end if;
    -- The booking history names who closed the shift (20261231200000); the forgotten-shift cron has no actor: «system».
    perform set_config('kezek.booking_actor',coalesce(p_actor_id::text,''),true);
    for v_booking in select b.* from public.bookings b where (b.biz_id=v_shift.biz_id and b.staff_id=v_shift.staff_id
        and (b.start_at at time zone public.finance_business_timezone(v_shift.biz_id))::date=v_shift.shift_date)
        or exists(select 1 from public.staff_shift_items i where i.shift_id=p_shift_id and i.booking_id=b.id)
        order by b.id for update loop
        if p_actor_id is null and v_booking.status in ('paid','confirmed')
            and not exists(select 1 from public.staff_shift_items where shift_id=p_shift_id) then
            raise exception using errcode='PT409',message='SHIFT_NEEDS_REVIEW';
        end if;
        if exists(select 1 from public.staff_shift_items where shift_id=p_shift_id and booking_id=v_booking.id) then
            if v_booking.status='cancelled' then raise exception using errcode='22023',message='SHIFT_BOOKING_CANCELLED'; end if;
            if v_booking.biz_id is distinct from v_shift.biz_id or v_booking.staff_id is distinct from v_shift.staff_id
                or (v_booking.start_at at time zone public.finance_business_timezone(v_shift.biz_id))::date is distinct from v_shift.shift_date then
                raise exception using errcode='42501',message='SHIFT_BOOKING_SCOPE';
            end if;
            if v_booking.status not in ('paid','no_show') then perform public.update_booking_status_with_promotion(v_booking.id,'paid');
            -- M2/S6 (20261227090200): a paid booking whose wrong package visit was reverted is settled again only from
            -- the package chosen on its line (the save previewed it); without a choice it stays at the normal price.
            elsif private.visit_package_retry_due(v_booking.id) then
                perform private.reapply_visit_package(v_booking.id,(select i.package_requested_id from public.staff_shift_items i
                    where i.shift_id=p_shift_id and i.booking_id=v_booking.id limit 1));
            end if;
        elsif v_booking.status='hold' then
            perform public.update_booking_status_no_check(v_booking.id,'no_show');
        end if;
    end loop;
    perform set_config('kezek.booking_actor','',true);
    -- The settlement must give the price the rows show: a benefit the save did not see, or a previewed
    -- benefit that no longer applies (benefit_price, 20261215090000), stops the close.
    if exists(select 1 from public.staff_shift_items i join public.bookings b on b.id=i.booking_id where i.shift_id=p_shift_id
        and ((coalesce(b.subscription_applied,b.promotion_applied)->>'final_amount' is not null
            and i.service_amount is distinct from (coalesce(b.subscription_applied,b.promotion_applied)->>'final_amount')::numeric)
          or (i.benefit_price is not null
            and i.benefit_price is distinct from (coalesce(b.subscription_applied,b.promotion_applied)->>'final_amount')::numeric))) then
        raise exception using errcode='PT409',message='SHIFT_PRICING_CHANGED';
    end if;
    v_result:=public.close_staff_shift_safe(p_shift_id,
        (p_calculation->>'totalAmount')::numeric,(p_calculation->>'totalConsumables')::numeric,
        (p_calculation->>'normalizedPercentMaster')::numeric,(p_calculation->>'normalizedPercentSalon')::numeric,
        (p_calculation->>'finalMasterShare')::numeric,(p_calculation->>'finalSalonShare')::numeric,
        (p_calculation->>'hoursWorked')::numeric,(p_calculation->>'hourlyRate')::numeric,
        (p_calculation->>'guaranteedAmount')::numeric,(p_calculation->>'topupAmount')::numeric,
        (p_calculation->>'closedAt')::timestamptz);
    -- The legacy function catches SQL exceptions. Re-raise so earlier attendance/package writes roll back too.
    if v_result->>'ok' is distinct from 'true' then raise exception using errcode='P0001',message='SHIFT_CLOSE_FAILED'; end if;
    -- The forgotten-shift cron closes without an actor: the owner and the master see «проверьте часы».
    update public.staff_shifts sh set auto_closed=(p_actor_id is null) where sh.id=p_shift_id and sh.auto_closed is distinct from (p_actor_id is null)
        returning to_jsonb(sh.*) into v_closed;
    if v_closed is not null then v_result:=v_result||jsonb_build_object('shift',v_closed); end if;
    return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.anonymize_old_bookings_pii(p_older_than_days integer DEFAULT 2555)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_updated_count integer;
begin
    update public.bookings
    set
        client_name = case when trim(coalesce(client_name, '')) <> '' then 'Anonymized' else client_name end,
        client_phone = null,
        client_email = null
    where start_at < timezone('utc'::text, now()) - (p_older_than_days || ' days')::interval
      and (client_name is not null or client_phone is not null or client_email is not null);
    get diagnostics v_updated_count = row_count;
    -- Typed cancellation reasons of the same age, bookings of accounts without a typed name included (20261231160000).
    update public.booking_events e set reason_text = null
      from public.bookings b
     where b.id = e.booking_id and e.reason_text is not null
       and b.start_at < timezone('utc'::text, now()) - (p_older_than_days || ' days')::interval;
    -- What a master typed in «Не смогу принять» (20261231200000).
    update public.booking_cancel_requests r set reason_text = null
      from public.bookings b
     where b.id = r.booking_id and r.reason_text is not null
       and b.start_at < timezone('utc'::text, now()) - (p_older_than_days || ' days')::interval;
    -- Client card notes (20261228100000): a guest card whose phone is on no guest booking of its business any more.
    perform private.client_card_forget_lapsed_guests();
    return v_updated_count;
end;
$function$;

commit;
