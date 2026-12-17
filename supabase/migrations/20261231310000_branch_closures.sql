-- A branch closed for dates: a holiday, a repair, no electricity (step 4 of docs/design/SCHEDULE_SIMPLIFICATION.md). Nothing is closed
-- until somebody asks for it: with an empty table every function below answers exactly as before.
--
-- The closure is a row of its own, over the schedules: no week, day, absence or branch hours is changed, so opening the branch again gives
-- back exactly what was there. It is applied in ONE place, schedule_effective_day, after the branch of that day is known: old rules
-- and a master sent from another branch are covered, a master who works elsewhere that day is not. Slots, public availability, queue,
-- moves, holds, shifts and the assistants all read that function. The plan under the closure (schedule_planned_day and its set-based copy
-- private.schedule_planned_days) is left alone on purpose: day-off links count the planned day, and a branch must not look like a fixed
-- day off of all its masters.
--
-- 1. public.branch_closures. No grants to anybody, service_role included: everything goes through the functions below. Active closures of one
--    branch never overlap (exclusion constraint).
-- 2. private.branch_closure_on(branch, day): until when (closures that follow each other count as one) and the words for clients.
--    private.booking_in_closed_branch: the booking overlaps a closure of its branch, days in the time zone of the business.
-- 3. schedule_effective_day (body of 20261223100000): a closed day keeps its branch and source, loses the hours, and says branch_closed,
--    branch_closed_until, branch_closed_note. An absence still comes first: the day is free either way.
--    read_staff_schedule_draft (body of 20261009110000): the form of a day gets the plan, not the emptied day, or saving it would change the schedule.
-- 4. Latest bodies, all of 20261231280000; a closed branch is added beside the absence of the master:
--    private.schedule_keeps_booking, check_explicit_schedule_booking, enqueue_booking_reminders, booking_day_closed, bookings_to_decide
--    (rows also say branch_closed). 20261231290000 and 20261231300000 do not redefine any function rewritten here.
-- 5. Commands, only for who may change schedules (schedule_actor_can_manage):
--    close_branches(actor, biz, branches = all active, from, to, note, close_with_bookings = false): adds only the days that are not closed yet, so a
--      longer closure may overlap an older one. Live bookings refuse it (SCHEDULE_BOOKING_CONFLICT, the same detail as for an absence)
--      unless the manager accepts them; then they stay and are listed by bookings_to_decide.
--    open_branch_closures(actor, biz, ids): the rest of a closure that has started is opened from today, its past days stay closed.
--    branch_closures_for_manager(actor, biz), branch_closures_ahead(branches, from): the list of the cabinet and the one for clients.
--
-- Grants: create or replace keeps the owner and the grants; the private functions belong to their definer callers; the new public functions are
-- for service_role only. RLS is on without a policy.
-- Locks, until commit: SHARE ROW EXCLUSIVE on businesses and branches (foreign keys of a new empty table: nothing to check). Reads and bookings go
-- on; a change of a business or a branch waits for the commit, milliseconds. lock_timeout 800 ms (supabase/APPLY_MIGRATIONS.md): if busy,
-- the file rolls back whole, run it again.
--
-- ORDER: after 20261231280000 (and 20261231290000, 20261231300000), before the new site. The live site and the installed apps keep working: a closed
-- day is a day without hours for them. The new site on the old database: everything as today, the panel is not shown.
--
-- Rollback (the site first). Every closure is gone with it, the schedules under them are intact; first settle what bookings_to_decide names:
--   re-run schedule_effective_day of 20261223100000, read_staff_schedule_draft of 20261009110000, and private.schedule_keeps_booking,
--     check_explicit_schedule_booking, enqueue_booking_reminders, booking_day_closed, bookings_to_decide of 20261231280000 (all as create or replace);
--   drop function public.close_branches(uuid, uuid, uuid[], date, date, text, boolean), public.open_branch_closures(uuid, uuid, uuid[]),
--     public.branch_closures_for_manager(uuid, uuid), public.branch_closures_ahead(uuid[], date), private.branch_closure_on(uuid, date),
--     private.booking_in_closed_branch(uuid, uuid, timestamptz, timestamptz);
--   drop table public.branch_closures;
--   then supabase migration repair --status reverted 20261231310000 and regenerate the types.
--
-- Probe after applying: scripts/sql/probe-branch-closures.sql (synthetic rows only, always rolled back).
begin;
set local lock_timeout = '800ms'; -- below deadlock_timeout: the migration gives way first, not a user's command
set local statement_timeout = '30s';

