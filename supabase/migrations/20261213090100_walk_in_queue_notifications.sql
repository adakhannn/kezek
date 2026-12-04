-- Walk-in queue messages (docs/WALK_IN_QUEUE.md §7), after 20261213090000.
--
-- The queue speaks through the booking outbox (booking_notification_outbox, same unique key
-- (booking_id, booking_revision, event_type)): queue_joined (a client queued themself: the master and the
-- managers get a push), queue_next («Вы следующий», once per ticket), queue_called («Мастер готов,
-- подходите») and queue_closed (skipped, removed, expired, cancelled from the calendar). The queue commands
-- queue them; the web worker sends them through one channel (push, else Telegram).
--
-- A walk-in booking moves with its queue (pull-forward, «Позвать»), so the ordinary messages would say
-- «Запись перенесена» on every move: booking_notification_enqueue_trigger queues no confirm/cancel for
-- source 'walk_in', and enqueue_booking_reminders skips it. The worker does not judge a queue event by the
-- booking revision or by «the visit has started» (the call comes when the time has come): it asks
-- walk_in_queue_skip_reason() whether the ticket is still in the state the message speaks about.
-- claim_booking_notification() claims one queue event by id with the worker lease, so the API sends
-- «Мастер готов» right after the call commits instead of waiting for the cron run (2 min); what it does not
-- send, the cron picks up. A client cannot move a walk-in booking: reschedule_booking_request answers
-- WALK_IN_RESCHEDULE_NOT_ALLOWED (leave the queue and book a time instead).
--
-- Rollback: delete from public.booking_notification_outbox where event_type like 'queue\_%' (deliveries
-- cascade); restore the event_type check of 20261212090100; re-run the definitions of
-- booking_notification_enqueue_trigger and enqueue_booking_reminders from 20261212090100's chain
-- (supabase/generated/function-definitions.sql before this file) and reschedule_booking_request of
-- 20261201090000; drop function public.walk_in_queue_skip_reason(uuid), public.claim_booking_notification(uuid, integer).
-- Re-running this file changes nothing.
begin;

set local lock_timeout = '5s';

alter table public.booking_notification_outbox drop constraint if exists booking_notification_outbox_event_type_check;
alter table public.booking_notification_outbox add constraint booking_notification_outbox_event_type_check
    check (event_type in ('hold','confirm','cancel','reminder_24h','reminder_2h','review_request','review_reminder',
                          'queue_joined','queue_next','queue_called','queue_closed'));

create or replace function public.booking_notification_enqueue_trigger()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare v_type text;
begin
    if tg_op='UPDATE' and new.notification_revision=old.notification_revision then return new; end if;
    v_type:=case new.status::text when 'hold' then 'hold' when 'pending_hold' then 'hold' when 'confirmed' then 'confirm' when 'cancelled' then 'cancel' end;
    -- A walk-in booking moves with its queue: its messages are the queue events (20261213090000).
    if new.source = 'walk_in' then
        -- A move (pull-forward, «Позвать») must not make a queue message obsolete: the pending ones
        -- follow the booking to its new revision; walk_in_queue_skip_reason() still judges them.
        if tg_op = 'UPDATE' then
            update public.booking_notification_outbox o set booking_revision = new.notification_revision
             where o.booking_id = new.id and o.booking_revision = old.notification_revision
               and o.event_type in ('queue_joined', 'queue_next', 'queue_called', 'queue_closed')
               and o.status in ('pending', 'processing')
               and not exists (select 1 from public.booking_notification_outbox x
                                where x.booking_id = new.id and x.booking_revision = new.notification_revision
                                  and x.event_type = o.event_type);
        end if;
        if v_type in ('confirm', 'cancel') then return new; end if;
    end if;
    if v_type is not null then perform public.enqueue_booking_notification(new.id,v_type); end if;
    return new;
end;
$function$;

create or replace function public.enqueue_booking_reminders(p_limit integer default 200)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare v_count integer;
begin
    if p_limit is null or p_limit not between 1 and 1000 then
        raise exception 'INVALID_REMINDER_LIMIT' using errcode='22023';
    end if;
    with windows(event_type, lead_time, min_lead) as (values
        ('reminder_24h', interval '24 hours', interval '2 hours'),
        ('reminder_2h', interval '2 hours', interval '15 minutes')
    ), due as (
        select b.id, b.notification_revision, w.event_type
        from windows w
        join public.bookings b on b.status = 'confirmed'
            and b.start_at > now() + w.min_lead and b.start_at <= now() + w.lead_time
        where b.created_at <= b.start_at - w.lead_time
          and b.source is distinct from 'walk_in'
          and not exists (select 1 from public.booking_notification_outbox o
              where o.booking_id = b.id and o.booking_revision = b.notification_revision
                and (o.event_type = w.event_type
                     or (o.event_type = 'confirm' and o.created_at > b.start_at - w.lead_time)))
        order by b.start_at
        limit p_limit
    )
    insert into public.booking_notification_outbox(booking_id, booking_revision, event_type)
        select id, notification_revision, event_type from due
        on conflict (booking_id, booking_revision, event_type) do nothing;
    get diagnostics v_count = row_count;
    return v_count;
