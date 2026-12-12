-- Owner «Отчёты» (Reports), replacing the snapshot analytics of the business dashboard (contract of 13.12.2026,
-- docs/analytics/REPORTS.md). Everything is computed on request, in the business time zone, half-open day bounds
-- [from 00:00, to+1 00:00), today included.
--
-- 1. public.business_reports(p_biz_id, p_actor_id, p_from, p_to, p_branch_id, p_staff_id, p_locale, p_sections):
--    service role only; the actor must manage the business (finance_can_manage_business: owner / admin / manager /
--    platform admin, never a master), as read_daily_cash_report. Sections:
--      bookings  - bookings by visit day (start_at), holds excluded; done = paid; upcoming / notClosed = confirmed with
--                  the visit still going on or ahead / already over (end_at vs now); online / staffMade from
--                  bookings.created_via;
--      money     - the Finance turnover (read_finance_report_snapshot + the open-shift preview): a closed shift counts
--                  its staff_shifts.total_amount, an open shift the sum of its lines' service_amount; shifts by
--                  shift_date, branch = staff_shifts.branch_id, master = staff_shifts.staff_id. Visits = shift lines
--                  (walk-ins included);
--      clients   - client identity of the client card (business_clients_page, 20261228110000): an account, or a guest
--                  phone; a guest phone merged into another card counts as the root; a guest phone that is an account's
--                  confirmed phone counts as the account; the business's own team is never a client. A visit is a paid
--                  booking. new = first visit ever in the business falls in the period;
--      services  - shift lines of the period by the booking's service (a walk-in line or a complex visit by its typed
--                  name, matched to the business's service of that name), grouped by the shown name, top 10 by turnover;
--      staff     - per master: lines / turnover (as money), no-shows of their bookings, share of returning clients;
--      load      - weekday x hour of the visit start (paid, confirmed, no_show bookings), a full grid hourFrom..hourTo.
--    p_sections lists the optional sections to compute (money, clients, services, staff, load; null = all); the others
--    come back null (the API locks them by tariff). Errors: 42501 REPORTS_FORBIDDEN, 22023 REPORTS_RANGE_INVALID
--    (from > to, more than 366 days, null), 22023 REPORTS_SCOPE_INVALID (a branch or master of another business).
-- 2. bookings.created_via ('online' | 'staff', null for older bookings). bookings.source already exists (default 'web',
--    'guest', 'walk_in') and is not who-made-it, hence a new column. Stamped on insert by a trigger: the setting
--    app.booking_source ('online' | 'staff') when a caller sets it, else the booking writer in the call stack
--    (GET DIAGNOSTICS PG_CONTEXT; a function setting via ALTER FUNCTION ... SET needs a superuser on Supabase):
--    online - _hold_slot_for_actor, _hold_complex_slot_for_actor (the client's own booking: hold_slot,
--             create_confirmed_booking), hold_slot_guest, hold_complex_slot_guest (the public guest form);
--    staff  - create_internal_booking, create_internal_complex_booking (cabinet, reception, master).
--    These six and walk_in_join are every INSERT INTO public.bookings of supabase/generated/function-definitions.sql.
--    A walk-in queue ticket (walk_in_join inserts the booking, then the entry) takes it from the entry's origin:
--    client_app / client_web = online, reception / staff = staff. Nobody else can change it later.
--    A renamed booking writer must be added to private.bookings_created_via (the isolated suite checks the six).
--    Backfill: guest-form bookings (source = 'guest') are online; walk-in bookings follow their entry's origin;
--    every other old booking stays null («источник неизвестен»).
--
-- Rollback:
--   drop function public.business_reports(uuid, uuid, date, date, uuid, uuid, text, text[]);
--   drop function private.report_client_keys(uuid);
--   drop trigger walk_in_queue_entries_booking_created_via on public.walk_in_queue_entries;
--   drop function private.walk_in_entry_booking_created_via();
--   drop trigger bookings_created_via on public.bookings; drop function private.bookings_created_via();
--   alter table public.bookings drop constraint bookings_created_via_check, drop column created_via.
begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Who made the booking
-- ---------------------------------------------------------------------------------------------------------------

