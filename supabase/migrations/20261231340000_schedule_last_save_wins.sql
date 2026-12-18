-- Step 8 of docs/design/SCHEDULE_SIMPLIFICATION.md, part 1 and 3: the last save wins, and a permanent transfer moves the week.
-- Functions only (create or replace): no table, no data, grants and owners stay.
--
-- 1. The last save wins. Of the regular weeks that have started (effective_from <= the day), the one saved last (highest
--    revision, which publish_staff_schedule counts per master) is in force, no longer the one with the latest start. A week saved
--    for a later date still takes over on its date, unless a later save starts on or before it: «с 1 февраля понедельник
--    выходной», then «с сегодня понедельник рабочий» means Mondays work in February too (problem 4 of the design).
--    Every place that picks the week: public.schedule_planned_day (and through it schedule_effective_day, resolve_staff_day, the
--    slots, the queue, the shift and the public page), its second copy private.schedule_planned_days (the board of days off and
--    schedule_keeps_booking; scripts/test-schedule-planned-days.mjs keeps the two equal), public.read_staff_schedule_draft (the
--    week form) and public.reset_staff_schedule_day («вернуть обычный день»: the branch of the week in force).
--    Production, 18 December 2026 (step 0 query): 0 weeks change their result, 0 weeks are planned. No data migration.
-- 2. public.transfer_staff_home moves the regular week to the new branch. The week in force today and every week planned later
--    and saved after it are saved again (new revisions, in the order they were saved, by the acting manager) in the new branch:
--    the week in force from today, a planned one from its own date, each day cut to the new branch's opening hours. A day the
--    new branch is closed becomes a day off. Single days (kind 'day') keep their branch: they were set for that date.
--    Bookings are not touched. Before, a booking the new plan did not cover refused the whole transfer; with the week moved
--    every later booking in the old branch would, so the transfer now goes through and names them in the answer
--    (left_bookings: {"total": n, "ids": [the first 20]}, the DETAIL of 20261231240000), for the manager to move them or leave them.
--    Such a booking stays valid: it is done, marked or cancelled as before; it cannot be moved to another uncovered time.
--    The answer: {note: 'HOME_BRANCH_CHANGED_SCHEDULE_MOVED', moved_weeks, left_bookings}. Before: {note: '..._PRESERVED'}.
--    Masters without weeks (the legacy model) are unchanged: their hours already follow the home branch.
--
-- Locks: none on tables. lock_timeout 800 ms (supabase/APPLY_MIGRATIONS.md): if busy, the file rolls back whole, run it again.
-- Order: any, before or after 20261231340100. The live site on this database: the transfer dialog closes as on success (it read
-- no field of the answer); the week form shows the week in force by the new rule. The new site on the old database: the
-- transfer answers as before, the list of left bookings is empty.
--
-- Rollback: re-run, as create or replace, the five blocks of the same signatures from
--   git show 612ff3c3:supabase/generated/function-definitions.sql
-- (schedule_planned_day, private.schedule_planned_days, read_staff_schedule_draft, reset_staff_schedule_day, transfer_staff_home),
-- then supabase migration repair --status reverted 20261231340000. Weeks a transfer saved in the new branch stay: they are
-- ordinary weeks, the latest saves, and win under both rules on and after their start.
--
-- Probe after applying: scripts/sql/probe-schedule-step8.sql (synthetic rows only, always rolled back).
begin;
set local lock_timeout = '800ms'; -- below deadlock_timeout: the migration gives way first, not a user's command
set local statement_timeout = '30s';

