-- The rest of the booking chat (docs/assistant/ASSISTANT.md, «Доработки чат-записи», items 3, 6 and 7).
--
-- 1. A guest of the Telegram chat cancels and moves the booking they made there: cancel_booking_by_chat_guest and
--    move_booking_by_chat_guest. The proof is the confirmed draft of the same sender (whatsapp_assistant_drafts.phone_hash,
--    kept for 30 days) and a booking without an account. The rules are those of the client's own commands;
--    booking_events_record writes both as the client's.
-- 2. «Позвать сотрудника» from Telegram: client_chat_threads.telegram_sent_id (null = the conversation is on the site or in the
--    app) is the last answer of the team that reached the client's Telegram. The team answers in «Сообщения» as before, the
--    notice worker carries the answers over, at once; a conversation the team ended is told too.
-- 3. WhatsApp without a business code: the route «ask», a message that asks for a booking from a number the chat does not
--    know. Never after STOP; everything else from such a number stays with the inbox, as before.
--
-- ORDER: this file first, then the site: the new site sends the route «ask», which the old database does not take.
-- The old site works with the new database. Locks: ACCESS EXCLUSIVE on client_chat_threads (a nullable column) and on
-- whatsapp_assistant_inbox (a check, validated on a table kept for 30 days). lock_timeout 5 s: if busy, run the file again.
--
-- Rollback: run the previous bodies of private.booking_events_record (20261231220000), private.client_chat_notify,
--   public.client_chat_claim_notices, public.client_chat_staff_close (20261231390000) and public.whatsapp_assistant_receive
--   (20261231130000), then
--   drop function public.cancel_booking_by_chat_guest(uuid, text), public.move_booking_by_chat_guest(uuid, uuid, timestamptz, text),
--     private.chat_guest_booking(uuid, text), public.client_chat_telegram_start(uuid, uuid, text, jsonb),
--     public.client_chat_telegram_open(uuid, uuid), public.client_chat_telegram_unsent(uuid), public.client_chat_telegram_sent(uuid, bigint);
--   alter table public.client_chat_threads drop column telegram_sent_id.
begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------- 1. a guest's own booking

-- The booking this sender confirmed in the chat and no account owns; anything else answers as one that does not exist.
create function private.chat_guest_booking(p_booking_id uuid, p_phone_hash text)
returns void
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    if p_booking_id is null or p_phone_hash is null or p_phone_hash !~ '^[0-9a-f]{64}$' or not exists (
        select 1 from public.bookings b join public.whatsapp_assistant_drafts d on d.booking_id = b.id and d.biz_id = b.biz_id
         where b.id = p_booking_id and b.client_id is null and d.phone_hash = p_phone_hash and d.status = 'confirmed') then
        raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND';
    end if;
end;
$$;

