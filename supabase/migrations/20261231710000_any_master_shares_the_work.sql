-- «Любой мастер»: the work is shared, and every free time of the day is on the screen at once.
--
-- Booking by time. public.get_free_slots_page_v1 lists the masters in the order of their ids, and the site, the app and the booking
-- chat took the first free one for each time: every client who chose «Любой мастер» went to the same master while that master was
-- free. The answer also came in pages of 100 rows (two or three masters), so the times that only the others had stood behind
-- «Показать ещё мастеров и время».
-- The live queue. private.walk_in_pick broke a tie (several masters are free now) by the date the master was added: the same one again.
--
-- One rule for both: of the masters who can take the client at that time, the one with the least booked time that day; when equal,
-- an order that changes from day to day.
--   private.staff_day_minutes             the booked minutes of a master's day (bookings, live holds and queue places);
--   private.online_masters                who can be offered online for these services: the same list for everybody, the owner included;
--   private.masters_at_work               who of them works in the branch that day, at most 60. A day off takes nobody's place on the list;
--   private.any_master_order              those masters, the one who gets the client first;
--   public.get_free_slots_any_master_v1   every free start of the day once, with the master who gets the client;
--   private.walk_in_pick                  its body of 20261213090000 with the new tie-break.
-- The ribbon of days (20261231720000) and the booking itself (20261231730000) take the masters from the same functions.
-- get_free_slots_page_v1 stays: installed apps call it, and the assistants list a chosen master's day with it.
--
-- ORDER: before 20261231720000, 20261231730000 and the site. Run again later, it is followed by 20261231740000 (a newer private.walk_in_pick).
-- Rollback: the previous site first, then 20261231730000 and 20261231720000, then private.walk_in_pick of 20261213090000 and
--   drop function private.staff_day_minutes(uuid, date), private.online_masters(uuid, uuid, uuid[]),
--     private.masters_at_work(uuid[], uuid, date), private.any_master_order(uuid, uuid, date, uuid[]);
--   drop function public.get_free_slots_any_master_v1(uuid, uuid, date, uuid[]) only while no installed app calls it (builds from
--   December 2026 on do).

begin;

set local lock_timeout = '5s';

create or replace function private.staff_day_minutes(p_staff uuid, p_day date)
returns integer
language sql
stable security definer
set search_path to 'pg_catalog', 'public'
as $function$
    select coalesce(sum(extract(epoch from (b.end_at - b.start_at)) / 60), 0)::integer
      from public.staff st
      join public.bookings b on b.staff_id = st.id
       and b.start_at >= p_day::timestamp at time zone private.walk_in_business_tz(st.biz_id)
       and b.start_at < (p_day + 1)::timestamp at time zone private.walk_in_business_tz(st.biz_id)
       and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()))
     where st.id = p_staff;
$function$;
revoke all on function private.staff_day_minutes(uuid, date) from public;

-- Active, performs every service by the rule the hold applies, and not over the plan's active-master limit (20261205090000), as an anonymous
-- visitor sees it: whoever asks for «Любой мастер» is offered the same masters. Those of this branch come first.
create or replace function private.online_masters(p_biz uuid, p_branch uuid, p_service_ids uuid[])
returns uuid[]
language sql
stable security definer
set search_path to 'pg_catalog', 'public'
as $function$
    select coalesce(array_agg(st.id order by (st.branch_id is distinct from p_branch), st.id), '{}'::uuid[])
      from public.staff st
     where st.biz_id = p_biz and st.is_active
       and not (st.id = any ((select private.online_hidden_staff(p_biz, null))::uuid[]))
       and not exists (select 1 from unnest(p_service_ids) sid where not public._staff_performs_service(st.id, sid, p_branch));
$function$;
revoke all on function private.online_masters(uuid, uuid, uuid[]) from public;

-- In the order given, whoever has working hours in this branch that day: the first 60.
create or replace function private.masters_at_work(p_masters uuid[], p_branch uuid, p_day date)
returns uuid[]
language plpgsql
stable security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
    v_master uuid;
    v_here uuid[] := '{}';
begin
    foreach v_master in array coalesce(p_masters, '{}'::uuid[]) loop
        if exists (select 1 from public.resolve_staff_day(v_master, p_day) d
                    where d.branch_id = p_branch and jsonb_array_length(coalesce(d.intervals, '[]'::jsonb)) > 0) then
            v_here := v_here || v_master;
            exit when cardinality(v_here) >= 60;
        end if;
    end loop;
    return v_here;
