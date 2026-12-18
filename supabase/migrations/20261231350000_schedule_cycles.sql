-- Step 7 of docs/design/SCHEDULE_SIMPLIFICATION.md, part 1 of 2: a regular schedule may be a shift cycle (2/2, 3/3 or the
-- owner's own N days), not only a week.
--
-- 1. public.staff_schedule_versions.cycle_length smallint null. Null: the regular week as before (days keyed by ISO weekday
--    '1'..'7'). 2..28: a cycle of that many days, days keyed '1'..'N', day 1 being effective_from; the day of the cycle on a date
--    is (date - effective_from) % N + 1. Only a regular schedule (kind 'week') has one (check staff_schedule_versions_cycle).
--    Adding a nullable column without a default rewrites nothing; the check reads the table once (a few thousand rows).
-- 2. public.publish_staff_schedule gets p_cycle_length smallint default null. A call without it (the live site, the installed
--    apps, every caller of today) publishes exactly as before. With it (kind 'week' only, 2..28) the days must be '1'..'N';
--    each working range must lie inside the branch's opening hours of some weekday: a cycle day falls on every weekday in turn
--    and is cut to the branch's hours of its date when read (part 2), as a week day is. The refusals now carry SQLSTATEs
--    (22023 invalid, 42501 forbidden, P0002 not found, PT409 stale) instead of P0001; the messages are unchanged, the site
--    reads the messages. Never 40001/40P01 (PostgREST retries those without end).
--    The signature changes, so the function is dropped and created again with the grants it had (service_role only).
--
-- Part 2 (20261231350100_schedule_cycle_days.sql) teaches the readers the cycle: both copies of the day calculation, the week
-- form and the permanent transfer. Apply the two files together, this one first: until part 2 is in, a cycle published here
-- would be read as a week. The site sends a cycle only when the owner picks «Сменный»; nothing sends one before the new site.
--
-- Locks: ACCESS EXCLUSIVE on staff_schedule_versions for the column and the check (milliseconds); lock_timeout 800 ms
-- (supabase/APPLY_MIGRATIONS.md): if busy, the file rolls back whole, run it again.
-- Order: after 20261231340200, before 20261231350100. The live site on this database: unchanged (it never sends the cycle).
--
-- Rollback (after rolling back 20261231350100):
--   delete from public.staff_schedule_versions where cycle_length is not null;  -- only if cycles were saved: they would be
--     read as weeks (their days '1'..'N' as weekdays); the master then falls back to the week saved before the cycle
--   drop function public.publish_staff_schedule(uuid, uuid, uuid, bigint, text, date, uuid, jsonb, smallint);
--   re-run the block of public.publish_staff_schedule(uuid,uuid,uuid,bigint,text,date,uuid,jsonb) from
--     git show 78b118f4:supabase/generated/function-definitions.sql
--   revoke all on function public.publish_staff_schedule(uuid, uuid, uuid, bigint, text, date, uuid, jsonb) from public, anon, authenticated;
--   grant execute on function public.publish_staff_schedule(uuid, uuid, uuid, bigint, text, date, uuid, jsonb) to service_role;
--   alter table public.staff_schedule_versions drop constraint staff_schedule_versions_cycle, drop column cycle_length;
--   supabase migration repair --status reverted 20261231350000
--
-- Probe after applying both parts: scripts/sql/probe-schedule-step7.sql (synthetic rows only, always rolled back).
begin;
set local lock_timeout = '800ms'; -- below deadlock_timeout: the migration gives way first, not a user's command
set local statement_timeout = '30s';

alter table public.staff_schedule_versions
    add column cycle_length smallint,
    add constraint staff_schedule_versions_cycle check (cycle_length is null or (kind = 'week' and cycle_length between 2 and 28));

comment on column public.staff_schedule_versions.cycle_length is
    'Null: a regular week, days keyed by ISO weekday 1..7. 2..28: a shift cycle of that many days, days keyed 1..N, day 1 on effective_from (20261231350000).';

drop function public.publish_staff_schedule(uuid, uuid, uuid, bigint, text, date, uuid, jsonb);

create function public.publish_staff_schedule(p_staff uuid, p_biz uuid, p_actor uuid, p_expected_revision bigint, p_kind text, p_from date,
    p_branch uuid, p_days jsonb, p_cycle_length smallint default null)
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

alter function public.publish_staff_schedule(uuid, uuid, uuid, bigint, text, date, uuid, jsonb, smallint) owner to postgres;
revoke all on function public.publish_staff_schedule(uuid, uuid, uuid, bigint, text, date, uuid, jsonb, smallint) from public, anon, authenticated;
grant execute on function public.publish_staff_schedule(uuid, uuid, uuid, bigint, text, date, uuid, jsonb, smallint) to service_role;

commit;
