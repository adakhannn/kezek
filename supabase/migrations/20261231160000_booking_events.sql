-- Booking history and the reason of a cancellation (B-009, step A1; docs/BOOKING_CANCELLATION.md).
-- Owner decision of 16 Dec 2026: every cancellation by the business needs a reason, the client sees it, the owner is
-- told who cancelled and why, and the booking keeps its history.
--
-- 1. public.booking_events: one row for every change of a booking's status, start (a queue booking's own time shifts
--    excluded) or master. No rights for anon / authenticated; service_role reads it, only the trigger writes it.
-- 2. private.booking_events_record, AFTER UPDATE OF status, start_at, staff_id ON public.bookings: the one writer, so no
--    path can skip the history. The author is, in this order: the writer in the call stack (GET DIAGNOSTICS PG_CONTEXT,
--    as private.bookings_created_via), the transaction setting kezek.booking_actor of a command that got p_actor,
--    auth.uid(), else 'system'. The reason comes from kezek.booking_reason, which names the booking it is for.
--    Nothing is written while a client's new booking confirms its own hold (create_confirmed_booking).
-- 3. public.cancel_booking_by_business: the cancellation command of the business (service role only). It checks the
--    actor (owner / admin / manager / platform admin of the business, or the branch's admin) and the reason, then runs
--    public.cancel_booking, so locks and money refusals stay in one place. A null reason is an installed app of before
--    this change: accepted and kept as «not stated». A repeat on a cancelled booking changes nothing.
-- 4. public.walk_in_command_recorded: public.walk_in_command with the author and the reason of «Убрать» in the history.
-- 5. public.booking_cancellation / public.booking_history: what the messages and the screens show. Service role only;
--    the history checks its reader (a manager, the branch's admin, the booking's own master).
-- 6. mark_booking_attendance_command (body of 20261226090600 + one line): the history names who marked the visit.
-- 7. Personal data: the typed reason is erased with the client's data (account deletion, guest deletion, retention: any
--    write that takes the client off the booking) and by anonymize_old_bookings_pii (body of 20261228100000 + one
--    statement); the author's id goes with the author's account (FK ON DELETE SET NULL).
--
-- The site of before this change keeps working: cancel_booking and walk_in_command are untouched; a cancellation made
-- through them is recorded with no reason. Closing that path is 20261231170000, after the new site is live.
--
-- Locks: CREATE TRIGGER on bookings and the two foreign keys take SHARE ROW EXCLUSIVE on public.bookings and auth.users
-- (reads go on, writes wait) until commit. The new table is empty, so nothing is scanned: milliseconds. lock_timeout 5 s.
-- No backfill: earlier cancellations have no author or reason anywhere.
--
-- Rollback (the new site must be rolled back first; the history is lost with the table):
--   drop trigger booking_events_forget on public.bookings; drop trigger booking_events_record on public.bookings;
--   drop function public.walk_in_command_recorded(uuid, text, uuid, text, text, text);
--   drop function public.cancel_booking_by_business(uuid, uuid, uuid, text, text);
--   drop function public.booking_history(uuid, uuid); drop function public.booking_cancellation(uuid);
--   drop function private.booking_events_forget(); drop function private.booking_events_record();
--   drop function private.booking_reason_setting(uuid, text, text);
--   drop function private.booking_actor_name(uuid, uuid);
--   drop function private.booking_actor_role(uuid, uuid, uuid, uuid);
--   drop table public.booking_events;
--   and re-run mark_booking_attendance_command from 20261226090600 and anonymize_old_bookings_pii from 20261228100000.
begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. The history
-- ---------------------------------------------------------------------------------------------------------------

create table public.booking_events (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null,
    booking_id uuid not null references public.bookings(id) on delete cascade,
    kind text not null check (kind in ('confirmed', 'restored', 'attended', 'no_show', 'cancelled', 'moved', 'staff_changed')),
    actor_id uuid references auth.users(id) on delete set null,
    actor_role text not null check (actor_role in ('client', 'owner', 'admin', 'manager', 'branch_admin', 'master', 'platform', 'system')),
    via text not null check (via in ('client', 'cabinet', 'whatsapp', 'queue', 'shift', 'job')),
    reason_code text check (reason_code in ('master_unavailable', 'client_asked', 'business_closed', 'mistake', 'other')),
    reason_text text check (length(reason_text) <= 200),
    old_status text not null,
    new_status text not null,
    old_start_at timestamptz,
    new_start_at timestamptz,
    old_staff_id uuid,
    new_staff_id uuid,
    notification_revision bigint not null,
    created_at timestamptz not null default clock_timestamp()
);
comment on table public.booking_events is
    'History of a booking: who changed its status, time or master, how and why. Written by booking_events_record only; read through booking_history / booking_cancellation. 20261231160000.';