-- ---------------------------------------------------------------- 1. the closures
create table public.branch_closures (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null references public.businesses(id) on delete cascade,
    branch_id uuid not null references public.branches(id) on delete cascade,
    date_from date not null,
    date_to date not null,
    public_note text,
    open_bookings_accepted boolean not null default false,
    created_by uuid,
    created_at timestamptz not null default now(),
    cancelled_at timestamptz,
    cancelled_by uuid,
    constraint branch_closures_dates check (date_from <= date_to),
    constraint branch_closures_note check (public_note is null or char_length(public_note) between 1 and 240),
    constraint branch_closures_no_overlap exclude using gist (branch_id with =, daterange(date_from, date_to, '[]') with &&)
        where (cancelled_at is null)
);
create index branch_closures_biz_idx on public.branch_closures (biz_id, date_to) where cancelled_at is null;
create index branch_closures_branch_idx on public.branch_closures (branch_id, date_to);
alter table public.branch_closures enable row level security;
revoke all on table public.branch_closures from public, anon, authenticated, service_role;
create trigger tenant_reference_guard before insert or update on public.branch_closures
    for each row execute function private.tenant_reference_guard('branch_id:branches');
comment on table public.branch_closures is
    'Days a branch is closed over any schedule (holiday, repair). Written by close_branches and open_branch_closures only; no direct grants. 20261231310000.';
comment on column public.branch_closures.public_note is 'Shown to clients and masters.';
comment on column public.branch_closures.open_bookings_accepted is 'A manager closed these days over live bookings and settles them later.';

-- ---------------------------------------------------------------- 2. a closed day
create function private.branch_closure_on(p_branch uuid, p_day date) returns jsonb
    language plpgsql stable set search_path = pg_catalog, public
as $$
declare v_until date; v_note text; v_next date;
begin
    select c.date_to, c.public_note into v_until, v_note from public.branch_closures c
        where c.branch_id = p_branch and c.cancelled_at is null and c.date_from <= p_day and c.date_to >= p_day;
    if not found then return null; end if;
    loop
        select c.date_to into v_next from public.branch_closures c
            where c.branch_id = p_branch and c.cancelled_at is null and c.date_from = v_until + 1;
        exit when not found;
        v_until := v_next;
    end loop;
    return jsonb_build_object('until', v_until, 'note', v_note);
end;
$$;

create function private.booking_in_closed_branch(p_branch uuid, p_biz uuid, p_start timestamptz, p_end timestamptz) returns boolean
    language sql stable set search_path = pg_catalog, public
as $$
    select exists (
        select 1 from public.branch_closures c join public.businesses z on z.id = p_biz
         where c.branch_id = p_branch and c.cancelled_at is null
           and p_start < ((c.date_to + 1)::timestamp at time zone coalesce(nullif(btrim(z.tz), ''), 'Asia/Bishkek'))
           and p_end > (c.date_from::timestamp at time zone coalesce(nullif(btrim(z.tz), ''), 'Asia/Bishkek')))
$$;
revoke all on function private.branch_closure_on(uuid, date), private.booking_in_closed_branch(uuid, uuid, timestamptz, timestamptz)
    from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 3. the day of a master
