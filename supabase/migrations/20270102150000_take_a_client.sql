-- «Принять клиента»: somebody walks in and the master begins at once (docs/WALK_IN_QUEUE.md §17). The visit is a ticket of the live
-- queue that was never in it, so it works while the queue is off: it holds the time, the reception sees it, «Готово» ends it. A finished
-- visit of the queue goes into the open shift by itself. During the visit the client may tie it to their account by a one-time QR.

-- The columns need the table for an instant; if it is busy the whole file gives way and may be run again.
begin;
set local lock_timeout = '3s';

-- The QR of the visit: only the hash of its key, one at a time; a new QR takes the place of the former one.
alter table public.walk_in_queue_entries
    add column claim_hash text check (claim_hash ~ '^[0-9a-f]{64}$'),
    add column claim_until timestamptz;
create unique index walk_in_queue_entries_claim_hash on public.walk_in_queue_entries (claim_hash) where claim_hash is not null;

-- A visit that is over becomes a line of the open shift: the same command, prices, packages and promotions as when the master adds the booking
-- by hand. Nothing happens without an open shift of that day, and nothing twice. Whoever pressed «Готово», it is the master's shift.
create function private.walk_in_shift_line(p_entry_id uuid)
returns void
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
    v record;
    v_shift uuid;
    v_items jsonb;
begin
    select b.id, b.biz_id, b.staff_id, b.service_id, coalesce(st.user_id, z.owner_id) as master,
           (b.start_at at time zone public.finance_business_timezone(b.biz_id))::date as day,
           left(coalesce(nullif(btrim(b.client_name), ''), nullif(btrim(p.full_name), ''), nullif(btrim(b.client_phone), '')), 200) as client_name
      into v
      from public.walk_in_queue_entries e
      join public.bookings b on b.id = e.booking_id
      join public.staff st on st.id = b.staff_id
      join public.businesses z on z.id = b.biz_id
      left join public.profiles p on p.id = b.client_id
     where e.id = p_entry_id and e.status = 'done' and b.status = 'confirmed';
    if not found or exists (select 1 from public.staff_shift_items i where i.booking_id = v.id) then return; end if;
    select sh.id into v_shift from public.staff_shifts sh where sh.staff_id = v.staff_id and sh.shift_date = v.day and sh.status = 'open' for update;
    if not found then return; end if;
    -- The lines that are there go back as they are: the command takes the whole shift.
    select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'bookingId', i.booking_id, 'clientName', i.client_name, 'serviceName', i.service_name,
                                                 'serviceAmount', i.service_amount, 'consumablesAmount', i.consumables_amount,
                                                 'tipAmount', i.tip_amount, 'paymentMethod', i.payment_method) order by i.created_at, i.id), '[]'::jsonb)
      into v_items from public.staff_shift_items i where i.shift_id = v_shift;
    perform public.save_staff_shift_command_internal_v1(v.staff_id, v.biz_id, v.day, v_items || jsonb_build_object(
        'bookingId', v.id, 'clientName', v.client_name,
        'serviceName', left(coalesce((select string_agg(s.name_ru, ' + ' order by bs.order_index nulls last, bs.id) from public.booking_services bs
                                        join public.services s on s.id = bs.service_id where bs.booking_id = v.id),
                                     (select s.name_ru from public.services s where s.id = v.service_id)), 200),
        'serviceAmount', private.booking_catalog_amount(v.id)), v.master);
end;
$function$;
revoke all on function private.walk_in_shift_line(uuid) from public, anon, authenticated;