comment on column public.booking_events.reason_text is
    'Typed reason (reason_code other): shown to the client, never logged, erased with the client''s data.';

create index booking_events_booking_idx on public.booking_events (booking_id, created_at);
create index booking_events_cancelled_idx on public.booking_events (biz_id, created_at) where kind = 'cancelled';
create index booking_events_actor_idx on public.booking_events (actor_id) where actor_id is not null;

alter table public.booking_events enable row level security;
revoke all on public.booking_events from public, anon, authenticated, service_role;
grant select on public.booking_events to service_role;

-- What the account is to this business. A master is recognised by the staff card, active or not: history, not access.
create function private.booking_actor_role(p_actor uuid, p_biz uuid, p_branch uuid, p_client uuid)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select case
        when p_actor is null then 'system'
        when p_actor = p_client then 'client'
        when exists (select 1 from public.businesses b where b.id = p_biz and b.owner_id = p_actor) then 'owner'
        else coalesce(
            (select r.key from public.user_roles u join public.roles r on r.id = u.role_id
              where u.user_id = p_actor and u.biz_id = p_biz and r.key in ('owner', 'admin', 'manager')
              order by case r.key when 'owner' then 1 when 'admin' then 2 else 3 end limit 1),
            case when exists (select 1 from public.branch_admins a where a.branch_id = p_branch and a.user_id = p_actor) then 'branch_admin'
                 when exists (select 1 from public.staff s where s.biz_id = p_biz and s.user_id = p_actor) then 'master'
                 when public.finance_is_platform_admin(p_actor) then 'platform' end,
            'system')
        end;
$$;
revoke all on function private.booking_actor_role(uuid, uuid, uuid, uuid) from public, anon, authenticated, service_role;

create function private.booking_actor_name(p_actor uuid, p_biz uuid)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select coalesce(
        (select nullif(btrim(s.full_name), '') from public.staff s where s.biz_id = p_biz and s.user_id = p_actor
          order by s.is_active desc, s.id limit 1),
        (select nullif(btrim(p.full_name), '') from public.profiles p where p.id = p_actor));
$$;
revoke all on function private.booking_actor_name(uuid, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. The one writer
-- ---------------------------------------------------------------------------------------------------------------

create function private.booking_events_record()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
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
            case when v_stack ~ '\m(cancel_booking_by_business|mark_booking_attendance_command|(save|close)_staff_shift_command)' then null else new.client_id end);
        v_via := coalesce(v_via, case v_role when 'client' then 'client' when 'system' then 'job' else 'cabinet' end);
    end if;

    if v_kind = 'cancelled' then
        v_reason := nullif(current_setting('kezek.booking_reason', true), '')::jsonb;
        if v_reason ->> 'booking_id' is distinct from new.id::text then v_reason := null; end if;
    end if;

    insert into public.booking_events (biz_id, booking_id, kind, actor_id, actor_role, via, reason_code, reason_text,
        old_status, new_status, old_start_at, new_start_at, old_staff_id, new_staff_id, notification_revision)
    values (new.biz_id, new.id, v_kind, (select u.id from auth.users u where u.id = v_actor), v_role, v_via,
        v_reason ->> 'code', v_reason ->> 'text', old.status::text, new.status::text,
        case when new.start_at is distinct from old.start_at then old.start_at end,
        case when new.start_at is distinct from old.start_at then new.start_at end,
        case when new.staff_id is distinct from old.staff_id then old.staff_id end,
        case when new.staff_id is distinct from old.staff_id then new.staff_id end,
        new.notification_revision);
    return new;
end;
$$;
revoke all on function private.booking_events_record() from public, anon, authenticated, service_role;

create trigger booking_events_record after update of status, start_at, staff_id on public.bookings
    for each row when (old.status is distinct from new.status or old.start_at is distinct from new.start_at
                       or old.staff_id is distinct from new.staff_id)
    execute function private.booking_events_record();

-- The client's data leaves the booking: so does what was typed about the visit.
create function private.booking_events_forget()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    update public.booking_events set reason_text = null where booking_id = new.id and reason_text is not null;
    return new;
end;
$$;
revoke all on function private.booking_events_forget() from public, anon, authenticated, service_role;