CREATE OR REPLACE FUNCTION public.schedule_effective_day(p_staff uuid, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare st record; v_day jsonb; v_closed jsonb;
begin
    select s.biz_id, s.branch_id, s.is_active, coalesce(b.tz,'Asia/Bishkek') as business_tz into st
        from public.staff s join public.businesses b on b.id=s.biz_id where s.id=p_staff;
    if not found then raise exception 'SCHEDULE_NOT_FOUND'; end if;
    if not st.is_active or exists(select 1 from public.staff_time_off t where t.staff_id=p_staff and t.biz_id=st.biz_id
        and t.cancelled_at is null and p_day between t.date_from and t.date_to) then
        return jsonb_build_object('date',p_day,'branch_id',st.branch_id,'tz',st.business_tz,
            'source',case when st.is_active then 'absence' else 'unconfigured' end,'intervals','[]'::jsonb,'breaks','[]'::jsonb);
    end if;
    v_day := public.schedule_planned_day(p_staff,p_day);
    -- 20261231310000: the branch of that day is closed. 'source' keeps its five values: the installed apps know no other.
    v_closed := private.branch_closure_on(coalesce((v_day->>'branch_id')::uuid,st.branch_id),p_day);
    if v_closed is null then return v_day; end if;
    return v_day||jsonb_build_object('intervals','[]'::jsonb,'breaks','[]'::jsonb,
        'branch_closed',true,'branch_closed_until',v_closed->'until','branch_closed_note',v_closed->'note');
end;
$function$;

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
        select * into v from public.staff_schedule_versions where staff_id=p_staff and kind='week'
            and effective_from<=p_day order by effective_from desc,revision desc limit 1;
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
$function$;

-- ---------------------------------------------------------------- 4. bookings on a closed day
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
    select p.planned into d from private.schedule_planned_days(array[p_staff], day, day, true) p;
    -- The question of schedule_contains_booking, asked of the day as if there were no absence and the branch were open.
    return coalesce((d ->> 'branch_id')::uuid = p_branch and z > a and z::date = day
        and exists (select 1 from jsonb_array_elements(d -> 'intervals') w
            where day + (w ->> 'start')::time <= a and day + (w ->> 'end')::time >= z)
        and not exists (select 1 from jsonb_array_elements(d -> 'breaks') w
            where tsrange(day + (w ->> 'start')::time, day + (w ->> 'end')::time, '[)') && tsrange(a, z, '[)')), false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.check_explicit_schedule_booking()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    -- 20261231310000: nothing new lands in a closed branch, with schedule versions or without. After the lock of the staff row,
    -- as the absence above: close_branches locks every master of the business before it looks for bookings.
    if new.status::text in ('hold','confirmed','paid')
        and (TG_OP='INSERT' or confirms or (not stays and (new.start_at is distinct from old.start_at or new.end_at is distinct from old.end_at
             or new.staff_id is distinct from old.staff_id or new.branch_id is distinct from old.branch_id
             or old.status::text not in ('hold','confirmed','paid'))))
        and private.booking_in_closed_branch(new.branch_id,new.biz_id,new.start_at,new.end_at)
        then raise exception 'SCHEDULE_OUTSIDE_WORKING_HOURS'; end if;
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
$function$;

CREATE OR REPLACE FUNCTION public.enqueue_booking_reminders(p_limit integer DEFAULT 200)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
          -- 20261231280000, 20261231310000: the master does not work that day, or the branch is closed, and nobody has decided yet what happens to the visit.
          and not private.booking_on_closed_day(b.staff_id, b.biz_id, b.start_at, b.end_at)
          and not private.booking_in_closed_branch(b.branch_id, b.biz_id, b.start_at, b.end_at)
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

CREATE OR REPLACE FUNCTION public.booking_day_closed(p_booking_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select coalesce((select private.booking_on_closed_day(b.staff_id, b.biz_id, b.start_at, b.end_at)
        or private.booking_in_closed_branch(b.branch_id, b.biz_id, b.start_at, b.end_at) from public.bookings b where b.id = p_booking_id), false)
$function$;

CREATE OR REPLACE FUNCTION public.bookings_to_decide(p_actor uuid, p_biz uuid, p_staff uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    with open as materialized (
        select b.id, b.staff_id, b.branch_id, b.start_at, b.source = 'walk_in' as queue, private.booking_move_refusal(b) is null as can_move,
               private.booking_in_closed_branch(b.branch_id, b.biz_id, b.start_at, b.end_at) as branch_closed
          from public.bookings b
         where b.biz_id = p_biz and b.status = 'confirmed' and b.end_at > now() and (p_staff is null or b.staff_id = p_staff)
           and (b.staff_id in (select t.staff_id from public.staff_time_off t where t.biz_id = p_biz and t.cancelled_at is null)
                or b.branch_id in (select c.branch_id from public.branch_closures c where c.biz_id = p_biz and c.cancelled_at is null))
           and (private.booking_on_closed_day(b.staff_id, b.biz_id, b.start_at, b.end_at)
                or private.booking_in_closed_branch(b.branch_id, b.biz_id, b.start_at, b.end_at))
           and private.booking_team_access(p_actor, b.biz_id, b.branch_id)
    )
    select jsonb_build_object('total', (select count(*) from open), 'bookings', coalesce((
        select jsonb_agg(r.value || jsonb_build_object('staff_id', o.staff_id, 'queue', o.queue, 'can_move', o.can_move, 'branch_closed', o.branch_closed,
                   'branch_name', (select br.name from public.branches br where br.id = o.branch_id)) order by o.start_at, o.id)
          from jsonb_array_elements(public.schedule_conflict_bookings(p_actor, p_biz,
                   array(select f.id from open f order by f.start_at, f.id limit 20))) r
          join open o on o.id = (r.value ->> 'id')::uuid), '[]'::jsonb))
$function$;

-- ---------------------------------------------------------------- 5. close, open, read
create function public.close_branches(p_actor uuid, p_biz uuid, p_branches uuid[], p_from date, p_to date, p_note text default null,
    p_close_with_bookings boolean default false) returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_today date; v_tz text; v_note text := nullif(btrim(p_note), ''); v_branches uuid[]; v_ids uuid[]; v_blocking uuid[];
begin
    if not public.schedule_actor_can_manage(p_actor, p_biz) then raise exception 'SCHEDULE_FORBIDDEN'; end if;
    select coalesce(nullif(btrim(z.tz), ''), 'Asia/Bishkek') into v_tz from public.businesses z where z.id = p_biz;
    v_today := (now() at time zone v_tz)::date;
    if p_from is null or p_to is null or p_to < p_from or p_from < v_today or p_to > v_today + 366 or char_length(v_note) > 240
        or cardinality(p_branches) = 0 then raise exception 'SCHEDULE_INVALID'; end if;
    -- The order of every schedule command: branches, then masters. NO KEY UPDATE: a booking holding a staff row still takes KEY SHARE here.
    perform 1 from public.branches b where b.biz_id = p_biz and b.is_active and (p_branches is null or b.id = any (p_branches)) order by b.id for no key update;
    select array_agg(b.id order by b.id) into v_branches from public.branches b
        where b.biz_id = p_biz and b.is_active and (p_branches is null or b.id = any (p_branches));
    if v_branches is null or cardinality(v_branches) <> (select count(distinct x) from unnest(coalesce(p_branches, v_branches)) x)
        then raise exception 'SCHEDULE_INVALID_BRANCH'; end if;
    -- A booking or a hold locks its master first and reads the closures after (check_explicit_schedule_booking).
    perform 1 from public.staff s where s.biz_id = p_biz order by s.id for update;
    with added as (
        insert into public.branch_closures (biz_id, branch_id, date_from, date_to, public_note, created_by)
        select p_biz, b, lower(r), upper(r) - 1, v_note, p_actor
          from unnest(v_branches) b
         cross join lateral unnest(datemultirange(daterange(p_from, p_to, '[]')) - coalesce((select range_agg(daterange(c.date_from, c.date_to, '[]'))
                from public.branch_closures c where c.branch_id = b and c.cancelled_at is null), '{}'::datemultirange)) r
        returning id)
    select array_agg(a.id) into v_ids from added a;
    if v_ids is null then raise exception 'BRANCH_ALREADY_CLOSED'; end if;
    select array_agg(b.id order by b.start_at, b.id) into v_blocking from public.bookings b
        where b.biz_id = p_biz and b.end_at > now() and (b.status::text in ('confirmed', 'paid') or (b.status::text = 'hold' and b.expires_at > now()))
          and exists (select 1 from public.branch_closures c where c.id = any (v_ids) and c.branch_id = b.branch_id
              and b.start_at < ((c.date_to + 1)::timestamp at time zone v_tz) and b.end_at > (c.date_from::timestamp at time zone v_tz));
    if v_blocking is not null then
        if not coalesce(p_close_with_bookings, false) then
            raise exception 'SCHEDULE_BOOKING_CONFLICT' using detail = private.schedule_conflict_detail(v_blocking); end if;
        update public.branch_closures c set open_bookings_accepted = true where c.id = any (v_ids) and exists (
            select 1 from public.bookings b where b.id = any (v_blocking) and b.branch_id = c.branch_id
               and b.start_at < ((c.date_to + 1)::timestamp at time zone v_tz) and b.end_at > (c.date_from::timestamp at time zone v_tz));
    end if;
    return jsonb_build_object('ids', to_jsonb(v_ids), 'open_bookings', coalesce(cardinality(v_blocking), 0));
end;
$$;

create function public.open_branch_closures(p_actor uuid, p_biz uuid, p_ids uuid[]) returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_today date; v_opened jsonb;
begin
    if not public.schedule_actor_can_manage(p_actor, p_biz) then raise exception 'SCHEDULE_FORBIDDEN'; end if;
    select (now() at time zone coalesce(nullif(btrim(z.tz), ''), 'Asia/Bishkek'))::date into v_today from public.businesses z where z.id = p_biz;
    perform 1 from public.branches b where b.id in (select c.branch_id from public.branch_closures c where c.biz_id = p_biz and c.id = any (p_ids))
        order by b.id for no key update;
    with opened as (
        update public.branch_closures c set cancelled_at = now(), cancelled_by = p_actor
         where c.biz_id = p_biz and c.id = any (p_ids) and c.cancelled_at is null and c.date_to >= v_today
        returning c.*)
    select jsonb_agg(to_jsonb(o)) into v_opened from opened o;
    if v_opened is null then raise exception 'BRANCH_CLOSURE_NOT_FOUND'; end if;
    -- The branch was closed until yesterday: that stays true.
    insert into public.branch_closures (biz_id, branch_id, date_from, date_to, public_note, open_bookings_accepted, created_by, created_at)
        select o.biz_id, o.branch_id, o.date_from, v_today - 1, o.public_note, o.open_bookings_accepted, o.created_by, o.created_at
          from jsonb_populate_recordset(null::public.branch_closures, v_opened) o where o.date_from < v_today;
    return jsonb_build_object('opened', jsonb_array_length(v_opened));
end;
$$;

create function public.branch_closures_for_manager(p_actor uuid, p_biz uuid) returns jsonb
    language plpgsql stable security definer set search_path = pg_catalog, public
as $$
declare v_today date; v_items jsonb;
begin
    if not public.schedule_actor_can_manage(p_actor, p_biz) then raise exception 'SCHEDULE_FORBIDDEN'; end if;
    select (now() at time zone coalesce(nullif(btrim(z.tz), ''), 'Asia/Bishkek'))::date into v_today from public.businesses z where z.id = p_biz;
    select jsonb_agg(jsonb_build_object('id', c.id, 'branch_id', c.branch_id, 'branch_name', b.name, 'date_from', c.date_from, 'date_to', c.date_to, 'note', c.public_note)
               order by c.date_from, c.date_to, b.name, c.id) into v_items
      from public.branch_closures c join public.branches b on b.id = c.branch_id
     where c.biz_id = p_biz and c.cancelled_at is null and c.date_to >= v_today;
    return jsonb_build_object('today', v_today, 'items', coalesce(v_items, '[]'::jsonb));
end;
$$;

create function public.branch_closures_ahead(p_branches uuid[], p_from date) returns jsonb
    language sql stable security definer set search_path = pg_catalog, public
as $$
    select coalesce(jsonb_agg(jsonb_build_object('branch_id', c.branch_id, 'date_from', c.date_from, 'date_to', c.date_to, 'note', c.public_note)
               order by c.branch_id, c.date_from), '[]'::jsonb)
      from public.branch_closures c where c.branch_id = any (p_branches) and c.cancelled_at is null and c.date_to >= p_from
$$;

revoke all on function public.close_branches(uuid, uuid, uuid[], date, date, text, boolean), public.open_branch_closures(uuid, uuid, uuid[]),
    public.branch_closures_for_manager(uuid, uuid), public.branch_closures_ahead(uuid[], date) from public, anon, authenticated;
grant execute on function public.close_branches(uuid, uuid, uuid[], date, date, text, boolean), public.open_branch_closures(uuid, uuid, uuid[]),
    public.branch_closures_for_manager(uuid, uuid), public.branch_closures_ahead(uuid[], date) to service_role;
comment on function public.close_branches(uuid, uuid, uuid[], date, date, text, boolean) is
    'Closes branches for dates over any schedule; live bookings refuse it unless p_close_with_bookings. Service role only (20261231310000).';
comment on function public.open_branch_closures(uuid, uuid, uuid[]) is
    'Opens closed branches again from today; the schedules under the closure were never changed. Service role only (20261231310000).';
comment on function public.branch_closures_for_manager(uuid, uuid) is 'Current and coming closures of a business for its managers. Service role only (20261231310000).';
comment on function public.branch_closures_ahead(uuid[], date) is 'Closures not over on p_from, with the words for clients. Service role only (20261231310000).';

commit;