end;
$function$;
revoke all on function private.masters_at_work(uuid[], uuid, date) from public;

create or replace function private.any_master_order(p_biz uuid, p_branch uuid, p_day date, p_service_ids uuid[])
returns uuid[]
language sql
stable security definer
set search_path to 'pg_catalog', 'public'
as $function$
    select coalesce(array_agg(m.id order by private.staff_day_minutes(m.id, p_day), md5(m.id::text || p_day::text)), '{}'::uuid[])
      from unnest(private.masters_at_work(private.online_masters(p_biz, p_branch, p_service_ids), p_branch, p_day)) as m(id);
$function$;
revoke all on function private.any_master_order(uuid, uuid, date, uuid[]) from public;

create or replace function public.get_free_slots_any_master_v1(p_biz_id uuid, p_branch_id uuid, p_day date, p_service_ids uuid[])
returns table(staff_id uuid, branch_id uuid, start_at timestamptz, end_at timestamptz)
language plpgsql
stable security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
    v_minutes integer;
begin
    if p_biz_id is null or p_branch_id is null or p_day is null or p_service_ids is null
        or cardinality(p_service_ids) not between 1 and 20 or array_position(p_service_ids, null) is not null then
        raise exception 'INVALID_SLOTS_INPUT';
    end if;
    if not exists (select 1 from public.branches br where br.id = p_branch_id and br.biz_id = p_biz_id and br.is_active) then
        raise exception 'BRANCH_NOT_FOUND_OR_INACTIVE';
    end if;
    -- One service: its duration; several: the sum, as in the booking itself.
    select sum(s.duration_min) into v_minutes
      from public.services s
     where s.id = any(p_service_ids) and s.biz_id = p_biz_id and s.branch_id = p_branch_id and s.active
    having count(*) = cardinality(p_service_ids);
    if v_minutes is null or v_minutes not between 1 and 1440 then
        raise exception 'SERVICE_NOT_FOUND_OR_INACTIVE';
    end if;

    -- The same generator as for a chosen master: schedule, breaks, bookings and holds, 15-minute grid, starts from 30 minutes ahead.
    return query
        select distinct on (r.start_at) m.id, r.branch_id, r.start_at, r.end_at
          from unnest(private.any_master_order(p_biz_id, p_branch_id, p_day, p_service_ids)) with ordinality as m(id, place)
         cross join lateral public.get_free_slots_complex_day_v1(p_biz_id, p_branch_id, m.id, p_day, v_minutes, 15, 2147483647) r
         where r.branch_id = p_branch_id and r.start_at > now() + interval '30 minutes'
         order by r.start_at, m.place;
end;
$function$;
revoke all on function public.get_free_slots_any_master_v1(uuid, uuid, date, uuid[]) from public;
grant execute on function public.get_free_slots_any_master_v1(uuid, uuid, date, uuid[]) to anon, authenticated, service_role;

create or replace function private.walk_in_pick(p_biz uuid, p_options jsonb)
returns jsonb
language sql
stable security definer
set search_path to 'pg_catalog', 'public'
as $function$
    select coalesce(
        (select o from jsonb_array_elements(p_options) o join public.staff st on st.id = (o->>'staff_id')::uuid
          cross join (select (now() at time zone private.walk_in_business_tz(p_biz))::date as day) today
          where (o->>'available')::boolean
          -- A master whose visit should have ended already is not free yet, whatever the plan says.
          order by (o->>'eta_start')::timestamptz, (o->>'delay_min')::integer, (o->>'waiting_count')::integer,
                   private.staff_day_minutes(st.id, today.day), md5(st.id::text || today.day::text)
          limit 1),
        (select jsonb_build_object('staff_id', null, 'available', false, 'reason', r.reason, 'eta_start', null, 'position', null, 'waiting_count', null)
           from (select coalesce(
                    (select o->>'reason' from jsonb_array_elements(p_options) o
                      where o->>'reason' in ('wait_too_long', 'full', 'no_time_today', 'shift_not_open', 'service_not_performed')
                      order by array_position(array['wait_too_long', 'full', 'no_time_today', 'shift_not_open', 'service_not_performed'], o->>'reason')
                      limit 1),
                    'no_staff_available') as reason) r));
$function$;
revoke all on function private.walk_in_pick(uuid, jsonb) from public;

commit;
