-- Staff day off, package P1b-perf (architecture review §10.1 "set-based planned-week function"): the link
-- pass of 20261224090000 called schedule_planned_day once per master and day (about 6 queries each), which
-- made a claim on a 30-master group take 0.3-0.5 s. This migration computes the same planned days in one
-- set-based query and reuses it everywhere the day-off feature reads the week's links.
--
-- 1. private.schedule_planned_days(staff[], from, to, ignore_absence): one row per (master, day) with
--    exactly schedule_planned_day's jsonb (day versions, legacy date/range rules, the week template, legacy
--    weekly rules and working_hours with home-branch history, branch closures through the branch hours).
--    With p_ignore_absence = false it equals schedule_planned_day for every (master, day), as text
--    (scripts/test-schedule-planned-days.mjs over the planned-day fixture matrix, and the day-off suite).
--    With p_ignore_absence = true a legacy master's active absence does not hide his legacy day:
--    resolve_staff_day_legacy returns nothing under an absence, so schedule_planned_day falls back to
--    'unconfigured' there (CONTRACT §11 #28); everything else is unchanged. jit = off: the planner's row
--    estimates for this one query (generate_series x correlated lookups) cross jit_above_cost, and compiling
--    it costs seconds where running it costs milliseconds (seen on a stock PostgreSQL 17 with jit on).
-- 2. private.day_off_week_links uses it with p_ignore_absence = true: a legacy master on vacation, sick
--    leave or a picked day off still links his branches (fixes #28; groups no longer shrink when such a
--    master picks a day).
-- 3. private.day_off_links_near(biz, week, branches): the links of only the masters who can have a link
--    in the given branches (home there, or a day/week version, a legacy rule or a home-branch change
--    naming one of them). claim_day_off recomputes the group under its locks from these: the component of
--    the home branch is inside the locked set G0 in the full graph if and only if it is in this subgraph,
--    and then both are equal, so DAY_OFF_STALE and the occupancy are unchanged.
-- 4. day_off_board reads each week's occupancy in one call instead of one per day.
-- Bodies of claim_day_off and day_off_board are otherwise those of 20261224090100.
--
-- Rollback: re-create private.day_off_week_links from 20261224090000 and public.claim_day_off and
-- public.day_off_board from 20261224090100 (create or replace keeps owner and grants), then
-- drop function private.day_off_links_near(uuid, date, uuid[]);
-- drop function private.schedule_planned_days(uuid[], date, date, boolean);
begin;

-- ---------------------------------------------------------------- planned days, set-based
create function private.schedule_planned_days(p_staff uuid[], p_from date, p_to date, p_ignore_absence boolean default false)
returns table(staff_id uuid, day date, planned jsonb)
    language sql stable set search_path = pg_catalog, public set jit = off
as $$
    with sd as (
        select s.id as sid, s.biz_id, s.branch_id as home, b.tz as raw_tz, coalesce(b.tz, 'Asia/Bishkek') as tz, g.g::date as d
        from public.staff s
        join public.businesses b on b.id = s.biz_id
        cross join generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g(g)
        where s.id = any(p_staff)
    ), resolved as (
        select sd.sid, sd.d, sd.biz_id,
               jsonb_build_object('date', sd.d, 'branch_id', sd.home, 'tz', sd.tz, 'source', 'unconfigured',
                                  'intervals', '[]'::jsonb, 'breaks', '[]'::jsonb) as base,
               dv.found as dv_found, dv.days -> 'day' as dv_day, dv.branch_id as dv_branch,
               coalesce(dv.found and coalesce(dv.days -> 'day' ->> 'use_regular', 'false') = 'true', false) as regular_day,
               wv.found as wv_found, wv.days -> (extract(isodow from sd.d)::int::text) as wv_day, wv.branch_id as wv_branch,
               exists (select 1 from public.staff_schedule_rules r where r.staff_id = sd.sid and r.is_active
                       and ((r.kind = 'date' and r.date_on = sd.d) or (r.kind = 'range' and sd.d between r.date_from and r.date_to))) as dr_rule,
               lg.legacy,
               case when lg.legacy is not null
                         and not exists (select 1 from public.staff_schedule_rules r where r.staff_id = sd.sid and r.is_active
                                         and r.kind = 'weekly' and r.day_of_week = extract(dow from sd.d)::int)
                         and exists (select 1 from public.staff_home_branch_changes c where c.staff_id = sd.sid)
                    then lg.legacy || jsonb_build_object('branch_id', coalesce(
                        (select c.to_branch_id from public.staff_home_branch_changes c
                          where c.staff_id = sd.sid and c.effective_on <= sd.d order by c.effective_on desc, c.id desc limit 1),
                        (select c.from_branch_id from public.staff_home_branch_changes c
                          where c.staff_id = sd.sid order by c.effective_on, c.id limit 1)))
                    else lg.legacy end as legacy_home
        from sd
        left join lateral (
            select true as found, v.days, v.branch_id from public.staff_schedule_versions v
            where v.staff_id = sd.sid and v.kind = 'day' and v.effective_from = sd.d
            order by v.revision desc limit 1
        ) dv on true
        left join lateral (
            select true as found, v.days, v.branch_id from public.staff_schedule_versions v
            where v.staff_id = sd.sid and v.kind = 'week' and v.effective_from <= sd.d
            order by v.effective_from desc, v.revision desc limit 1
        ) wv on true
        -- resolve_staff_day_legacy(staff, day) as jsonb {branch_id, tz, intervals, breaks}, null when it returns no row.
        left join lateral (
            select case
                when not p_ignore_absence and exists (select 1 from public.staff_time_off t where t.staff_id = sd.sid
                        and t.cancelled_at is null and sd.d between t.date_from and t.date_to) then null
                when ru.found then jsonb_build_object('branch_id', ru.branch_id, 'tz', coalesce(ru.tz, sd.raw_tz, 'Asia/Bishkek'),
                        'intervals', coalesce(ru.intervals, '[]'::jsonb), 'breaks', coalesce(ru.breaks, '[]'::jsonb))
                when sd.home is not null and wh.intervals is not null then jsonb_build_object('branch_id', sd.home,
                        'tz', coalesce(sd.raw_tz, 'Asia/Bishkek'), 'intervals', wh.intervals, 'breaks', coalesce(wh.breaks, '[]'::jsonb))
                end as legacy
            from (select 1) one
            left join lateral (
                select true as found, r.branch_id, r.tz, r.intervals, r.breaks from public.staff_schedule_rules r
                where r.staff_id = sd.sid and r.is_active
                  and ((r.kind = 'date' and r.date_on = sd.d) or (r.kind = 'range' and sd.d between r.date_from and r.date_to)
                       or (r.kind = 'weekly' and r.day_of_week = extract(dow from sd.d)::int))
                order by case r.kind when 'date' then 3 when 'range' then 2 else 1 end desc, r.priority desc, r.created_at desc
                limit 1
            ) ru on true
            left join lateral (
                select w.intervals, w.breaks from public.working_hours w
                where w.staff_id = sd.sid and w.day_of_week = extract(dow from sd.d)::int and w.biz_id = sd.biz_id limit 1
            ) wh on true
        ) lg on true
    ), picked as (
        -- schedule_planned_day's branches in order; bind = the result goes through schedule_bound_to_branch.
        select r.sid, r.d, r.biz_id,
               case when r.dv_found and not r.regular_day then r.base || r.dv_day || jsonb_build_object('branch_id', r.dv_branch, 'source', 'day')
                    when not r.regular_day and r.dr_rule and r.legacy is not null then r.base || r.legacy || '{"source":"legacy"}'::jsonb
                    when r.wv_found then r.base || r.wv_day || jsonb_build_object('branch_id', r.wv_branch, 'source', 'week')
                    when r.legacy is not null then r.base || r.legacy_home || '{"source":"legacy"}'::jsonb
                    else r.base end as v,
               coalesce(r.dv_found and not r.regular_day, false)
                   or (not (not r.regular_day and r.dr_rule and r.legacy is not null) and coalesce(r.wv_found, false)) as bind
        from resolved r
    )
    -- schedule_bound_to_branch inline: the master's intervals cut to the branch's open hours, both breaks.
    select p.sid, p.d,
           case when not p.bind then p.v
                when h.found is null then p.v || jsonb_build_object('intervals', '[]'::jsonb, 'breaks', '[]'::jsonb)
                else p.v || jsonb_build_object('intervals', h.effective,
                                               'breaks', coalesce(p.v -> 'breaks', '[]'::jsonb) || coalesce(h.breaks, '[]'::jsonb)) end
    from picked p
    left join lateral (
        select true as found, wh.breaks,
               (select coalesce(jsonb_agg(jsonb_build_object('start', x.a, 'end', x.z) order by x.a), '[]'::jsonb)
                from (select greatest(s ->> 'start', o ->> 'start') as a, least(s ->> 'end', o ->> 'end') as z
                      from jsonb_array_elements(p.v -> 'intervals') s cross join jsonb_array_elements(wh.intervals) o
                      where greatest(s ->> 'start', o ->> 'start') < least(s ->> 'end', o ->> 'end')) x) as effective
        from public.branch_working_hours wh
        join public.branches b on b.id = wh.branch_id and b.is_active
        where p.bind and wh.biz_id = p.biz_id and wh.branch_id = (p.v ->> 'branch_id')::uuid
          and wh.day_of_week = extract(dow from p.d)::int
        limit 1
    ) h on true
$$;

-- ---------------------------------------------------------------- the week's links
-- One row per active master x day of the week: the planned day, absences ignored (legacy masters too).
create or replace function private.day_off_week_links(p_biz uuid, p_week_start date)
returns table(staff_id uuid, home_branch_id uuid, day date, branch_id uuid, source text, has_hours boolean)
    language sql stable set search_path = pg_catalog, public
as $$
    select s.id, s.branch_id, p.day, coalesce((p.planned ->> 'branch_id')::uuid, s.branch_id), p.planned ->> 'source',
           coalesce(jsonb_typeof(p.planned -> 'intervals') = 'array' and jsonb_array_length(p.planned -> 'intervals') > 0, false)
    from public.staff s
    join private.schedule_planned_days(array(select x.id from public.staff x where x.biz_id = p_biz and x.is_active),
                                       p_week_start, p_week_start + 6, true) p on p.staff_id = s.id
    where s.biz_id = p_biz and s.is_active
$$;

-- The links of the active masters who can have a link in p_branches during the week: every source of a
-- planned day's branch is the home branch, a day or week version, a legacy rule or a home-branch change.
create function private.day_off_links_near(p_biz uuid, p_week_start date, p_branches uuid[]) returns private.day_off_link[]
    language sql stable set search_path = pg_catalog, public
as $$
    with near as (
        select s.id from public.staff s
        where s.biz_id = p_biz and s.is_active
          and (s.branch_id = any(p_branches)
               or exists (select 1 from public.staff_schedule_versions v where v.staff_id = s.id and v.branch_id = any(p_branches)
                          and ((v.kind = 'week' and v.effective_from <= p_week_start + 6)
                               or (v.kind = 'day' and v.effective_from between p_week_start and p_week_start + 6)))
               or exists (select 1 from public.staff_schedule_rules r where r.staff_id = s.id and r.is_active and r.branch_id = any(p_branches))
               or exists (select 1 from public.staff_home_branch_changes c where c.staff_id = s.id
                          and (c.to_branch_id = any(p_branches) or c.from_branch_id = any(p_branches))))
    )
    select coalesce(array_agg(row(s.id, s.branch_id, p.day, coalesce((p.planned ->> 'branch_id')::uuid, s.branch_id), p.planned ->> 'source',
                                  coalesce(jsonb_typeof(p.planned -> 'intervals') = 'array' and jsonb_array_length(p.planned -> 'intervals') > 0, false)
                              )::private.day_off_link order by s.id, p.day), '{}'::private.day_off_link[])
    from public.staff s
    join private.schedule_planned_days(array(select n.id from near n), p_week_start, p_week_start + 6, true) p on p.staff_id = s.id
$$;

revoke all on function private.schedule_planned_days(uuid[], date, date, boolean), private.day_off_links_near(uuid, date, uuid[])
    from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- claim_day_off (step 4 only)
create or replace function public.claim_day_off(p_actor uuid, p_biz uuid, p_staff uuid, p_day date, p_mode text, p_force boolean default false)
returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare
    cfg public.day_off_settings%rowtype;
    st public.staff%rowtype;
    v_claim public.staff_day_off_claims%rowtype;
    v_force boolean := coalesce(p_force, false);
    v_week date;
    v_window jsonb;
    v_tz text;
    v_today date;
    v_next date;
    v_links private.day_off_link[];
    v_g0 uuid[];
    v_g1 uuid[];
    v_mode text;
    v_quota integer;
    v_used integer;
    v_effective jsonb;
    v_occupants jsonb;
    v_bookings jsonb;
    v_forced boolean := false;
    v_frozen boolean;
    v_time_off uuid;
    v_constraint text;
    v_message text;
    v_managers uuid[];
begin
    -- 1. Input.
    if p_actor is null or p_biz is null or p_staff is null or p_day is null or p_mode is null
       or p_mode not in ('self', 'manager') or (p_mode = 'self' and v_force) then
        raise exception using errcode = '22023', message = 'DAY_OFF_INVALID';
    end if;
    -- 2. The business has the feature on.
    select * into cfg from public.day_off_settings where biz_id = p_biz;
    if not found or not cfg.enabled then return jsonb_build_object('ok', false, 'error', 'DAY_OFF_DISABLED'); end if;
    -- 3. The master.
    select * into st from public.staff where id = p_staff and biz_id = p_biz;
    if not found then raise exception using errcode = 'P0002', message = 'DAY_OFF_NOT_FOUND'; end if;
    -- 4. Locks: the group G0 of the week (no locks) -> its lock rows in branch_id order -> the staff row ->
    --    the group G1 again; a group that grew meanwhile is stale (the website retries once). G1 is computed from the
    --    links of the masters who can link into G0 only (private.day_off_links_near): same G1 whenever G1 <@ G0.
    v_week := private.day_off_week_start(p_day);
    v_g0 := private.day_off_group_of(private.day_off_links(p_biz, v_week), st.branch_id);
    perform private.day_off_lock_branches(p_biz, v_g0);
    select * into st from public.staff where id = p_staff and biz_id = p_biz for update;
    if not found then raise exception using errcode = 'P0002', message = 'DAY_OFF_NOT_FOUND'; end if;
    v_links := private.day_off_links_near(p_biz, v_week, v_g0);
    v_g1 := private.day_off_group_of(v_links, st.branch_id);
    if not (v_g1 <@ v_g0) then return jsonb_build_object('ok', false, 'error', 'DAY_OFF_STALE'); end if;
    -- 5. Actor.
    if p_mode = 'self' then
        if st.user_id is distinct from p_actor then raise exception using errcode = '42501', message = 'DAY_OFF_FORBIDDEN'; end if;
    elsif not public.schedule_actor_can_manage(p_actor, p_biz) then
        raise exception using errcode = '42501', message = 'DAY_OFF_FORBIDDEN';
    end if;
    if st.is_active is not true then raise exception using errcode = 'P0002', message = 'DAY_OFF_NOT_FOUND'; end if;

    v_window := private.day_off_window(p_biz);
    v_tz := v_window ->> 'time_zone';
    v_today := (v_window ->> 'today')::date;
    v_next := (v_window ->> 'next_week_start')::date;
    v_frozen := p_day < v_next;
    -- 6. Repeat: the same day again returns the claim.
    select * into v_claim from public.staff_day_off_claims where staff_id = p_staff and day = p_day and status = 'active';
    if found then
        return jsonb_build_object('ok', true, 'claim_id', v_claim.id, 'day', v_claim.day, 'repeat', true, 'forced', v_claim.forced,
            'frozen', v_frozen, 'group_branch_ids', to_jsonb(v_g1));
    end if;
    -- 7. Mode (self only).
    select coalesce(pr.mode, cfg.default_mode), coalesce(pr.quota_per_week, cfg.default_quota)
      into v_mode, v_quota
      from (select 1) one left join public.staff_day_off_profile pr on pr.staff_id = p_staff;
    if p_mode = 'self' and (v_mode = 'fixed' or v_quota = 0) then
        return jsonb_build_object('ok', false, 'error', 'DAY_OFF_MODE_FIXED', 'mode', v_mode, 'quota', v_quota);
    end if;
    -- 8. Window, in businesses.tz.
    if p_day < v_today then return jsonb_build_object('ok', false, 'error', 'DAY_OFF_PAST'); end if;
    if p_mode = 'self' then
        if v_frozen then
            return jsonb_build_object('ok', false, 'error', 'DAY_OFF_FROZEN', 'freezes_at', v_week::timestamp at time zone v_tz);
        end if;
        if p_day >= v_next + 7 then
            return jsonb_build_object('ok', false, 'error', 'DAY_OFF_NOT_OPEN', 'opens_at', ((v_week - 7) + cfg.opens_at) at time zone v_tz);
        end if;
        if not (v_window ->> 'is_open')::boolean then
            return jsonb_build_object('ok', false, 'error', 'DAY_OFF_NOT_OPEN', 'opens_at', v_window -> 'opens_at');
        end if;
    end if;
    -- 9. A working day of the master (an absence, a closed branch or no schedule is not).
    v_effective := public.schedule_effective_day(p_staff, p_day);
    if coalesce(v_effective ->> 'source', '') not in ('week', 'day', 'legacy')
       or coalesce(jsonb_typeof(v_effective -> 'intervals') <> 'array' or jsonb_array_length(v_effective -> 'intervals') = 0, true) then
        return jsonb_build_object('ok', false, 'error', 'DAY_OFF_NOT_WORKING_DAY', 'source', v_effective ->> 'source');
    end if;
    -- 10. Quota of the day's week.
    select count(*) into v_used from public.staff_day_off_claims
     where staff_id = p_staff and status = 'active' and day between v_week and v_week + 6;
    if v_used >= v_quota then
        if p_mode = 'self' or not v_force then
            return jsonb_build_object('ok', false, 'error', 'DAY_OFF_QUOTA', 'quota', v_quota, 'used', v_used, 'week_start', v_week);
        end if;
        v_forced := true;
    end if;
    -- 11. The group's place on that day.
    select o.occupants into v_occupants from private.day_off_occupancy(p_biz, v_links, v_g1, p_day, p_day, p_staff) o;
    if v_occupants is not null then
        if p_mode = 'self' or not v_force then
            return jsonb_build_object('ok', false, 'error', 'DAY_OFF_TAKEN', 'occupants', v_occupants);
        end if;
        v_forced := true;
    end if;
    -- 12. Bookings: never forced. Read after the staff lock, so every committed booking is seen and every
    --     later one waits for this transaction and then meets the absence (20261223090000).
    v_bookings := private.day_off_bookings(p_biz, p_staff, p_day, v_tz);
    if v_bookings is not null then
        return jsonb_build_object('ok', false, 'error', 'DAY_OFF_HAS_BOOKINGS', 'bookings', v_bookings);
    end if;
    -- 13. Write: time off (its guard re-checks bookings under the same staff lock), claim, places.
    begin
        insert into public.staff_time_off (biz_id, staff_id, date_from, date_to, kind, created_by)
        values (p_biz, p_staff, p_day, p_day, 'day_off', p_actor) returning id into v_time_off;
        insert into public.staff_day_off_claims (biz_id, staff_id, day, status, source, forced, time_off_id, created_by)
        values (p_biz, p_staff, p_day, 'active', p_mode, v_forced, v_time_off, p_actor) returning * into v_claim;
        if not v_forced then
            insert into public.day_off_places (claim_id, biz_id, branch_id, day)
            select v_claim.id, p_biz, b, p_day from unnest(v_g1) b order by b;
        end if;
    exception
        when raise_exception then
            get stacked diagnostics v_message = message_text;
            if v_message = 'SCHEDULE_BOOKING_CONFLICT' then
                return jsonb_build_object('ok', false, 'error', 'DAY_OFF_HAS_BOOKINGS',
                    'bookings', coalesce(private.day_off_bookings(p_biz, p_staff, p_day, v_tz), '[]'::jsonb));
            end if;
            raise;
        when unique_violation then
            get stacked diagnostics v_constraint = constraint_name;
            if v_constraint = 'day_off_places_branch_day' then
                select o.occupants into v_occupants from private.day_off_occupancy(p_biz, v_links, v_g1, p_day, p_day, p_staff) o;
                return jsonb_build_object('ok', false, 'error', 'DAY_OFF_TAKEN', 'occupants', coalesce(v_occupants, '[]'::jsonb));
            end if;
            raise;
    end;
    insert into public.staff_day_off_log (biz_id, claim_id, staff_id, day, action, actor, actor_is_manager, frozen, forced)
    values (p_biz, v_claim.id, p_staff, p_day, case p_mode when 'self' then 'picked' else 'assigned' end, p_actor,
            p_mode = 'manager', v_frozen, v_forced);
    if p_mode = 'manager' then
        perform private.day_off_enqueue(p_biz, 'assigned_by_manager', v_claim.id, jsonb_build_object('day', p_day, 'staffId', p_staff),
            array_remove(array[st.user_id], p_actor), 'assigned:' || v_claim.id);
        if v_frozen then
            v_managers := private.day_off_manager_ids(p_biz);
            perform private.day_off_enqueue(p_biz, 'frozen_week_changed', v_claim.id,
                jsonb_build_object('day', p_day, 'staffId', p_staff, 'action', 'assigned'),
                array_remove(array[st.user_id] || v_managers, p_actor), 'frozen:' || v_claim.id || ':assigned');
        end if;
    end if;
    return jsonb_build_object('ok', true, 'claim_id', v_claim.id, 'day', p_day, 'repeat', false, 'forced', v_forced,
        'frozen', v_frozen, 'group_branch_ids', to_jsonb(v_g1));
end;
$$;

-- ---------------------------------------------------------------- day_off_board (occupancy per week)
create or replace function public.day_off_board(p_actor uuid, p_biz uuid, p_staff uuid)
returns jsonb
    language plpgsql stable security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare
    st public.staff%rowtype;
    v_enabled boolean; v_mode text; v_quota integer;
    v_window jsonb; v_tz text; v_today date; v_current date; v_next date; v_open boolean;
    v_week date; v_links private.day_off_link[]; v_group uuid[]; v_used integer; v_editable boolean;
    v_weeks jsonb := '[]'::jsonb; v_days jsonb;
begin
    if p_actor is null or p_biz is null or p_staff is null then
        raise exception using errcode = '22023', message = 'DAY_OFF_INVALID';
    end if;
    select * into st from public.staff where id = p_staff and biz_id = p_biz;
    if not found then raise exception using errcode = 'P0002', message = 'DAY_OFF_NOT_FOUND'; end if;
    if st.user_id is distinct from p_actor and not public.schedule_actor_can_manage(p_actor, p_biz) then
        raise exception using errcode = '42501', message = 'DAY_OFF_FORBIDDEN';
    end if;
    select coalesce(s.enabled, false), coalesce(pr.mode, s.default_mode, 'fixed'), coalesce(pr.quota_per_week, s.default_quota, 1)
      into v_enabled, v_mode, v_quota
      from (select 1) one
      left join public.day_off_settings s on s.biz_id = p_biz
      left join public.staff_day_off_profile pr on pr.staff_id = p_staff;
    v_window := private.day_off_window(p_biz);
    v_tz := v_window ->> 'time_zone';
    v_today := (v_window ->> 'today')::date;
    v_current := (v_window ->> 'current_week_start')::date;
    v_next := (v_window ->> 'next_week_start')::date;
    v_open := (v_window ->> 'is_open')::boolean;
    foreach v_week in array array[v_current, v_next] loop
        v_links := private.day_off_links(p_biz, v_week);
        v_group := case when st.is_active then private.day_off_group_of(v_links, st.branch_id) end;
        select count(*) into v_used from public.staff_day_off_claims
         where staff_id = p_staff and status = 'active' and day between v_week and v_week + 6;
        v_editable := v_week = v_next and v_open;
        select jsonb_agg(cell order by d) into v_days from (
            select dd.d,
                   jsonb_build_object(
                       'date', dd.d, 'iso_weekday', extract(isodow from dd.d)::int, 'state', x.state,
                       'occupants', coalesce(o.occupants, '[]'::jsonb),
                       'mine', case when c.id is not null then jsonb_build_object('claim_id', c.id, 'source', c.source, 'forced', c.forced) end,
                       'bookings_count', bk.n,
                       'can_pick', x.state = 'free' and v_enabled and v_mode = 'pick' and v_quota > 0 and v_used < v_quota and v_editable,
                       'can_cancel', x.state = 'mine' and v_enabled and v_editable) as cell
            from (select v_week + i as d from generate_series(0, 6) i) dd
            left join public.staff_day_off_claims c on c.staff_id = p_staff and c.status = 'active' and c.day = dd.d
            left join private.day_off_occupancy(p_biz, v_links, coalesce(v_group, '{}'), v_week, v_week + 6, p_staff) o on o.day = dd.d
            cross join lateral (select public.schedule_effective_day(p_staff, dd.d) as e) eff
            cross join lateral (select count(*)::int as n from public.bookings b
                                where b.staff_id = p_staff and b.biz_id = p_biz and b.end_at > now()
                                  and (b.status::text in ('confirmed', 'paid') or (b.status::text = 'hold' and b.expires_at > now()))
                                  and b.start_at < ((dd.d + 1)::timestamp at time zone v_tz) and b.end_at > (dd.d::timestamp at time zone v_tz)) bk
            cross join lateral (select case
                when c.id is not null then 'mine'
                when dd.d < v_today then 'past'
                when coalesce(eff.e ->> 'source', '') not in ('week', 'day', 'legacy')
                     or coalesce(jsonb_typeof(eff.e -> 'intervals') <> 'array' or jsonb_array_length(eff.e -> 'intervals') = 0, true) then 'not_working'
                when dd.d < v_next then 'frozen'
                when not v_open and dd.d < v_next + 7 then 'not_open'
                when coalesce(o.total, 0) >= 2 then 'over_rule'
                when coalesce(o.total, 0) = 1 then 'taken'
                when bk.n > 0 then 'has_bookings'
                else 'free' end as state) x
        ) cells;
        v_weeks := v_weeks || jsonb_build_array(jsonb_build_object('week_start', v_week, 'editable', v_editable, 'used', v_used,
            'group', case when v_group is not null then private.day_off_group_json(v_links, v_group) end, 'days', v_days));
    end loop;
    return jsonb_build_object('enabled', v_enabled, 'mode', v_mode, 'quota_per_week', v_quota, 'window', v_window, 'weeks', v_weeks);
end;
$$;

commit;
