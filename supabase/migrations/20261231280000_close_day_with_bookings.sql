-- «Закрыть и решить позже» (step 6 of docs/design/SCHEDULE_SIMPLIFICATION.md): a manager closes the days of a master although clients
-- are booked. New bookings stop at once; the existing ones stay as they are, nobody is told anything, and they are listed as
-- «Нужно решить» until each is moved, cancelled or the day is opened again. Nothing changes until somebody asks for it: without the new
-- parameter every command refuses as before. No slot rule and neither copy of the day calculation changes: the closed day
-- is an ordinary absence (staff_time_off, kind 'absence'), which all of them already read first.
--
-- 1. private.booking_on_closed_day: the booking overlaps an active absence or day off of its master, in the time zone of the
--    business. The one rule of the list and of the reminders; the same window as the two triggers that keep bookings and absences apart.
--    private.schedule_keeps_booking: what 2 asks instead of schedule_contains_booking. The same answer everywhere, except for a booking on a closed
--    day: there it is asked of the plan under the absence (private.schedule_planned_days with the absence ignored).
-- 2. publish_staff_schedule (and reset_staff_schedule_day), replace_branch_schedule, transfer_staff_home (bodies of 20261231240000): a
--    booking left on a closed day no longer stops every later change of the week, the hours or the branch, but a change that would take the
--    visit out of the plan too is still refused. So a day opened again always contains the bookings it was closed with.
-- 3. check_explicit_schedule_booking (body of 20261223090000):
--    a) a hold is not confirmed on a closed day for a master without schedule versions either (with versions it already was refused);
--    b) a booking that only gets shorter in its own place is not a new landing: «Готово» of a queue ticket being served when the day was
--       closed would otherwise fail.
-- 4. guard_staff_absence_booking (body of 20261231240000): live bookings do not stop an absence whose row says open_bookings_accepted, and only a
--    manager of the business (schedule_actor_can_manage of created_by) may say it. Without live bookings the mark is cleared.
--    A day off (claim_day_off: the master's own choice and the manager's assignment) cannot carry the mark: check constraint of 8.
-- 5. create_staff_absence (body of 20261224090100) gets p_close_with_bookings, default false, and answers 'open_bookings'. One function, not
--    two: PostgREST could not choose between overloads, so the old one is dropped in this transaction. The live site calls it by the names of the old
--    seven parameters and keeps working.
-- 6. enqueue_booking_reminders (body of 20261213090100): no reminder for a visit on a closed day. Moved, its new time gets its own message and
--    reminders; opened again, the next reminder still due is queued as usual. public.booking_day_closed is the same question for the worker, for an event queued
--    just before the day was closed (that one reminder is dropped for good).
-- 7. public.bookings_to_decide(actor, biz, staff = all): the list. Confirmed visits not over yet, on a closed day, of the branches this person manages;
--    first 20 by time (rows of schedule_conflict_bookings) and the full count. A master gets nothing here.
-- 8. staff_time_off.open_bookings_accepted, last, so that its lock is held for the shortest time.
--
-- Grants: create or replace keeps the owner and the grants; the private functions belong to their definer callers; create_staff_absence,
-- booking_day_closed and bookings_to_decide are for service_role only.
-- Locks, until commit: ACCESS EXCLUSIVE on staff_time_off (a constant default: no rewrite; the check reads a small table). A booking command
-- reads that table and waits for the commit, milliseconds. lock_timeout 800 ms (supabase/APPLY_MIGRATIONS.md): if busy, the file rolls back
-- whole, run it again.
--
-- ORDER: after 20261231240000, before the new site. The live site and the installed apps keep working: they never send the parameter, they get the
-- refusal they know, and they show the closed day as «Не работает», as any absence. The new site on the old database: everything as
-- today, the list is empty, only «Закрыть и решить позже» answers an error.
--
-- Rollback (the site first). Absences already accepted stay and keep the day closed; the bookings on them stay too, without the list:
--   run select public.bookings_to_decide(owner, biz) for the businesses concerned before, and settle what it names.
--   re-run enqueue_booking_reminders of 20261213090100, publish_staff_schedule, replace_branch_schedule, transfer_staff_home and
--     guard_staff_absence_booking of 20261231240000, check_explicit_schedule_booking of 20261223090000 (create or replace);
--   drop function public.create_staff_absence(uuid, uuid, uuid, date, date, text, boolean, boolean), then re-run its create function of
--     20261224090100, revoke all on it from public, anon, authenticated and grant execute on it to service_role;
--   drop function public.bookings_to_decide(uuid, uuid, uuid), public.booking_day_closed(uuid),
--     private.schedule_keeps_booking(uuid, uuid, timestamptz, timestamptz), private.booking_on_closed_day(uuid, uuid, timestamptz, timestamptz);
--   alter table public.staff_time_off drop constraint staff_time_off_open_bookings_absence, drop column open_bookings_accepted;
--   then supabase migration repair --status reverted 20261231280000 and regenerate the types.
--
-- Probe after applying: scripts/sql/probe-close-day-later.sql (synthetic rows only, always rolled back).
begin;
set local lock_timeout = '800ms'; -- below deadlock_timeout: the migration gives way first, not a user's command
set local statement_timeout = '30s';

