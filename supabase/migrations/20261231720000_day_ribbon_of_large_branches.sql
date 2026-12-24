-- The ribbon of days and the strip «Сегодня · свободное время» in a branch with many masters.
--
-- public.get_public_branch_starts_v1 answers one row per master and start. The API gives at most 1000 rows, and the site asks for
-- four days at a time: seven or eight masters with a ten-hour day already make more. What did not fit was cut off without an error,
-- so the last days of each four looked like days off, and the client could not open them. Its twelve masters, the same for all the days,
-- also differed from those of the time step (20261231710000): a day when only the thirteenth is free was shown as full.
--
--   public.get_public_branch_starts_v1   its body of 20261222090000 with the masters of the time step: those who work here on each day,
--                                        at most 60 (private.masters_at_work). The queue reads it for the first free time of each
--                                        master (public.walk_in_preview), so its rows stay as they are;
--   public.get_public_branch_times_v1    the same starts, each once per day: at most 96 rows a day however many masters there are.
--                                        The site reads this one (GET /api/public/availability and /days, which the app calls too).
--
-- ORDER: after 20261231710000, before the site.
-- Rollback: the previous site first, then public.get_public_branch_starts_v1 of 20261222090000 and
--   drop function public.get_public_branch_times_v1(uuid, date, integer, uuid[], text, text, uuid, boolean);

begin;

set local lock_timeout = '5s';

create or replace function public.get_public_branch_starts_v1(
    p_branch_id uuid,
    p_from date,
    p_days integer,
    p_service_ids uuid[] default null,
    p_specialty text default null,
    p_audience text default null,
    p_staff_id uuid default null,
    p_stop_at_first boolean default false
)
returns table(day date, start_at timestamptz, staff_id uuid)
language plpgsql
stable
security definer
set search_path = public, pg_temp
-- The slot generators re-plan their slot query on every call under the default plan cache mode (a custom
-- plan each time, ~4 ms); inside this function they run with their generic plan. Results are the same.
set plan_cache_mode = force_generic_plan
as $function$
declare
    v_biz uuid;
    v_biz_audience text;
    v_specialty uuid;
    v_service_count integer;
    v_total_duration integer;
    v_hidden uuid[];
    v_min_start timestamptz := now() + interval '30 minutes';
    v_masters uuid[];
    v_durations integer[];
    v_day date;
    v_here uuid[];
    v_master uuid;
    v_found boolean;
    v_slot record;
    v_staff record;
    v_service record;