create trigger booking_events_forget after update of client_id, client_name, client_phone, client_email on public.bookings
    for each row when ((old.client_id is not null and new.client_id is null)
                       or (old.client_name is distinct from new.client_name and new.client_name in ('Удалённый пользователь', 'Anonymized')))
    execute function private.booking_events_forget();

-- ---------------------------------------------------------------------------------------------------------------
-- 3. The business cancels
-- ---------------------------------------------------------------------------------------------------------------

-- Checks a reason and gives the value of kezek.booking_reason. '' = not stated. Text only with 'other'.
create function private.booking_reason_setting(p_booking uuid, p_code text, p_text text)
returns text
language plpgsql
immutable
set search_path = pg_catalog
as $$
declare
    v_text text := btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g'));
begin
    if p_code is null then return ''; end if;
    if p_code not in ('master_unavailable', 'client_asked', 'business_closed', 'mistake', 'other')
        or (p_code = 'other' and length(v_text) not between 5 and 200) then
        raise exception using errcode = '22023', message = 'BOOKING_REASON_INVALID';
    end if;
    return jsonb_build_object('booking_id', p_booking, 'code', p_code, 'text', case when p_code = 'other' then v_text end)::text;
end;
$$;
revoke all on function private.booking_reason_setting(uuid, text, text) from public, anon, authenticated, service_role;

