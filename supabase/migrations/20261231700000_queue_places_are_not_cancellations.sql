-- A person who left the live queue cancelled no booking.
--
-- A place in the queue is a row of bookings, and a place that somebody left (or that the desk removed) ends as «Отменено». «Отчёты»
-- counted it among the cancelled bookings, and the client card and the client list wrote «Отмен» to a person who only did not wait.
-- One condition in three functions, otherwise their current bodies:
--   public.business_reports (20261229100000), public.business_client_card, public.business_clients_page.
-- Visits of the queue that took place and «Не подошёл» («Не пришёл») are counted as before.
--
-- ORDER: any, before or after the site.
-- Rollback: the previous bodies: business_reports of 20261229100000, business_client_card and business_clients_page of 20261231580000.

begin;

set local lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.business_reports(p_biz_id uuid, p_actor_id uuid, p_from date, p_to date, p_branch_id uuid DEFAULT NULL::uuid, p_staff_id uuid DEFAULT NULL::uuid, p_locale text DEFAULT 'ru'::text, p_sections text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_now timestamptz := now();
    v_tz text;
    v_today date;
    v_start timestamptz;
    v_end timestamptz;
    v_locale text := case when p_locale in ('ru', 'ky', 'en') then p_locale else 'ru' end;
    v_sections text[] := coalesce(p_sections, array['money', 'clients', 'services', 'staff', 'load']);
    v_bookings jsonb;
    v_money jsonb;
    v_clients jsonb;
    v_services jsonb;
    v_staff jsonb;
    v_load jsonb;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'REPORTS_FORBIDDEN';
    end if;
    if p_biz_id is null or p_actor_id is null or not coalesce(public.finance_can_manage_business(p_actor_id, p_biz_id), false) then
        raise exception using errcode = '42501', message = 'REPORTS_FORBIDDEN';
    end if;
    if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 365 then
        raise exception using errcode = '22023', message = 'REPORTS_RANGE_INVALID';
    end if;
    if p_branch_id is not null and not exists (select 1 from public.branches where id = p_branch_id and biz_id = p_biz_id)
       or p_staff_id is not null and not exists (select 1 from public.staff where id = p_staff_id and biz_id = p_biz_id) then
        raise exception using errcode = '22023', message = 'REPORTS_SCOPE_INVALID';
    end if;

    v_tz := public.finance_business_timezone(p_biz_id);
    v_today := (v_now at time zone v_tz)::date;
    v_start := p_from::timestamp at time zone v_tz;
    v_end := (p_to + 1)::timestamp at time zone v_tz;

    -- Bookings (every plan).
    with b as (
        select bk.status, bk.end_at, bk.created_via, (bk.start_at at time zone v_tz)::date as d
          from public.bookings bk
         where bk.biz_id = p_biz_id and bk.start_at >= v_start and bk.start_at < v_end and bk.status <> 'hold'
           -- 20261231700000: a place in the live queue that somebody left was never a visit.
           and not (bk.status = 'cancelled' and bk.source is not distinct from 'walk_in')
           and (p_branch_id is null or bk.branch_id = p_branch_id)
           and (p_staff_id is null or bk.staff_id = p_staff_id)
    ), totals as (
        select count(*) as total,
               count(*) filter (where status = 'paid') as done,
               count(*) filter (where status = 'cancelled') as cancelled,
               count(*) filter (where status = 'no_show') as no_show,
               count(*) filter (where status = 'confirmed' and end_at > v_now) as upcoming,
               count(*) filter (where status = 'confirmed' and end_at <= v_now) as not_closed,
               count(*) filter (where created_via = 'online') as online,
               count(*) filter (where created_via = 'staff') as staff_made
          from b
    ), by_day as (
        select d.d::date as d,
               count(b.d) as total,
               count(b.d) filter (where b.status = 'paid') as done,
               count(b.d) filter (where b.status = 'cancelled') as cancelled,
               count(b.d) filter (where b.status = 'no_show') as no_show
          from generate_series(p_from, p_to, interval '1 day') as d(d)
          left join b on b.d = d.d::date
         group by d.d
    )
    select jsonb_build_object(
               'total', t.total, 'done', t.done, 'cancelled', t.cancelled, 'noShow', t.no_show,
               'upcoming', t.upcoming, 'notClosed', t.not_closed,
               'noShowRate', case when t.done + t.no_show = 0 then null
                                  else round(t.no_show::numeric / (t.done + t.no_show), 4) end,
               'online', t.online, 'staffMade', t.staff_made,
               'byDay', coalesce((select jsonb_agg(jsonb_build_object('date', to_char(x.d, 'YYYY-MM-DD'), 'total', x.total,
                                     'done', x.done, 'cancelled', x.cancelled, 'noShow', x.no_show) order by x.d)
                                    from by_day x), '[]'::jsonb))
      into v_bookings
      from totals t;

    -- Money: the Finance turnover of the same shifts.
    if 'money' = any (v_sections) then
        with sh as (
            select s.id, s.shift_date, s.status, s.total_amount
              from public.staff_shifts s
             where s.biz_id = p_biz_id and s.shift_date between p_from and p_to
               and (p_branch_id is null or s.branch_id = p_branch_id)
               and (p_staff_id is null or s.staff_id = p_staff_id)
        ), lines as (
            select i.shift_id, count(*) as n, coalesce(sum(i.service_amount), 0) as amount
              from public.staff_shift_items i
              join sh on sh.id = i.shift_id
             group by i.shift_id
        ), per_shift as (
            select sh.shift_date,
                   case when sh.status = 'closed' then coalesce(sh.total_amount, 0) else coalesce(l.amount, 0) end as turnover,
                   coalesce(l.n, 0) as visits
              from sh left join lines l on l.shift_id = sh.id
        ), by_day as (
            select d.d::date as d, coalesce(sum(p.turnover), 0) as turnover, coalesce(sum(p.visits), 0) as visits
              from generate_series(p_from, p_to, interval '1 day') as d(d)
              left join per_shift p on p.shift_date = d.d::date
             group by d.d
        ), totals as (
            select coalesce(sum(turnover), 0) as turnover, coalesce(sum(visits), 0) as visits from per_shift
        )
        select jsonb_build_object(
                   'turnover', round(t.turnover, 2),
                   'visits', t.visits,
                   'avgCheck', case when t.visits = 0 then null else round(t.turnover / t.visits, 2) end,
                   'byDay', coalesce((select jsonb_agg(jsonb_build_object('date', to_char(x.d, 'YYYY-MM-DD'),
                                         'turnover', round(x.turnover, 2), 'visits', x.visits) order by x.d)
                                        from by_day x), '[]'::jsonb))
          into v_money
          from totals t;
    end if;

    -- Services: the period's shift lines by service name. A line goes by its booking's service; a line without a booking
    -- (a walk-in), or of a complex visit (several booking_services, not its first service), by its typed name, which
    -- counts as the business's service of that name in any language (the shift's branch first). Lines are then grouped
    -- by the shown name, so a service kept per branch, booked or typed, is one row. serviceId: the one catalog service
    -- of the row, null for a typed name or a name several services share.
    if 'services' = any (v_sections) then
        with raw as materialized (
            select i.id as line_id, s.branch_id,
                   case when (select count(*) from public.booking_services bs where bs.booking_id = bk.id) <= 1
                        then bk.service_id end as booked,
                   nullif(btrim(i.service_name), '') as typed,
                   i.service_amount, i.created_at
              from public.staff_shift_items i
              join public.staff_shifts s on s.id = i.shift_id
              left join public.bookings bk on bk.id = i.booking_id and bk.biz_id = p_biz_id
             where s.biz_id = p_biz_id and s.shift_date between p_from and p_to
               and (p_branch_id is null or s.branch_id = p_branch_id)
               and (p_staff_id is null or s.staff_id = p_staff_id)
        ), catalog as (
            select distinct lower(btrim(x.name)) as name, sv.branch_id, sv.id
              from public.services sv
              cross join lateral (values (sv.name_ru), (sv.name_ky), (sv.name_en)) as x(name)
             where sv.biz_id = p_biz_id and nullif(btrim(x.name), '') is not null
        ), matched as (
            select distinct on (r.line_id) r.line_id, c.id
              from raw r
              join catalog c on c.name = lower(r.typed)
             where r.booked is null
             order by r.line_id, (c.branch_id is not distinct from r.branch_id) desc, c.id
        ), l as (
            select coalesce(r.booked, m.id) as service_id,
                   coalesce(case v_locale when 'ky' then nullif(btrim(sv.name_ky), '')
                                          when 'en' then nullif(btrim(sv.name_en), '') end,
                            nullif(btrim(sv.name_ru), ''), r.typed) as name,
                   r.service_amount, r.created_at
              from raw r
              left join matched m on m.line_id = r.line_id
              left join public.services sv on sv.id = coalesce(r.booked, m.id) and sv.biz_id = p_biz_id
        ), g as (
            select case when count(distinct l.service_id) = 1 and count(l.service_id) = count(*)
                        then (array_agg(l.service_id))[1] end as service_id,
                   (array_agg(l.name order by l.created_at desc))[1] as name,
                   count(*) as visits,
                   coalesce(sum(l.service_amount), 0) as turnover
              from l
             group by lower(l.name)
        )
        select coalesce(jsonb_agg(jsonb_build_object('serviceId', x.service_id, 'name', x.name, 'visits', x.visits,
                                                     'turnover', round(x.turnover, 2))
                                  order by x.turnover desc, x.visits desc, x.name nulls last), '[]'::jsonb)
          into v_services
          from (select * from g order by turnover desc, visits desc, name nulls last limit 10) x;
    end if;

    -- Clients: card keys, a visit is a paid booking.
    if 'clients' = any (v_sections) then
        with k as materialized (
            select ck.client_key, ck.account_id, bk.status, bk.start_at, bk.branch_id, bk.staff_id, bk.client_name, bk.id
              from private.report_client_keys(p_biz_id) ck
              join public.bookings bk on bk.id = ck.booking_id
        ), firsts as (
            select client_key, min(start_at) as first_visit
              from k where status = 'paid' group by client_key
        ), served as (
            select distinct k.client_key
              from k
             where k.status = 'paid' and k.start_at >= v_start and k.start_at < v_end
               and (p_branch_id is null or k.branch_id = p_branch_id)
               and (p_staff_id is null or k.staff_id = p_staff_id)
        ), counts as (
            select count(*) as served,
                   count(*) filter (where f.first_visit >= v_start) as new_clients
              from served s join firsts f on f.client_key = s.client_key
        ), history as (
            select k.client_key,
                   (array_agg(k.account_id) filter (where k.account_id is not null))[1] as account_id,
                   count(*) filter (where k.status = 'paid' and k.start_at < v_end) as visits,
                   max(k.start_at) filter (where k.status = 'paid' and k.start_at < v_end) as last_visit,
                   coalesce(bool_or(k.status = 'paid' and k.start_at >= v_end), false) as came_later,
                   coalesce(bool_or(k.status in ('hold', 'confirmed') and k.start_at > v_now), false) as has_upcoming,
                   coalesce(bool_or(k.status = 'paid' and k.start_at < v_end
                           and (p_branch_id is null or k.branch_id = p_branch_id)
                           and (p_staff_id is null or k.staff_id = p_staff_id)), false) as in_scope,
                   (array_agg(btrim(k.client_name) order by k.start_at desc, k.id desc)
                        filter (where nullif(btrim(k.client_name), '') is not null))[1] as booking_name
              from k
             group by k.client_key
        ), lapsed as (
            select h.client_key, coalesce(nullif(btrim(pr.full_name), ''), h.booking_name) as name,
                   (h.last_visit at time zone v_tz)::date as last_date, h.visits
              from history h
              left join public.profiles pr on pr.id = h.account_id
             where h.visits >= 2 and h.in_scope and not h.came_later and not h.has_upcoming
               and p_to - (h.last_visit at time zone v_tz)::date between 60 and 365
             order by h.visits desc, h.last_visit desc, h.client_key
             limit 10
        )
        select jsonb_build_object(
                   'served', c.served,
                   'new', c.new_clients,
                   'returning', c.served - c.new_clients,
                   'returningRate', case when c.served = 0 then null
                                         else round((c.served - c.new_clients)::numeric / c.served, 4) end,
                   'lapsed', coalesce((select jsonb_agg(jsonb_build_object('key', l.client_key, 'name', l.name,
                                           'lastVisit', to_char(l.last_date, 'YYYY-MM-DD'), 'visits', l.visits)
                                           order by l.visits desc, l.last_date desc, l.client_key)
                                         from lapsed l), '[]'::jsonb))
          into v_clients
          from counts c;
    end if;

    -- Masters.
    if 'staff' = any (v_sections) then
        with sh as (
            select s.id, s.staff_id, s.status, s.total_amount
              from public.staff_shifts s
             where s.biz_id = p_biz_id and s.shift_date between p_from and p_to
               and (p_branch_id is null or s.branch_id = p_branch_id)
               and (p_staff_id is null or s.staff_id = p_staff_id)
        ), lines as (
            select i.shift_id, count(*) as n, coalesce(sum(i.service_amount), 0) as amount
              from public.staff_shift_items i join sh on sh.id = i.shift_id
             group by i.shift_id
        ), money as (
            select sh.staff_id,
                   sum(case when sh.status = 'closed' then coalesce(sh.total_amount, 0) else coalesce(l.amount, 0) end) as turnover,
                   sum(coalesce(l.n, 0)) as visits
              from sh left join lines l on l.shift_id = sh.id
             group by sh.staff_id
        ), bk as (
            select b.id, b.staff_id, b.status
              from public.bookings b
             where b.biz_id = p_biz_id and b.start_at >= v_start and b.start_at < v_end and b.status <> 'hold'
               and (p_branch_id is null or b.branch_id = p_branch_id)
               and (p_staff_id is null or b.staff_id = p_staff_id)
        ), outcomes as (
            select staff_id,
                   count(*) filter (where status = 'paid') as done,
                   count(*) filter (where status = 'no_show') as no_show
              from bk group by staff_id
        ), keys as materialized (
            select ck.booking_id, ck.client_key from private.report_client_keys(p_biz_id) ck
        ), firsts as (
            select k.client_key, min(b.start_at) as first_visit
              from keys k join public.bookings b on b.id = k.booking_id
             where b.status = 'paid'
             group by k.client_key
        ), served as (
            select distinct bk.staff_id, k.client_key
              from bk join keys k on k.booking_id = bk.id
             where bk.status = 'paid'
        ), returning_share as (
            select s.staff_id, count(*) as served, count(*) filter (where f.first_visit < v_start) as returning_clients
              from served s join firsts f on f.client_key = s.client_key
             group by s.staff_id
        ), people as (
            select staff_id from money union select staff_id from outcomes
        ), rows as (
            select p.staff_id, st.full_name,
                   coalesce(m.visits, 0) as visits, coalesce(m.turnover, 0) as turnover,
                   coalesce(o.done, 0) as done, coalesce(o.no_show, 0) as no_show,
                   r.served, r.returning_clients
              from people p
              join public.staff st on st.id = p.staff_id and st.biz_id = p_biz_id
              left join money m on m.staff_id = p.staff_id
              left join outcomes o on o.staff_id = p.staff_id
              left join returning_share r on r.staff_id = p.staff_id
        )
        select coalesce(jsonb_agg(jsonb_build_object(
                   'staffId', x.staff_id,
                   'name', coalesce(nullif(btrim(x.full_name), ''), ''),
                   'visits', x.visits,
                   'turnover', round(x.turnover, 2),
                   'avgCheck', case when x.visits = 0 then null else round(x.turnover / x.visits, 2) end,
                   'noShow', x.no_show,
                   'noShowRate', case when x.done + x.no_show = 0 then null else round(x.no_show::numeric / (x.done + x.no_show), 4) end,
                   'returningRate', case when coalesce(x.served, 0) = 0 then null
                                         else round(x.returning_clients::numeric / x.served, 4) end)
                   order by x.turnover desc, x.visits desc, x.full_name, x.staff_id), '[]'::jsonb)
          into v_staff
          from rows x;
    end if;

    -- Load: weekday x hour of the visit start.
    if 'load' = any (v_sections) then
        with b as (
            select extract(isodow from bk.start_at at time zone v_tz)::int as wd,
                   extract(hour from bk.start_at at time zone v_tz)::int as hr
              from public.bookings bk
             where bk.biz_id = p_biz_id and bk.start_at >= v_start and bk.start_at < v_end
               and bk.status in ('paid', 'confirmed', 'no_show')
               and (p_branch_id is null or bk.branch_id = p_branch_id)
               and (p_staff_id is null or bk.staff_id = p_staff_id)
        ), bounds as (
            select coalesce(min(hr), 9) as h_from, coalesce(max(hr), 21) as h_to from b
        ), counts as (
            select wd, hr, count(*) as n from b group by wd, hr
        )
        select jsonb_build_object(
                   'hourFrom', bo.h_from,
                   'hourTo', bo.h_to,
                   'cells', coalesce((select jsonb_agg(jsonb_build_object('weekday', w.w, 'hour', h.h, 'visits', coalesce(c.n, 0))
                                                       order by w.w, h.h)
                                        from generate_series(1, 7) as w(w)
                                        cross join generate_series(bo.h_from, bo.h_to) as h(h)
                                        left join counts c on c.wd = w.w and c.hr = h.h), '[]'::jsonb))
          into v_load
          from bounds bo;
    end if;

    return jsonb_build_object(
        'period', jsonb_build_object('from', to_char(p_from, 'YYYY-MM-DD'), 'to', to_char(p_to, 'YYYY-MM-DD'),
                                     'today', to_char(v_today, 'YYYY-MM-DD'), 'tz', v_tz),
        'filters', jsonb_build_object('branchId', p_branch_id, 'staffId', p_staff_id),
        'bookings', v_bookings,
        'money', v_money,
        'clients', v_clients,
        'services', v_services,
        'staff', v_staff,
        'load', v_load);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.business_client_card(p_biz_id uuid, p_key text, p_history_limit integer DEFAULT 50, p_history_offset integer DEFAULT 0, p_locale text DEFAULT 'ru'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_actor uuid := auth.uid();
    v_locale text := case when p_locale in ('ky', 'en') then p_locale else 'ru' end;
    v_limit integer := least(greatest(coalesce(p_history_limit, 50), 1), 100);
    v_offset integer := least(greatest(coalesce(p_history_offset, 0), 0), 100000);
    v_role text;
    v_manager boolean;
    v_staff_ids uuid[];
    v_tz text;
    v_today date;
    v_now timestamptz := now();
    v_account uuid;
    v_phone text;
    v_email text;
    v_profile_name text;
    v_package_name text;
    v_imported_name text;
    v_ids uuid[];
    v_rows uuid[];
    v_canonical text;
    v_line_spent numeric;
    v_package_spent numeric;
    v_client jsonb;
    v_summary jsonb;
    v_upcoming jsonb;
    v_history jsonb;
    v_history_total integer;
    v_packages jsonb;
    v_notes jsonb;
    v_merged jsonb := '[]'::jsonb;
    v_suggestions jsonb := '[]'::jsonb;
    v_has_children boolean;
    v_norm text;
    v_seen text[] := '{}'::text[];
    v_cand record;
    v_r record;
    v_cand_has_children boolean;
    v_cand_name text;
    v_cand_stats record;
begin
    select a.o_role, a.o_staff_ids, a.o_account, a.o_phone, a.o_canonical, a.o_ids, a.o_rows
      into v_role, v_staff_ids, v_account, v_phone, v_canonical, v_ids, v_rows
      from private.client_card_access(p_biz_id, p_key, false) a;
    v_manager := v_role = 'manager';

    if v_account is not null then
        select case when u.email_confirmed_at is not null and u.deleted_at is null
                    then nullif(btrim(u.email), '') end
          into v_email
          from auth.users u
         where u.id = v_account;
        if not found then
            v_email := null;
        end if;
        select nullif(btrim(pr.full_name), '') into v_profile_name from public.profiles pr where pr.id = v_account;
        select btrim(cvp.client_name) into v_package_name
          from public.client_visit_packages cvp
          join public.visit_package_plans pl on pl.id = cvp.plan_id
         where cvp.client_id = v_account and pl.biz_id = p_biz_id and nullif(btrim(cvp.client_name), '') is not null
         order by cvp.purchased_at desc, cvp.id desc
         limit 1;
    end if;

    -- the name from the owner's file, when no booking, profile or package has one (20261231580000)
    select c.imported_name into v_imported_name
      from public.business_clients c
     where c.id = any (v_rows) and c.imported_name is not null
     order by (c.merged_into_id is not null), c.created_at, c.id
     limit 1;

    v_tz := public.finance_business_timezone(p_biz_id);
    v_today := (v_now at time zone v_tz)::date;

    -- Header and summary.
    with b as (
        select b.* from public.bookings b where b.id = any (v_ids)
    ), latest as (
        select (array_agg(btrim(b.client_name) order by b.start_at desc, b.id desc)
                    filter (where nullif(btrim(b.client_name), '') is not null))[1] as name,
               (array_agg(btrim(b.client_phone) order by b.start_at desc, b.id desc)
                    filter (where nullif(btrim(b.client_phone), '') is not null))[1] as phone,
               (array_agg(btrim(b.client_email) order by b.start_at desc, b.id desc)
                    filter (where nullif(btrim(b.client_email), '') is not null))[1] as email,
               min(b.start_at) as first_visit_at,
               max(b.start_at) filter (where b.status = 'paid') as last_visit_at,
               count(*) filter (where b.status = 'paid') as visits,
               count(*) filter (where b.status = 'no_show') as no_shows,
               -- 20261231700000: leaving the live queue is not a cancelled booking.
               count(*) filter (where b.status = 'cancelled' and b.source is distinct from 'walk_in') as cancellations
          from b
    )
    select jsonb_build_object(
               'key', v_canonical,
               'kind', case when v_account is not null then 'account' else 'guest' end,
               'name', coalesce(v_profile_name, l.name, v_package_name, v_imported_name),
               'phone', case when v_account is not null
                             then coalesce(v_phone, public.normalize_booking_phone(l.phone), l.phone)
                             else v_phone end,
               'email', coalesce(v_email, l.email),
               'firstVisitAt', l.first_visit_at),
           jsonb_build_object(
               'lastVisitAt', l.last_visit_at,
               'visits', l.visits,
               'noShows', l.no_shows,
               'cancellations', l.cancellations)
      into v_client, v_summary
      from latest l;

    if v_manager then
        select coalesce(sum(case when i.payment_method = 'package' then 0
                                 else greatest(coalesce(i.service_amount, 0)
                                               - least(coalesce(i.package_amount, 0), coalesce(i.service_amount, 0)), 0) end), 0)
          into v_line_spent
          from public.staff_shift_items i
         where i.booking_id = any (v_ids);

        select coalesce(sum(case when cvp.sale_price is null then 0
                                 else greatest(cvp.sale_price - coalesce(cvp.refund_amount, 0), 0) end), 0)
          into v_package_spent
          from public.client_visit_packages cvp
          join public.visit_package_plans pl on pl.id = cvp.plan_id
         where v_account is not null and cvp.client_id = v_account and pl.biz_id = p_biz_id;
    end if;

    v_summary := v_summary || jsonb_build_object(
        -- the business's money is the owner's: a master sees no total
        'spent', case when v_manager then v_line_spent + v_package_spent end,
        'favoriteStaffName', (
            select st.full_name
              from public.bookings b
              join public.staff st on st.id = b.staff_id
             where b.id = any (v_ids) and b.status = 'paid'
             group by st.id, st.full_name
             order by count(*) desc, max(b.start_at) desc, st.id
             limit 1),
        'favoriteServiceName', (
            select case v_locale when 'ky' then coalesce(nullif(btrim(s.name_ky), ''), s.name_ru)
                                 when 'en' then coalesce(nullif(btrim(s.name_en), ''), s.name_ru)
                                 else s.name_ru end
              from (select coalesce(bs.service_id, b.service_id) as service_id, b.start_at
                      from public.bookings b
                      left join public.booking_services bs on bs.booking_id = b.id
                     where b.id = any (v_ids) and b.status = 'paid') x
              join public.services s on s.id = x.service_id
             group by s.id, s.name_ru, s.name_ky, s.name_en
             order by count(*) desc, max(x.start_at) desc, s.id
             limit 1));

    -- Visits: upcoming (pending or confirmed, still ahead) and the history (everything else). A master sees the
    -- amount of their own visits only.
    with rows as (
        select b.id, b.start_at,
               (b.status in ('hold', 'confirmed') and b.start_at > v_now) as upcoming,
               jsonb_build_object(
                   'bookingId', b.id,
                   'startAt', b.start_at,
                   'endAt', b.end_at,
                   'status', b.status,
                   'branchName', br.name,
                   'staffName', st.full_name,
                   'services', coalesce(
                       (select jsonb_agg(case v_locale when 'ky' then coalesce(nullif(btrim(s.name_ky), ''), s.name_ru)
                                                       when 'en' then coalesce(nullif(btrim(s.name_en), ''), s.name_ru)
                                                       else s.name_ru end
                                         order by bs.order_index, bs.id)
                          from public.booking_services bs
                          join public.services s on s.id = bs.service_id
                         where bs.booking_id = b.id),
                       case when sv.id is null then '[]'::jsonb
                            else jsonb_build_array(case v_locale when 'ky' then coalesce(nullif(btrim(sv.name_ky), ''), sv.name_ru)
                                                                 when 'en' then coalesce(nullif(btrim(sv.name_en), ''), sv.name_ru)
                                                                 else sv.name_ru end) end),
                   'amount', case when v_manager or b.staff_id = any (v_staff_ids) then li.amount end,
                   'paidByPackage', coalesce(li.by_package, false)
                       or exists (select 1 from public.client_visit_package_uses u
                                   where u.booking_id = b.id and u.reverted_at is null),
                   'rating', (select rv.rating from public.reviews rv
                               where rv.booking_id = b.id
                               order by rv.created_at desc, rv.id desc
                               limit 1),
                   'shiftNote', li.note) as item
          from public.bookings b
          left join public.branches br on br.id = b.branch_id
          left join public.staff st on st.id = b.staff_id
          left join public.services sv on sv.id = b.service_id
          left join lateral (
              select sum(i.service_amount) as amount,
                     bool_or(i.payment_method = 'package' or coalesce(i.package_amount, 0) > 0) as by_package,
                     (array_agg(btrim(i.note) order by i.created_at, i.id)
                          filter (where nullif(btrim(i.note), '') is not null))[1] as note
                from public.staff_shift_items i
               where i.booking_id = b.id
          ) li on true
         where b.id = any (v_ids)
    )
    select coalesce((select jsonb_agg(r.item order by r.start_at, r.id) from rows r where r.upcoming), '[]'::jsonb),
           coalesce((select jsonb_agg(h.item order by h.start_at desc, h.id desc)
                       from (select r.* from rows r where not r.upcoming
                              order by r.start_at desc, r.id desc
                              limit v_limit offset v_offset) h), '[]'::jsonb),
           (select count(*) from rows r where not r.upcoming)::integer
      into v_upcoming, v_history, v_history_total;

    -- Active packages of this business (accounts only: a package is sold to an account). No prices.
    select coalesce(jsonb_agg(jsonb_build_object(
               'id', cvp.id,
               'planName', case v_locale
                               when 'ky' then coalesce(nullif(btrim(cvp.plan_name_ky), ''), nullif(btrim(pl.name_ky), ''), cvp.plan_name_ru, pl.name_ru)
                               when 'en' then coalesce(nullif(btrim(cvp.plan_name_en), ''), nullif(btrim(pl.name_en), ''), cvp.plan_name_ru, pl.name_ru)
                               else coalesce(cvp.plan_name_ru, pl.name_ru) end,
               'remaining', cvp.remaining_visits,
               'total', coalesce(cvp.visits_total, pl.visit_count),
               'validUntil', cvp.valid_until)
               order by cvp.valid_until, cvp.id), '[]'::jsonb)
      into v_packages
      from public.client_visit_packages cvp
      join public.visit_package_plans pl on pl.id = cvp.plan_id
     where v_account is not null
       and cvp.client_id = v_account
       and pl.biz_id = p_biz_id
       and cvp.cancelled_at is null
       and cvp.remaining_visits > 0
       and cvp.valid_until >= v_today;

    -- Notes of the root and of every card merged into it: pinned first, then the newest; at most 200.
    select coalesce(jsonb_agg(private.client_card_note_json(n, v_actor, v_manager)
                              order by n.pinned desc, n.created_at desc, n.id), '[]'::jsonb)
      into v_notes
      from (select x.*
              from public.business_client_notes x
             where x.business_client_id = any (v_rows)
               and x.deleted_at is null
             order by x.pinned desc, x.created_at desc, x.id
             limit 200) n;

    -- Step 3, managers only: the open card's masked phone (the confirmation of a deletion names its last 4 digits).
    if v_manager then
        v_client := v_client || jsonb_build_object('maskedPhone', private.client_card_mask_phone(v_client->>'phone'));
    end if;
    -- Step 3, managers only: the cards merged into this one and «возможно, тот же клиент».
    if v_manager then
        select coalesce(jsonb_agg(jsonb_build_object(
                   'key', 'p:' || c.phone_e164,
                   'kind', 'guest',
                   'maskedPhone', private.client_card_mask_phone(c.phone_e164),
                   'mergedAt', c.merged_at,
                   'mergedByName', private.client_card_actor_name(p_biz_id, c.merged_by))
                   order by c.merged_at desc, c.id), '[]'::jsonb),
               count(*) > 0
          into v_merged, v_has_children
          from public.business_clients c
         where c.id = any (v_rows) and c.merged_into_id is not null and c.phone_e164 is not null;

        -- Up to 5 other root cards with the same normalized name that may merge with this one: the guest goes into the
        -- other card; of two guests the candidate goes into this card. A candidate that would have to be the source
        -- but has cards merged into it, and this card when it would be the source and has some, are left out.
        v_norm := private.client_card_norm_name(v_client->>'name');
        if v_norm is not null then
            for v_cand in
                select distinct x.k
                  from (select case when b.client_id is not null then 'a:' || b.client_id::text
                                    else 'p:' || public.normalize_booking_phone(b.client_phone) end as k
                          from public.bookings b
                         where b.biz_id = p_biz_id and private.client_card_norm_name(b.client_name) = v_norm
                        union
                        select 'a:' || pr.id::text
                          from public.profiles pr
                         where pr.id in (select b.client_id from public.bookings b where b.biz_id = p_biz_id and b.client_id is not null)
                           and private.client_card_norm_name(pr.full_name) = v_norm
                        union
                        select 'a:' || cvp.client_id::text
                          from public.client_visit_packages cvp
                          join public.visit_package_plans pl on pl.id = cvp.plan_id
                         where pl.biz_id = p_biz_id and cvp.client_id is not null
                           and private.client_card_norm_name(cvp.client_name) = v_norm
                        union
                        select 'p:' || c.phone_e164
                          from public.business_clients c
                         where c.biz_id = p_biz_id and c.client_id is null and c.anonymized_at is null
                           and c.merged_into_id is null and c.phone_e164 is not null
                           and private.client_card_norm_name(c.imported_name) = v_norm) x
                 where x.k is not null
                 order by x.k
                 limit 30
            loop
                begin
                    select r.o_account, r.o_phone, r.o_canonical, r.o_ids, r.o_rows into v_r
                      from private.client_card_resolve(p_biz_id, v_cand.k) r;
                exception when sqlstate 'P0002' or sqlstate '22023' then
                    continue;
                end;
                if v_r.o_canonical = v_canonical or v_r.o_canonical = any (v_seen) then
                    continue;
                end if;
                v_seen := v_seen || v_r.o_canonical;
                if v_account is not null and v_r.o_account is not null then
                    continue;
                end if;
                select exists (select 1 from public.business_clients c
                                where c.id = any (v_r.o_rows) and c.merged_into_id is not null)
                  into v_cand_has_children;
                if (v_r.o_account is null and v_cand_has_children)
                   or (v_account is null and v_r.o_account is not null and v_has_children) then
                    continue;
                end if;
                select coalesce(
                           (select nullif(btrim(pr.full_name), '') from public.profiles pr where v_r.o_account is not null and pr.id = v_r.o_account),
                           (select btrim(b.client_name) from public.bookings b
                             where b.id = any (v_r.o_ids) and nullif(btrim(b.client_name), '') is not null
                             order by b.start_at desc, b.id desc limit 1),
                           (select btrim(cvp.client_name) from public.client_visit_packages cvp
                              join public.visit_package_plans pl on pl.id = cvp.plan_id
                             where v_r.o_account is not null and cvp.client_id = v_r.o_account and pl.biz_id = p_biz_id
                               and nullif(btrim(cvp.client_name), '') is not null
                             order by cvp.purchased_at desc, cvp.id desc limit 1),
                           (select c.imported_name from public.business_clients c
                             where c.id = any (v_r.o_rows) and c.imported_name is not null
                             order by (c.merged_into_id is not null), c.created_at, c.id limit 1))
                  into v_cand_name;
                if private.client_card_norm_name(v_cand_name) is distinct from v_norm then
                    continue;
                end if;
                select count(*) filter (where b.status = 'paid') as visits,
                       max(b.start_at) filter (where b.status = 'paid') as last_visit_at
                  into v_cand_stats
                  from public.bookings b
                 where b.id = any (v_r.o_ids);
                v_suggestions := v_suggestions || jsonb_build_array(jsonb_build_object(
                    'key', v_r.o_canonical,
                    'kind', case when v_r.o_account is not null then 'account' else 'guest' end,
                    'name', v_cand_name,
                    'maskedPhone', private.client_card_mask_phone(v_r.o_phone),
                    'visits', v_cand_stats.visits,
                    'lastVisitAt', v_cand_stats.last_visit_at));
                exit when jsonb_array_length(v_suggestions) >= 5;
            end loop;
        end if;
    end if;

    return jsonb_build_object(
        'timezone', v_tz,
        'viewer', jsonb_build_object('role', v_role, 'canSeeMoney', v_manager, 'canManageAllNotes', v_manager,
                                     'canMerge', v_manager, 'canDeleteGuestData', v_manager and v_account is null),
        'client', v_client,
        'summary', v_summary,
        'upcoming', v_upcoming,
        'history', v_history,
        'historyTotal', v_history_total,
        'packages', v_packages,
        'notes', v_notes,
        'merged', v_merged,
        'suggestions', v_suggestions);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.business_clients_page(p_biz_id uuid, p_search text DEFAULT NULL::text, p_sort text DEFAULT 'lastVisit'::text, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_actor uuid := auth.uid();
    v_raw text := left(nullif(btrim(coalesce(p_search, '')), ''), 100);
    v_pattern text;
    v_digits text;
    v_digits_intl text;
    v_sort text := coalesce(nullif(btrim(p_sort), ''), 'lastVisit');
    v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
    v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 100000);
    v_today date;
    v_result jsonb;
begin
    if p_biz_id is null
       or not (coalesce(auth.role(), '') = 'service_role'
               or coalesce(public.finance_can_manage_business(v_actor, p_biz_id), false)) then
        raise exception 'CLIENT_CARD_FORBIDDEN' using errcode = '42501';
    end if;
    if v_sort not in ('lastVisit', 'visits', 'spent') then
        raise exception 'CLIENT_CARD_BAD_SORT' using errcode = '22023';
    end if;
    v_today := (now() at time zone public.finance_business_timezone(p_biz_id))::date;

    if v_raw is not null then
        -- a literal substring: the backslash is the LIKE escape character
        v_pattern := '%' || replace(replace(replace(v_raw, chr(92), chr(92) || chr(92)), '%', chr(92) || '%'), '_', chr(92) || '_') || '%';
        -- phones are stored as +996555123456 and as free text from the desk (0555 12-34-56)
        if v_raw ~ '^[0-9 ()+.-]+$' and length(regexp_replace(v_raw, '[^0-9]', '', 'g')) >= 3 then
            v_digits := regexp_replace(v_raw, '[^0-9]', '', 'g');
            -- a local number typed with its leading 0 also finds the +996 form
            if left(v_digits, 1) = '0' and length(v_digits) >= 4 then
                v_digits_intl := '996' || substr(v_digits, 2);
            end if;
        end if;
    end if;

    with merged_phone as (
        -- step 3: a guest phone merged into another card belongs to that root
        select g.phone_e164 as phone, r.client_id as root_account, r.phone_e164 as root_phone
          from public.business_clients g
          join public.business_clients r on r.id = g.merged_into_id
         where g.biz_id = p_biz_id and g.client_id is null and g.anonymized_at is null
           and g.merged_into_id is not null and g.phone_e164 is not null
    ), imported as (
        -- guests loaded from the owner's file (20261231580000)
        select c.phone_e164 as phone, c.imported_name as name
          from public.business_clients c
         where c.biz_id = p_biz_id and c.client_id is null and c.anonymized_at is null
           and c.merged_into_id is null and c.imported_at is not null and c.phone_e164 is not null
    ), pkg_acc as (
        -- accounts with a visit package of this business, booked here or not
        select distinct cvp.client_id as id
          from public.client_visit_packages cvp
          join public.visit_package_plans pl on pl.id = cvp.plan_id
         where pl.biz_id = p_biz_id and cvp.client_id is not null
    ), acc as (
        select b.client_id as id
          from public.bookings b
         where b.biz_id = p_biz_id and b.client_id is not null
        union
        select pa.id from pkg_acc pa
        union
        select mp.root_account from merged_phone mp where mp.root_account is not null
    ), acc_contact as (
        select a.id,
               case when u.phone_confirmed_at is not null and u.deleted_at is null
                    then public.normalize_booking_phone(u.phone) end as phone,
               case when u.email_confirmed_at is not null and u.deleted_at is null
                    then nullif(btrim(u.email), '') end as email,
               nullif(btrim(pr.full_name), '') as profile_name
          from acc a
          left join auth.users u on u.id = a.id
          left join public.profiles pr on pr.id = a.id
    ), phone_owner as (
        select distinct on (c.phone) c.phone, c.id
          from acc_contact c
         where c.phone is not null
         order by c.phone, c.id
    ), base as materialized (
        -- the phone of a guest booking is normalized once
        select b.id, b.status, b.start_at, b.client_name, b.client_phone, b.client_email, b.client_id,
               -- 20261231700000: leaving the live queue is not a cancelled booking.
               (b.status = 'cancelled' and b.source is not distinct from 'walk_in') as left_queue,
               case when b.client_id is null then public.normalize_booking_phone(b.client_phone) end as guest_phone
          from public.bookings b
         where b.biz_id = p_biz_id
    ), routed as (
        select x.id, x.status, x.start_at, x.client_name, x.client_phone, x.client_email, x.client_id, x.left_queue,
               mp.root_account,
               case when x.client_id is null then coalesce(mp.root_phone, x.guest_phone) end as guest_phone
          from base x
          left join merged_phone mp on x.client_id is null and mp.phone = x.guest_phone
    ), keyed as (
        select x.id, x.status, x.start_at, x.client_name, x.client_phone, x.client_email, x.left_queue,
               coalesce(x.client_id, x.root_account, po.id) as account_id,
               x.guest_phone
          from routed x
          left join phone_owner po on x.client_id is null and x.root_account is null and po.phone = x.guest_phone
    ), team_ids as (
        -- private.is_business_team_member (20261212090000) as two sets, evaluated once per call:
        -- the owner, staff cards and owner/admin/staff roles, and their phones.
        select z.owner_id as id from public.businesses z where z.id = p_biz_id and z.owner_id is not null
        union
        select s.user_id from public.staff s where s.biz_id = p_biz_id and s.user_id is not null
        union
        select ur.user_id from public.user_roles ur join public.roles ro on ro.id = ur.role_id
         where ur.biz_id = p_biz_id and ro.key in ('owner', 'staff')
    ), team_phones as (
        select x.phone
          from (select public.normalize_booking_phone(s.phone) as phone from public.staff s where s.biz_id = p_biz_id
                union
                select public.normalize_booking_phone(p.phone) from team_ids t join public.profiles p on p.id = t.id) x
         where x.phone is not null
    ), clients as (
        select case when k.account_id is not null then 'a:' || k.account_id::text else 'p:' || k.guest_phone end as key,
               k.account_id,
               max(k.guest_phone) as guest_phone,
               min(k.start_at) as first_visit_at,
               max(k.start_at) filter (where k.status = 'paid') as last_visit_at,
               count(*) filter (where k.status = 'paid') as visits,
               count(*) filter (where k.status = 'no_show') as no_shows,
               count(*) filter (where k.status = 'cancelled' and not k.left_queue) as cancellations,
               (array_agg(btrim(k.client_name) order by k.start_at desc, k.id desc)
                    filter (where nullif(btrim(k.client_name), '') is not null))[1] as booking_name,
               (array_agg(btrim(k.client_phone) order by k.start_at desc, k.id desc)
                    filter (where nullif(btrim(k.client_phone), '') is not null))[1] as booking_phone,
               (array_agg(btrim(k.client_email) order by k.start_at desc, k.id desc)
                    filter (where nullif(btrim(k.client_email), '') is not null))[1] as booking_email,
               coalesce(sum(li.spent), 0) as line_spent,
               coalesce(bool_or(v_raw is not null and (
                    k.client_name ilike v_pattern
                    or k.client_email ilike v_pattern
                    or k.client_phone ilike v_pattern
                    or (v_digits is not null and regexp_replace(coalesce(k.client_phone, ''), '[^0-9]', '', 'g') like '%' || v_digits || '%')
                    or (v_digits_intl is not null and regexp_replace(coalesce(k.client_phone, ''), '[^0-9]', '', 'g') like '%' || v_digits_intl || '%'))),
                    false) as booking_match
          from keyed k
          left join lateral (
              select sum(case when i.payment_method = 'package' then 0
                              else greatest(coalesce(i.service_amount, 0)
                                            - least(coalesce(i.package_amount, 0), coalesce(i.service_amount, 0)), 0) end) as spent
                from public.staff_shift_items i
               where i.booking_id = k.id
          ) li on true
         where k.account_id is not null or k.guest_phone is not null
         group by 1, 2
    ), all_clients as (
        select c.* from clients c
        union all
        -- a package buyer without bookings here: no visits, its packages only
        select 'a:' || pa.id::text, pa.id, null::text, null::timestamptz, null::timestamptz, 0::bigint, 0::bigint, 0::bigint,
               null::text, null::text, null::text, 0::numeric, false
          from pkg_acc pa
         where not exists (select 1 from clients c where c.account_id = pa.id)
        union all
        -- a loaded guest without bookings here; one whose phone is an account client's belongs to that account
        select 'p:' || i.phone, null::uuid, i.phone, null::timestamptz, null::timestamptz, 0::bigint, 0::bigint, 0::bigint,
               null::text, null::text, null::text, 0::numeric, false
          from imported i
         where not exists (select 1 from clients c where c.key = 'p:' || i.phone)
           and not exists (select 1 from phone_owner po where po.phone = i.phone)
    ), enriched as (
        select c.*,
               ac.phone as account_phone,
               ac.email as account_email,
               ac.profile_name,
               coalesce(pk.net, 0) as package_spent,
               coalesce(pk.active, 0) as active_packages,
               pk.client_name as package_name,
               im.name as imported_name
          from all_clients c
          left join imported im on c.account_id is null and im.phone = c.guest_phone
          left join acc_contact ac on ac.id = c.account_id
          left join lateral (
              select sum(case when cvp.sale_price is null then 0
                              else greatest(cvp.sale_price - coalesce(cvp.refund_amount, 0), 0) end) as net,
                     count(*) filter (where cvp.cancelled_at is null and cvp.remaining_visits > 0
                                        and cvp.valid_until >= v_today) as active,
                     (array_agg(btrim(cvp.client_name) order by cvp.purchased_at desc, cvp.id desc)
                          filter (where nullif(btrim(cvp.client_name), '') is not null))[1] as client_name
                from public.client_visit_packages cvp
                join public.visit_package_plans pl on pl.id = cvp.plan_id
               where c.account_id is not null and cvp.client_id = c.account_id and pl.biz_id = p_biz_id
          ) pk on true
    ), shaped as (
        select e.key,
               case when e.account_id is not null then 'account' else 'guest' end as kind,
               coalesce(e.profile_name, e.booking_name, e.package_name, e.imported_name) as name,
               case when e.account_id is not null
                    then coalesce(e.account_phone, public.normalize_booking_phone(e.booking_phone), e.booking_phone)
                    else e.guest_phone end as phone,
               coalesce(e.account_email, e.booking_email) as email,
               e.first_visit_at, e.last_visit_at, e.visits, e.no_shows, e.cancellations,
               e.line_spent + e.package_spent as spent,
               e.active_packages,
               e.account_id,
               e.booking_match
          from enriched e
         where not (e.account_id is not null and exists (select 1 from team_ids t where t.id = e.account_id))
           and not exists (select 1 from team_phones tp
                            where tp.phone = case when e.account_id is not null then e.account_phone else e.guest_phone end)
    ), matched as (
        select s.*
          from shaped s
         where v_raw is null
            or s.booking_match
            or s.name ilike v_pattern
            or s.email ilike v_pattern
            or (v_digits is not null and regexp_replace(coalesce(s.phone, ''), '[^0-9]', '', 'g') like '%' || v_digits || '%')
            or (v_digits_intl is not null and regexp_replace(coalesce(s.phone, ''), '[^0-9]', '', 'g') like '%' || v_digits_intl || '%')
    ), page as (
        select m.*
          from matched m
         order by case when v_sort = 'visits' then m.visits end desc nulls last,
                  case when v_sort = 'spent' then m.spent end desc nulls last,
                  m.last_visit_at desc nulls last,
                  m.first_visit_at desc nulls last,
                  m.key
         limit v_limit offset v_offset
    )
    select jsonb_build_object(
        'total', (select count(*) from matched),
        'items', coalesce((
            select jsonb_agg(jsonb_build_object(
                       'key', p.key,
                       'kind', p.kind,
                       'name', p.name,
                       'phone', p.phone,
                       'email', p.email,
                       'firstVisitAt', p.first_visit_at,
                       'lastVisitAt', p.last_visit_at,
                       'visits', p.visits,
                       'noShows', p.no_shows,
                       'cancellations', p.cancellations,
                       'spent', p.spent,
                       'activePackages', p.active_packages)
                   order by case when v_sort = 'visits' then p.visits end desc nulls last,
                            case when v_sort = 'spent' then p.spent end desc nulls last,
                            p.last_visit_at desc nulls last,
                            p.first_visit_at desc nulls last,
                            p.key)
              from page p), '[]'::jsonb))
      into v_result;

    return v_result;
end;
$function$
;

commit;
