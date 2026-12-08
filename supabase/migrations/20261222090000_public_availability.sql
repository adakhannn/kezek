-- Client direction C «Ритм», package S1 (docs/design/CLIENT_REDESIGN_PLAN.md, «Package S»): the start
-- times home, the salon page and the day ribbon show, from the same resolvers the booking time step
-- calls, so they never show a time the flow would not offer.
--
-- public.get_public_branch_starts_v1(branch, from, days, service_ids, specialty, audience, staff,
-- stop_at_first) returns (day, start_at, staff_id):
--   * one service       → the slot generator of get_free_slots_service_day_v2 for each master who performs
--                          it: get_free_slots_complex_day_v1(biz, branch, master, day, duration, 15, ∞) — the
--                          same body (schedule, breaks, bookings, 15-min step) without repeating the
--                          per-call _staff_performs_service check (a re-planned SQL function) for every day;
--   * several services  → get_free_slots_complex_day_v1(biz, branch, master, day, Σ duration, 15, ∞)
--                          per master who performs every service (_staff_performs_service);
--   * no service        → get_free_slots_complex_day_v1(biz, branch, master, day, D_m, 15, ∞) where D_m
--                          is the shortest duration among the eligible services (active, this branch,
--                          specialty, audience) the master performs, so every start is a real start of
--                          that service with that master.
--   Masters: active, not hidden online for an anonymous visitor (private.online_hidden_staff(biz, null)),
--   at most 12 per branch (home-branch masters first, then by id). Only starts after now() + 30 minutes
--   (BOOKING_MIN_LEAD_MIN in packages/core-domain/src/schedule; a web test keeps the two equal).
--   One extra row (day, null, null) per day on which an eligible master works at the branch, so a caller
--   tells «выходной» (no row) from «всё занято» (only that row).
--   p_stop_at_first stops after the first day that has a start (the nearest-time lookahead).
-- Wrong input raises INVALID_AVAILABILITY_INPUT (SQLSTATE 22023). No table or resolver changes.
--
-- Rollback: drop function public.get_public_branch_starts_v1(uuid, date, integer, uuid[], text, text, uuid, boolean);
-- the API routes answer 503 «unavailable» without it.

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
    v_index integer;
    v_sched record;
    v_works boolean;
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
    v_hidden := private.online_hidden_staff(v_biz, null);

    if p_service_ids is not null then
        -- One service: its duration (what get_free_slots_service_day_v2 uses); several: the sum.
        select coalesce(array_agg(m.id order by m.away, m.id), '{}'::uuid[]),
               coalesce(array_agg(v_total_duration order by m.away, m.id), '{}'::integer[])
          into v_masters, v_durations
          from (select st.id, (st.branch_id is distinct from p_branch_id) as away
                  from public.staff st
                 where st.biz_id = v_biz and st.is_active
                   and (p_staff_id is null or st.id = p_staff_id)
                   and not (st.id = any(v_hidden))
                   and not exists (select 1 from unnest(p_service_ids) sid
                                    where not public._staff_performs_service(st.id, sid, p_branch_id))
                 order by 2, 1
                 limit 12) m;
    else
        -- No exact service: per master the shortest eligible service (active, this branch, specialty,
        -- audience) the master performs. Services are tried by duration and the performs check (a SQL
        -- function planned on every call) stops at the first match.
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
            exit when cardinality(v_masters) >= 12;
        end loop;
    end if;

    if cardinality(v_masters) = 0 then
        return;
    end if;

    for v_day in select generate_series(p_from, p_from + (p_days - 1), interval '1 day')::date loop
        v_found := false;
        for v_index in 1 .. cardinality(v_masters) loop
            -- The slot generator of the time step for this master and duration (it skips a master who
            -- does not work at this branch that day). For one service this is the generator
            -- get_free_slots_service_day_v2 runs (same body: schedule, breaks, bookings, 15-min step),
            -- called without its per-day _staff_performs_service re-check: the master list above
            -- applied it once. CI scenario 10 proves the equality with get_free_slots_page_v1.
            for v_slot in
                select distinct r.start_at as slot_start
                  from public.get_free_slots_complex_day_v1(
                           v_biz, p_branch_id, v_masters[v_index], v_day, v_durations[v_index], 15, 2147483647) r
                 where r.branch_id = p_branch_id and r.start_at > v_min_start
                 order by 1
            loop
                v_found := true;
                day := v_day;
                start_at := v_slot.slot_start;
                staff_id := v_masters[v_index];
                return next;
            end loop;
        end loop;

        -- The «someone works here» marker: certain when there is a start; otherwise look at the
        -- schedules (the same resolve_staff_day the generator reads) until one master works here.
        v_works := v_found;
        if not v_works then
            for v_index in 1 .. cardinality(v_masters) loop
                select rs.branch_id, rs.intervals into v_sched
                  from public.resolve_staff_day(v_masters[v_index], v_day) rs;
                if found and v_sched.intervals is not null and jsonb_array_length(v_sched.intervals) > 0
                    and v_sched.branch_id = p_branch_id then
                    v_works := true;
                    exit;
                end if;
            end loop;
        end if;
        if v_works then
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
    'Client direction C, package S1: anonymous start times of a branch over 1..14 business-local days from the time-step resolvers (15-min step, starts after now()+30 min, ≤12 masters); a (day, null, null) row marks a day someone works.';

revoke all on function public.get_public_branch_starts_v1(uuid, date, integer, uuid[], text, text, uuid, boolean) from public;
grant execute on function public.get_public_branch_starts_v1(uuid, date, integer, uuid[], text, text, uuid, boolean)
    to anon, authenticated, service_role;