create or replace function private.walk_in_attended(p_entry_id uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
    v record;
begin
    select b.id, b.biz_id, b.status into v
      from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id where e.id = p_entry_id and e.status = 'done';
    if not found or v.status <> 'confirmed' or p_actor is null then return; end if;
    if private.business_section_on(v.biz_id, 'finance') then
        -- 20270102150000: with «Финансы» the visit is a line of the shift, and «Выполнено» comes with its close.
        perform private.walk_in_shift_line(p_entry_id);
    else
        perform public.mark_booking_attendance_command(v.id, v.biz_id, p_actor, true);
    end if;
exception when others then
    -- «Готово» is never refused for it: the booking stays in the list «из записей» of the shift.
    raise warning 'walk_in_attended %: % %', p_entry_id, sqlstate, sqlerrm;
end;
$function$;

-- «Принять клиента». Without `p_confirmed` it first answers what the master should know (`asks`) and does nothing: who waits, who is still in
-- the chair, which booking the visit would run into.
create function public.walk_in_take(p_request_id uuid, p_payload jsonb, p_actor uuid, p_confirmed boolean default false)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
set lock_timeout to '5s'
as $function$
declare
    v_existing public.walk_in_queue_entries;
    v_biz uuid;
    v_staff uuid;
    v_branch uuid;
    v_service_ids uuid[];
    v_services jsonb;
    v_minutes integer;
    v_name text;
    v_phone text;
    v_phone_e164 text;
    v_hash text;
    v_day date;
    v_now timestamptz := date_trunc('minute', now());
    v_end timestamptz;
    v_asks jsonb;
    v_elsewhere timestamptz;
    v_booking uuid;
    v_entry uuid;
begin
    if p_request_id is null or p_actor is null or p_payload is null or jsonb_typeof(p_payload) <> 'object' or octet_length(p_payload::text) > 8192 then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    begin
        v_biz := (p_payload->>'biz_id')::uuid;
        v_staff := (p_payload->>'staff_id')::uuid;
        if jsonb_typeof(p_payload->'service_ids') <> 'array' then raise exception 'INVALID_WALK_IN_REQUEST'; end if;
        select array_agg(x::uuid order by o) into v_service_ids from jsonb_array_elements_text(p_payload->'service_ids') with ordinality s(x, o);
        v_name := nullif(btrim(p_payload->>'client_name'), '');
        v_phone := nullif(btrim(p_payload->>'client_phone'), '');
    exception when others then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end;
    if v_biz is null or v_staff is null or length(coalesce(v_name, '')) > 100 or length(coalesce(v_phone, '')) > 32 then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    perform private.walk_in_assert_actor(v_biz, null, v_staff, p_actor, 'staff');
    v_hash := private.walk_in_request_hash('staff', p_payload, null);

    -- One request at a time per key, as walk_in_join: a second tap answers the visit of the first one.
    perform pg_advisory_xact_lock(hashtextextended('walk_in_join:' || p_request_id::text, 0));
    select * into v_existing from public.walk_in_queue_entries where request_id = p_request_id;
    if found then
        if v_existing.created_by is distinct from p_actor or v_existing.request_hash is distinct from v_hash then
            raise exception using errcode = 'P0001', message = 'WALK_IN_REQUEST_CONFLICT';
        end if;
        return jsonb_build_object('entry', private.walk_in_entry_view(v_existing.id, false), 'replayed', true);
    end if;
    if not exists (select 1 from public.businesses z where z.id = v_biz and z.is_approved is true) then
        raise exception using errcode = 'P0001', message = 'WALK_IN_DISABLED';
    end if;
    v_phone_e164 := public.normalize_booking_phone(v_phone);
    if v_phone is not null and v_phone_e164 is null then
        raise exception using errcode = 'P0001', message = 'WALK_IN_PHONE_INVALID';
    end if;

    perform 1 from public.staff where id = v_staff for update;
    v_day := private.walk_in_business_day(v_biz);
    v_branch := private.walk_in_staff_branch(v_staff, v_day);
    if not exists (select 1 from public.branches br where br.id = v_branch and br.biz_id = v_biz and br.is_active is true) then
        raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
    end if;
    v_services := private.walk_in_services(v_biz, v_branch, v_service_ids);
    if exists (select 1 from jsonb_array_elements(v_services) s where not public._staff_performs_service(v_staff, (s->>'service_id')::uuid, v_branch)) then
        raise exception using errcode = 'P0001', message = 'WALK_IN_SERVICE_NOT_PERFORMED';
    end if;
    if v_phone_e164 is not null and exists (
        select 1 from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
         where e.biz_id = v_biz and v_phone_e164 in (e.client_phone_e164, b.client_phone) and e.status in ('waiting', 'called', 'serving')) then
        raise exception using errcode = 'P0001', message = 'WALK_IN_ALREADY_QUEUED';
    end if;
    select sum((s->>'duration_min')::integer) into v_minutes from jsonb_array_elements(v_services) s;
    v_end := v_now + make_interval(mins => v_minutes);

    if p_confirmed is not true then
        v_elsewhere := (select min(lower(r)) from unnest(private.staff_busy_elsewhere(v_staff, v_now, v_end)) r);
        v_asks := jsonb_strip_nulls(jsonb_build_object(
            'waiting', (select jsonb_build_object('entry_id', e.id, 'status', e.status, 'client_name', coalesce(b.client_name, p.full_name, ''),
                                                  'count', count(*) over ())
                          from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id left join public.profiles p on p.id = e.client_id
                         where e.staff_id = v_staff and e.queue_day = v_day and (e.status = 'called' or e.status = 'waiting' and e.fits_today)
                         order by e.status = 'waiting', e.called_at, e.joined_at, e.id limit 1),
            'serving', (select jsonb_build_object('entry_id', e.id, 'client_name', coalesce(b.client_name, p.full_name, ''))
                          from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id left join public.profiles p on p.id = e.client_id
                         where e.staff_id = v_staff and e.status = 'serving' order by e.serving_at desc limit 1),
            -- A booking by time the visit would run into, or the one that goes on now. Of another business only the time is said.
            'booking', (select jsonb_build_object('start_at', b.start_at, 'end_at', b.end_at, 'now', b.start_at <= now(), 'client_name', coalesce(b.client_name, p.full_name, ''))
                          from public.bookings b left join public.profiles p on p.id = b.client_id
                         where b.staff_id = v_staff and b.source is distinct from 'walk_in' and b.start_at < v_end and b.end_at > v_now
                           and (b.status = 'confirmed' or b.status = 'hold' and b.expires_at > now())
                         order by b.start_at, b.id limit 1),
            'elsewhere', case when v_elsewhere is not null then jsonb_build_object('start_at', v_elsewhere, 'now', v_elsewhere <= now()) end));
        if v_asks <> '{}'::jsonb then
            return jsonb_build_object('entry', null, 'asks', v_asks || jsonb_build_object('minutes', v_minutes), 'replayed', false);
        end if;
    end if;

    -- It begins over whatever is there, as «Начать» does; the plan puts it on the calendar when the time is free.
    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, off_calendar, client_name, client_phone)
    values (v_biz, v_branch, (v_services->0->>'service_id')::uuid, v_staff, v_now, v_end, 'confirmed', 'walk_in', true, v_name, v_phone_e164)
    returning id into v_booking;
    if jsonb_array_length(v_services) > 1 then
        insert into public.booking_services(booking_id, service_id, duration_min, order_index)
            select v_booking, (s->>'service_id')::uuid, (s->>'duration_min')::integer, (s->>'order_index')::integer from jsonb_array_elements(v_services) s;
    end if;
    begin
        insert into public.walk_in_queue_entries(biz_id, branch_id, staff_id, booking_id, queue_day, client_phone_e164, origin, created_by, request_id, request_hash, duration_min)
        values (v_biz, v_branch, v_staff, v_booking, v_day, v_phone_e164, 'staff', p_actor, p_request_id, v_hash, v_minutes)
        returning id into v_entry;
    exception when unique_violation then
        raise exception using errcode = 'P0001', message = 'WALK_IN_ALREADY_QUEUED';
    end;
    perform private.booking_created_event(v_booking, p_actor, 'queue', false);
    return public.walk_in_command_recorded(v_entry, 'start', p_actor, 'staff') || jsonb_build_object('replayed', false);