end;
$function$;

create or replace function public.reschedule_booking_request(p_request_id uuid, p_booking_id uuid, p_new_start timestamp with time zone, p_actor_id uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
 set lock_timeout to '5s'
as $function$
declare
  v_caller_hash text;
  v_payload_hash text;
  v_receipt public.booking_creation_requests%rowtype;
  v_booking public.bookings;
  v_locked public.bookings;
  v_duration interval;
  v_end timestamptz;
  v_service_id uuid;
  v_response jsonb;
begin
  if p_actor_id is null then
    raise exception using errcode = '42501', message = 'BOOKING_AUTH_REQUIRED';
  end if;
  if p_request_id is null or p_booking_id is null or p_new_start is null or not isfinite(p_new_start) then
    raise exception using errcode = '22023', message = 'INVALID_RESCHEDULE_REQUEST';
  end if;

  v_caller_hash := encode(sha256(convert_to('reschedule:' || p_actor_id::text, 'UTF8')), 'hex');
  v_payload_hash := encode(sha256(convert_to(jsonb_build_object('kind', 'reschedule',
    'booking_id', p_booking_id, 'start_at', extract(epoch from p_new_start))::text, 'UTF8')), 'hex');
  insert into public.booking_creation_requests(request_id, caller_hash, payload_hash)
  values(p_request_id, v_caller_hash, v_payload_hash)
  on conflict(request_id) do nothing;
  select * into strict v_receipt from public.booking_creation_requests
    where request_id = p_request_id for update;
  if v_receipt.caller_hash <> v_caller_hash or v_receipt.payload_hash <> v_payload_hash then
    raise exception using errcode = 'P0001', message = 'BOOKING_REQUEST_CONFLICT';
  end if;
  -- A replay answers what the first call did, even after the booking changed again.
  if v_receipt.response is not null then return v_receipt.response; end if;

  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
  if v_booking.client_id is distinct from p_actor_id then
    raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
  end if;
  -- Staff before booking: the lock order of every booking and finance command.
  perform id from public.staff where id = v_booking.staff_id for update;
  select * into v_locked from public.bookings where id = p_booking_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
  if row(v_locked.client_id, v_locked.biz_id, v_locked.branch_id, v_locked.staff_id)
    is distinct from row(v_booking.client_id, v_booking.biz_id, v_booking.branch_id, v_booking.staff_id) then
    raise exception using errcode = '40001', message = 'BOOKING_CHANGED';
  end if;
  -- A place in the walk-in queue is left, not moved: leave the queue and book a time instead.
  if v_locked.source = 'walk_in' then
    raise exception using errcode = 'P0001', message = 'WALK_IN_RESCHEDULE_NOT_ALLOWED';
  end if;

  if v_locked.status = 'paid' or v_locked.promotion_applied is not null
    or v_locked.subscription_applied is not null
    or exists(select 1 from public.staff_shift_items i where i.booking_id = p_booking_id) then
    raise exception using errcode = 'P0001', message = 'BOOKING_FINANCIAL_REVERSAL_REQUIRED';
  end if;
  if v_locked.status <> 'confirmed' then
    raise exception using errcode = 'P0001', message = 'BOOKING_STATUS_NOT_RESCHEDULABLE';
  end if;
  if v_locked.start_at <= now() then
    raise exception using errcode = 'P0001', message = 'BOOKING_ALREADY_STARTED';
  end if;

  if not exists(select 1 from public.businesses where id = v_locked.biz_id and coalesce(is_approved, false)) then
    raise exception using errcode = '22023', message = 'BUSINESS_NOT_BOOKABLE';
  end if;
  if not exists(select 1 from public.branches where id = v_locked.branch_id and biz_id = v_locked.biz_id and is_active) then
    raise exception using errcode = '22023', message = 'branch not found or inactive';
  end if;
  if not exists(select 1 from public.staff where id = v_locked.staff_id and biz_id = v_locked.biz_id and is_active) then
    raise exception using errcode = '22023', message = 'staff not found or inactive';
  end if;
  -- The services of the visit: booking_services for a complex visit, else the booking's service.
  for v_service_id in
    select bs.service_id from public.booking_services bs where bs.booking_id = p_booking_id
    union
    select v_locked.service_id where not exists(select 1 from public.booking_services bs where bs.booking_id = p_booking_id)
  loop
    if not exists(select 1 from public.services s where s.id = v_service_id and s.biz_id = v_locked.biz_id
        and s.branch_id = v_locked.branch_id and s.active) then
      raise exception using errcode = '22023', message = 'service not found or inactive';
    end if;
    if not public._staff_performs_service(v_locked.staff_id, v_service_id, v_locked.branch_id) then
      raise exception using errcode = '22023', message = 'STAFF_DOES_NOT_PERFORM_SERVICE';
    end if;
  end loop;

  if p_new_start <= now() then
    raise exception using errcode = '22023', message = 'SLOT_IN_PAST';
  end if;
  -- 20261201090000: a client cannot move a visit beyond the horizon of a new booking.
  perform public.assert_booking_within_horizon(v_locked.biz_id, p_new_start);
  if p_new_start = v_locked.start_at then
    raise exception using errcode = '22023', message = 'RESCHEDULE_SAME_TIME';
  end if;
  v_duration := v_locked.end_at - v_locked.start_at;
  v_end := p_new_start + v_duration;
  if not public.schedule_contains_booking(v_locked.staff_id, v_locked.branch_id, p_new_start, v_end) then
    raise exception using errcode = '22023', message = 'SCHEDULE_OUTSIDE_WORKING_HOURS';
  end if;
  if exists(select 1 from public.bookings b
      where b.staff_id = v_locked.staff_id and b.id <> p_booking_id
        and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()))
        and tstzrange(b.start_at, b.end_at, '[)') && tstzrange(p_new_start, v_end, '[)')) then
    raise exception 'time slot is already booked';
  end if;

  update public.bookings set start_at = p_new_start, end_at = v_end where id = p_booking_id;
  perform public.enqueue_booking_notification(p_booking_id, 'confirm');

  v_response := jsonb_build_object('booking_id', p_booking_id, 'rescheduled', true,
    'start_at', p_new_start, 'end_at', v_end);
  update public.booking_creation_requests set booking_id = p_booking_id, response = v_response
    where request_id = p_request_id;
  return v_response;