alter table public.bookings add column if not exists created_via text;
alter table public.bookings drop constraint if exists bookings_created_via_check;
alter table public.bookings add constraint bookings_created_via_check check (created_via is null or created_via in ('online', 'staff'));
comment on column public.bookings.created_via is
    'Who made the booking: online (the client on the site / app, the guest form, a walk-in ticket taken by the client), staff (cabinet, reception, master). Null: made before 20261229100000 and not derivable. Set on insert only.';

create or replace function private.bookings_created_via()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
declare
    v_stack text;
begin
    if tg_op = 'INSERT' then
        new.created_via := case current_setting('app.booking_source', true)
                               when 'online' then 'online' when 'staff' then 'staff' end;
        if new.created_via is null then
            get diagnostics v_stack = pg_context;
            new.created_via := case
                when v_stack ~ '\mcreate_internal_(complex_)?booking\(' then 'staff'
                when v_stack ~ '\m_hold_(complex_)?slot_for_actor\(' or v_stack ~ '\mhold_(complex_)?slot_guest\(' then 'online'
            end;
        end if;
    elsif coalesce(current_setting('kezek.booking_created_via', true), '') <> 'walk_in_entry' then
        new.created_via := old.created_via;
    end if;
    return new;
end;
$$;
revoke all on function private.bookings_created_via() from public, anon, authenticated;

drop trigger if exists bookings_created_via on public.bookings;
create trigger bookings_created_via before insert or update of created_via on public.bookings
    for each row execute function private.bookings_created_via();

create or replace function private.walk_in_entry_booking_created_via()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    if new.booking_id is not null then
        perform set_config('kezek.booking_created_via', 'walk_in_entry', true);
        update public.bookings
           set created_via = case when new.origin in ('client_app', 'client_web') then 'online' else 'staff' end
         where id = new.booking_id and created_via is null;
        perform set_config('kezek.booking_created_via', '', true);
    end if;
    return new;
end;
$$;
revoke all on function private.walk_in_entry_booking_created_via() from public, anon, authenticated;

drop trigger if exists walk_in_queue_entries_booking_created_via on public.walk_in_queue_entries;
create trigger walk_in_queue_entries_booking_created_via after insert on public.walk_in_queue_entries
    for each row execute function private.walk_in_entry_booking_created_via();

-- Backfill what is known for sure. Row by row: the update fires the bookings row triggers, and
-- bookings_branch_guard re-checks the master's branch assignment on the visit day, which an old booking
-- of a master who has since moved can fail. Such a row keeps null instead of failing the migration.
do $$
declare
    r record;
begin
    perform set_config('kezek.booking_created_via', 'walk_in_entry', true);
    for r in
        select b.id,
               case when b.source = 'guest' or e.origin in ('client_app', 'client_web') then 'online' else 'staff' end as via
          from public.bookings b
          left join public.walk_in_queue_entries e on e.booking_id = b.id
         where b.created_via is null and (b.source = 'guest' or e.id is not null)
    loop
        begin
            update public.bookings set created_via = r.via where id = r.id and created_via is null;
        exception when others then
            raise warning 'created_via backfill skipped booking %: %', r.id, sqlstate;
        end;
    end loop;
    perform set_config('kezek.booking_created_via', '', true);
