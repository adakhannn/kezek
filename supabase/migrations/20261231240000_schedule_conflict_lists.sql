-- A schedule change refused because of clients' bookings says which bookings (step 3 of docs/design/SCHEDULE_SIMPLIFICATION.md):
-- an absence, a regular week, a single day, the opening hours of a branch, the transfer of a master to another branch.
-- Functions only: no table, no data, no slot rule and neither copy of the day calculation changes.
--
-- 1. private.schedule_conflict_detail(ids): {"total": n, "ids": [the first 20]} for the DETAIL of SCHEDULE_BOOKING_CONFLICT. Ids
--    only: DETAIL is written to the database log, where a client's name must not be.
-- 2. public.schedule_conflict_bookings(actor, biz, ids): the rows to show for those ids: client, time with the zone of the business, services, master. Only
--    the bookings the actor may open (private rule of every booking command, _internal_booking_actor_allowed: a manager of the
--    business, the admin of the booking's branch, its own master). At most 20. Service role only.
-- 3. publish_staff_schedule (and reset_staff_schedule_day, which calls it): the first 20 conflicts by time and their full count in
--    'total'. Before: every conflict, in no order, without a count. The rows keep id, start_at and end_at.
-- 4. replace_branch_schedule, transfer_staff_home, guard_staff_absence_booking (trigger of staff_time_off): the same refusal with
--    the DETAIL of 1. The same bookings block as before; the message is unchanged, so claim_day_off still recognises it.
--    Bodies: 20261009110000 (publish, absence), 20261223100000 (branch, transfer); nothing else in them is touched.
--
-- Grants: create or replace keeps the owner and the grants of the four; 1 belongs to its definer callers, 2 is for service_role.
-- Locks: none on tables. lock_timeout 800 ms (supabase/APPLY_MIGRATIONS.md): if busy, the file rolls back whole, run it again.
-- Order: any. The live site on this database ignores DETAIL and 'total'. The new site on the old database shows the week and day
-- lists without names and the other refusals as a text, as today.
--
-- Rollback: re-run publish_staff_schedule and guard_staff_absence_booking of 20261009110000_prod_baseline.sql and
--   replace_branch_schedule and transfer_staff_home of 20261223100000 as create or replace;
--   drop function public.schedule_conflict_bookings(uuid, uuid, uuid[]); drop function private.schedule_conflict_detail(uuid[]);
--   then supabase migration repair --status reverted 20261231240000 and regenerate the types.
--
-- Probe after applying: scripts/sql/probe-schedule-conflict-lists.sql (synthetic rows only, always rolled back).
begin;
set local lock_timeout = '800ms'; -- below deadlock_timeout: the migration gives way first, not a user's command
set local statement_timeout = '30s';

-- ---------------------------------------------------------------- 1. which bookings block, without personal data
create function private.schedule_conflict_detail(p_ids uuid[]) returns text
    language sql immutable set search_path = pg_catalog
as $$
    select jsonb_build_object('total', cardinality(p_ids), 'ids', to_jsonb(p_ids[1:20]))::text
$$;
revoke all on function private.schedule_conflict_detail(uuid[]) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 2. the rows of the list
create function public.schedule_conflict_bookings(p_actor uuid, p_biz uuid, p_ids uuid[]) returns jsonb
    language sql stable security definer set search_path = pg_catalog, public
as $$
    select coalesce(jsonb_agg(jsonb_build_object(
               'id', x.id, 'start_at', x.start_at, 'end_at', x.end_at,
               'timezone', x.timezone, 'client_name', x.client_name, 'staff_name', x.staff_name, 'services', x.services) order by x.start_at, x.id), '[]'::jsonb)
      from (select b.id, b.start_at, b.end_at, coalesce(z.tz, 'Asia/Bishkek') as timezone, st.full_name as staff_name,
                   coalesce(nullif(btrim(b.client_name), ''), nullif(btrim(p.full_name), '')) as client_name,
                   coalesce((select jsonb_agg(jsonb_build_object('name_ru', s.name_ru, 'name_ky', s.name_ky, 'name_en', s.name_en)
                                       order by bs.order_index nulls last, bs.id)
                               from public.booking_services bs join public.services s on s.id = bs.service_id where bs.booking_id = b.id),
                            (select jsonb_build_array(jsonb_build_object('name_ru', s.name_ru, 'name_ky', s.name_ky, 'name_en', s.name_en))
                               from public.services s where s.id = b.service_id), '[]'::jsonb) as services
              from public.bookings b
              join public.businesses z on z.id = b.biz_id
              left join public.staff st on st.id = b.staff_id
              left join public.profiles p on p.id = b.client_id
             where b.id = any(p_ids) and b.biz_id = p_biz
               and public._internal_booking_actor_allowed(p_actor, b.biz_id, b.branch_id, b.staff_id)
             order by b.start_at, b.id limit 20) x
$$;
revoke all on function public.schedule_conflict_bookings(uuid, uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.schedule_conflict_bookings(uuid, uuid, uuid[]) to service_role;
comment on function public.schedule_conflict_bookings(uuid, uuid, uuid[]) is
    'The bookings that stopped a schedule change, as the list of the refusal shows them: only those the actor may open, at most 20. Service role only (20261231240000).';

-- ---------------------------------------------------------------- 3. a week or a day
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
            and not public.schedule_contains_booking(p_staff,b.branch_id,b.start_at,b.end_at)) c;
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

-- ---------------------------------------------------------------- 4. branch hours, transfer, absence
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
        and not public.schedule_contains_booking(b.staff_id,b.branch_id,b.start_at,b.end_at);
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
        and not public.schedule_contains_booking(p_staff,b.branch_id,b.start_at,b.end_at);
    if blocking is not null then
        raise exception 'SCHEDULE_BOOKING_CONFLICT' using detail=private.schedule_conflict_detail(blocking); end if;
    return jsonb_build_object('note','HOME_BRANCH_CHANGED_SCHEDULE_PRESERVED');
end;
$function$;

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
 if blocking is not null then raise exception 'SCHEDULE_BOOKING_CONFLICT' using detail=private.schedule_conflict_detail(blocking); end if;
 return new;
 end $function$;

commit;
