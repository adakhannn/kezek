-- A closed shift ends the day for clients.
--
-- The free times come from the schedule. A master who closed the shift at 15:00 and went home was still offered until 20:00: on the site,
-- in the app, in the chats, under «Любой мастер». The client came to nobody, and the visit had nowhere to go, a closed shift takes no more
-- lines. The live queue asks for an open shift, unless the salon has switched that off; then a client could stand in it for a master who had
-- left. Both reproduced on a local base on 24 December 2026.
--
-- private.online_day_over says that a master has closed the shift of that very day, and every way of a client asks it: the two generators of
-- free times (all lists are made by them), the times to move a booking to, the booking and the two moves for a page that is open since
-- before the shift was closed, the live queue. Other days are as they were. The owner opens the shift again, the times are back.
-- Whoever books for the salon is not asked: the owner and managers, administrators, masters, the reception desk. Nor is a salon with
-- «Финансы» switched off: it has no shifts.
--
-- private.books_for_every_master is that list of people, taken out of private.online_hidden_staff so that it is written once.
-- The other bodies are the current ones plus the lines marked 20261231740000; private.walk_in_pick knows the new reason.
--
-- The salon page offered the queue by the setting and the open shifts alone. A salon that asks for no open shift offered it at night too, and
-- after everybody had left: the refusal came when the services were chosen already. public.walk_in_masters_today counts the masters who still
-- take people today, by the branch, and a branch without them is not offered. private.walk_in_master_refusal is the part of
-- private.walk_in_evaluate that does not depend on the person, taken out so that the page and the join ask one rule.
--
-- ORDER: after 20261231730000, before the site (it has the words for WALK_IN_SHIFT_CLOSED, until then such a join answers «не получилось»;
--   and it reads public.walk_in_masters_today). Whoever runs 20261231690000, 20261231710000 or 20261231730000 again runs this file after
--   them: they bring back their own bodies of the functions below.
-- Rollback: private.online_hidden_staff of 20261231320000, public.get_free_slots_service_day_v2, public.get_free_slots_complex_day_v1,
--   public.client_booking_move_starts, public.reschedule_booking_request and public.move_booking_by_chat_guest as they were before this file,
--   private.walk_in_evaluate of 20261231690000, private.walk_in_pick of 20261231710000, private.client_booking_take of 20261231730000, then
--   (the previous site first, this one reads it) drop function public.walk_in_masters_today(uuid);
--   drop function private.walk_in_master_refusal(uuid, uuid, uuid, text, date);
--   drop function private.online_day_over(uuid, uuid, date, uuid);
--   drop function private.books_for_every_master(uuid, uuid);

begin;

set local lock_timeout = '5s';

-- Whoever books for any master of the business, whatever is closed to clients.
create or replace function private.books_for_every_master(p_biz uuid, p_viewer uuid)
returns boolean
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $function$
begin
    return (p_viewer is not null and (public.schedule_actor_can_manage(p_viewer, p_biz)
            or exists (select 1 from public.staff own where own.biz_id = p_biz and own.user_id = p_viewer and own.is_active is true)
            -- 20261231300000: the administrator books for every master, like a manager.
            or exists (select 1 from public.branch_admins ba join public.branches b on b.id = ba.branch_id
                        where b.biz_id = p_biz and b.is_active and ba.user_id = p_viewer)))
        -- 20261231320000: the reception desk books for every master too.
        or private.desk_free_times(p_biz);
end;
$function$;
revoke all on function private.books_for_every_master(uuid, uuid) from public;

-- The master has closed the shift of this day, so no client comes to them any more that day. Null viewer: a client, or nobody signed in.
create or replace function private.online_day_over(p_biz uuid, p_staff uuid, p_day date, p_viewer uuid)
returns boolean
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $function$
begin
    -- First what is almost always the answer, by a unique index: a day ahead has no shift.
    if not exists (select 1 from public.staff_shifts sh where sh.staff_id = p_staff and sh.shift_date = p_day and sh.status = 'closed') then
        return false;
    end if;
    return private.business_section_on(p_biz, 'finance') and not private.books_for_every_master(p_biz, p_viewer);