end;
$function$;
revoke all on function public.walk_in_take(uuid, jsonb, uuid, boolean) from public, anon, authenticated;
grant execute on function public.walk_in_take(uuid, jsonb, uuid, boolean) to service_role;

-- «Закрыть смену?» also knows who is still in the chair: without «Готово» the visit stays out of that shift.
create or replace function public.staff_day_ahead(p_staff uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select jsonb_build_object(
        'waiting', (select count(*) from public.walk_in_queue_entries e where e.staff_id = st.id and e.queue_day = d.day and e.status in ('waiting', 'called')),
        'serving', (select count(*) from public.walk_in_queue_entries e where e.staff_id = st.id and e.queue_day = d.day and e.status = 'serving'),
        'booked_ahead', x.total, 'next_booking_at', x.next_at)
      from public.staff st
      cross join lateral (select private.walk_in_business_day(st.biz_id) as day) d
      cross join lateral (
            select count(*) as total, min(b.start_at) as next_at from public.bookings b
             where b.staff_id = st.id and b.source is distinct from 'walk_in' and b.status in ('confirmed', 'paid') and b.start_at > now()
               and b.start_at < ((d.day + 1)::timestamp at time zone private.walk_in_business_tz(st.biz_id))
               and not exists (select 1 from public.staff_shift_items i where i.booking_id = b.id)) x
     where st.id = p_staff;
$function$;

-- The client's own place also says whether the master is really free.
create or replace function private.walk_in_entry_view(p_entry_id uuid, p_client boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_entry public.walk_in_queue_entries;
    v_booking public.bookings;
    v_ahead integer;
    v_booked integer;
    v_tz text;
    v_services jsonb;
    v_view jsonb;
    v_told_by text;
begin
    select * into v_entry from public.walk_in_queue_entries where id = p_entry_id;
    if not found then return null; end if;
    select * into v_booking from public.bookings where id = v_entry.booking_id;
    if v_entry.status in ('waiting', 'called') then
        v_told_by := private.walk_in_told_by(v_entry.client_id);
        -- Called tickets are ahead of the waiting ones; inside each group the order of the call and of joining. Nobody waits for a
        -- visit that no longer fits today, so it is ahead of nobody who does.
        select count(*) into v_ahead
          from public.walk_in_queue_entries e
         where e.staff_id = v_entry.staff_id and e.queue_day = v_entry.queue_day and e.id <> v_entry.id
           and ((e.status = 'called' and (v_entry.status = 'waiting' or (e.called_at, e.id) < (v_entry.called_at, v_entry.id)))
                or (e.status = 'waiting' and v_entry.status = 'waiting' and (e.fits_today or not v_entry.fits_today)
                    and (e.joined_at, e.id) < (v_entry.joined_at, v_entry.id)));
    end if;
    if v_entry.status = 'waiting' and v_entry.fits_today then
        -- People with a booking who come before: the queue does not pass them.
        select count(*) into v_booked from public.bookings b
         where b.staff_id = v_entry.staff_id and b.source is distinct from 'walk_in'
           and b.start_at >= date_trunc('minute', now()) and b.start_at < v_booking.start_at
           and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()));
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name_ru', s.name_ru, 'name_ky', s.name_ky, 'name_en', s.name_en,
                                                 'duration_min', x.duration_min) order by x.ord), '[]'::jsonb)
      into v_services
      from (select bs.service_id, bs.duration_min, bs.order_index as ord from public.booking_services bs where bs.booking_id = v_booking.id
            union all
            select v_booking.service_id, coalesce(v_entry.duration_min, extract(epoch from v_booking.end_at - v_booking.start_at) / 60)::integer, 0
             where not exists (select 1 from public.booking_services bs where bs.booking_id = v_booking.id)) x
      join public.services s on s.id = x.service_id;
    v_view := jsonb_build_object(
        'id', v_entry.id, 'status', v_entry.status, 'close_reason', v_entry.close_reason, 'booking_id', v_entry.booking_id,
        'biz_id', v_entry.biz_id, 'branch_id', v_entry.branch_id, 'staff_id', v_entry.staff_id, 'queue_day', v_entry.queue_day,
        'start_at', v_booking.start_at, 'end_at', v_booking.end_at,
        'eta_start', case when v_entry.status = 'waiting' then greatest(v_booking.start_at, now())
                          when v_entry.status = 'called' then now() else v_booking.start_at end,
        'position', case when v_entry.status in ('waiting', 'called') then coalesce(v_ahead, 0) + 1 end,
        'people_ahead', case when v_entry.status in ('waiting', 'called') then coalesce(v_ahead, 0) end,
        'joined_at', v_entry.joined_at, 'called_at', v_entry.called_at, 'serving_at', v_entry.serving_at, 'closed_at', v_entry.closed_at,
        'services', v_services)
        || jsonb_build_object(
        'booked_ahead', v_booked,
        'fits_today', v_entry.fits_today,
        'delay_min', case when v_entry.status = 'waiting' then private.walk_in_delay(v_entry.staff_id, v_entry.queue_day) end,
        -- 20270102150000: nobody is called or in the chair, no booking goes on here or in the master's other business: «Мастер свободен, проходите».
        'master_free', case when v_entry.status = 'waiting' then
            v_booking.start_at <= now() + interval '1 minute'
            and not exists (select 1 from public.walk_in_queue_entries e where e.staff_id = v_entry.staff_id and e.queue_day = v_entry.queue_day and e.status in ('called', 'serving'))
            and not exists (select 1 from public.bookings b
                             where b.staff_id = v_entry.staff_id and b.source is distinct from 'walk_in' and b.start_at <= now() and b.end_at > now()
                               and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now())))
            and not private.staff_busy_elsewhere(v_entry.staff_id, now(), now() + interval '1 minute') @> now() end,
        'return_until', case when v_entry.status = 'skipped' and v_booking.status = 'no_show' and v_entry.closed_at > now() - interval '60 minutes'
                                  and v_entry.queue_day = private.walk_in_business_day(v_entry.biz_id) then v_entry.closed_at + interval '60 minutes' end,
        -- 20261231790000: «Я у мастера», said after this closing.
        'here_at', case when v_entry.client_here_at >= v_entry.closed_at then v_entry.client_here_at end);
    if p_client then
        return v_view || jsonb_build_object(
            'told_by', v_told_by,
            'here_until', case when private.walk_in_can_say_here(v_entry) then v_entry.closed_at + interval '60 minutes' end,
            'business', (select jsonb_build_object('name', z.name, 'slug', z.slug, 'tz', private.walk_in_business_tz(z.id)) from public.businesses z where z.id = v_entry.biz_id),
            'branch', (select jsonb_build_object('name', br.name, 'address', br.address) from public.branches br where br.id = v_entry.branch_id),
            'staff', (select jsonb_build_object('id', st.id, 'name', st.full_name) from public.staff st where st.id = v_entry.staff_id));
    end if;
    v_tz := private.walk_in_business_tz(v_entry.biz_id);
    return v_view || jsonb_build_object(
        'origin', v_entry.origin, 'call_count', v_entry.call_count, 'client_id', v_entry.client_id,
        'booking_status', v_booking.status, 'off_calendar', v_booking.off_calendar,
        -- Whether, not how: the salon has to know when to call aloud, not where the client reads messages.
        'gets_messages', v_told_by <> 'none',
        'client_name', coalesce(v_booking.client_name, (select p.full_name from public.profiles p where p.id = v_entry.client_id)),
        'client_phone', coalesce(v_booking.client_phone, (select p.phone from public.profiles p where p.id = v_entry.client_id)),
        -- The same person is booked here later today: after this visit somebody should ask whether that booking still stands.
        'later_booking', case when v_entry.status in ('waiting', 'called', 'serving') then (
            select jsonb_build_object('id', b.id, 'start_at', b.start_at, 'staff_name', st.full_name)
              from public.bookings b left join public.staff st on st.id = b.staff_id
             where b.biz_id = v_entry.biz_id and b.source is distinct from 'walk_in' and b.status = 'confirmed' and b.for_other is not true
               and (b.client_id = v_entry.client_id or b.client_phone = coalesce(v_entry.client_phone_e164, v_booking.client_phone))
               and b.start_at > now() and (b.start_at at time zone v_tz)::date = v_entry.queue_day
             order by b.start_at limit 1) end);
