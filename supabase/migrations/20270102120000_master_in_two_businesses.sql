-- One person works in two businesses: one account, a card of the staff in each (ARCH-02). A booking in one place closes that time in
-- the other: it is not offered there, and nobody can be booked over it. The other business learns only that the time is taken.
-- Cards are the same person only when both are linked to one account; cards without an account are nobody's twins.

-- The trigger needs the table for an instant; if it is busy the whole file gives way and may be run again.
begin;
set local lock_timeout = '3s';

-- When the person behind this card is booked in their other businesses, between two moments. Counted as the free times count bookings.
create function private.staff_busy_elsewhere(p_staff uuid, p_from timestamptz, p_to timestamptz)
returns tstzmultirange
language sql
stable security definer
set search_path to 'pg_catalog', 'public'
as $function$
    select coalesce(range_agg(tstzrange(b.start_at, b.end_at, '[)')), '{}'::tstzmultirange)
      from public.staff me
      join public.staff other on other.user_id = me.user_id and other.id <> me.id
      join public.bookings b on b.staff_id = other.id
     where me.id = p_staff
       -- No visit is longer than a day: the lower edge keeps the history of a busy master out of the reading.
       and b.start_at > p_from - interval '2 days' and b.start_at < p_to and b.end_at > p_from
       and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()))
       and b.end_at > b.start_at;
$function$;
revoke all on function private.staff_busy_elsewhere(uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- Every way to make or move a booking writes here. no_overlap knows one card only, so the two cards take turns by a lock of their account.
create function private.booking_master_elsewhere()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
    v_user uuid;
begin
    -- Off the calendar, over or given up: it takes nobody's time.
    if new.off_calendar or new.status not in ('hold', 'confirmed', 'paid') or new.end_at <= now() then return new; end if;
    -- It stays inside the time it has already: nothing new is taken. A hold that becomes a booking is asked again, it may have run out.
    if tg_op = 'UPDATE' and not old.off_calendar and new.staff_id = old.staff_id and new.start_at >= old.start_at and new.end_at <= old.end_at
        and (old.status in ('confirmed', 'paid') or (old.status = 'hold' and new.status = 'hold')) then
        return new;
    end if;
    select me.user_id into v_user from public.staff me
     where me.id = new.staff_id and me.user_id is not null
       and exists (select 1 from public.staff other where other.user_id = me.user_id and other.id <> me.id);
    if v_user is null then return new; end if;
    perform pg_advisory_xact_lock(hashtextextended('staff_busy_elsewhere:' || v_user::text, 0));
    if private.staff_busy_elsewhere(new.staff_id, new.start_at, new.end_at) && tstzrange(new.start_at, new.end_at, '[)') then
        raise exception using errcode = '23P01', message = 'time slot is already booked';
    end if;
    return new;
end;
$function$;
revoke all on function private.booking_master_elsewhere() from public, anon, authenticated;

-- The name puts it behind check_explicit_schedule_booking: first the row of the card, then the account, as the live queue takes them.
create trigger check_master_elsewhere before insert or update of status, staff_id, start_at, end_at, off_calendar on public.bookings
    for each row execute function private.booking_master_elsewhere();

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
  v_elsewhere tstzmultirange;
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

    -- 20270102120000: the same person may be booked in another business.
    v_elsewhere := private.staff_busy_elsewhere(v_staff.staff_id, (p_day - 1)::timestamp AT TIME ZONE v_biz_tz, (p_day + 2)::timestamp AT TIME ZONE v_biz_tz);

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
            AND NOT v_elsewhere && tstzrange(stz.slot_start, stz.slot_end, '[)')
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
    v_elsewhere tstzmultirange;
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

        -- 20270102120000: the same person may be booked in another business.
        v_elsewhere := private.staff_busy_elsewhere(v_staff.staff_id, (p_day - 1)::timestamp at time zone v_biz_tz, (p_day + 2)::timestamp at time zone v_biz_tz);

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
                  and not v_elsewhere && tstzrange(stz.slot_start, stz.slot_end, '[)')
                order by stz.slot_start
                limit p_per_staff
            )
        select v_staff.staff_id, coalesce(p_branch_id, v_effective_branch_id), f.slot_start, f.slot_end
        from free f;
    end loop;

    return;
end;
$function$;

CREATE OR REPLACE FUNCTION private.booking_move_starts(p_booking bookings, p_staff uuid, p_day date, p_tz text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_day jsonb := public.schedule_effective_day(p_staff, p_day);
    v_length interval := p_booking.end_at - p_booking.start_at;
    v_starts jsonb;
    -- 20270102120000: the same person may be booked in another business.
    v_elsewhere tstzmultirange := private.staff_busy_elsewhere(p_staff, (p_day - 1)::timestamp at time zone p_tz, (p_day + 2)::timestamp at time zone p_tz);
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
       and not v_elsewhere && tstzrange(c.at at time zone p_tz, (c.at + v_length) at time zone p_tz, '[)')
       and not exists (select 1 from public.bookings b where b.staff_id = p_staff and b.id <> p_booking.id
            and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()))
            and tstzrange(b.start_at, b.end_at, '[)') && tstzrange(c.at at time zone p_tz, (c.at + v_length) at time zone p_tz, '[)'));
    return coalesce(v_starts, '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION private.walk_in_windows(p_staff uuid, p_day date, p_from timestamp with time zone, p_exclude uuid[] DEFAULT '{}'::uuid[])
 RETURNS tstzmultirange
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_day record;
    v_tz text;
    v_work tstzmultirange;
    v_busy tstzmultirange;
begin
    if p_staff is null or p_day is null or p_from is null or not isfinite(p_from) then return '{}'::tstzmultirange; end if;
    select * into v_day from public.resolve_staff_day(p_staff, p_day) limit 1;
    if not found then return '{}'::tstzmultirange; end if;
    -- The zone the working day is written in (the branch's on a transfer), else the business zone.
    v_tz := coalesce(nullif(btrim(v_day.tz), ''), (select private.walk_in_business_tz(s.biz_id) from public.staff s where s.id = p_staff));
    select range_agg(tstzrange(greatest(w.a, p_from), w.z, '[)')) into v_work
      from (select ((p_day + (i->>'start')::time) at time zone v_tz) as a, ((p_day + (i->>'end')::time) at time zone v_tz) as z
              from jsonb_array_elements(coalesce(v_day.intervals, '[]'::jsonb)) i) w
     where w.z > greatest(w.a, p_from);
    if v_work is null then return '{}'::tstzmultirange; end if;
    select range_agg(tstzrange(x.a, x.z, '[)')) into v_busy
      from (select ((p_day + (i->>'start')::time) at time zone v_tz) as a, ((p_day + (i->>'end')::time) at time zone v_tz) as z
              from jsonb_array_elements(coalesce(v_day.breaks, '[]'::jsonb)) i
            union all
            select b.start_at, b.end_at
              from public.bookings b
             where b.staff_id = p_staff and not (b.id = any(coalesce(p_exclude, '{}'::uuid[])))
               and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()))
               and b.end_at > p_from and b.start_at < ((p_day + 1)::timestamp at time zone v_tz)) x
     where x.z > x.a;
    -- 20270102120000: the same person may be booked in another business.
    return v_work - coalesce(v_busy, '{}'::tstzmultirange) - private.staff_busy_elsewhere(p_staff, p_from, (p_day + 1)::timestamp at time zone v_tz);
end;
$function$;

commit;