end;
$function$;
revoke all on function private.online_day_over(uuid, uuid, date, uuid) from public;

-- ------------------------------ the lists of times ------------------------------

CREATE OR REPLACE FUNCTION private.online_hidden_staff(p_biz uuid, p_viewer uuid)
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_limit integer;
begin
    if p_biz is null or not private.billing_launched() then
        return '{}'::uuid[];
    end if;
    if private.books_for_every_master(p_biz, p_viewer) then
        return '{}'::uuid[];
    end if;
    select e.max_active_staff into v_limit from private.business_effective_plan(p_biz) e;
    if v_limit is null then
        return '{}'::uuid[];
    end if;
    return coalesce((
        select array_agg(ranked.id)
          from (select st.id, row_number() over (order by st.online_pinned desc, st.created_at, st.id) as rank
                  from public.staff st
                 where st.biz_id = p_biz and st.is_active is true) ranked
         where ranked.rank > v_limit), '{}'::uuid[]);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_free_slots_service_day_v2(p_biz_id uuid, p_service_id uuid, p_day date, p_per_staff integer, p_step_min integer, p_staff_id uuid)
 RETURNS TABLE(staff_id uuid, branch_id uuid, start_at timestamp with time zone, end_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_service record;
  v_staff record;
  v_sched record;
  v_dur_min int;
  v_biz_tz text;
  v_effective_branch_id uuid;
BEGIN
  -- current_user is the definer; the SET ROLE/session login identifies the invoker.
  IF p_staff_id IS NULL AND coalesce(nullif(current_setting('role',true),'none'),session_user)
    NOT IN ('service_role','postgres','supabase_admin') THEN
    RAISE EXCEPTION 'USE_PAGED_SLOTS';
  END IF;
  -- 1) сервис и его филиал
  SELECT s.id, s.biz_id, s.branch_id, s.duration_min
  INTO v_service
  FROM public.services s
  WHERE s.id = p_service_id AND s.biz_id = p_biz_id AND s.active;

  IF v_service.id IS NULL THEN
    RAISE EXCEPTION 'SERVICE_NOT_FOUND_OR_INACTIVE';
  END IF;

  v_dur_min := v_service.duration_min;

  -- tz бизнеса
  SELECT b.tz INTO v_biz_tz FROM public.businesses b WHERE b.id = p_biz_id;
  IF v_biz_tz IS NULL THEN v_biz_tz := 'Asia/Bishkek'; END IF;

  -- 2) Select the requested staff before resolving any schedules.
  -- Separate UNION branches retain a primary-key lookup even with a generic plan.
  FOR v_staff IN
    SELECT st.id AS staff_id, st.branch_id AS home_branch_id
    FROM public.staff st
    WHERE p_staff_id IS NULL AND st.biz_id = p_biz_id AND st.is_active
      AND public._staff_performs_service(st.id, p_service_id, v_service.branch_id)
      AND NOT (st.id = ANY(private.online_hidden_staff(p_biz_id, auth.uid())))
    UNION ALL
    SELECT st.id AS staff_id, st.branch_id AS home_branch_id
    FROM public.staff st
    WHERE p_staff_id IS NOT NULL AND st.id = p_staff_id
      AND st.biz_id = p_biz_id AND st.is_active
      AND public._staff_performs_service(st.id, p_service_id, v_service.branch_id)
      -- 20261205090000: masters over the plan's active-master limit take no online bookings.
      AND NOT (st.id = ANY(private.online_hidden_staff(p_biz_id, auth.uid())))
  LOOP
    -- 20261231740000: this master has closed the shift of the day, clients come another day.
    CONTINUE WHEN private.online_day_over(p_biz_id, v_staff.staff_id, p_day, auth.uid());
    -- Получаем расписание на дату (resolve_staff_day уже учитывает временные переводы)
    SELECT * INTO v_sched FROM public.resolve_staff_day(v_staff.staff_id, p_day);
    IF NOT FOUND THEN CONTINUE; END IF;

    -- Проверяем, что в расписании есть интервалы работы
    IF v_sched.intervals IS NULL OR jsonb_array_length(v_sched.intervals) = 0 THEN
      CONTINUE;
    END IF;

    -- Определяем эффективный филиал мастера на эту дату из расписания
    v_effective_branch_id := v_sched.branch_id;

    -- The canonical resolver already decided the branch. A second lookup must
    -- never resurrect a superseded transfer in a different branch.
    IF v_effective_branch_id IS DISTINCT FROM v_service.branch_id THEN CONTINUE; END IF;

    -- генерим сетку слотов в локальном времени бизнеса → переводим в timestamptz
    RETURN QUERY
      WITH
        raw_intervals AS (
          SELECT jsonb_array_elements(v_sched.intervals) AS j
        ),
        work AS (
          SELECT
            -- локальный старт/финиш (ts without tz), собранные из p_day + 'HH:MM'
            ( (p_day::text || ' ' || (j->>'start'))::timestamp ) AS begin_local,
            ( (p_day::text || ' ' || (j->>'end'))::timestamp )   AS end_local
          FROM raw_intervals
        ),
        timeline AS (
          SELECT
            generate_series(
              w.begin_local,
              w.end_local - make_interval(mins => v_dur_min),
              make_interval(mins => p_step_min)
            ) AS slot_local_start
          FROM work w
          WHERE w.end_local > w.begin_local
        ),
        slots_local AS (
          SELECT
            t.slot_local_start,
            t.slot_local_start + make_interval(mins => v_dur_min) AS slot_local_end
          FROM timeline t
        ),
        -- убираем перерывы
        breaks_local AS (
          SELECT
            ( (p_day::text || ' ' || (j->>'start'))::timestamp ) AS b_start_local,
            ( (p_day::text || ' ' || (j->>'end'))::timestamp )   AS b_end_local
          FROM jsonb_array_elements(v_sched.breaks) AS j
        ),
        slots_no_breaks AS (
          SELECT s.*
          FROM slots_local s
          WHERE NOT EXISTS (
            SELECT 1
            FROM breaks_local b
            WHERE tstzrange((s.slot_local_start AT TIME ZONE v_biz_tz), (s.slot_local_end AT TIME ZONE v_biz_tz), '[)')
                  && tstzrange((b.b_start_local AT TIME ZONE v_biz_tz), (b.b_end_local AT TIME ZONE v_biz_tz), '[)')
          )
        ),
        slots_tz AS (
          SELECT
            -- приводим «локальное» время бизнеса к timestamptz (UTC)
            (s.slot_local_start AT TIME ZONE v_biz_tz) AS slot_start,
            (s.slot_local_end   AT TIME ZONE v_biz_tz) AS slot_end
          FROM slots_no_breaks s
        ),
        free AS (
          SELECT stz.slot_start, stz.slot_end
          FROM slots_tz stz
          WHERE NOT EXISTS (
            SELECT 1
            FROM public.bookings bk
            WHERE bk.biz_id = p_biz_id
              AND bk.staff_id = v_staff.staff_id
              AND (bk.status IN ('confirmed', 'paid') OR (bk.status='hold' AND bk.expires_at>now()))
              AND tstzrange(bk.start_at, bk.end_at, '[)') && tstzrange(stz.slot_start, stz.slot_end, '[)')
          )
          ORDER BY stz.slot_start
          LIMIT p_per_staff
        )
    SELECT v_staff.staff_id, v_effective_branch_id, f.slot_start, f.slot_end
    FROM free f;
  END LOOP;

  RETURN;