-- ---------------------------------------------------------------- 1. a closed day, and the plan under it
create function private.booking_on_closed_day(p_staff uuid, p_biz uuid, p_start timestamptz, p_end timestamptz) returns boolean
    language sql stable set search_path = pg_catalog, public
as $$
    select exists (
        select 1 from public.staff_time_off t join public.businesses z on z.id = p_biz
         where t.staff_id = p_staff and t.cancelled_at is null
           and p_start < ((t.date_to + 1)::timestamp at time zone coalesce(nullif(btrim(z.tz), ''), 'Asia/Bishkek'))
           and p_end > (t.date_from::timestamp at time zone coalesce(nullif(btrim(z.tz), ''), 'Asia/Bishkek')))
$$;

create function private.schedule_keeps_booking(p_staff uuid, p_branch uuid, p_start timestamptz, p_end timestamptz) returns boolean
    language plpgsql stable set search_path = pg_catalog, public
as $$
declare d jsonb; day date; tz text; a timestamp; z timestamp; biz uuid;
begin
    if public.schedule_contains_booking(p_staff, p_branch, p_start, p_end) then return true; end if;
    select s.biz_id, coalesce(b.tz, 'Asia/Bishkek') into biz, tz from public.staff s join public.businesses b on b.id = s.biz_id where s.id = p_staff;
    if biz is null or not private.booking_on_closed_day(p_staff, biz, p_start, p_end) then return false; end if;
    a := p_start at time zone tz; z := p_end at time zone tz; day := a::date;
    select p.planned into d from private.schedule_planned_days(array[p_staff], day, day, true) p;
    -- The question of schedule_contains_booking, asked of the day as if there were no absence.
    return coalesce((d ->> 'branch_id')::uuid = p_branch and z > a and z::date = day
        and exists (select 1 from jsonb_array_elements(d -> 'intervals') w
            where day + (w ->> 'start')::time <= a and day + (w ->> 'end')::time >= z)
        and not exists (select 1 from jsonb_array_elements(d -> 'breaks') w
            where tsrange(day + (w ->> 'start')::time, day + (w ->> 'end')::time, '[)') && tsrange(a, z, '[)')), false);
end;
$$;
revoke all on function private.booking_on_closed_day(uuid, uuid, timestamptz, timestamptz),
    private.schedule_keeps_booking(uuid, uuid, timestamptz, timestamptz) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 2. a week or a day, branch hours, transfer