end
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Client identity of a booking (the client card's rule, business_clients_page of 20261228110000)
-- ---------------------------------------------------------------------------------------------------------------

-- Every booking of the business that belongs to a client: its card key ('a:<account>' or 'p:<E.164>') and the account
-- if any. Bookings of the business's team (owner, staff cards, roles, and their phones) and bookings with neither an
-- account nor a usable phone are left out.
create or replace function private.report_client_keys(p_biz_id uuid)
returns table (booking_id uuid, client_key text, account_id uuid)
language sql
stable
set search_path = pg_catalog, public
as $$
    with merged_phone as (
        select g.phone_e164 as phone, r.client_id as root_account, r.phone_e164 as root_phone
          from public.business_clients g
          join public.business_clients r on r.id = g.merged_into_id
         where g.biz_id = p_biz_id and g.client_id is null and g.anonymized_at is null
           and g.merged_into_id is not null and g.phone_e164 is not null
    ), acc as (
        select b.client_id as id from public.bookings b where b.biz_id = p_biz_id and b.client_id is not null
        union
        select cvp.client_id from public.client_visit_packages cvp
          join public.visit_package_plans pl on pl.id = cvp.plan_id
         where pl.biz_id = p_biz_id and cvp.client_id is not null
        union
        select mp.root_account from merged_phone mp where mp.root_account is not null
    ), acc_phone as (
        select a.id,
               case when u.phone_confirmed_at is not null and u.deleted_at is null
                    then public.normalize_booking_phone(u.phone) end as phone
          from acc a
          left join auth.users u on u.id = a.id
    ), phone_owner as (
        select distinct on (c.phone) c.phone, c.id
          from acc_phone c
         where c.phone is not null
         order by c.phone, c.id
    ), base as (
        select b.id, b.client_id,
               case when b.client_id is null then public.normalize_booking_phone(b.client_phone) end as guest_phone
          from public.bookings b
         where b.biz_id = p_biz_id
    ), routed as (
        select x.id, x.client_id, mp.root_account,
               case when x.client_id is null then coalesce(mp.root_phone, x.guest_phone) end as guest_phone
          from base x
          left join merged_phone mp on x.client_id is null and mp.phone = x.guest_phone
    ), keyed as (
        select x.id, coalesce(x.client_id, x.root_account, po.id) as account_id, x.guest_phone
          from routed x
          left join phone_owner po on x.client_id is null and x.root_account is null and po.phone = x.guest_phone
    ), team_ids as (
        select z.owner_id as id from public.businesses z where z.id = p_biz_id and z.owner_id is not null
        union
        select s.user_id from public.staff s where s.biz_id = p_biz_id and s.user_id is not null
        union
        select ur.user_id from public.user_roles ur join public.roles ro on ro.id = ur.role_id
         where ur.biz_id = p_biz_id and ro.key in ('owner', 'admin', 'manager', 'staff')
    ), team_phones as (
        select x.phone
          from (select public.normalize_booking_phone(s.phone) as phone from public.staff s where s.biz_id = p_biz_id
                union
                select public.normalize_booking_phone(p.phone) from team_ids t join public.profiles p on p.id = t.id) x
         where x.phone is not null
    )
    select k.id,
           case when k.account_id is not null then 'a:' || k.account_id::text else 'p:' || k.guest_phone end,
           k.account_id
      from keyed k
      left join acc_phone ap on ap.id = k.account_id
     where (k.account_id is not null or k.guest_phone is not null)
       and not (k.account_id is not null and exists (select 1 from team_ids t where t.id = k.account_id))
       and not exists (select 1 from team_phones tp
                        where tp.phone = case when k.account_id is not null then ap.phone else k.guest_phone end);
$$;
revoke all on function private.report_client_keys(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- 1. The report
-- ---------------------------------------------------------------------------------------------------------------

create or replace function public.business_reports(
    p_biz_id uuid,
    p_actor_id uuid,
    p_from date,
    p_to date,
    p_branch_id uuid default null,
    p_staff_id uuid default null,
    p_locale text default 'ru',
    p_sections text[] default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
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
$$;

revoke all on function public.business_reports(uuid, uuid, date, date, uuid, uuid, text, text[]) from public, anon, authenticated;
grant execute on function public.business_reports(uuid, uuid, date, date, uuid, uuid, text, text[]) to service_role;
comment on function public.business_reports(uuid, uuid, date, date, uuid, uuid, text, text[]) is
    'Owner «Отчёты» (docs/analytics/REPORTS.md): bookings, Finance turnover, clients by card key, services, masters, load for one business, live, business time zone. Service role; the actor must manage the business.';

commit;