end;
$function$;

-- Why a queue event must not go out (NULL = send): the ticket is gone (queue_entry_removed), or no longer in
-- the state the message speaks about (queue_state_changed), or a «you are next» / «come in» older than
-- 30 minutes (queue_message_stale).
create or replace function public.walk_in_queue_skip_reason(p_event_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_type text;
    v_created timestamptz;
    v_status text;
begin
    select o.event_type, o.created_at, e.status into v_type, v_created, v_status
      from public.booking_notification_outbox o
      left join public.walk_in_queue_entries e on e.booking_id = o.booking_id
     where o.id = p_event_id;
    if not found then return 'queue_entry_removed'; end if;
    if v_type not in ('queue_joined', 'queue_next', 'queue_called', 'queue_closed') then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_EVENT';
    end if;
    if v_status is null then return 'queue_entry_removed'; end if;
    if not (case v_type
              when 'queue_joined' then v_status in ('waiting', 'called', 'serving')
              when 'queue_next' then v_status = 'waiting'
              when 'queue_called' then v_status = 'called'
              else v_status in ('skipped', 'removed', 'expired') end) then
        return 'queue_state_changed';
    end if;
    if v_type in ('queue_next', 'queue_called') and v_created < now() - interval '30 minutes' then
        return 'queue_message_stale';
    end if;
    return null;
end;
$$;

-- Claims one pending queue event by id with the worker's lease (the rules of _claim_booking_notifications:
-- not older than 30 days, under 8 attempts, available now, pending or with an expired lease). NULL when it is
-- not claimable (already taken by the cron worker, sent, not a queue event).
create or replace function public.claim_booking_notification(p_event_id uuid, p_lease_seconds integer)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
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
                      and c.event_type in ('queue_joined', 'queue_next', 'queue_called', 'queue_closed')
                      and c.created_at >= now() - interval '30 days' and c.attempts < 8 and c.available_at <= now()
                      and (c.status = 'pending' or (c.status = 'processing' and c.lease_until <= now()))
                    for update skip locked)
    returning o.* into v_event;
    if not found then return null; end if;
    return to_jsonb(v_event);
end;
$$;

-- create or replace keeps the grants of the redefined functions; restated so a fresh chain gets the same.
revoke all on function public.booking_notification_enqueue_trigger(), public.enqueue_booking_reminders(integer),
    public.reschedule_booking_request(uuid, uuid, timestamp with time zone, uuid) from public, anon, authenticated, service_role;
grant execute on function public.booking_notification_enqueue_trigger(), public.enqueue_booking_reminders(integer),
    public.reschedule_booking_request(uuid, uuid, timestamp with time zone, uuid) to service_role;
revoke all on function public.walk_in_queue_skip_reason(uuid), public.claim_booking_notification(uuid, integer)
    from public, anon, authenticated, service_role;
grant execute on function public.walk_in_queue_skip_reason(uuid), public.claim_booking_notification(uuid, integer) to service_role;

comment on function public.walk_in_queue_skip_reason(uuid) is
    'Why a walk-in queue event must not be sent now (NULL = send). Booking-notification worker; service role only.';
comment on function public.claim_booking_notification(uuid, integer) is
    'Claims one pending walk-in queue event by id with a worker lease (immediate «Мастер готов»). Service role only.';

commit;