CREATE OR REPLACE FUNCTION public.schedule_planned_day(p_staff uuid, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare st record; v record; legacy record; regular_day boolean := false; result jsonb;
begin
    select s.*, coalesce(b.tz,'Asia/Bishkek') as business_tz into st
        from public.staff s join public.businesses b on b.id=s.biz_id where s.id=p_staff;
    if not found then raise exception 'SCHEDULE_NOT_FOUND'; end if;
    result:=jsonb_build_object('date',p_day,'branch_id',st.branch_id,'tz',st.business_tz,'source','unconfigured','intervals','[]'::jsonb,'breaks','[]'::jsonb);
    select * into v from public.staff_schedule_versions where staff_id=p_staff and kind='day' and effective_from=p_day order by revision desc limit 1;
    regular_day:=found and coalesce(v.days->'day'->>'use_regular','false')='true';
    if found and not regular_day then
        return public.schedule_bound_to_branch(result||(v.days->'day')||jsonb_build_object('branch_id',v.branch_id,'source','day'),st.biz_id,p_day);
    end if;
    if not regular_day and exists(select 1 from public.staff_schedule_rules r where r.staff_id=p_staff and r.is_active
        and ((r.kind='date' and r.date_on=p_day) or (r.kind='range' and p_day between r.date_from and r.date_to))) then
        select * into legacy from public.resolve_staff_day_legacy(p_staff,p_day);
        if found then return result||to_jsonb(legacy)||jsonb_build_object('source','legacy'); end if;
    end if;
    -- 20261231340000: of the weeks that have started, the last saved (highest revision) wins, not the latest start.
    select * into v from public.staff_schedule_versions where staff_id=p_staff and kind='week' and effective_from<=p_day order by revision desc limit 1;
    if found then
        return public.schedule_bound_to_branch(result||(v.days->extract(isodow from p_day)::int::text)||jsonb_build_object('branch_id',v.branch_id,'source','week'),st.biz_id,p_day);
    end if;
    select * into legacy from public.resolve_staff_day_legacy(p_staff,p_day);
    if found then
        if not exists(select 1 from public.staff_schedule_rules r where r.staff_id=p_staff and r.is_active and r.kind='weekly' and r.day_of_week=extract(dow from p_day)::int)
            and exists(select 1 from public.staff_home_branch_changes c where c.staff_id=p_staff) then
            legacy.branch_id:=coalesce(
                (select c.to_branch_id from public.staff_home_branch_changes c where c.staff_id=p_staff and c.effective_on<=p_day order by c.effective_on desc,c.id desc limit 1),
                (select c.from_branch_id from public.staff_home_branch_changes c where c.staff_id=p_staff order by c.effective_on,c.id limit 1));
        end if;
        return result||to_jsonb(legacy)||jsonb_build_object('source','legacy');
    end if;
    return result;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.schedule_planned_days(p_staff uuid[], p_from date, p_to date, p_ignore_absence boolean DEFAULT false)
 RETURNS TABLE(staff_id uuid, day date, planned jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
 SET jit TO 'off'
AS $function$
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
            -- 20261231340000: the last saved of the weeks that have started, as schedule_planned_day.
            order by v.revision desc limit 1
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
$function$
;

CREATE OR REPLACE FUNCTION public.read_staff_schedule_draft(p_staff uuid, p_biz uuid, p_day date, p_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare st record; v record; result jsonb; days jsonb; branch uuid; source text := 'unconfigured';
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
        if found then days:=v.days; branch:=v.branch_id; source:='week';
        else
            select jsonb_object_agg(k::text,jsonb_build_object('intervals',coalesce(w.intervals,'[]'::jsonb),
                'breaks',coalesce(w.breaks,'[]'::jsonb))) into days
                from generate_series(1,7) k left join public.working_hours w
                on w.staff_id=p_staff and w.biz_id=p_biz and w.day_of_week=k%7;
            if exists(select 1 from public.working_hours where staff_id=p_staff and biz_id=p_biz) then source:='legacy'; end if;
        end if;
    end if;
    return jsonb_build_object('days',days,'branchId',branch,'source',source,
        'revision',(select coalesce(max(revision),0) from public.staff_schedule_versions where staff_id=p_staff));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.reset_staff_schedule_day(p_staff uuid, p_biz uuid, p_actor uuid, p_expected_revision bigint, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare target_branch uuid;
begin
 if not public.schedule_actor_can_manage(p_actor,p_biz) then raise exception 'SCHEDULE_FORBIDDEN'; end if;
 perform 1 from public.staff where id=p_staff and biz_id=p_biz and is_active for update;
 if not found then raise exception 'SCHEDULE_NOT_FOUND'; end if;
 select branch_id into target_branch from public.staff_schedule_versions
 where staff_id=p_staff and kind='week' and effective_from<=p_day
 order by revision desc limit 1; -- 20261231340000: the week in force, the last saved of those started
 if not found then raise exception 'SCHEDULE_WEEK_REQUIRED'; end if;
 return public.publish_staff_schedule(p_staff,p_biz,p_actor,p_expected_revision,'day',p_day,target_branch,
   '{"day":{"intervals":[],"breaks":[],"use_regular":true}}'::jsonb);
end $function$
;

CREATE OR REPLACE FUNCTION public.transfer_staff_home(p_staff uuid, p_biz uuid, p_actor uuid, p_expected_branch uuid, p_target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare st record; today date; tz text; blocking uuid[]; in_force bigint; rev bigint; w record; moved int := 0;
begin
    if not public.schedule_actor_can_manage(p_actor,p_biz) then raise exception 'SCHEDULE_FORBIDDEN'; end if;
    -- Same branch -> staff lock order as replacement of branch opening hours. NO KEY UPDATE: a booking
    -- holding the staff row still takes KEY SHARE on the branch (20261223100000).
    perform 1 from public.branches where id=p_target and biz_id=p_biz and is_active for no key update;
    if not found then raise exception 'SCHEDULE_INVALID_BRANCH'; end if;
    select * into st from public.staff where id=p_staff and biz_id=p_biz for update;
    if not found or not st.is_active then raise exception 'SCHEDULE_NOT_FOUND'; end if;
    if st.branch_id is distinct from p_expected_branch then raise exception 'SCHEDULE_STALE'; end if;
    if st.branch_id=p_target then raise exception 'SCHEDULE_SAME_BRANCH'; end if;
    select coalesce(b.tz,'Asia/Bishkek') into tz from public.businesses b where b.id=p_biz;
    today := (now() at time zone tz)::date;
    -- Never delete a separately planned future assignment to make today's transfer fit.
    if exists(select 1 from public.staff_branch_assignments where staff_id=p_staff and valid_from>today)
        then raise exception 'SCHEDULE_FUTURE_ASSIGNMENT'; end if;
    update public.staff_branch_assignments set valid_to=today-1
        where staff_id=p_staff and valid_from<today and (valid_to is null or valid_to>=today);
    delete from public.staff_branch_assignments where staff_id=p_staff and valid_from=today;
    insert into public.staff_branch_assignments(biz_id,staff_id,branch_id,valid_from)
        values(p_biz,p_staff,p_target,today);
    insert into public.staff_home_branch_changes(staff_id,biz_id,from_branch_id,to_branch_id,effective_on,created_by)
        values(p_staff,p_biz,st.branch_id,p_target,today,p_actor);
    update public.staff set branch_id=p_target where id=p_staff;
    -- 20261231340000: the regular week moves with the master. The week in force today and every week planned later and saved
    -- after it are saved again in the new branch, in the order they were saved: the week in force from today, a planned one
    -- from its own start, each cut to the new branch's opening hours (breaks to what is left). The order of revisions keeps
    -- which week wins on which day. Weeks that can never win again and single days (kind 'day') stay as they are.
    select revision into in_force from public.staff_schedule_versions
        where staff_id=p_staff and kind='week' and effective_from<=today order by revision desc limit 1;
    if exists(select 1 from public.staff_schedule_versions where staff_id=p_staff and kind='week' and branch_id<>p_target
            and (revision=in_force or (effective_from>today and revision>coalesce(in_force,0)))) then
        select coalesce(max(revision),0) into rev from public.staff_schedule_versions where staff_id=p_staff;
        for w in select v.effective_from, v.days from public.staff_schedule_versions v where v.staff_id=p_staff and v.kind='week'
                and (v.revision=in_force or (v.effective_from>today and v.revision>coalesce(in_force,0))) order by v.revision loop
            rev := rev+1;
            insert into public.staff_schedule_versions(staff_id,biz_id,branch_id,kind,effective_from,days,revision,created_by)
            select p_staff,p_biz,p_target,'week',greatest(w.effective_from,today),
                   jsonb_object_agg(k::text,jsonb_build_object('intervals',i.list,'breaks',r.list) order by k),rev,p_actor
            from generate_series(1,7) k
            left join public.branch_working_hours h on h.biz_id=p_biz and h.branch_id=p_target and h.day_of_week=k%7
            cross join lateral (
                select coalesce(jsonb_agg(jsonb_build_object('start',x.a,'end',x.z) order by x.a),'[]'::jsonb) as list
                from (select greatest(s->>'start',o->>'start') a,least(s->>'end',o->>'end') z
                      from jsonb_array_elements(coalesce(w.days->(k::text)->'intervals','[]'::jsonb)) s
                      cross join jsonb_array_elements(coalesce(h.intervals,'[]'::jsonb)) o
                      where greatest(s->>'start',o->>'start')<least(s->>'end',o->>'end')) x) i
            cross join lateral (
                select coalesce(jsonb_agg(jsonb_build_object('start',x.a,'end',x.z) order by x.a),'[]'::jsonb) as list
                from (select greatest(p->>'start',o->>'start') a,least(p->>'end',o->>'end') z
                      from jsonb_array_elements(coalesce(w.days->(k::text)->'breaks','[]'::jsonb)) p
                      cross join jsonb_array_elements(i.list) o
                      where greatest(p->>'start',o->>'start')<least(p->>'end',o->>'end')) x) r;
            moved := moved+1;
        end loop;
    end if;
    -- Bookings stay where they were made. The ones the new plan no longer covers (in the old branch, as a rule) do not stop the
    -- transfer: they are named in the answer, as the refusals of 20261231240000 name theirs, for the manager to move or keep.
    select array_agg(b.id order by b.start_at,b.id) into blocking from public.bookings b where b.staff_id=p_staff and b.end_at>now()
        and (b.status::text in ('confirmed','paid') or (b.status::text='hold' and b.expires_at>now()))
        and not private.schedule_keeps_booking(p_staff,b.branch_id,b.start_at,b.end_at);
    return jsonb_build_object('note','HOME_BRANCH_CHANGED_SCHEDULE_MOVED','moved_weeks',moved,
        'left_bookings',case when blocking is null then null else private.schedule_conflict_detail(blocking)::jsonb end);
end;
$function$
;

commit;
