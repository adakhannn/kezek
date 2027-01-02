-- Two things about a visit that goes on now.
-- 1. The QR for a review works while the client is still in the chair (W-023). With «Финансы» on, a visit becomes «Выполнено» only when the shift
--    is closed in the evening, and the client is gone by then. The stars count, as before, only for a visit that is «Выполнено».
-- 2. A master who works in two businesses (20270102120000): the day of the cabinet and of the reception says when they are taken in the other one.
--    It learns the time only: not the place, not the client.

-- The triggers need the table for an instant; if it is busy the whole file gives way and may be run again.
begin;
set local lock_timeout = '3s';

-- Done, or confirmed and begun. A place in the live queue begins when the master has taken the client, not when it was given.
create function private.visit_reviewable(p_booking public.bookings)
returns boolean
language sql
stable security definer
set search_path to 'pg_catalog', 'public'
as $function$
    select p_booking.start_at <= now() and (p_booking.status = 'paid'
        or (p_booking.status = 'confirmed' and (p_booking.source is distinct from 'walk_in'
            or exists (select 1 from public.walk_in_queue_entries e where e.booking_id = p_booking.id and e.status in ('serving', 'done')))));
$function$;
revoke all on function private.visit_reviewable(public.bookings) from public, anon, authenticated;

-- The server asks before it issues a link; null: there is no such booking.
create function public.visit_can_be_reviewed(p_booking_id uuid)
returns boolean
language sql
stable security definer
set search_path to 'pg_catalog', 'public'
as $function$
    select private.visit_reviewable(b) from public.bookings b where b.id = p_booking_id;
$function$;
revoke all on function public.visit_can_be_reviewed(uuid) from public, anon, authenticated;
grant execute on function public.visit_can_be_reviewed(uuid) to service_role;

CREATE OR REPLACE FUNCTION private.review_request_booking(p_token_hash text, p_lock boolean)
 RETURNS bookings
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_token public.review_request_tokens;
    v_booking public.bookings;
begin
    if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then return null; end if;
    if p_lock then
        select * into v_token from public.review_request_tokens where token_hash = p_token_hash for update;
    else
        select * into v_token from public.review_request_tokens where token_hash = p_token_hash;
    end if;
    if not found or v_token.expires_at <= now() then return null; end if;
    -- «Не пришёл» at the same moment: one of the two waits for the other and then sees it.
    if p_lock then
        select * into v_booking from public.bookings where id = v_token.booking_id for share;
    else
        select * into v_booking from public.bookings where id = v_token.booking_id;
    end if;
    if not found or not private.visit_reviewable(v_booking) then return null; end if;
    return v_booking;
end;
$function$;

-- A review says that the client was there. Without this a bad one could be thrown away by «Не пришёл» or a cancellation before the shift is closed
-- (after «Выполнено» correct_booking_status_command refuses by itself).
create function private.booking_has_review_guard()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
begin
    if exists (select 1 from public.reviews r where r.booking_id = old.id) then
        raise exception using errcode = 'PT409', message = 'BOOKING_HAS_REVIEW';
    end if;
    return new;
end;
$function$;
revoke all on function private.booking_has_review_guard() from public, anon, authenticated;
create trigger booking_has_review_guard before update of status on public.bookings
    for each row when (old.status = 'confirmed' and new.status in ('no_show', 'cancelled')) execute function private.booking_has_review_guard();

-- When a master is taken in their other businesses within their own hours here on that day. What they do outside these hours is not our business.
create function private.staff_elsewhere_at_work(p_staff uuid, p_branch uuid, p_day date, p_tz text)
returns tstzmultirange
language sql
stable security definer
set search_path to 'pg_catalog', 'public'
as $function$
    select coalesce(range_agg(tstzrange((p_day + (i->>'start')::time) at time zone h.tz, (p_day + (i->>'end')::time) at time zone h.tz, '[)')) filter (where (i->>'end')::time > (i->>'start')::time), '{}'::tstzmultirange)
         * private.staff_busy_elsewhere(p_staff, p_day::timestamp at time zone p_tz, (p_day + 1)::timestamp at time zone p_tz)
      from (select coalesce(nullif(btrim(d.tz), ''), p_tz) as tz, coalesce(d.intervals, '[]'::jsonb) as intervals
              from public.resolve_staff_day(p_staff, p_day) d where p_branch is null or d.branch_id = p_branch) h
      cross join lateral jsonb_array_elements(h.intervals) i;
