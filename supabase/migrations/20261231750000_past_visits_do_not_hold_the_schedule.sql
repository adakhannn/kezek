-- A visit that is over does not hold the schedule of today.
--
-- A new week from today, new hours for today or «Вернуть обычный график» were refused with «На это время есть записи клиентов. Сначала
-- перенесите или отмените их» because of visits that had taken place earlier the same day and did not fit the new hours. They cannot be
-- moved, and cancelling a visit that took place would be a lie. Seen on the live site on 24 December 2026: a visit of the live queue of
-- 17:01-17:02 kept the day from its usual schedule at 19:00. The rules next to it have always asked only about visits that are not over:
-- guard_staff_absence_booking, replace_branch_schedule, close_branches, transfer_staff_home. A visit going on now still refuses.
--
-- public.publish_staff_schedule is the current body plus the condition marked 20261231750000; reset_staff_schedule_day calls it. The visit
-- itself stays as it is and can still be marked «Выполнено»: check_explicit_schedule_booking does not ask a visit that stays in its place.
--
-- ORDER: after 20261231740000; independent of the site and the app.
-- Rollback: public.publish_staff_schedule of 20261231350000, then supabase migration repair --status reverted 20261231750000.
--
-- Probe after applying: scripts/sql/probe-schedule-conflict-lists.sql (synthetic rows only, always rolled back).

begin;

set local lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.publish_staff_schedule(p_staff uuid, p_biz uuid, p_actor uuid, p_expected_revision bigint, p_kind text, p_from date, p_branch uuid, p_days jsonb, p_cycle_length smallint DEFAULT NULL::smallint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare st record; tz text; rev bigint; k text; conflicts jsonb; conflicts_total int; created_id uuid; weekday int; size int;
begin
    if not public.schedule_actor_can_manage(p_actor,p_biz) then raise exception using errcode='42501',message='SCHEDULE_FORBIDDEN'; end if;
    -- Serializes competing publications and booking writes for this employee.
    select * into st from public.staff where id=p_staff and biz_id=p_biz for update;
    if not found or not st.is_active then raise exception using errcode='P0002',message='SCHEDULE_NOT_FOUND'; end if;
    select coalesce(b.tz,'Asia/Bishkek') into tz from public.businesses b where b.id=p_biz;
    if p_from is null or p_from<(now() at time zone tz)::date or p_kind not in ('week','day')
        or p_kind is null or p_days is null or jsonb_typeof(p_days)<>'object'
        -- 20261231350000: a shift cycle of 2..28 days, for the regular schedule only.
        or (p_cycle_length is not null and (p_kind<>'week' or p_cycle_length not between 2 and 28))
        then raise exception using errcode='22023',message='SCHEDULE_INVALID'; end if;
    if not exists(select 1 from public.branches where id=p_branch and biz_id=p_biz and is_active)
        then raise exception using errcode='22023',message='SCHEDULE_INVALID_BRANCH'; end if;
    select coalesce(max(revision),0) into rev from public.staff_schedule_versions where staff_id=p_staff;
    if p_expected_revision is distinct from rev then raise exception using errcode='PT409',message='SCHEDULE_STALE'; end if;
    size := case when p_kind='day' then 1 else coalesce(p_cycle_length,7) end;
    if (select count(*) from jsonb_object_keys(p_days))<>size then raise exception using errcode='22023',message='SCHEDULE_INVALID'; end if;
    foreach k in array (case when p_kind='week' then array(select n::text from generate_series(1,size) n) else array['day'] end) loop
        perform public.schedule_validate_day(p_days->k);
        if p_cycle_length is null then
            weekday := case when p_kind='day' then extract(dow from p_from)::int else k::int % 7 end;
            if exists(select 1 from jsonb_array_elements(p_days->k->'intervals') work where not exists(
                select 1 from public.branch_working_hours h cross join lateral jsonb_array_elements(h.intervals) bounds
                where h.biz_id=p_biz and h.branch_id=p_branch and h.day_of_week=weekday
                    and bounds->>'start'<=work->>'start' and bounds->>'end'>=work->>'end'))
            then raise exception using errcode='22023',message='SCHEDULE_OUTSIDE_BRANCH_HOURS'; end if;
        -- A cycle day falls on any weekday: its hours must fit the branch on some weekday; on each date they are cut to that day.
        elsif exists(select 1 from jsonb_array_elements(p_days->k->'intervals') work where not exists(
                select 1 from public.branch_working_hours h cross join lateral jsonb_array_elements(h.intervals) bounds
                where h.biz_id=p_biz and h.branch_id=p_branch
                    and bounds->>'start'<=work->>'start' and bounds->>'end'>=work->>'end'))
            then raise exception using errcode='22023',message='SCHEDULE_OUTSIDE_BRANCH_HOURS';
        end if;
    end loop;
    -- Nested transaction: failed conflict preview rolls back the candidate version.
    begin
        insert into public.staff_schedule_versions(staff_id,biz_id,branch_id,kind,effective_from,days,revision,created_by,cycle_length)
        values(p_staff,p_biz,p_branch,p_kind,p_from,p_days,rev+1,p_actor,p_cycle_length) returning id into created_id;
        select jsonb_agg(jsonb_build_object('id',c.id,'start_at',c.start_at,'end_at',c.end_at) order by c.start_at,c.id)
            filter (where c.n<=20), count(*) into conflicts, conflicts_total
        from (select b.id,b.start_at,b.end_at,row_number() over (order by b.start_at,b.id) n
            from public.bookings b where b.staff_id=p_staff and b.biz_id=p_biz
            and (b.status::text in ('confirmed','paid') or (b.status::text='hold' and b.expires_at>now()))
            -- 20261231750000: a visit that is over holds nothing, as in an absence, in the hours of a branch and in its closure.
            and b.end_at>now() and (b.start_at at time zone tz)::date>=p_from
            and (p_kind='week' or (b.start_at at time zone tz)::date=p_from)
            and not private.schedule_keeps_booking(p_staff,b.branch_id,b.start_at,b.end_at)) c;
        if conflicts is not null then raise exception 'SCHEDULE_BOOKING_CONFLICT'; end if;
    exception when raise_exception then
        if sqlerrm='SCHEDULE_BOOKING_CONFLICT' then
            return jsonb_build_object('ok',false,'error','SCHEDULE_BOOKING_CONFLICT','conflicts',conflicts,'total',conflicts_total);
        end if;
        raise;
    end;
    return jsonb_build_object('ok',true,'revision',rev+1,'id',created_id);
end;
$function$
;

commit;