CREATE OR REPLACE FUNCTION public.publish_staff_schedule(p_staff uuid, p_biz uuid, p_actor uuid, p_expected_revision bigint, p_kind text, p_from date, p_branch uuid, p_days jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare st record; tz text; rev bigint; k text; conflicts jsonb; conflicts_total int; created_id uuid; weekday int;
begin
    if not public.schedule_actor_can_manage(p_actor,p_biz) then raise exception 'SCHEDULE_FORBIDDEN'; end if;
    -- Serializes competing publications and booking writes for this employee.
    select * into st from public.staff where id=p_staff and biz_id=p_biz for update;
    if not found or not st.is_active then raise exception 'SCHEDULE_NOT_FOUND'; end if;
    select coalesce(b.tz,'Asia/Bishkek') into tz from public.businesses b where b.id=p_biz;
    if p_from is null or p_from<(now() at time zone tz)::date or p_kind not in ('week','day')
        or p_kind is null or p_days is null or jsonb_typeof(p_days)<>'object' then raise exception 'SCHEDULE_INVALID'; end if;
    if not exists(select 1 from public.branches where id=p_branch and biz_id=p_biz and is_active)
        then raise exception 'SCHEDULE_INVALID_BRANCH'; end if;
    select coalesce(max(revision),0) into rev from public.staff_schedule_versions where staff_id=p_staff;
    if p_expected_revision is distinct from rev then raise exception 'SCHEDULE_STALE'; end if;
    if (select count(*) from jsonb_object_keys(p_days))<>(case when p_kind='week' then 7 else 1 end)
        then raise exception 'SCHEDULE_INVALID'; end if;
    foreach k in array (case when p_kind='week' then array['1','2','3','4','5','6','7'] else array['day'] end) loop
        perform public.schedule_validate_day(p_days->k);
        weekday := case when p_kind='day' then extract(dow from p_from)::int else k::int % 7 end;
        if exists(select 1 from jsonb_array_elements(p_days->k->'intervals') work where not exists(
            select 1 from public.branch_working_hours h cross join lateral jsonb_array_elements(h.intervals) bounds
            where h.biz_id=p_biz and h.branch_id=p_branch and h.day_of_week=weekday
                and bounds->>'start'<=work->>'start' and bounds->>'end'>=work->>'end'))
        then raise exception 'SCHEDULE_OUTSIDE_BRANCH_HOURS'; end if;
    end loop;
    -- Nested transaction: failed conflict preview rolls back the candidate version.
    begin
        insert into public.staff_schedule_versions(staff_id,biz_id,branch_id,kind,effective_from,days,revision,created_by)
        values(p_staff,p_biz,p_branch,p_kind,p_from,p_days,rev+1,p_actor) returning id into created_id;
        select jsonb_agg(jsonb_build_object('id',c.id,'start_at',c.start_at,'end_at',c.end_at) order by c.start_at,c.id)
            filter (where c.n<=20), count(*) into conflicts, conflicts_total
        from (select b.id,b.start_at,b.end_at,row_number() over (order by b.start_at,b.id) n
            from public.bookings b where b.staff_id=p_staff and b.biz_id=p_biz
            and (b.status::text in ('confirmed','paid') or (b.status::text='hold' and b.expires_at>now()))
            and (b.start_at at time zone tz)::date>=p_from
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
$function$;

CREATE OR REPLACE FUNCTION public.replace_branch_schedule(p_biz uuid, p_branch uuid, p_actor uuid, p_days jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare item jsonb; blocking uuid[];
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
    select array_agg(b.id order by b.start_at,b.id) into blocking from public.bookings b where b.biz_id=p_biz and b.branch_id=p_branch and b.end_at>now()
        and (b.status::text in ('confirmed','paid') or (b.status::text='hold' and b.expires_at>now()))
        and exists(select 1 from public.staff_schedule_versions v where v.staff_id=b.staff_id)
        and not private.schedule_keeps_booking(b.staff_id,b.branch_id,b.start_at,b.end_at);
    if blocking is not null then
        raise exception 'SCHEDULE_BOOKING_CONFLICT' using detail=private.schedule_conflict_detail(blocking); end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.transfer_staff_home(p_staff uuid, p_biz uuid, p_actor uuid, p_expected_branch uuid, p_target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare st record; today date; tz text; blocking uuid[];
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
    select array_agg(b.id order by b.start_at,b.id) into blocking from public.bookings b where b.staff_id=p_staff and b.end_at>now()
        and (b.status::text in ('confirmed','paid') or (b.status::text='hold' and b.expires_at>now()))
        and not private.schedule_keeps_booking(p_staff,b.branch_id,b.start_at,b.end_at);
    if blocking is not null then
        raise exception 'SCHEDULE_BOOKING_CONFLICT' using detail=private.schedule_conflict_detail(blocking); end if;
    return jsonb_build_object('note','HOME_BRANCH_CHANGED_SCHEDULE_PRESERVED');
end;
$function$;

-- ---------------------------------------------------------------- 3. a booking lands on a day
CREATE OR REPLACE FUNCTION public.check_explicit_schedule_booking() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare business_tz text; stays boolean:=false; confirms boolean:=false;
begin
    if TG_OP='UPDATE' then
        -- 20261231280000: the booking keeps its master and lies inside its own time (a visit that ended earlier): it lands nowhere new.
        stays:=old.status::text in ('hold','confirmed','paid') and new.staff_id=old.staff_id and new.branch_id is not distinct from old.branch_id
            and new.start_at>=old.start_at and new.end_at<=old.end_at and new.start_at<new.end_at;
        confirms:=old.status::text='hold' and new.status::text in ('confirmed','paid');
    end if;
    perform 1 from public.staff where id=new.staff_id for update;
    if new.status::text in ('hold','confirmed','paid')
        and (TG_OP='INSERT' or confirms or (not stays and (new.start_at is distinct from old.start_at or new.end_at is distinct from old.end_at
             or new.staff_id is distinct from old.staff_id
             or old.status::text not in ('hold','confirmed','paid'))))
    then
        business_tz:=coalesce((select nullif(btrim(b.tz),'') from public.businesses b where b.id=new.biz_id),'Asia/Bishkek');
        if exists(select 1 from public.staff_time_off t where t.staff_id=new.staff_id and t.cancelled_at is null
            and new.start_at<((t.date_to+1)::timestamp at time zone business_tz)
            and new.end_at>(t.date_from::timestamp at time zone business_tz))
            then raise exception 'SCHEDULE_OUTSIDE_WORKING_HOURS'; end if;
    end if;
    if new.status::text in ('hold','confirmed','paid')
        and exists(select 1 from public.staff_schedule_versions where staff_id=new.staff_id)
        and (TG_OP='INSERT' or (not stays and (new.start_at is distinct from old.start_at or new.end_at is distinct from old.end_at
             or new.staff_id is distinct from old.staff_id or new.branch_id is distinct from old.branch_id))
             or (new.status::text in ('confirmed','paid') and old.status::text not in ('confirmed','paid')))
    then
        if not public.schedule_contains_booking(new.staff_id,new.branch_id,new.start_at,new.end_at)
            then raise exception 'SCHEDULE_OUTSIDE_WORKING_HOURS'; end if;
        if exists(select 1 from public.bookings b where b.staff_id=new.staff_id and b.id is distinct from new.id
            and (b.status::text in ('confirmed','paid') or (b.status::text='hold' and b.expires_at>now()))
            and tstzrange(b.start_at,b.end_at,'[)') && tstzrange(new.start_at,new.end_at,'[)'))
            then raise exception 'SCHEDULE_SLOT_TAKEN'; end if;
    end if;
    return new;
end;
$$;

-- ---------------------------------------------------------------- 4. an absence over live bookings
CREATE OR REPLACE FUNCTION public.guard_staff_absence_booking()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 declare business_tz text; blocking uuid[];
 begin
 if tg_op='UPDATE' then
 if old.cancelled_at is not null or new.cancelled_at is null or new.cancelled_by is null or (to_jsonb(new)-'cancelled_at'-'cancelled_by') is distinct from (to_jsonb(old)-'cancelled_at'-'cancelled_by') then raise exception 'SCHEDULE_INVALID'; end if;
 else
 if new.cancelled_at is not null or new.cancelled_by is not null then raise exception 'SCHEDULE_INVALID'; end if;
 end if;
 perform 1 from public.staff where id=new.staff_id and biz_id=new.biz_id for update;
 if not found then raise exception 'SCHEDULE_NOT_FOUND'; end if;
 if tg_op='UPDATE' then return new; end if;
 if new.date_from is null or new.date_to is null or new.date_to<new.date_from then raise exception 'SCHEDULE_INVALID'; end if;
 if exists(select 1 from public.staff_time_off t where t.staff_id=new.staff_id and t.biz_id=new.biz_id and t.cancelled_at is null and t.date_from<=new.date_to and t.date_to>=new.date_from) then raise exception 'SCHEDULE_ABSENCE_OVERLAP'; end if;
 select coalesce(tz,'Asia/Bishkek') into business_tz from public.businesses where id=new.biz_id;
 select array_agg(b.id order by b.start_at,b.id) into blocking from public.bookings b where b.staff_id=new.staff_id and b.biz_id=new.biz_id and (b.status::text in ('confirmed','paid') or (b.status::text='hold' and b.expires_at>now())) and b.end_at>now() and b.start_at<((new.date_to+1)::timestamp at time zone business_tz) and b.end_at>(new.date_from::timestamp at time zone business_tz);
 if blocking is null then new.open_bookings_accepted:=false;
 elsif not new.open_bookings_accepted then raise exception 'SCHEDULE_BOOKING_CONFLICT' using detail=private.schedule_conflict_detail(blocking);
 elsif not public.schedule_actor_can_manage(new.created_by,new.biz_id) then raise exception 'SCHEDULE_FORBIDDEN';
 end if;
 return new;
 end $function$;

-- ---------------------------------------------------------------- 5. the command
drop function public.create_staff_absence(uuid, uuid, uuid, date, date, text, boolean);
create function public.create_staff_absence(p_actor uuid, p_biz uuid, p_staff uuid, p_from date, p_to date, p_reason text,
                                            p_confirm_over_rule boolean default false, p_close_with_bookings boolean default false)
returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare
    st public.staff%rowtype;
    v_window jsonb;
    v_today date;
    v_current date;
    v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
    v_enabled boolean;
    v_days jsonb;
    v_occupied jsonb := '[]'::jsonb;
    v_week date;
    v_links private.day_off_link[];
    v_group uuid[];
    v_row public.staff_time_off%rowtype;
    v_over jsonb := '[]'::jsonb;
    v_open integer := 0;
begin
    if p_actor is null or p_biz is null or p_staff is null or p_from is null or p_to is null then
        raise exception using errcode = '22023', message = 'DAY_OFF_INVALID';
    end if;
    if not public.schedule_actor_can_manage(p_actor, p_biz) then
        raise exception using errcode = '42501', message = 'DAY_OFF_FORBIDDEN';
    end if;
    if not exists (select 1 from public.staff where id = p_staff and biz_id = p_biz and is_active) then
        raise exception using errcode = 'P0002', message = 'DAY_OFF_NOT_FOUND';
    end if;
    v_window := private.day_off_window(p_biz);
    v_today := (v_window ->> 'today')::date;
    v_current := (v_window ->> 'current_week_start')::date;
    if p_from < v_today or p_to < p_from or p_to - p_from > 365 or length(coalesce(p_reason, '')) > 240 then
        raise exception using errcode = '22023', message = 'DAY_OFF_INVALID';
    end if;
    v_enabled := exists (select 1 from public.day_off_settings where biz_id = p_biz and enabled);
    if v_enabled then
        -- 1. Every lock row of the business (a vacation spans weeks whose groups differ), then the master.
        perform private.day_off_lock_branches(p_biz, array(select b.id from public.branches b where b.biz_id = p_biz));
        select * into st from public.staff where id = p_staff and biz_id = p_biz for update;
        if not found or st.is_active is not true then raise exception using errcode = 'P0002', message = 'DAY_OFF_NOT_FOUND'; end if;
        -- 2. The master's own picked days in the range.
        select jsonb_agg(c.day order by c.day) into v_days from public.staff_day_off_claims c
         where c.staff_id = p_staff and c.status = 'active' and c.day between p_from and p_to;
        if v_days is not null then return jsonb_build_object('ok', false, 'error', 'DAY_OFF_OVERLAP', 'days', v_days); end if;
        -- 3. Days the master's group is occupied: full occupancy in W and W+1, claims and places later on
        --    (the group of W+1 stands for later weeks).
        v_week := private.day_off_week_start(p_from);
        while v_week <= least(private.day_off_week_start(p_to), v_current + 7) loop
            v_links := private.day_off_links(p_biz, v_week);
            v_group := private.day_off_group_of(v_links, st.branch_id);
            v_occupied := v_occupied || coalesce((select jsonb_agg(jsonb_build_object('date', o.day, 'occupants', o.occupants) order by o.day)
                from private.day_off_occupancy(p_biz, v_links, v_group, greatest(p_from, v_week), least(p_to, v_week + 6), p_staff) o), '[]'::jsonb);
            v_week := v_week + 7;
        end loop;
        if p_to >= v_current + 14 then
            if v_links is null or v_week <> v_current + 14 then
                v_links := private.day_off_links(p_biz, v_current + 7);
                v_group := private.day_off_group_of(v_links, st.branch_id);
            end if;
            v_occupied := v_occupied || coalesce((select jsonb_agg(jsonb_build_object('date', o.day, 'occupants', o.occupants) order by o.day)
                from private.day_off_occupancy(p_biz, v_links, v_group, greatest(p_from, v_current + 14), p_to, p_staff, false, false) o), '[]'::jsonb);
        end if;
        if jsonb_array_length(v_occupied) > 0 then
            if not coalesce(p_confirm_over_rule, false) then
                return jsonb_build_object('ok', false, 'error', 'DAY_OFF_OCCUPIED', 'days', v_occupied);
            end if;
            select coalesce(jsonb_agg(d -> 'date'), '[]'::jsonb) into v_over from jsonb_array_elements(v_occupied) d;
        end if;
    end if;
    -- 4. The absence (guard_staff_absence_booking: overlaps and bookings raise as before).
    --    20261231280000: p_close_with_bookings lets the absence stand over live bookings; they are counted after the insert, under
    --    the master's lock, so the number also has the ones made while the manager was reading the refusal.
    insert into public.staff_time_off (biz_id, staff_id, date_from, date_to, reason, kind, created_by, open_bookings_accepted)
    values (p_biz, p_staff, p_from, p_to, v_reason, 'absence', p_actor, coalesce(p_close_with_bookings, false)) returning * into v_row;
    if v_row.open_bookings_accepted then
        select count(*) into v_open from public.bookings b
         where b.staff_id = p_staff and b.biz_id = p_biz and b.status = 'confirmed' and b.end_at > now()
           and private.booking_on_closed_day(b.staff_id, b.biz_id, b.start_at, b.end_at)
           and b.start_at < ((p_to + 1)::timestamp at time zone (v_window ->> 'time_zone'))
           and b.end_at > (p_from::timestamp at time zone (v_window ->> 'time_zone'));
    end if;
    if jsonb_array_length(v_over) > 0 then
        insert into public.staff_day_off_log (biz_id, staff_id, day, action, actor, actor_is_manager, frozen, forced, details)
        values (p_biz, p_staff, p_from, 'absence_over_rule', p_actor, true, p_from < (v_window ->> 'next_week_start')::date, true,
                jsonb_build_object('date_from', p_from, 'date_to', p_to,
                    'days', (select coalesce(jsonb_agg(e), '[]'::jsonb) from (select e from jsonb_array_elements(v_over) e limit 60) x)));
    end if;
    return jsonb_build_object('ok', true, 'id', v_row.id, 'date_from', v_row.date_from, 'date_to', v_row.date_to, 'reason', v_row.reason,
        'kind', v_row.kind, 'created_at', v_row.created_at, 'cancelled_at', v_row.cancelled_at, 'over_rule_days', v_over,
        'open_bookings', v_open);
end;
$$;
revoke all on function public.create_staff_absence(uuid, uuid, uuid, date, date, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.create_staff_absence(uuid, uuid, uuid, date, date, text, boolean, boolean) to service_role;

-- ---------------------------------------------------------------- 6. reminders
create or replace function public.enqueue_booking_reminders(p_limit integer default 200)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare v_count integer;
begin
    if p_limit is null or p_limit not between 1 and 1000 then
        raise exception 'INVALID_REMINDER_LIMIT' using errcode='22023';
    end if;
    with windows(event_type, lead_time, min_lead) as (values
        ('reminder_24h', interval '24 hours', interval '2 hours'),
        ('reminder_2h', interval '2 hours', interval '15 minutes')
    ), due as (
        select b.id, b.notification_revision, w.event_type
        from windows w
        join public.bookings b on b.status = 'confirmed'
            and b.start_at > now() + w.min_lead and b.start_at <= now() + w.lead_time
        where b.created_at <= b.start_at - w.lead_time
          and b.source is distinct from 'walk_in'
          -- 20261231280000: the master does not work that day and nobody has decided yet what happens to the visit.
          and not private.booking_on_closed_day(b.staff_id, b.biz_id, b.start_at, b.end_at)
          and not exists (select 1 from public.booking_notification_outbox o
              where o.booking_id = b.id and o.booking_revision = b.notification_revision
                and (o.event_type = w.event_type
                     or (o.event_type = 'confirm' and o.created_at > b.start_at - w.lead_time)))
        order by b.start_at
        limit p_limit
    )
    insert into public.booking_notification_outbox(booking_id, booking_revision, event_type)
        select id, notification_revision, event_type from due
        on conflict (booking_id, booking_revision, event_type) do nothing;
    get diagnostics v_count = row_count;
    return v_count;
end;
$function$;

create function public.booking_day_closed(p_booking_id uuid) returns boolean
    language sql stable security definer set search_path = pg_catalog, public
as $$
    select coalesce((select private.booking_on_closed_day(b.staff_id, b.biz_id, b.start_at, b.end_at) from public.bookings b where b.id = p_booking_id), false)
$$;
revoke all on function public.booking_day_closed(uuid) from public, anon, authenticated;
grant execute on function public.booking_day_closed(uuid) to service_role;
comment on function public.booking_day_closed(uuid) is
    'The master does not work on the day of this booking: no reminder goes to the client. Service role only (20261231280000).';

-- ---------------------------------------------------------------- 7. «Нужно решить»
create function public.bookings_to_decide(p_actor uuid, p_biz uuid, p_staff uuid default null) returns jsonb
    language sql stable security definer set search_path = pg_catalog, public
as $$
    with open as materialized (
        select b.id, b.staff_id, b.branch_id, b.start_at, b.source = 'walk_in' as queue, private.booking_move_refusal(b) is null as can_move
          from public.bookings b
         where b.biz_id = p_biz and b.status = 'confirmed' and b.end_at > now() and (p_staff is null or b.staff_id = p_staff)
           and b.staff_id in (select t.staff_id from public.staff_time_off t where t.biz_id = p_biz and t.cancelled_at is null)
           and private.booking_on_closed_day(b.staff_id, b.biz_id, b.start_at, b.end_at)
           and private.booking_team_access(p_actor, b.biz_id, b.branch_id)
    )
    select jsonb_build_object('total', (select count(*) from open), 'bookings', coalesce((
        select jsonb_agg(r.value || jsonb_build_object('staff_id', o.staff_id, 'queue', o.queue, 'can_move', o.can_move,
                   'branch_name', (select br.name from public.branches br where br.id = o.branch_id)) order by o.start_at, o.id)
          from jsonb_array_elements(public.schedule_conflict_bookings(p_actor, p_biz,
                   array(select f.id from open f order by f.start_at, f.id limit 20))) r
          join open o on o.id = (r.value ->> 'id')::uuid), '[]'::jsonb))
$$;
revoke all on function public.bookings_to_decide(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.bookings_to_decide(uuid, uuid, uuid) to service_role;
comment on function public.bookings_to_decide(uuid, uuid, uuid) is
    'Live bookings on a day their master does not work («Нужно решить»), for the managers of their branch. Service role only (20261231280000).';

-- ---------------------------------------------------------------- 8. the mark
alter table public.staff_time_off add column open_bookings_accepted boolean not null default false,
    add constraint staff_time_off_open_bookings_absence check (not open_bookings_accepted or kind = 'absence');
comment on column public.staff_time_off.open_bookings_accepted is
    'A manager closed these days over live bookings and settles them later (create_staff_absence, p_close_with_bookings). 20261231280000.';

commit;