create function public.cancel_booking_by_chat_guest(p_booking_id uuid, p_phone_hash text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_booking public.bookings;
begin
    perform private.chat_guest_booking(p_booking_id, p_phone_hash);
    -- Locks staff, then the booking: the repeat and the start are read under them.
    v_booking := public._assert_booking_transition_access(p_booking_id);
    if v_booking.client_id is not null then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
    if v_booking.status = 'cancelled' then return jsonb_build_object('ok', true, 'already_cancelled', true); end if;
    if v_booking.start_at <= now() then
        raise exception using errcode = 'P0001', message = 'BOOKING_ALREADY_STARTED';
    end if;
    perform public.cancel_booking(p_booking_id);
    return jsonb_build_object('ok', true, 'already_cancelled', false);
end;
$$;

-- reschedule_booking_request for a guest: the same checks in the same order.
create function public.move_booking_by_chat_guest(p_request_id uuid, p_booking_id uuid, p_new_start timestamptz, p_phone_hash text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_caller_hash text;
    v_payload_hash text;
    v_receipt public.booking_creation_requests;
    v_booking public.bookings;
    v_end timestamptz;
    v_service_id uuid;
    v_response jsonb;
begin
    perform private.chat_guest_booking(p_booking_id, p_phone_hash);
    if p_request_id is null or p_new_start is null or not isfinite(p_new_start) then
        raise exception using errcode = '22023', message = 'INVALID_RESCHEDULE_REQUEST';
    end if;
    v_caller_hash := encode(sha256(convert_to('chat_guest:' || p_phone_hash, 'UTF8')), 'hex');
    v_payload_hash := encode(sha256(convert_to(jsonb_build_object('kind', 'reschedule', 'booking_id', p_booking_id,
        'start_at', extract(epoch from p_new_start))::text, 'UTF8')), 'hex');
    insert into public.booking_creation_requests (request_id, caller_hash, payload_hash)
    values (p_request_id, v_caller_hash, v_payload_hash) on conflict (request_id) do nothing;
    select * into strict v_receipt from public.booking_creation_requests where request_id = p_request_id for update;
    if v_receipt.caller_hash <> v_caller_hash or v_receipt.payload_hash <> v_payload_hash then
        raise exception using errcode = 'P0001', message = 'BOOKING_REQUEST_CONFLICT';
    end if;
    if v_receipt.response is not null then return v_receipt.response; end if;

    v_booking := public._assert_booking_transition_access(p_booking_id);
    if v_booking.client_id is not null then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
    if v_booking.source = 'walk_in' then
        raise exception using errcode = 'P0001', message = 'WALK_IN_RESCHEDULE_NOT_ALLOWED';
    end if;
    if v_booking.status = 'paid' or v_booking.promotion_applied is not null or v_booking.subscription_applied is not null
       or exists (select 1 from public.staff_shift_items i where i.booking_id = p_booking_id) then
        raise exception using errcode = 'P0001', message = 'BOOKING_FINANCIAL_REVERSAL_REQUIRED';
    end if;
    if v_booking.status <> 'confirmed' then
        raise exception using errcode = 'P0001', message = 'BOOKING_STATUS_NOT_RESCHEDULABLE';
    end if;
    if v_booking.start_at <= now() then
        raise exception using errcode = 'P0001', message = 'BOOKING_ALREADY_STARTED';
    end if;
    if not exists (select 1 from public.businesses where id = v_booking.biz_id and coalesce(is_approved, false)) then
        raise exception using errcode = '22023', message = 'BUSINESS_NOT_BOOKABLE';
    end if;
    if not exists (select 1 from public.branches where id = v_booking.branch_id and biz_id = v_booking.biz_id and is_active) then
        raise exception using errcode = '22023', message = 'branch not found or inactive';
    end if;
    if not exists (select 1 from public.staff where id = v_booking.staff_id and biz_id = v_booking.biz_id and is_active) then
        raise exception using errcode = '22023', message = 'staff not found or inactive';
    end if;
    for v_service_id in
        select bs.service_id from public.booking_services bs where bs.booking_id = p_booking_id
        union
        select v_booking.service_id where not exists (select 1 from public.booking_services bs where bs.booking_id = p_booking_id)
    loop
        if not exists (select 1 from public.services s where s.id = v_service_id and s.biz_id = v_booking.biz_id
                        and s.branch_id = v_booking.branch_id and s.active) then
            raise exception using errcode = '22023', message = 'service not found or inactive';
        end if;
        if not public._staff_performs_service(v_booking.staff_id, v_service_id, v_booking.branch_id) then
            raise exception using errcode = '22023', message = 'STAFF_DOES_NOT_PERFORM_SERVICE';
        end if;
    end loop;
    if p_new_start <= now() then raise exception using errcode = '22023', message = 'SLOT_IN_PAST'; end if;
    perform public.assert_booking_within_horizon(v_booking.biz_id, p_new_start);
    if p_new_start = v_booking.start_at then
        raise exception using errcode = '22023', message = 'RESCHEDULE_SAME_TIME';
    end if;
    v_end := p_new_start + (v_booking.end_at - v_booking.start_at);
    if not public.schedule_contains_booking(v_booking.staff_id, v_booking.branch_id, p_new_start, v_end) then
        raise exception using errcode = '22023', message = 'SCHEDULE_OUTSIDE_WORKING_HOURS';
    end if;
    if exists (select 1 from public.bookings b where b.staff_id = v_booking.staff_id and b.id <> p_booking_id
        and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()))
        and tstzrange(b.start_at, b.end_at, '[)') && tstzrange(p_new_start, v_end, '[)')) then
        raise exception 'time slot is already booked';
    end if;

    update public.bookings set start_at = p_new_start, end_at = v_end where id = p_booking_id;
    perform public.enqueue_booking_notification(p_booking_id, 'confirm');
    v_response := jsonb_build_object('booking_id', p_booking_id, 'rescheduled', true, 'start_at', p_new_start, 'end_at', v_end);
    update public.booking_creation_requests set booking_id = p_booking_id, response = v_response where request_id = p_request_id;
    return v_response;