$function$;
revoke all on function private.staff_elsewhere_at_work(uuid, uuid, date, text) from public, anon, authenticated;

-- The same for everybody of this business, between two moments: for the day calendar of whoever manages it. From yesterday on and no
-- further than a booking can be made: it answers why a time is not free, it is no history of somebody's work in another place.
create function public.staff_elsewhere_times(p_biz_id uuid, p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql
stable security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
    v_tz text := public.finance_business_timezone(p_biz_id);
    v_today date := (now() at time zone v_tz)::date;
begin
    if p_biz_id is null or not (coalesce(auth.role(), '') = 'service_role' or coalesce(public.finance_can_manage_business(auth.uid(), p_biz_id), false)) then
        raise exception using errcode = '42501', message = 'STAFF_ELSEWHERE_FORBIDDEN';
    end if;
    if p_from is null or p_to is null or p_to <= p_from or p_to > p_from + interval '2 days' then
        raise exception using errcode = '22023', message = 'STAFF_ELSEWHERE_PERIOD';
    end if;
    return coalesce((
        select jsonb_agg(jsonb_build_object('staff_id', s.id, 'start_at', lower(r), 'end_at', upper(r)) order by lower(r), s.id)
          from generate_series(greatest((p_from at time zone v_tz)::date, v_today - 1), least((p_to at time zone v_tz)::date, v_today + 60), interval '1 day') g(at)
          cross join public.staff s
          cross join lateral unnest(private.staff_elsewhere_at_work(s.id, null, g.at::date, v_tz) * tstzmultirange(tstzrange(p_from, p_to, '[)'))) r
         where s.biz_id = p_biz_id and s.is_active and s.user_id is not null), '[]'::jsonb);
end;
$function$;
revoke all on function public.staff_elsewhere_times(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.staff_elsewhere_times(uuid, timestamptz, timestamptz) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.desk_day(p_biz uuid, p_branch uuid, p_day date, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_tz text;
    v_today date;
    v_from timestamptz;
    v_to timestamptz;
    v_master record;
    v_work tstzmultirange;
    v_passed tstzmultirange;
    v_free tstzmultirange;
    v_elsewhere tstzmultirange;
    v_visits jsonb;
    v_counts jsonb;
    v_now jsonb;
    v_staff jsonb := '[]'::jsonb;
begin
    if p_actor is null or not exists (select 1 from public.branches b where b.id = p_branch and b.biz_id = p_biz) or not private.booking_team_access(p_actor, p_biz, p_branch) then
        raise exception using errcode = '42501', message = 'DESK_FORBIDDEN';
    end if;
    v_tz := public.finance_business_timezone(p_biz);
    v_today := (now() at time zone v_tz)::date;
    -- Without a day it is today, as the salon has it.
    p_day := coalesce(p_day, v_today);
    if p_day not between v_today - 92 and v_today then raise exception using errcode = '22023', message = 'DESK_DAY'; end if;
    v_from := p_day::timestamp at time zone v_tz;
    v_to := (p_day + 1)::timestamp at time zone v_tz;

    for v_master in
        select s.id, s.full_name, coalesce(d.intervals, '[]'::jsonb) as intervals, coalesce(d.breaks, '[]'::jsonb) as breaks, coalesce(nullif(btrim(d.tz), ''), v_tz) as tz,
               sh.status as shift, sh.opened_at, case when sh.status = 'closed' then sh.closed_at end as closed_at
          from public.staff s
          left join lateral (select x.intervals, x.breaks, x.tz from public.resolve_staff_day(s.id, p_day) x where x.branch_id = p_branch limit 1) d on true
          left join public.staff_shifts sh on sh.staff_id = s.id and sh.shift_date = p_day and sh.branch_id = p_branch
         where s.biz_id = p_biz and (s.is_active and jsonb_array_length(coalesce(d.intervals, '[]'::jsonb)) > 0 or sh.id is not null
                or exists (select 1 from public.bookings b where b.staff_id = s.id and b.branch_id = p_branch and b.start_at >= v_from and b.start_at < v_to and b.status in ('confirmed', 'paid', 'no_show'))
                or exists (select 1 from public.walk_in_queue_entries e where e.staff_id = s.id and e.branch_id = p_branch and e.queue_day = p_day))
         order by s.full_name, s.id
    loop
        select coalesce(range_agg(tstzrange(w.a, w.z, '[)')) filter (where not w.pause and w.z > w.a), '{}'::tstzmultirange)
             - coalesce(range_agg(tstzrange(w.a, w.z, '[)')) filter (where w.pause and w.z > w.a), '{}'::tstzmultirange) into v_work
          from (select (p_day + (i.item->>'start')::time) at time zone v_master.tz as a, (p_day + (i.item->>'end')::time) at time zone v_master.tz as z, i.pause
                  from (select x as item, false as pause from jsonb_array_elements(v_master.intervals) x union all select x, true from jsonb_array_elements(v_master.breaks) x) i) w;
        if isempty(v_work) and v_master.opened_at is not null then v_work := tstzmultirange(tstzrange(v_master.opened_at, greatest(v_master.opened_at, coalesce(v_master.closed_at, v_to)), '[)')); end if;
        v_passed := case when v_master.opened_at > least(now(), v_master.closed_at) then '{}'::tstzmultirange
                         else v_work * tstzmultirange(tstzrange(v_master.opened_at, least(now(), v_master.closed_at), '[)')) end;

        -- 20270102130000: with a client of another business the master is not free here.
        v_elsewhere := private.staff_busy_elsewhere(v_master.id, v_from, v_to);
        select v_passed - v_elsewhere - coalesce(range_agg(tstzrange(v.a, v.z, '[)')), '{}'::tstzmultirange),
               coalesce(jsonb_agg(jsonb_build_object('start_at', v.a, 'end_at', v.z, 'queue', v.queue) order by v.a), '[]'::jsonb)
          into v_free, v_visits
          from (select case when e.id is null then b.start_at else coalesce(e.serving_at, e.called_at, b.start_at) end as a, e.id is not null as queue,
                       case when e.id is null then b.end_at when e.status = 'serving' then now()
                            -- «Готово» was not pressed: the queue closed it later, so the visit is taken as it was planned.
                            when e.close_reason in ('stale', 'day_ended') then b.end_at else e.closed_at end as z
                  from public.bookings b left join public.walk_in_queue_entries e on e.booking_id = b.id
                 where b.staff_id = v_master.id and b.start_at >= v_from - interval '1 day' and b.start_at < v_to and b.end_at > v_from
                   and b.status in ('confirmed', 'paid') and (e.id is null or e.status in ('serving', 'done') and e.queue_day = p_day)) v
         where v.z > v.a;

        select jsonb_build_object(
                   'served', count(*) filter (where v.place is null and v.status = 'paid' or v.place in ('serving', 'done')),
                   'unmarked', count(*) filter (where v.place is null and v.status = 'confirmed' and v.end_at <= now()),
                   'ahead', count(*) filter (where v.place is null and v.status = 'confirmed' and v.end_at > now()),
                   'waiting', count(*) filter (where v.place in ('waiting', 'called')),
                   'no_show', count(*) filter (where v.place is null and v.status = 'no_show' or v.place = 'skipped'),
                   'left', count(*) filter (where v.place = 'left'),
                   'removed', count(*) filter (where v.place = 'removed'),
                   'expired', count(*) filter (where v.place = 'expired'),
                   -- How those who were received, are booked or wait have come: together they make the first four.
                   'ways', jsonb_build_object(
                       'online', count(*) filter (where v.counted and v.way = 'online'), 'phone', count(*) filter (where v.counted and v.way = 'phone'),
                       'tablet', count(*) filter (where v.counted and v.way = 'tablet'), 'master', count(*) filter (where v.counted and v.way = 'master'),
                       'team', count(*) filter (where v.counted and v.way = 'team')))
          into v_counts
          from (select b.status::text as status, b.end_at, e.status as place, coalesce(e.status in ('waiting', 'called', 'serving', 'done'), b.status in ('confirmed', 'paid')) as counted,
                       -- Who made it: the history says since 20261231290000, before that the booking itself.
                       case when c.actor_role = 'client' or c.actor_role is null and (e.origin in ('client_app', 'client_web') or e.id is null and b.created_via = 'online')
                                then case when e.id is null then 'online' when e.desk_device_id is not null then 'tablet' else 'phone' end
                            when c.actor_role = 'master' or c.actor_role is null and e.origin = 'staff' then 'master'
                            else 'team' end as way
                  from public.bookings b left join public.walk_in_queue_entries e on e.booking_id = b.id
                  left join lateral (select x.actor_role from public.booking_events x where x.booking_id = b.id and x.kind = 'created' limit 1) c on true
                 where b.staff_id = v_master.id and b.branch_id = p_branch
                   and (e.queue_day = p_day or e.id is null and b.start_at >= v_from and b.start_at < v_to and b.status in ('confirmed', 'paid', 'no_show'))
                   and b.start_at >= v_from - interval '1 day' and b.start_at < v_to + interval '1 day') v;

        v_now := null;
        if p_day = v_today then
            select jsonb_build_object('state', case e.status when 'serving' then 'queue' else 'called' end, 'since', case e.status when 'serving' then e.serving_at else e.called_at end,
                       'client_name', coalesce(nullif(btrim(b.client_name), ''), nullif(btrim(p.full_name), '')))
              into v_now
              from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id left join public.profiles p on p.id = e.client_id
             where e.staff_id = v_master.id and e.branch_id = p_branch and e.queue_day = p_day and e.status in ('serving', 'called') order by e.status = 'serving' desc, e.called_at, e.id limit 1;
            if v_now is null and v_master.shift is distinct from 'closed' then
                select jsonb_build_object('state', 'booking', 'since', b.start_at, 'until', b.end_at, 'client_name', coalesce(nullif(btrim(b.client_name), ''), nullif(btrim(p.full_name), '')))
                  into v_now
                  from public.bookings b left join public.profiles p on p.id = b.client_id
                 where b.staff_id = v_master.id and b.branch_id = p_branch and b.source is distinct from 'walk_in' and b.status in ('confirmed', 'paid') and b.start_at <= now() and b.end_at > now()
                   and b.start_at > now() - interval '1 day' order by b.start_at, b.id limit 1;
            end if;
            v_now := coalesce(v_now, case
                when v_master.shift = 'closed' then jsonb_build_object('state', 'over', 'since', v_master.closed_at)
                when isempty(v_work) then jsonb_build_object('state', 'off')
                when now() < lower(v_work) then jsonb_build_object('state', 'before', 'until', lower(v_work))
                when now() >= upper(v_work) then jsonb_build_object('state', 'over', 'since', upper(v_work))
                when v_elsewhere @> now() then jsonb_build_object('state', 'elsewhere', 'until', (select upper(r) from unnest(v_elsewhere) r where r @> now()))
                when not v_work @> now() then jsonb_build_object('state', 'break', 'until', (select min(lower(r)) from unnest(v_work) r where lower(r) > now()))
                else jsonb_build_object('state', 'free', 'since', (select max(lower(r)) from unnest(v_free) r), 'until', (
                    select min(x.at) from (
                        select b.start_at as at from public.bookings b where b.staff_id = v_master.id and b.source is distinct from 'walk_in' and b.status in ('confirmed', 'paid')
                           and b.start_at > now() and b.start_at < v_to
                        union all select lower(r) from unnest(v_elsewhere) r where lower(r) > now() and lower(r) < v_to) x)) end);
        end if;

        v_staff := v_staff || jsonb_build_array(jsonb_build_object('id', v_master.id, 'name', v_master.full_name,
            'shift', v_master.shift, 'shift_opened_at', v_master.opened_at, 'shift_closed_at', v_master.closed_at,
            'work', (select coalesce(jsonb_agg(jsonb_build_object('start_at', lower(r), 'end_at', upper(r)) order by lower(r)), '[]'::jsonb) from unnest(v_work) r),
            'visits', v_visits,
            'gaps', (select coalesce(jsonb_agg(jsonb_build_object('start_at', lower(r), 'end_at', upper(r)) order by lower(r)), '[]'::jsonb) from unnest(v_free) r where upper(r) - lower(r) >= interval '15 minutes'),
            'work_min', private.range_minutes(v_passed), 'free_min', private.range_minutes(v_free), 'now', v_now, 'counts', v_counts));
    end loop;

    return jsonb_build_object('day', p_day, 'today', v_today, 'time_zone', v_tz, 'at', now(),
        -- Whether this salon opens shifts at all: without «Финансы» there are none, and «смена не открыта» would be said to nobody.
        'shifts', private.business_section_on(p_biz, 'finance'),
        'queue', (select z.walk_in_queue_mode <> 'off' from public.businesses z where z.id = p_biz),
        'staff', v_staff,
        -- «Я у мастера» against a place that is still closed. One the master has brought back is not here.
        'claims', coalesce((select jsonb_agg(jsonb_build_object('entry_id', e.id, 'status', e.status, 'closed_at', e.closed_at, 'said_at', e.client_here_at, 'staff_name', s.full_name,
                       'tablet', e.desk_device_id is not null, 'called', e.call_count > 0,
                       'client_name', coalesce(nullif(btrim(b.client_name), ''), nullif(btrim(p.full_name), ''))) order by e.client_here_at desc, e.id)
              from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id join public.staff s on s.id = e.staff_id left join public.profiles p on p.id = e.client_id
             where e.branch_id = p_branch and e.queue_day = p_day and e.status in ('skipped', 'removed') and e.client_here_at >= e.closed_at), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.desk_locked_day(p_key_hash text, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_device public.desk_devices := private.desk_device(p_key_hash);
    v_tz text := public.finance_business_timezone(v_device.biz_id);
    v_today date := (now() at time zone v_tz)::date;
begin
    if p_day is null or p_day not between v_today - 7 and v_today + 60 then raise exception using errcode = '22023', message = 'DESK_DAY'; end if;
    return jsonb_build_object('day', p_day,
        'closed', (select jsonb_build_object('from', c.date_from, 'to', c.date_to, 'note', c.public_note) from public.branch_closures c
                    where c.branch_id = v_device.branch_id and c.cancelled_at is null and p_day between c.date_from and c.date_to limit 1),
        'staff', coalesce((
            select jsonb_agg(jsonb_build_object('name', s.full_name, 'hours', coalesce(d.intervals, '[]'::jsonb), 'breaks', coalesce(d.breaks, '[]'::jsonb),
                       -- 20270102130000: a client of another business takes the time as well; whose it is stays unsaid.
                       'busy', s.busy || coalesce((select jsonb_agg(jsonb_build_object('start_at', lower(r), 'end_at', upper(r)) order by lower(r))
                           from unnest(private.staff_elsewhere_at_work(s.id, v_device.branch_id, p_day, v_tz)) r), '[]'::jsonb),
                       'waiting', s.waiting) order by s.full_name, s.id)
              from (select st.id, st.full_name,
                           coalesce((select jsonb_agg(jsonb_build_object('start_at', b.start_at, 'end_at', b.end_at) order by b.start_at)
                               from public.bookings b where b.staff_id = st.id and b.branch_id = v_device.branch_id
                                and b.start_at >= (p_day::timestamp at time zone v_tz) and b.start_at < ((p_day + 1)::timestamp at time zone v_tz)
                                and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()))), '[]'::jsonb) as busy,
                           case when p_day = v_today then (select count(*) from public.walk_in_queue_entries e
                               where e.staff_id = st.id and e.branch_id = v_device.branch_id and e.queue_day = p_day and e.status = 'waiting') else 0 end as waiting
                      from public.staff st where st.biz_id = v_device.biz_id and st.is_active) s
              left join lateral (select x.intervals, x.breaks from public.resolve_staff_day(s.id, p_day) x where x.branch_id = v_device.branch_id limit 1) d on true
             where jsonb_array_length(coalesce(d.intervals, '[]'::jsonb)) > 0 or s.busy <> '[]'::jsonb or s.waiting > 0), '[]'::jsonb));
end;
$function$;

commit;
