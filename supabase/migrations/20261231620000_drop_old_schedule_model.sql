-- Schedule simplification, step 10 (docs/design/SCHEDULE_SIMPLIFICATION.md): the old schedule model goes away. A master's
-- hours come only from the published schedule: the regular week or shift cycle and the changes of single days
-- (staff_schedule_versions), under the absences and days off (staff_time_off) and the closed dates of a branch
-- (branch_closures). The old rules (staff_schedule_rules) and the old week (working_hours) were read only for a master
-- without a published one, and for dates that an old rule named.
--
-- 1. Refuses to run while somebody still works by the old rules: LEGACY_SCHEDULE_IN_USE. Nothing is converted.
-- 2. The day of a master (schedule_planned_day), its set-based copy (private.schedule_planned_days, without the argument
--    about absences, which only the old week needed), the form's draft, "takes bookings" of a business, the day-off links,
--    the branch check of a booking and the two deletions without the old tables. Same owners and grants; nothing else in
--    them changes: every definition is the live one with the old branches cut out.
-- 3. Drops resolve_staff_day_legacy, the first slot function get_free_slots_service_day (nobody but the service role could
--    call it since 20261110140000, and nothing did), the two tables with their policies and triggers, the guard of their
--    writes and the type of a rule.
--
-- 'legacy' stays in the lists of sources of the day-off functions: no day has it any more, and removing the word would only
-- redefine five more functions. Past days that only an old rule described become "no hours set" (30 rows of two masters of a
-- test business in production, the latest before 23 December 2026).
--
-- Order: first the site without the old model, then this file. Installed apps read the old rules only when the server answers
-- that the published model is off, which it never does. Locks, until commit: ACCESS EXCLUSIVE on the two tables and, for the
-- foreign keys, for a moment on staff, branches and businesses: if one is busy the file rolls back whole, run it again.
-- Rollback: supabase/rollback/20261231620000_previous_schedule_model.sql (empty tables and the previous functions), the rows
-- from the backup made before.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '60s';

-- ---------------------------------------------------------------- 1. Nobody works by the old rules.
do $guard$
begin
    if exists (select 1 from public.working_hours w join public.staff s on s.id = w.staff_id and s.is_active
                where not exists (select 1 from public.staff_schedule_versions v where v.staff_id = s.id and v.kind = 'week'))
       or exists (select 1 from public.staff_schedule_rules r join public.staff s on s.id = r.staff_id and s.is_active
                   where r.is_active and (r.kind = 'weekly' or coalesce(r.date_on, r.date_to) >= current_date)) then
        raise exception 'LEGACY_SCHEDULE_IN_USE';
    end if;
end;
$guard$;

-- ---------------------------------------------------------------- 2. The functions without the old model.
-- Dropped first: next to it a call of the new one, with three arguments, would match both.
drop function private.schedule_planned_days(uuid[], date, date, boolean);