end;
$$;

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
    elsif v_stack ~ '\m(reschedule_booking_request|(cancel|move)_booking_by_chat_guest)\(' then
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

revoke all on function private.chat_guest_booking(uuid, text) from public, anon, authenticated;
revoke all on function public.cancel_booking_by_chat_guest(uuid, text) from public, anon, authenticated;
grant execute on function public.cancel_booking_by_chat_guest(uuid, text) to service_role;
comment on function public.cancel_booking_by_chat_guest(uuid, text) is 'Booking chat in Telegram. Service role. 20261231440000.';
revoke all on function public.move_booking_by_chat_guest(uuid, uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.move_booking_by_chat_guest(uuid, uuid, timestamptz, text) to service_role;
comment on function public.move_booking_by_chat_guest(uuid, uuid, timestamptz, text) is 'Booking chat in Telegram. Service role. 20261231440000.';

-- ---------------------------------------------------------------- 2. the team answers into Telegram

alter table public.client_chat_threads add column telegram_sent_id bigint;
comment on column public.client_chat_threads.telegram_sent_id is
    'The client talks from Telegram: the last client_chat_messages.id of the team that was sent there (0 = none). Null = the site or the app. 20261231440000.';

CREATE OR REPLACE FUNCTION private.client_chat_notify(p_thread uuid, p_audience text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
    if p_audience = 'staff' and exists (
        select 1 from public.client_chat_notices n join public.client_chat_threads t on t.id = n.thread_id
         where n.thread_id = p_thread and n.audience = 'staff' and n.status in ('processing', 'sent')
           and n.created_at > now() - interval '10 minutes' and n.created_at > coalesce(t.last_staff_at, '-infinity')) then
        return;
    end if;
    insert into public.client_chat_notices (thread_id, audience, due_at)
    values (p_thread, p_audience, case when p_audience = 'client' and not exists (
        select 1 from public.client_chat_threads t where t.id = p_thread and t.telegram_sent_id is not null) then now() + interval '1 minute' else now() end)
    on conflict (thread_id, audience) where status = 'pending' do nothing;
end;
$function$;

CREATE OR REPLACE FUNCTION public.client_chat_claim_notices(p_limit integer DEFAULT 20, p_lease_seconds integer DEFAULT 90)
 RETURNS TABLE(id uuid, lease_token uuid, audience text, thread_id uuid, biz_id uuid, client_id uuid, sent_user_ids uuid[])
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
#variable_conflict use_column
begin
    perform private.client_assistant_service_guard();
    if p_limit is null or p_limit not between 1 and 100 or p_lease_seconds is null or p_lease_seconds not between 10 and 600 then
        raise exception using errcode = '22023', message = 'CLIENT_CHAT_ARGUMENT_INVALID';
    end if;
    update public.client_chat_notices n
       set status = 'skipped', finished_at = now(), lease_token = null, lease_expires_at = null
      from public.client_chat_threads t
     where t.id = n.thread_id
       and ((n.status = 'pending' and n.due_at <= now()) or (n.status = 'processing' and n.lease_expires_at < now()))
       and case n.audience when 'client' then t.client_seen_at >= t.last_staff_at
                    and not (t.telegram_sent_id is not null and t.status = 'closed' and t.closed_by = 'staff')
                else t.status = 'closed' or t.last_staff_at >= t.last_client_at end;
    return query
    with due as (
        select c.id from public.client_chat_notices c
         where (c.status = 'pending' and c.due_at <= now()) or (c.status = 'processing' and c.lease_expires_at < now())
         order by c.due_at, c.id limit p_limit for update skip locked),
    claimed as (
        update public.client_chat_notices n
           set status = 'processing', lease_token = gen_random_uuid(),
               lease_expires_at = now() + make_interval(secs => p_lease_seconds), attempts = n.attempts + 1
         where n.id in (select due.id from due)
        returning n.*)
    select c.id, c.lease_token, c.audience, c.thread_id, t.biz_id, t.client_id, c.sent_user_ids
      from claimed c join public.client_chat_threads t on t.id = c.thread_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.client_chat_staff_close(p_actor uuid, p_thread uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
    perform private.client_assistant_service_guard();
    if not exists (select 1 from public.client_chat_threads t
                    where t.id = p_thread and private.client_chat_can_answer(p_actor, t.biz_id)) then
        raise exception using errcode = 'P0002', message = 'CLIENT_CHAT_NOT_FOUND';
    end if;
    update public.client_chat_threads set status = 'closed', closed_at = now(), closed_by = 'staff'
     where id = p_thread and status = 'open';
    -- A conversation held in Telegram has no page that shows the end: the client is told.
    if found and exists (select 1 from public.client_chat_threads t where t.id = p_thread and t.telegram_sent_id is not null) then
        perform private.client_chat_notify(p_thread, 'client');
    end if;
    update public.client_chat_notices set status = 'skipped', finished_at = now()
     where thread_id = p_thread and audience = 'staff' and status = 'pending';
    return private.client_chat_json(p_thread, true);
end;
$function$;

-- client_chat_start from Telegram. An open conversation of the site goes on in Telegram from here.
create function public.client_chat_telegram_start(p_biz uuid, p_client uuid, p_text text, p_history jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_thread jsonb;
begin
    v_thread := public.client_chat_start(p_biz, p_client, p_text, p_history);
    update public.client_chat_threads t
       set telegram_sent_id = coalesce((select max(m.id) from public.client_chat_messages m where m.thread_id = t.id and m.author = 'staff'), 0)
     where t.id = (v_thread ->> 'id')::uuid and t.telegram_sent_id is null;
    return jsonb_build_object('id', v_thread ->> 'id');
end;
$$;

create function public.client_chat_telegram_open(p_biz uuid, p_client uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    perform private.client_assistant_service_guard();
    return exists (select 1 from public.client_chat_threads t
                    where t.biz_id = p_biz and t.client_id = p_client and t.status = 'open' and t.telegram_sent_id is not null);
end;
$$;

-- Null = not a Telegram conversation. Otherwise the answers not sent yet, oldest first, and whether the team has ended it.
create function public.client_chat_telegram_unsent(p_thread uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    perform private.client_assistant_service_guard();
    return (select jsonb_build_object('ended', t.status = 'closed' and t.closed_by = 'staff', 'messages', coalesce((
                select jsonb_agg(jsonb_build_object('id', m.id, 'text', m.body) order by m.id) from public.client_chat_messages m
                 where m.thread_id = t.id and m.author = 'staff' and m.id > t.telegram_sent_id), '[]'::jsonb))
              from public.client_chat_threads t where t.id = p_thread and t.telegram_sent_id is not null);
end;
$$;

create function public.client_chat_telegram_sent(p_thread uuid, p_message bigint)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
begin
    perform private.client_assistant_service_guard();
    if p_message is null or p_message < 1 then
        raise exception using errcode = '22023', message = 'CLIENT_CHAT_ARGUMENT_INVALID';
    end if;
    update public.client_chat_threads t
       set telegram_sent_id = greatest(t.telegram_sent_id, p_message),
           client_seen_at = case when exists (select 1 from public.client_chat_messages m
                                               where m.thread_id = t.id and m.author = 'staff' and m.id > p_message)
                                 then t.client_seen_at else clock_timestamp() end
     where t.id = p_thread and t.telegram_sent_id is not null;
end;
$$;

revoke all on function public.client_chat_telegram_start(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.client_chat_telegram_start(uuid, uuid, text, jsonb) to service_role;
comment on function public.client_chat_telegram_start(uuid, uuid, text, jsonb) is 'Booking chat in Telegram. Service role. 20261231440000.';
revoke all on function public.client_chat_telegram_open(uuid, uuid) from public, anon, authenticated;
grant execute on function public.client_chat_telegram_open(uuid, uuid) to service_role;
comment on function public.client_chat_telegram_open(uuid, uuid) is 'Booking chat in Telegram. Service role. 20261231440000.';
revoke all on function public.client_chat_telegram_unsent(uuid) from public, anon, authenticated;
grant execute on function public.client_chat_telegram_unsent(uuid) to service_role;
comment on function public.client_chat_telegram_unsent(uuid) is 'Booking chat in Telegram. Service role. 20261231440000.';
revoke all on function public.client_chat_telegram_sent(uuid, bigint) from public, anon, authenticated;
grant execute on function public.client_chat_telegram_sent(uuid, bigint) to service_role;
comment on function public.client_chat_telegram_sent(uuid, bigint) is 'Booking chat in Telegram. Service role. 20261231440000.';

-- ---------------------------------------------------------------- 3. WhatsApp without a code

alter table public.whatsapp_assistant_inbox drop constraint whatsapp_assistant_inbox_route_check;
alter table public.whatsapp_assistant_inbox add constraint whatsapp_assistant_inbox_route_check check (
    route in ('code', 'conversation', 'start', 'button', 'reply')
    or (channel = 'whatsapp' and route = 'ask')
    or (channel = 'telegram' and route in ('command', 'contact', 'media')));

CREATE OR REPLACE FUNCTION public.whatsapp_assistant_receive(p_messages jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET statement_timeout TO '4s'
AS $function$
declare
    v_global boolean;
    v_message jsonb;
    v_taken jsonb := '[]'::jsonb;
    v_stamp timestamptz;
    v_route text;
    v_live boolean;
    v_take boolean;
    v_recent integer;
begin
    perform private.whatsapp_assistant_service_guard();
    if p_messages is null or jsonb_typeof(p_messages) <> 'array' or octet_length(p_messages::text) > 524288 then
        return v_taken;
    end if;
    v_global := private.whatsapp_assistant_global();
    for v_message in select value from jsonb_array_elements(p_messages) limit 100 loop
        if jsonb_typeof(v_message) <> 'object' or coalesce(char_length(v_message ->> 'message_id'), 0) not between 1 and 512 then
            continue;
        end if;
        if exists (select 1 from public.whatsapp_assistant_inbox i where i.message_id = v_message ->> 'message_id') then
            v_taken := v_taken || to_jsonb(v_message ->> 'message_id');
            continue;
        end if;
        if not v_global then
            continue;
        end if;
        v_route := coalesce(v_message ->> 'route', '');
        if v_route not in ('code', 'conversation', 'ask', 'start', 'button', 'reply')
           or coalesce(v_message ->> 'phone_hash', '') !~ '^[0-9a-f]{64}$'
           or coalesce(v_message ->> 'sender', '') !~ '^\+[0-9]{7,15}$'
           or coalesce(v_message ->> 'kind', '') <> (case when v_route = 'button' then 'button' else 'text' end)
           or (v_route = 'button' and coalesce(v_message ->> 'button_id', '') !~ '^wa1:[a-z]:[0-9a-z-]{1,40}$')
           or (v_route <> 'button' and (v_message ->> 'button_id' is not null or char_length(coalesce(v_message ->> 'text', '')) not between 1 and 4096))
           or (v_route = 'code' and coalesce(v_message ->> 'code', '') !~ '^[a-z2-9]{6}$')
           or char_length(coalesce(v_message ->> 'profile_name', '')) > 120
           or coalesce(v_message ->> 'provider_timestamp', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+(Z|[+-][0-9:]+)$' then
            continue;
        end if;
        begin
            v_stamp := (v_message ->> 'provider_timestamp')::timestamptz;
        exception when others then
            continue;
        end;
        if v_stamp > now() + interval '5 minutes' then
            continue;
        end if;
        select exists (select 1 from public.whatsapp_assistant_contacts c
                        where c.phone_hash = v_message ->> 'phone_hash' and c.biz_id is not null and c.opted_out_at is null
                          and c.last_inbound_at > now() - interval '24 hours')
            or exists (select 1 from public.whatsapp_assistant_inbox i
                        where i.phone_hash = v_message ->> 'phone_hash' and i.route = 'code'
                          and i.status in ('pending', 'processing') and i.created_at > now() - interval '5 minutes')
          into v_live;
        v_take := case v_route
            when 'conversation' then v_live
            when 'reply' then v_live
            -- A wish to book from a number nobody sent here: answered with the list of businesses, never after STOP.
            when 'ask' then v_live or not exists (select 1 from public.whatsapp_assistant_contacts c
                                                   where c.phone_hash = v_message ->> 'phone_hash' and c.opted_out_at is not null)
            when 'code' then v_live or exists (select 1 from public.businesses b
                                                where b.whatsapp_code = v_message ->> 'code' and b.whatsapp_assistant_enabled
                                                  and coalesce(b.is_approved, false))
            when 'start' then v_live or exists (select 1 from public.whatsapp_assistant_contacts c
                                                 where c.phone_hash = v_message ->> 'phone_hash' and c.opted_out_at is not null)
            when 'button' then exists (select 1 from public.whatsapp_assistant_contacts c
                                        where c.phone_hash = v_message ->> 'phone_hash' and c.opted_out_at is null)
            else false end;
        if not v_take then
            continue;
        end if;
        -- A flood from one number: taken (so the old inbox does not answer either) but not handled.
        select count(*)::integer into v_recent from public.whatsapp_assistant_inbox i
         where i.phone_hash = v_message ->> 'phone_hash' and i.created_at > now() - interval '1 minute';
        insert into public.whatsapp_assistant_inbox (message_id, phone_hash, sender, kind, message_text, button_id, profile_name,
                                                     route, provider_timestamp, status, completed_at, outcome)
        values (v_message ->> 'message_id', v_message ->> 'phone_hash',
                case when v_recent < 10 and v_stamp >= now() - interval '24 hours' then v_message ->> 'sender' end,
                v_message ->> 'kind',
                case when v_recent < 10 and v_stamp >= now() - interval '24 hours' then nullif(v_message ->> 'text', '') end,
                v_message ->> 'button_id',
                case when v_recent < 10 and v_stamp >= now() - interval '24 hours' then nullif(v_message ->> 'profile_name', '') end,
                v_route,
                v_stamp,
                case when v_recent >= 10 then 'ignored' when v_stamp < now() - interval '24 hours' then 'expired' else 'pending' end,
                case when v_recent >= 10 or v_stamp < now() - interval '24 hours' then now() end,
                case when v_recent >= 10 then 'flood' when v_stamp < now() - interval '24 hours' then 'window_closed' end)
        on conflict (message_id) do nothing;
        v_taken := v_taken || to_jsonb(v_message ->> 'message_id');
    end loop;
    return v_taken;
end;
$function$;

commit;