END$function$;

CREATE OR REPLACE FUNCTION public.get_free_slots_complex_day_v1(p_biz_id uuid, p_branch_id uuid, p_staff_id uuid, p_day date, p_duration_min integer, p_step_min integer DEFAULT 15, p_per_staff integer DEFAULT 200)
 RETURNS TABLE(staff_id uuid, branch_id uuid, start_at timestamp with time zone, end_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_staff record;
    v_sched record;
    v_biz_tz text;
    v_effective_branch_id uuid;
begin
  -- current_user is the definer; the SET ROLE/session login identifies the invoker.
  IF p_staff_id IS NULL AND coalesce(nullif(current_setting('role',true),'none'),session_user)
    NOT IN ('service_role','postgres','supabase_admin') THEN
    RAISE EXCEPTION 'USE_PAGED_SLOTS';
  END IF;
    if p_duration_min is null or p_duration_min <= 0 then
        raise exception 'INVALID_DURATION_MIN';
    end if;

    select b.tz into v_biz_tz from public.businesses b where b.id = p_biz_id;
    if v_biz_tz is null then
        v_biz_tz := 'Asia/Bishkek';
    end if;

    for v_staff in
        select st.id as staff_id, st.branch_id as home_branch_id
        from public.staff st
        where st.biz_id = p_biz_id
          and st.is_active
          and (p_staff_id is null or st.id = p_staff_id)
          -- 20261205090000: masters over the plan's active-master limit take no online bookings.
          and not (st.id = any(private.online_hidden_staff(p_biz_id, auth.uid())))
    loop
        -- 20261231740000: this master has closed the shift of the day, clients come another day.
        continue when private.online_day_over(p_biz_id, v_staff.staff_id, p_day, auth.uid());
        select * into v_sched from public.resolve_staff_day(v_staff.staff_id, p_day);
        if not found then continue; end if;
        if v_sched.intervals is null or jsonb_array_length(v_sched.intervals) = 0 then
            continue;
        end if;

        v_effective_branch_id := v_sched.branch_id;
        if p_branch_id is not null and v_effective_branch_id is distinct from p_branch_id then
            continue;
        end if;

        return query
        with
            raw_intervals as (
                select jsonb_array_elements(v_sched.intervals) as j
            ),
            work as (
                select
                    ((p_day::text || ' ' || (j->>'start'))::timestamp) as begin_local,
                    ((p_day::text || ' ' || (j->>'end'))::timestamp)   as end_local
                from raw_intervals
            ),
            timeline as (
                select
                    generate_series(
                        w.begin_local,
                        w.end_local - make_interval(mins => p_duration_min),
                        make_interval(mins => p_step_min)
                    ) as slot_local_start
                from work w
                where w.end_local > w.begin_local
            ),
            slots_local as (
                select
                    t.slot_local_start,
                    t.slot_local_start + make_interval(mins => p_duration_min) as slot_local_end
                from timeline t
            ),
            breaks_local as (
                select
                    ((p_day::text || ' ' || (j->>'start'))::timestamp) as b_start_local,
                    ((p_day::text || ' ' || (j->>'end'))::timestamp)   as b_end_local
                from jsonb_array_elements(coalesce(v_sched.breaks, '[]'::jsonb)) as j
            ),
            slots_no_breaks as (
                select s.*
                from slots_local s
                where not exists (
                    select 1
                    from breaks_local b
                    where tstzrange((s.slot_local_start at time zone v_biz_tz), (s.slot_local_end at time zone v_biz_tz), '[)')
                          && tstzrange((b.b_start_local at time zone v_biz_tz), (b.b_end_local at time zone v_biz_tz), '[)')
                )
            ),
            slots_tz as (
                select
                    (s.slot_local_start at time zone v_biz_tz) as slot_start,
                    (s.slot_local_end   at time zone v_biz_tz) as slot_end
                from slots_no_breaks s
            ),
            free as (
                select stz.slot_start, stz.slot_end
                from slots_tz stz
                where not exists (
                    select 1
                    from public.bookings bk
                    where bk.biz_id = p_biz_id
                      and bk.staff_id = v_staff.staff_id
                      and (bk.status in ('confirmed', 'paid') or (bk.status='hold' and bk.expires_at>now()))
                      and tstzrange(bk.start_at, bk.end_at, '[)') && tstzrange(stz.slot_start, stz.slot_end, '[)')
                )
                order by stz.slot_start
                limit p_per_staff
            )
        select v_staff.staff_id, coalesce(p_branch_id, v_effective_branch_id), f.slot_start, f.slot_end
        from free f;
    end loop;

    return;
end;
$function$;

CREATE OR REPLACE FUNCTION public.client_booking_move_starts(p_booking_id uuid, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_booking public.bookings;
    v_tz text;
begin
    select * into v_booking from public.bookings where id = p_booking_id;
    if not found or not (coalesce(auth.role(), '') = 'service_role' or coalesce(v_booking.client_id = auth.uid(), false)) then
        raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND';
    end if;
    if v_booking.staff_id = any(private.online_hidden_staff(v_booking.biz_id, auth.uid()))
        or private.online_day_over(v_booking.biz_id, v_booking.staff_id, p_day, auth.uid()) then
        return '[]'::jsonb;
    end if;
    select coalesce(nullif(btrim(z.tz), ''), 'Asia/Bishkek') into v_tz from public.businesses z where z.id = v_booking.biz_id;
    return private.booking_move_starts(v_booking, v_booking.staff_id, p_day, v_tz);
end;
$function$;

-- ------------------------------ the commands ------------------------------

CREATE OR REPLACE FUNCTION private.client_booking_take(p_biz uuid, p_branch uuid, p_staff uuid, p_start timestamp with time zone, p_service uuid, p_services jsonb, p_user uuid, p_guest_name text, p_phone text, p_guest_email text, p_typed boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
    -- Serialize different request keys for the same staff too. Existing writers
    -- perform their conflict check after this lock, including legacy schedules.
    perform id from public.staff where id = p_staff and biz_id = p_biz for update;
    if not found then
        raise exception using errcode = '22023', message = 'staff not found or inactive';
    end if;
    -- 20261205090000: a master over the plan's active-master limit takes no online bookings (the
    -- business's own managers still can book them, here and at the desk).
    -- 20261231740000: nor does a master who has closed the shift of that day (the page was open since before that).
    if p_staff = any(private.online_hidden_staff(p_biz, p_user))
        or private.online_day_over(p_biz, p_staff, (p_start at time zone private.walk_in_business_tz(p_biz))::date, p_user) then
        raise exception using errcode = 'P0001', message = 'STAFF_NOT_BOOKABLE_ONLINE';
    end if;
    if p_user is null then
        if coalesce(jsonb_array_length(p_services), 0) > 1 then
            return public.hold_complex_slot_guest(p_biz, p_branch, p_staff, p_start, p_services, p_guest_name, p_phone, p_guest_email);
        end if;
        return public.hold_slot_guest(p_biz, p_branch, p_service, p_staff, p_start, p_guest_name, p_phone, p_guest_email);
    end if;
    -- 20261231670000: the profile keeps the number typed with this booking unless it has one that works; a new account gets its profile
    -- row now (a booking of several services needs it).
    if p_typed or not exists (select 1 from public.profiles where id = p_user) then
        insert into public.profiles as p (id, full_name, phone)
            select u.id, coalesce(u.raw_user_meta_data->>'full_name', u.email, 'Пользователь'), p_phone
              from auth.users u where u.id = p_user
            on conflict (id) do update set phone = excluded.phone where public.normalize_booking_phone(p.phone) is null;
    end if;
    if coalesce(jsonb_array_length(p_services), 0) > 0 then
        return public._hold_complex_slot_for_actor(p_biz, p_branch, p_staff, p_start, p_services, p_user);
    end if;
    return public._hold_slot_for_actor(p_biz, p_branch, p_service, p_staff, p_start, p_user);
end;
$function$;

CREATE OR REPLACE FUNCTION public.reschedule_booking_request(p_request_id uuid, p_booking_id uuid, p_new_start timestamp with time zone, p_actor_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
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
    raise exception using errcode = 'PT409', message = 'BOOKING_CHANGED';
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
  -- 20261231740000: nor to a day whose shift the master has closed.
  if not public.schedule_contains_booking(v_locked.staff_id, v_locked.branch_id, p_new_start, v_end)
    or private.online_day_over(v_locked.biz_id, v_locked.staff_id, (p_new_start at time zone private.walk_in_business_tz(v_locked.biz_id))::date, p_actor_id) then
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

CREATE OR REPLACE FUNCTION public.move_booking_by_chat_guest(p_request_id uuid, p_booking_id uuid, p_new_start timestamp with time zone, p_phone_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET lock_timeout TO '5s'
AS $function$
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
    -- 20261231740000: nor to a day whose shift the master has closed.
    if not public.schedule_contains_booking(v_booking.staff_id, v_booking.branch_id, p_new_start, v_end)
        or private.online_day_over(v_booking.biz_id, v_booking.staff_id, (p_new_start at time zone private.walk_in_business_tz(v_booking.biz_id))::date, null) then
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
$function$;

-- ------------------------------ the live queue ------------------------------

-- Why this master takes nobody from the queue in this branch on this day, whoever comes and whatever they want. Null: they do.
create or replace function private.walk_in_master_refusal(p_biz uuid, p_branch uuid, p_staff uuid, p_as text, p_day date)
returns text
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $function$
begin
    if not exists (select 1 from public.staff s where s.id = p_staff and s.biz_id = p_biz and s.is_active and s.walk_in_enabled)
        or (p_as = 'client' and p_staff = any(private.online_hidden_staff(p_biz, null))) then
        return 'staff_unavailable';
    end if;
    if not exists (select 1 from public.resolve_staff_day(p_staff, p_day) d
                    where d.branch_id = p_branch and jsonb_array_length(coalesce(d.intervals, '[]'::jsonb)) > 0) then
        return 'not_working_today';
    end if;
    if p_as <> 'client' then return null; end if;
    -- A closed shift ends the day for clients, whether the salon asks for an open one or not.
    if private.online_day_over(p_biz, p_staff, p_day, null) then return 'shift_closed'; end if;
    -- 20261231250000: while «Финансы» are off there are no shifts, so the rule is not asked; the setting itself stays.
    if (select b.walk_in_requires_shift from public.businesses b where b.id = p_biz) and private.business_section_on(p_biz, 'finance')
        and not exists (select 1 from public.staff_shifts sh where sh.staff_id = p_staff and sh.shift_date = p_day and sh.status = 'open') then
        return 'shift_not_open';
    end if;
    return null;
end;
$function$;
revoke all on function private.walk_in_master_refusal(uuid, uuid, uuid, text, date) from public;

-- How many masters still take clients from the queue today, by the branch they work in. A branch with nobody left has no row: the shifts are
-- closed, the working day is over, the branch is closed, nobody works. How many wait and for how long is said after the services are chosen.
create or replace function public.walk_in_masters_today(p_biz uuid)
returns table(branch_id uuid, masters integer)
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $function$
#variable_conflict use_column
declare
    v_day date;
begin
    if not exists (select 1 from public.businesses b where b.id = p_biz and b.is_approved and b.walk_in_queue_mode = 'clients') then return; end if;
    v_day := (now() at time zone private.walk_in_business_tz(p_biz))::date;
    return query
    select d.branch_id, count(*)::integer
      from public.staff s
      cross join lateral (select r.branch_id from public.resolve_staff_day(s.id, v_day) r limit 1) d
      join public.branches b on b.id = d.branch_id and b.is_active
     where s.biz_id = p_biz and s.is_active and s.walk_in_enabled
       and private.walk_in_day_end(s.id, v_day) > now()
       and private.walk_in_master_refusal(p_biz, d.branch_id, s.id, 'client', v_day) is null
     group by d.branch_id;
end;
$function$;
revoke all on function public.walk_in_masters_today(uuid) from public, anon, authenticated;
grant execute on function public.walk_in_masters_today(uuid) to service_role;

CREATE OR REPLACE FUNCTION private.walk_in_evaluate(p_biz uuid, p_branch uuid, p_staff uuid, p_services jsonb, p_as text, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_biz public.businesses;
    v_now timestamptz := date_trunc('minute', now());
    v_minutes integer;
    v_waiting integer;
    v_ahead integer;
    v_booked integer;
    v_from timestamptz;
    v_start timestamptz;
    -- 20261231740000: whether this master takes people today is asked by the salon page too, so the rule stands in a function of its own.
    v_reason text := private.walk_in_master_refusal(p_biz, p_branch, p_staff, p_as, p_day);
begin
    select * into v_biz from public.businesses where id = p_biz;
    if v_reason is null and exists (select 1 from jsonb_array_elements(p_services) s
                                     where not public._staff_performs_service(p_staff, (s->>'service_id')::uuid, p_branch)) then
        v_reason := 'service_not_performed';
    end if;
    select count(*) filter (where e.status = 'waiting'), count(*) filter (where e.status = 'called' or (e.status = 'waiting' and e.fits_today))
      into v_waiting, v_ahead
      from public.walk_in_queue_entries e
     where e.staff_id = p_staff and e.queue_day = p_day and e.status in ('waiting', 'called', 'serving');
    if v_reason is null and v_waiting >= v_biz.walk_in_max_waiting then
        v_reason := 'full';
    end if;
    if v_reason is null then
        select sum((s->>'duration_min')::integer) into v_minutes from jsonb_array_elements(p_services) s;
        -- After everybody in the queue whose visit still fits today.
        select greatest(v_now, max(b.end_at)) into v_from
          from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
         where e.staff_id = p_staff and e.queue_day = p_day and e.fits_today and e.status in ('waiting', 'called', 'serving');
        v_start := private.walk_in_fit(private.walk_in_windows(p_staff, p_day, v_now), coalesce(v_from, v_now), v_minutes);
        if v_start is null then
            v_reason := 'no_time_today';
        elsif v_start > now() + make_interval(mins => v_biz.walk_in_max_wait_min) then
            v_reason := 'wait_too_long';
        end if;
        select count(*) into v_booked from public.bookings b
         where b.staff_id = p_staff and b.source is distinct from 'walk_in' and b.start_at >= v_now and b.start_at < v_start
           and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()));
    end if;
    return jsonb_build_object('staff_id', p_staff, 'available', v_reason is null, 'reason', v_reason,
        'eta_start', v_start, 'position', coalesce(v_ahead, 0) + 1, 'waiting_count', coalesce(v_waiting, 0),
        'booked_ahead', coalesce(v_booked, 0), 'delay_min', private.walk_in_delay(p_staff, p_day));
end;
$function$;

CREATE OR REPLACE FUNCTION private.walk_in_pick(p_biz uuid, p_options jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select coalesce(
        (select o from jsonb_array_elements(p_options) o join public.staff st on st.id = (o->>'staff_id')::uuid
          cross join (select (now() at time zone private.walk_in_business_tz(p_biz))::date as day) today
          where (o->>'available')::boolean
          -- A master whose visit should have ended already is not free yet, whatever the plan says.
          order by (o->>'eta_start')::timestamptz, (o->>'delay_min')::integer, (o->>'waiting_count')::integer,
                   private.staff_day_minutes(st.id, today.day), md5(st.id::text || today.day::text)
          limit 1),
        (select jsonb_build_object('staff_id', null, 'available', false, 'reason', r.reason, 'eta_start', null, 'position', null, 'waiting_count', null)
           from (select coalesce(
                    (select o->>'reason' from jsonb_array_elements(p_options) o
                      where o->>'reason' in ('wait_too_long', 'full', 'no_time_today', 'shift_not_open', 'shift_closed', 'service_not_performed')
                      order by array_position(array['wait_too_long', 'full', 'no_time_today', 'shift_not_open', 'shift_closed', 'service_not_performed'], o->>'reason')
                      limit 1),
                    'no_staff_available') as reason) r));
$function$;

commit;