create function public.cancel_booking_by_business(p_booking_id uuid, p_biz_id uuid, p_actor_id uuid,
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
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    select * into v_booking from public.bookings where id = p_booking_id and biz_id = p_biz_id;
    if not found then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
    if p_actor_id is null or not (public.finance_can_manage_business(p_actor_id, p_biz_id)
        or exists (select 1 from public.branch_admins a where a.branch_id = v_booking.branch_id and a.user_id = p_actor_id)) then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    v_reason := private.booking_reason_setting(p_booking_id, p_reason_code, p_reason_text);

    -- Locks staff, then the booking: the answer about a repeat is read under them.
    v_booking := public._assert_booking_transition_access(p_booking_id);
    if v_booking.status = 'cancelled' then return jsonb_build_object('ok', true, 'already_cancelled', true); end if;
    perform set_config('kezek.booking_actor', p_actor_id::text, true);
    perform set_config('kezek.booking_reason', v_reason, true);
    perform public.cancel_booking(p_booking_id);
    perform set_config('kezek.booking_reason', '', true);
    perform set_config('kezek.booking_actor', '', true);
    return jsonb_build_object('ok', true, 'already_cancelled', false);
end;
$$;
revoke all on function public.cancel_booking_by_business(uuid, uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.cancel_booking_by_business(uuid, uuid, uuid, text, text) to service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. The queue
-- ---------------------------------------------------------------------------------------------------------------

create function public.walk_in_command_recorded(p_entry_id uuid, p_action text, p_actor uuid, p_as text,
    p_reason_code text default null, p_reason_text text default null)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_result jsonb;
begin
    perform set_config('kezek.booking_actor', coalesce(p_actor::text, ''), true);
    perform set_config('kezek.booking_reason', case when p_action = 'remove' and p_as = 'reception' then private.booking_reason_setting(
        (select e.booking_id from public.walk_in_queue_entries e where e.id = p_entry_id), p_reason_code, p_reason_text) else '' end, true);
    v_result := public.walk_in_command(p_entry_id, p_action, p_actor, p_as);
    perform set_config('kezek.booking_reason', '', true);
    perform set_config('kezek.booking_actor', '', true);
    return v_result;
end;
$$;
revoke all on function public.walk_in_command_recorded(uuid, text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.walk_in_command_recorded(uuid, text, uuid, text, text, text) to service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 5. What the messages and the screens read
-- ---------------------------------------------------------------------------------------------------------------

-- The cancellation the booking is in now, or null (not cancelled, or cancelled before this migration). The team's
-- fields (actor_*) are for the team's messages; the server never passes them to a client.
create function public.booking_cancellation(p_booking_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select jsonb_build_object('actor_role', e.actor_role, 'actor_id', e.actor_id,
               'actor_name', private.booking_actor_name(e.actor_id, e.biz_id), 'via', e.via,
               'reason_code', e.reason_code, 'reason_text', e.reason_text, 'at', e.created_at, 'biz_slug', z.slug)
      from public.bookings b
      join public.booking_events e on e.booking_id = b.id and e.kind = 'cancelled'
      join public.businesses z on z.id = b.biz_id
     where b.id = p_booking_id and b.status = 'cancelled'
     order by e.created_at desc limit 1;
$$;
revoke all on function public.booking_cancellation(uuid) from public, anon, authenticated;
grant execute on function public.booking_cancellation(uuid) to service_role;

create function public.booking_history(p_booking_id uuid, p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_booking public.bookings;
begin
    select * into v_booking from public.bookings where id = p_booking_id;
    if not found then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
    if p_actor_id is null or not (public.finance_can_manage_business(p_actor_id, v_booking.biz_id)
        or exists (select 1 from public.branch_admins a where a.branch_id = v_booking.branch_id and a.user_id = p_actor_id)
        or exists (select 1 from public.staff s where s.id = v_booking.staff_id and s.biz_id = v_booking.biz_id
                     and s.user_id = p_actor_id and s.is_active)) then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    return jsonb_build_object('created_at', v_booking.created_at, 'created_via', v_booking.created_via,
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
revoke all on function public.booking_history(uuid, uuid) from public, anon, authenticated;
grant execute on function public.booking_history(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Attendance names its author; 7. retention erases old typed reasons
-- ---------------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.mark_booking_attendance_command(p_booking_id uuid, p_biz_id uuid, p_actor_id uuid, p_attended boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET lock_timeout TO '5s'
AS $function$
declare v_booking public.bookings%rowtype; v_target public.booking_status;
    v_role text:=coalesce(nullif(current_setting('role',true),'none'),session_user);
    v_benefit jsonb; v_package boolean; v_has_ledger boolean; v_has_benefit boolean;
begin
    if v_role not in ('service_role','postgres','supabase_admin') or p_actor_id is null
        or not public.finance_can_manage_business(p_actor_id,p_biz_id) then
        raise exception using errcode='42501',message='BOOKING_FORBIDDEN';
    end if;
    if p_attended is null then raise exception using errcode='22023',message='ATTENDANCE_REQUIRED'; end if;
    -- Shared transition helper takes staff before booking, matching Save/Close.
    v_booking:=public._assert_booking_transition_access(p_booking_id);
    if v_booking.biz_id is distinct from p_biz_id then raise exception using errcode='42501',message='BOOKING_FORBIDDEN'; end if;
    v_target:=case when p_attended then 'paid'::public.booking_status else 'no_show'::public.booking_status end;
    v_has_ledger:=exists(select 1 from public.staff_shift_items where booking_id=p_booking_id);
    v_has_benefit:=v_booking.promotion_applied is not null or v_booking.subscription_applied is not null
        or exists(select 1 from public.client_visit_package_uses where booking_id=p_booking_id)
        or exists(select 1 from public.client_promotion_usage where booking_id=p_booking_id);
    if v_booking.status=v_target and (v_target='paid' or not (v_has_ledger or v_has_benefit)) then
        -- Exact replay is read-only; use the persisted benefit snapshot below.
        null;
    else
        if v_has_ledger or v_has_benefit or v_booking.status not in ('hold','confirmed') then
            raise exception using errcode='PT409',message='BOOKING_FINANCIAL_REVIEW_REQUIRED';
        end if;
        if v_booking.start_at is null or v_booking.start_at>=statement_timestamp() then
            raise exception using errcode='22023',message='BOOKING_NOT_IN_PAST';
        end if;
        -- The booking history names who marked the visit (20261231160000).
        perform set_config('kezek.booking_actor',p_actor_id::text,true);
        if v_target='paid' then
            perform public.update_booking_status_with_promotion(p_booking_id,v_target);
        else
            perform public.update_booking_status_no_check(p_booking_id,v_target);
        end if;
        select * into v_booking from public.bookings where id=p_booking_id;
        if v_booking.status<>v_target then raise exception using errcode='P0001',message='ATTENDANCE_UNCONFIRMED'; end if;
    end if;
    v_package:=v_booking.subscription_applied is not null;
    v_benefit:=coalesce(v_booking.subscription_applied,v_booking.promotion_applied);
    return jsonb_build_object('ok',true,'status',v_booking.status,
        'promotion_applied',v_booking.promotion_applied is not null and not v_package,
        'subscription_applied',v_package,
        'promotion_info',case when v_benefit is null then null else jsonb_build_object(
            'title',coalesce(v_benefit->>'plan_name_ru',v_benefit->>'promotion_title',''),
            'discount_percent',coalesce((v_benefit->>'discount_percent')::numeric,0),
            'discount_amount',coalesce((v_benefit->>'discount_amount')::numeric,0),
            'final_amount',coalesce((v_benefit->>'final_amount')::numeric,0)) end);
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
    -- Client card notes (20261228100000): a guest card whose phone is on no guest booking of its business any more.
    perform private.client_card_forget_lapsed_guests();
    return v_updated_count;
end;
$function$;

commit;