begin
    if p_branch_id is null or p_from is null or p_days is null or p_days not between 1 and 14
        or (p_audience is not null and p_audience not in ('women', 'men'))
        or (p_service_ids is not null and (cardinality(p_service_ids) not between 1 and 20
            or array_position(p_service_ids, null) is not null
            or (select count(distinct sid) from unnest(p_service_ids) sid) <> cardinality(p_service_ids))) then
        raise exception using errcode = '22023', message = 'INVALID_AVAILABILITY_INPUT';
    end if;

    select br.biz_id, biz.audience into v_biz, v_biz_audience
      from public.branches br
      join public.businesses biz on biz.id = br.biz_id
     where br.id = p_branch_id and br.is_active;
    if v_biz is null then
        raise exception using errcode = '22023', message = 'INVALID_AVAILABILITY_INPUT';
    end if;

    if p_service_ids is not null then
        -- Exact services (time-step semantics): all of this branch, active; they win over specialty.
        select count(*)::integer, coalesce(sum(s.duration_min), 0)::integer
          into v_service_count, v_total_duration
          from public.services s
         where s.id = any(p_service_ids) and s.biz_id = v_biz and s.branch_id = p_branch_id and s.active;
        if v_service_count <> cardinality(p_service_ids) or v_total_duration <= 0 then
            raise exception using errcode = '22023', message = 'INVALID_AVAILABILITY_INPUT';
        end if;
    elsif p_specialty is not null then
        select sp.id into v_specialty from public.specialties sp where sp.slug = p_specialty;
        if v_specialty is null then
            raise exception using errcode = '22023', message = 'INVALID_AVAILABILITY_INPUT';
        end if;
    end if;

    -- Computed as an anonymous visitor, so the answer is the same for everyone (cacheable).
    if p_service_ids is not null then
        -- One service: its duration (what get_free_slots_service_day_v2 uses); several: the sum.
        v_masters := private.online_masters(v_biz, p_branch_id, p_service_ids);
        v_durations := array_fill(v_total_duration, array[greatest(cardinality(v_masters), 1)]);
    else
        -- No exact service: per master the shortest eligible service (active, this branch, specialty,
        -- audience) the master performs. Services are tried by duration and the performs check (a SQL
        -- function planned on every call) stops at the first match.
        v_hidden := private.online_hidden_staff(v_biz, null);
        v_masters := '{}';
        v_durations := '{}';
        for v_staff in
            select st.id
              from public.staff st
             where st.biz_id = v_biz and st.is_active
               and (p_staff_id is null or st.id = p_staff_id)
               and not (st.id = any(v_hidden))
             order by (st.branch_id is distinct from p_branch_id), st.id
        loop
            for v_service in
                select s.id, s.duration_min
                  from public.services s
                 where s.biz_id = v_biz and s.branch_id = p_branch_id and s.active
                   and s.duration_min > 0
                   and (v_specialty is null or s.specialty_id = v_specialty)
                   and (p_audience is null
                        or (case when v_biz_audience = 'all' then s.audience else v_biz_audience end)
                           in (p_audience, 'all'))
                 order by s.duration_min, s.id
            loop
                if public._staff_performs_service(v_staff.id, v_service.id, p_branch_id) then
                    v_masters := v_masters || v_staff.id;
                    v_durations := v_durations || v_service.duration_min;
                    exit;
                end if;
            end loop;
        end loop;
    end if;

    for v_day in select generate_series(p_from, p_from + (p_days - 1), interval '1 day')::date loop
        v_found := false;
        -- Who works here on this day: a master with a day off takes nobody's place on the list.
        v_here := private.masters_at_work(case when p_staff_id is null then v_masters
                                               when p_staff_id = any(v_masters) then array[p_staff_id] else '{}'::uuid[] end, p_branch_id, v_day);
        foreach v_master in array v_here loop
            -- The slot generator of the time step for this master and duration. For one service this is the generator
            -- get_free_slots_service_day_v2 runs (same body: schedule, breaks, bookings, 15-min step),
            -- called without its per-day _staff_performs_service re-check: the master list above
            -- applied it once. CI scenario 10 proves the equality with get_free_slots_page_v1.
            for v_slot in
                select distinct r.start_at as slot_start
                  from public.get_free_slots_complex_day_v1(
                           v_biz, p_branch_id, v_master, v_day, v_durations[array_position(v_masters, v_master)], 15, 2147483647) r
                 where r.branch_id = p_branch_id and r.start_at > v_min_start
                 order by 1
            loop
                v_found := true;
                day := v_day;
                start_at := v_slot.slot_start;
                staff_id := v_master;
                return next;
            end loop;
        end loop;

        -- The «someone works here» marker.
        if cardinality(v_here) > 0 then
            day := v_day;
            start_at := null;
            staff_id := null;
            return next;
        end if;
        exit when p_stop_at_first and v_found;
    end loop;
    return;
end;
$function$;

comment on function public.get_public_branch_starts_v1(uuid, date, integer, uuid[], text, text, uuid, boolean) is
    'Client direction C, package S1: anonymous start times of a branch over 1..14 business-local days from the time-step resolvers (15-min step, starts after now()+30 min, ≤60 masters at work a day); a (day, null, null) row marks a day someone works. A row per master: read it through the API with get_public_branch_times_v1.';

create or replace function public.get_public_branch_times_v1(
    p_branch_id uuid,
    p_from date,
    p_days integer,
    p_service_ids uuid[] default null,
    p_specialty text default null,
    p_audience text default null,
    p_staff_id uuid default null,
    p_stop_at_first boolean default false
)
returns table(day date, start_at timestamptz)
language sql
stable security definer
set search_path to 'pg_catalog', 'public'
as $function$
    select distinct s.day, s.start_at
      from public.get_public_branch_starts_v1(p_branch_id, p_from, p_days, p_service_ids, p_specialty, p_audience, p_staff_id, p_stop_at_first) s
     order by 1, 2;
$function$;

comment on function public.get_public_branch_times_v1(uuid, date, integer, uuid[], text, text, uuid, boolean) is
    'The starts of get_public_branch_starts_v1, each once per day; a (day, null) row marks a day someone works.';
revoke all on function public.get_public_branch_times_v1(uuid, date, integer, uuid[], text, text, uuid, boolean) from public;
grant execute on function public.get_public_branch_times_v1(uuid, date, integer, uuid[], text, text, uuid, boolean) to anon, authenticated, service_role;

commit;