end;
$function$;

-- The QR of a visit, for its master only: a visit that goes on or has just ended, and is nobody's yet. Good for a day.
create function public.visit_claim_issue(p_entry_id uuid, p_actor uuid, p_hash text)
returns timestamptz
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
set lock_timeout to '5s'
as $function$
declare
    v_entry public.walk_in_queue_entries;
    v_until timestamptz := now() + interval '24 hours';
begin
    if p_entry_id is null or p_actor is null or p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    select * into v_entry from public.walk_in_queue_entries where id = p_entry_id for update;
    if not found then raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND'; end if;
    perform private.walk_in_assert_actor(v_entry.biz_id, v_entry.branch_id, v_entry.staff_id, p_actor, 'staff');
    if v_entry.client_id is not null then raise exception using errcode = 'P0001', message = 'VISIT_TAKEN'; end if;
    if v_entry.status <> 'serving' and not (v_entry.status = 'done' and v_entry.closed_at > now() - interval '2 hours') then
        raise exception using errcode = 'P0001', message = 'WALK_IN_INVALID_TRANSITION';
    end if;
    update public.walk_in_queue_entries set claim_hash = p_hash, claim_until = v_until where id = p_entry_id;
    return v_until;
end;
$function$;
revoke all on function public.visit_claim_issue(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.visit_claim_issue(uuid, uuid, text) to service_role;

-- What the phone that scanned it sees. A visit that is somebody else's says nothing but that.
create function public.visit_claim_state(p_hash text, p_user uuid)
returns jsonb
language sql
stable security definer
set search_path to 'pg_catalog', 'public'
as $function$
    select case when e.client_id is not null and e.client_id is distinct from p_user then jsonb_build_object('status', 'taken')
                when e.client_id is null and (e.claim_until <= now() or b.status not in ('confirmed', 'paid')) then jsonb_build_object('status', 'old')
                else jsonb_build_object('status', case when e.client_id is null then 'open' else 'yours' end,
                    'own_visit', p_user is not null and st.user_id is not distinct from p_user,
                    'start_at', b.start_at, 'tz', private.walk_in_business_tz(e.biz_id),
                    'business', jsonb_build_object('name', z.name, 'slug', z.slug), 'staff_name', st.full_name,
                    'services', (private.walk_in_entry_view(e.id, true))->'services') end
      from public.walk_in_queue_entries e
      join public.bookings b on b.id = e.booking_id
      join public.staff st on st.id = e.staff_id
      join public.businesses z on z.id = e.biz_id
     where e.claim_hash = p_hash;
$function$;
revoke all on function public.visit_claim_state(text, uuid) from public, anon, authenticated;
grant execute on function public.visit_claim_state(text, uuid) to service_role;

-- The client takes the visit: once, by one person. What the master typed gives way to the name and number of the account.
create function public.visit_claim(p_hash text, p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
set lock_timeout to '5s'
as $function$
declare
    v_entry public.walk_in_queue_entries;
    v_booking public.bookings;
begin
    if p_hash is null or p_user is null or not exists (select 1 from auth.users u where u.id = p_user) then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    select * into v_entry from public.walk_in_queue_entries where claim_hash = p_hash;
    if not found then raise exception using errcode = 'P0002', message = 'VISIT_LINK_OLD'; end if;
    -- The order of every command of the queue: master, ticket, booking.
    perform 1 from public.staff where id = v_entry.staff_id for update;
    select * into v_entry from public.walk_in_queue_entries where id = v_entry.id for update;
    select * into v_booking from public.bookings where id = v_entry.booking_id for update;
    if v_entry.client_id is not distinct from p_user then return public.visit_claim_state(p_hash, p_user); end if;
    if v_entry.client_id is not null then raise exception using errcode = 'P0001', message = 'VISIT_TAKEN'; end if;
    if v_entry.claim_hash is distinct from p_hash or v_entry.claim_until <= now() or v_booking.status not in ('confirmed', 'paid') then
        raise exception using errcode = 'P0002', message = 'VISIT_LINK_OLD';
    end if;
    -- A master does not become their own client.
    if exists (select 1 from public.staff s where s.id = v_entry.staff_id and s.user_id = p_user) then
        raise exception using errcode = '42501', message = 'VISIT_OWN';
    end if;
    begin
        update public.walk_in_queue_entries set client_id = p_user where id = v_entry.id;
    exception when unique_violation then
        raise exception using errcode = 'P0001', message = 'WALK_IN_ALREADY_QUEUED';
    end;
    -- Whoever signed in through Google has no profile until they write something there: the name of that account then.
    update public.bookings b
       set client_id = p_user,
           client_name = case when exists (select 1 from public.profiles p where p.id = p_user and nullif(btrim(p.full_name), '') is not null) then null
                              else coalesce((select left(coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), nullif(btrim(u.raw_user_meta_data ->> 'name'), '')), 100) from auth.users u where u.id = p_user), b.client_name) end,
           client_phone = case when private.client_contact_phone(p_user) is not null then null else b.client_phone end
     where b.id = v_booking.id;
    return public.visit_claim_state(p_hash, p_user);
end;
$function$;
revoke all on function public.visit_claim(text, uuid) from public, anon, authenticated;
grant execute on function public.visit_claim(text, uuid) to service_role;

commit;
