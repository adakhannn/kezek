-- Staff day off, package P1a-2 (docs: day-off contract §2, architecture review §10.1 V3-1 and §10.2).
--
-- 1. public.schedule_planned_day(staff, day): the planned working day of a master as if there were no
--    absence and whatever the master's active flag — the part of schedule_effective_day after its
--    absence check, moved here unchanged (day versions, legacy date/range rules, the week template,
--    legacy weekly rules and working_hours, home-branch history, branch closures). Same jsonb shape:
--    {date, branch_id, tz, source: 'unconfigured'|'day'|'legacy'|'week', intervals, breaks}.
--    Unknown staff raises SCHEDULE_NOT_FOUND. Service role only, as schedule_effective_day.
--    schedule_effective_day keeps its signature and its output for every (staff, day): unknown staff
--    raises, inactive returns the unconfigured day, an active absence returns source 'absence', anything
--    else is schedule_planned_day. scripts/test-schedule-planned-day.mjs compares both against the
--    prod-baseline definition over a fixture matrix, as text.
--
-- 2. transfer_staff_home and replace_branch_schedule lock the branch row FOR NO KEY UPDATE instead of
--    FOR UPDATE, then staff rows. A booking locks its staff row (check_explicit_schedule_booking) and then
--    takes KEY SHARE on the branch through bookings.branch_id; FOR UPDATE conflicts with KEY SHARE, so
--    branch -> staff against staff -> branch was a deadlock (40P01). FOR NO KEY UPDATE does not conflict
--    with KEY SHARE and still conflicts with every other branch row lock and update (FOR SHARE, FOR NO
--    KEY UPDATE, FOR UPDATE, delete_branch_without_history, deactivation), so the is_active check and the
--    two commands keep serializing with each other. Bookings never relied on being blocked by the branch
--    lock: both commands take the staff rows next, and that lock orders them against bookings.
--    Nothing else in the bodies changes.
--
-- Rollback: re-create schedule_effective_day, transfer_staff_home and replace_branch_schedule from
-- 20261009110000_prod_baseline.sql (create or replace keeps owner and grants), then
-- drop function public.schedule_planned_day(uuid, date);

create function public.schedule_planned_day(p_staff uuid, p_day date) returns jsonb
    language plpgsql stable security definer set search_path = public
as $$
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
    select * into v from public.staff_schedule_versions where staff_id=p_staff and kind='week' and effective_from<=p_day order by effective_from desc,revision desc limit 1;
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
$$;

revoke all on function public.schedule_planned_day(uuid, date) from public, anon, authenticated;
grant execute on function public.schedule_planned_day(uuid, date) to service_role;

create or replace function public.schedule_effective_day(p_staff uuid, p_day date) returns jsonb
    language plpgsql stable security definer set search_path = public
as $$
declare st record;
begin
    select s.biz_id, s.branch_id, s.is_active, coalesce(b.tz,'Asia/Bishkek') as business_tz into st
        from public.staff s join public.businesses b on b.id=s.biz_id where s.id=p_staff;
    if not found then raise exception 'SCHEDULE_NOT_FOUND'; end if;
    if not st.is_active or exists(select 1 from public.staff_time_off t where t.staff_id=p_staff and t.biz_id=st.biz_id
        and t.cancelled_at is null and p_day between t.date_from and t.date_to) then
        return jsonb_build_object('date',p_day,'branch_id',st.branch_id,'tz',st.business_tz,
            'source',case when st.is_active then 'absence' else 'unconfigured' end,'intervals','[]'::jsonb,'breaks','[]'::jsonb);
    end if;
    return public.schedule_planned_day(p_staff,p_day);
end;
$$;

create or replace function public.transfer_staff_home(p_staff uuid, p_biz uuid, p_actor uuid, p_expected_branch uuid, p_target uuid) returns jsonb
    language plpgsql security definer set search_path = public
as $$
declare st record; today date; tz text;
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
    -- Published plans keep their branch; legacy inherited hours may change location.
    -- A conflicting future reservation aborts membership, assignments and audit together.
    if exists(select 1 from public.bookings b where b.staff_id=p_staff and b.end_at>now()
        and (b.status::text in ('confirmed','paid') or (b.status::text='hold' and b.expires_at>now()))
        and not public.schedule_contains_booking(p_staff,b.branch_id,b.start_at,b.end_at))
        then raise exception 'SCHEDULE_BOOKING_CONFLICT'; end if;
    return jsonb_build_object('note','HOME_BRANCH_CHANGED_SCHEDULE_PRESERVED');
end;
$$;

create or replace function public.replace_branch_schedule(p_biz uuid, p_branch uuid, p_actor uuid, p_days jsonb) returns void
    language plpgsql security definer set search_path = public
as $$
declare item jsonb;
begin
    if not public.schedule_actor_can_manage(p_actor,p_biz) then raise exception 'SCHEDULE_FORBIDDEN'; end if;
    -- NO KEY UPDATE: a booking holding a staff row still takes KEY SHARE on the branch (20261223100000).
    perform 1 from public.branches where id=p_branch and biz_id=p_biz and is_active for no key update;
    if not found then raise exception 'SCHEDULE_INVALID_BRANCH'; end if;
    if p_days is null or jsonb_typeof(p_days)<>'array' then raise exception 'SCHEDULE_INVALID'; end if;
    if jsonb_array_length(p_days)<>7 or (select count(distinct x->>'day_of_week') from jsonb_array_elements(p_days) x)<>7
        then raise exception 'SCHEDULE_INVALID'; end if;
    for item in select * from jsonb_array_elements(p_days) loop
        if item->>'day_of_week' is null or item->>'day_of_week' !~ '^[0-6]$' then raise exception 'SCHEDULE_INVALID'; end if;
        perform public.schedule_validate_day(item);
    end loop;
    -- Same lock ordering for all employees, including those temporarily in this branch.
    perform 1 from public.staff where biz_id=p_biz order by id for update;
    delete from public.branch_working_hours where biz_id=p_biz and branch_id=p_branch;
    insert into public.branch_working_hours(biz_id,branch_id,day_of_week,intervals,breaks)
        select p_biz,p_branch,(x->>'day_of_week')::int,x->'intervals',x->'breaks' from jsonb_array_elements(p_days) x;
    if exists(select 1 from public.bookings b where b.biz_id=p_biz and b.branch_id=p_branch and b.end_at>now()
        and (b.status::text in ('confirmed','paid') or (b.status::text='hold' and b.expires_at>now()))
        and exists(select 1 from public.staff_schedule_versions v where v.staff_id=b.staff_id)
        and not public.schedule_contains_booking(b.staff_id,b.branch_id,b.start_at,b.end_at))
        then raise exception 'SCHEDULE_BOOKING_CONFLICT'; end if;
end;
$$;