CREATE OR REPLACE FUNCTION private.schedule_planned_days(p_staff uuid[], p_from date, p_to date)
 RETURNS TABLE(staff_id uuid, day date, planned jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
 SET jit TO 'off'
AS $function$
    with sd as (
        select s.id as sid, s.biz_id, s.branch_id as home, coalesce(b.tz, 'Asia/Bishkek') as tz, g.g::date as d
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
               wv.found as wv_found, wv.branch_id as wv_branch,
               -- 20261231350100: a shift cycle counts its days 1..N from effective_from, as schedule_planned_day.
               wv.days -> (case when wv.cycle_length is null then extract(isodow from sd.d)::int
                                else (sd.d - wv.effective_from) % wv.cycle_length + 1 end)::text as wv_day
        from sd
        left join lateral (
            select true as found, v.days, v.branch_id from public.staff_schedule_versions v
            where v.staff_id = sd.sid and v.kind = 'day' and v.effective_from = sd.d
            order by v.revision desc limit 1
        ) dv on true
        left join lateral (
            select true as found, v.days, v.branch_id, v.effective_from, v.cycle_length from public.staff_schedule_versions v
            where v.staff_id = sd.sid and v.kind = 'week' and v.effective_from <= sd.d
            -- 20261231340000: the last saved of the weeks that have started, as schedule_planned_day.
            order by v.revision desc limit 1
        ) wv on true
    ), picked as (
        -- schedule_planned_day's branches in order; bind = the result goes through schedule_bound_to_branch.
        select r.sid, r.d, r.biz_id,
               case when r.dv_found and not r.regular_day then r.base || r.dv_day || jsonb_build_object('branch_id', r.dv_branch, 'source', 'day')
                    when r.wv_found then r.base || r.wv_day || jsonb_build_object('branch_id', r.wv_branch, 'source', 'week')
                    else r.base end as v,
               coalesce(r.dv_found and not r.regular_day, false)
                   or coalesce(r.wv_found, false) as bind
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
$function$
;

revoke all on function private.schedule_planned_days(uuid[], date, date) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.schedule_planned_day(p_staff uuid, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare st record; v record; result jsonb;
begin
    select s.*, coalesce(b.tz,'Asia/Bishkek') as business_tz into st
        from public.staff s join public.businesses b on b.id=s.biz_id where s.id=p_staff;
    if not found then raise exception 'SCHEDULE_NOT_FOUND'; end if;
    result:=jsonb_build_object('date',p_day,'branch_id',st.branch_id,'tz',st.business_tz,'source','unconfigured','intervals','[]'::jsonb,'breaks','[]'::jsonb);
    select * into v from public.staff_schedule_versions where staff_id=p_staff and kind='day' and effective_from=p_day order by revision desc limit 1;
    if found and coalesce(v.days->'day'->>'use_regular','false')<>'true' then
        return public.schedule_bound_to_branch(result||(v.days->'day')||jsonb_build_object('branch_id',v.branch_id,'source','day'),st.biz_id,p_day);
    end if;
    -- 20261231340000: of the weeks that have started, the last saved (highest revision) wins, not the latest start.
    select * into v from public.staff_schedule_versions where staff_id=p_staff and kind='week' and effective_from<=p_day order by revision desc limit 1;
    if found then
        -- 20261231350100: a shift cycle (cycle_length N) counts its days 1..N from effective_from, a week by ISO weekday.
        return public.schedule_bound_to_branch(result||(v.days->(case when v.cycle_length is null then extract(isodow from p_day)::int
            else (p_day-v.effective_from)%v.cycle_length+1 end)::text)||jsonb_build_object('branch_id',v.branch_id,'source','week'),st.biz_id,p_day);
    end if;
    return result;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.read_staff_schedule_draft(p_staff uuid, p_biz uuid, p_day date, p_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare st record; v record; result jsonb; days jsonb; branch uuid; source text := 'unconfigured'; v_cycle smallint; v_start date;
begin
    select * into st from public.staff where id=p_staff and biz_id=p_biz and is_active;
    if not found then raise exception 'SCHEDULE_NOT_FOUND'; end if;
    if p_day is null or p_kind is null or p_kind not in ('week','day') then raise exception 'SCHEDULE_INVALID'; end if;
    branch := st.branch_id;
    if p_kind='day' then
        result := public.schedule_effective_day(p_staff,p_day);
        -- 20261231310000: the form edits the plan, which a closed branch does not change; its empty day must not be saved as the plan.
        if result ? 'branch_closed' then result := public.schedule_planned_day(p_staff,p_day); end if;
        branch := (result->>'branch_id')::uuid;
        days := jsonb_build_object('day',jsonb_build_object('intervals',result->'intervals','breaks',result->'breaks'));
        source := result->>'source';
    else
        -- 20261231340000: the week in force on p_day is the last saved of those that have started.
        select * into v from public.staff_schedule_versions where staff_id=p_staff and kind='week'
            and effective_from<=p_day order by revision desc limit 1;
        -- 20261231350100: a shift cycle comes with its length and its day 1 (the form keeps the cycle's phase).
        if found then days:=v.days; branch:=v.branch_id; source:='week'; v_cycle:=v.cycle_length; v_start:=v.effective_from;
        else
            -- No week yet: seven empty days to fill in.
            select jsonb_object_agg(k::text,jsonb_build_object('intervals','[]'::jsonb,'breaks','[]'::jsonb)) into days
                from generate_series(1,7) k;
        end if;
    end if;
    return jsonb_build_object('days',days,'branchId',branch,'source',source,
        'revision',(select coalesce(max(revision),0) from public.staff_schedule_versions where staff_id=p_staff))
        || case when v_cycle is null then '{}'::jsonb else jsonb_build_object('cycleLength',v_cycle,'cycleStart',v_start) end;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.business_is_bookable(p_biz_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select exists (
        select 1
        from public.businesses b
        where b.id = p_biz_id
          and b.is_approved is true
          and (
              (
                  exists (
                      select 1
                      from public.branches br
                      where br.biz_id = b.id
                        and br.is_active is true
                        and exists (select 1 from public.branch_working_hours h where h.branch_id = br.id)
                  )
                  and exists (
                      select 1
                      from public.services s
                      join public.service_staff ss on ss.service_id = s.id and ss.is_active is true
                      join public.staff st on st.id = ss.staff_id and st.biz_id = b.id and st.is_active is true
                      where s.biz_id = b.id
                        and s.active is true
                        and exists (
                            select 1 from public.staff_schedule_versions v
                            where v.staff_id = st.id and v.biz_id = b.id and v.kind = 'week'
                        )
                  )
              )
              or exists (
                  select 1
                  from public.bookings bk
                  where bk.biz_id = b.id
                    and bk.start_at > now()
                    and bk.status not in ('cancelled', 'no_show')
              )
          )
    );
$function$
;

CREATE OR REPLACE FUNCTION public.public_bookable_business_ids_for(p_audience text)
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_bookable uuid[];
begin
    v_bookable := public.public_bookable_business_ids();
    if p_audience is null then
        return v_bookable;
    end if;
    if p_audience not in ('women', 'men') then
        raise exception using errcode = '22023', message = 'INVALID_AUDIENCE';
    end if;
    return (
        select coalesce(array_agg(b.id order by b.id), '{}'::uuid[])
        from public.businesses b
        where b.id = any(v_bookable)
          and (
              exists (
                  select 1
                  from public.services s
                  join public.service_staff ss on ss.service_id = s.id and ss.is_active is true
                  join public.staff st on st.id = ss.staff_id and st.biz_id = b.id and st.is_active is true
                  where s.biz_id = b.id
                    and s.active is true
                    and (case when b.audience = 'all' then s.audience else b.audience end) in (p_audience, 'all')
                    and exists (
                        select 1 from public.staff_schedule_versions v
                        where v.staff_id = st.id and v.biz_id = b.id and v.kind = 'week'
                    )
              )
              or exists (
                  select 1
                  from public.bookings bk
                  join public.services s on s.biz_id = b.id
                       and (s.id = bk.service_id
                            or exists (select 1 from public.booking_services bs where bs.booking_id = bk.id and bs.service_id = s.id))
                  where bk.biz_id = b.id
                    and bk.start_at > now()
                    and bk.status not in ('cancelled', 'no_show')
                    and (case when b.audience = 'all' then s.audience else b.audience end) in (p_audience, 'all')
              )
          )
    );
end;
$function$
;

CREATE OR REPLACE FUNCTION private.day_off_links_near(p_biz uuid, p_week_start date, p_branches uuid[])
 RETURNS private.day_off_link[]
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    with near as (
        select s.id from public.staff s
        where s.biz_id = p_biz and s.is_active
          and (s.branch_id = any(p_branches)
               or exists (select 1 from public.staff_schedule_versions v where v.staff_id = s.id and v.branch_id = any(p_branches)
                          and ((v.kind = 'week' and v.effective_from <= p_week_start + 6)
                               or (v.kind = 'day' and v.effective_from between p_week_start and p_week_start + 6)))
               or exists (select 1 from public.staff_home_branch_changes c where c.staff_id = s.id
                          and (c.to_branch_id = any(p_branches) or c.from_branch_id = any(p_branches))))
    )
    select coalesce(array_agg(row(s.id, s.branch_id, p.day, coalesce((p.planned ->> 'branch_id')::uuid, s.branch_id), p.planned ->> 'source',
                                  coalesce(jsonb_typeof(p.planned -> 'intervals') = 'array' and jsonb_array_length(p.planned -> 'intervals') > 0, false)
                              )::private.day_off_link order by s.id, p.day), '{}'::private.day_off_link[])
    from public.staff s
    join private.schedule_planned_days(array(select n.id from near n), p_week_start, p_week_start + 6) p on p.staff_id = s.id
$function$
;

CREATE OR REPLACE FUNCTION private.day_off_week_links(p_biz uuid, p_week_start date)
 RETURNS TABLE(staff_id uuid, home_branch_id uuid, day date, branch_id uuid, source text, has_hours boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select s.id, s.branch_id, p.day, coalesce((p.planned ->> 'branch_id')::uuid, s.branch_id), p.planned ->> 'source',
           coalesce(jsonb_typeof(p.planned -> 'intervals') = 'array' and jsonb_array_length(p.planned -> 'intervals') > 0, false)
    from public.staff s
    join private.schedule_planned_days(array(select x.id from public.staff x where x.biz_id = p_biz and x.is_active),
                                       p_week_start, p_week_start + 6) p on p.staff_id = s.id
    where s.biz_id = p_biz and s.is_active
$function$
;

CREATE OR REPLACE FUNCTION private.schedule_keeps_booking(p_staff uuid, p_branch uuid, p_start timestamp with time zone, p_end timestamp with time zone)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare d jsonb; day date; tz text; a timestamp; z timestamp; biz uuid;
begin
    if public.schedule_contains_booking(p_staff, p_branch, p_start, p_end) then return true; end if;
    select s.biz_id, coalesce(b.tz, 'Asia/Bishkek') into biz, tz from public.staff s join public.businesses b on b.id = s.biz_id where s.id = p_staff;
    if biz is null or not (private.booking_on_closed_day(p_staff, biz, p_start, p_end) or private.booking_in_closed_branch(p_branch, biz, p_start, p_end)) then return false; end if;
    a := p_start at time zone tz; z := p_end at time zone tz; day := a::date;
    select p.planned into d from private.schedule_planned_days(array[p_staff], day, day) p;
    -- The question of schedule_contains_booking, asked of the day as if there were no absence and the branch were open.
    return coalesce((d ->> 'branch_id')::uuid = p_branch and z > a and z::date = day
        and exists (select 1 from jsonb_array_elements(d -> 'intervals') w
            where day + (w ->> 'start')::time <= a and day + (w ->> 'end')::time >= z)
        and not exists (select 1 from jsonb_array_elements(d -> 'breaks') w
            where tsrange(day + (w ->> 'start')::time, day + (w ->> 'end')::time, '[)') && tsrange(a, z, '[)')), false);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.check_booking_branch_match()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_date date;
    v_exists_in_assignments boolean;
begin
    -- Explicit schedules determine the work location, without duplicate assignments.
    if exists(select 1 from public.staff_schedule_versions where staff_id=NEW.staff_id) then
        -- check_explicit_schedule_booking owns validation and locking. Do not
        -- revalidate historical bookings on unrelated financial/status updates.
        return NEW;
    end if;
    -- Дата брони
    v_date := (NEW.start_at at time zone coalesce((select nullif(btrim(z.tz),'') from public.businesses z where z.id=NEW.biz_id),'Asia/Bishkek'))::date;

    -- Проверяем, что в истории назначений есть запись для этого мастера,
    -- филиала и бизнеса, перекрывающая дату брони.
    select exists (
        select 1
        from public.staff_branch_assignments sba
        where sba.staff_id = NEW.staff_id
          and sba.branch_id = NEW.branch_id
          and sba.biz_id = NEW.biz_id
          and sba.valid_from <= v_date
          and (sba.valid_to is null or sba.valid_to >= v_date)
    )
    into v_exists_in_assignments;

    if not v_exists_in_assignments then
        raise exception
            'Staff % is not assigned to branch % on date %',
            NEW.staff_id, NEW.branch_id, v_date
            using errcode = '22023';
    end if;

    return NEW;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.delete_branch_without_history(p_biz_id uuid, p_branch_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_staff_id uuid;
begin
    perform 1 from public.branches where id = p_branch_id and biz_id = p_biz_id for update;
    if not found then
        raise exception using errcode = 'P0002', message = 'BRANCH_NOT_FOUND';
    end if;

    -- Still used: active masters or services, or a visit package plan sold for its services.
    if exists (select 1 from public.staff where branch_id = p_branch_id and is_active)
       or exists (select 1 from public.services where branch_id = p_branch_id and active)
       or exists (select 1 from public.visit_package_plans p join public.services s on s.id = p.service_id
                   where s.branch_id = p_branch_id) then
        raise exception using errcode = 'P0001', message = 'BRANCH_IN_USE';
    end if;

    -- History of the branch, or of an inactive master homed there (ENG-69's definition);
    -- 20261220090000: payouts and package sales recorded in the branch, and payouts to such a master.
    if exists (select 1 from public.bookings where branch_id = p_branch_id)
       or exists (select 1 from public.bookings b join public.services s on s.id = b.service_id where s.branch_id = p_branch_id)
       or exists (select 1 from public.booking_services bs join public.services s on s.id = bs.service_id where s.branch_id = p_branch_id)
       or exists (select 1 from public.staff_shifts where branch_id = p_branch_id)
       or exists (select 1 from public.staff_schedule_versions where branch_id = p_branch_id)
       or exists (select 1 from public.staff_home_branch_changes where from_branch_id = p_branch_id or to_branch_id = p_branch_id)
       or exists (select 1 from public.client_promotion_usage where branch_id = p_branch_id)
       or exists (select 1 from public.client_referrals where branch_id = p_branch_id)
       or exists (select 1 from public.staff_payouts where branch_id = p_branch_id)
       or exists (select 1 from public.client_visit_packages where branch_id = p_branch_id)
       or exists (select 1 from public.staff st
                   where st.branch_id = p_branch_id
                     and (exists (select 1 from public.bookings where staff_id = st.id)
                          or exists (select 1 from public.staff_shifts where staff_id = st.id)
                          or exists (select 1 from public.staff_schedule_versions where staff_id = st.id)
                          or exists (select 1 from public.staff_home_branch_changes where staff_id = st.id)
                          or exists (select 1 from public.staff_finance_operation_logs where staff_id = st.id)
                          or exists (select 1 from public.staff_payouts where staff_id = st.id))) then
        raise exception using errcode = 'P0001', message = 'BRANCH_HAS_HISTORY';
    end if;

    for v_staff_id in select id from public.staff where branch_id = p_branch_id loop
        perform public.delete_staff_without_history(p_biz_id, v_staff_id);
    end loop;
    delete from public.staff_branch_assignments where branch_id = p_branch_id;
    delete from public.services where branch_id = p_branch_id;
    -- Working hours, branch admins, unused promotions and metrics cascade with the branch.
    delete from public.branches where id = p_branch_id and biz_id = p_biz_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.delete_business_without_history(p_biz_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
    perform 1 from public.businesses where id = p_biz_id for update;
    if not found then
        raise exception using errcode = 'P0002', message = 'BUSINESS_NOT_FOUND';
    end if;

    -- 20261220090000: payouts to masters are history too.
    if exists (select 1 from public.bookings where biz_id = p_biz_id)
       or exists (select 1 from public.staff_shifts where biz_id = p_biz_id)
       or exists (select 1 from public.staff_finance_operation_logs where biz_id = p_biz_id)
       or exists (select 1 from public.staff_schedule_versions where biz_id = p_biz_id)
       or exists (select 1 from public.staff_home_branch_changes where biz_id = p_biz_id)
       or exists (select 1 from public.client_promotion_usage where biz_id = p_biz_id)
       or exists (select 1 from public.client_referrals where biz_id = p_biz_id)
       or exists (select 1 from public.staff_payouts where biz_id = p_biz_id)
       or exists (select 1 from public.client_visit_packages cvp join public.visit_package_plans p on p.id = cvp.plan_id
                   where p.biz_id = p_biz_id) then
        raise exception using errcode = 'P0001', message = 'BUSINESS_HAS_HISTORY';
    end if;

    -- Rows without a cascading path (no foreign key, or RESTRICT to a branch) go first.
    delete from public.staff_branch_assignments where biz_id = p_biz_id;
    delete from public.user_roles where biz_id = p_biz_id;
    update public.businesses set owner_id = null where id = p_biz_id;
    delete from public.businesses where id = p_biz_id;
end;
$function$
;

-- ---------------------------------------------------------------- 3. The old model itself.
drop function public.resolve_staff_day_legacy(uuid, date);
drop function public.get_free_slots_service_day(uuid, uuid, date, integer, integer, text);
drop table public.staff_schedule_rules;
drop table public.working_hours;
drop function public.guard_legacy_staff_schedule_write();
drop type public.schedule_rule_kind;

commit;
