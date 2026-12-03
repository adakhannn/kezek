-- Ratings v2, part 3b (docs/RATINGS_V2.md §3): the monthly and yearly rankings of masters per city and
-- specialty, frozen as snapshots.
--
--   * branches.city (osh | bishkek | other, nullable): filled from the coordinates when the column is
--     added (within 40 km of the centre of Osh 40.5283, 72.7985 = osh, of Bishkek 42.8746, 74.5698 =
--     bishkek, other coordinates = other, none = NULL); the owner changes it in the branch settings.
--     branches keeps its table-level SELECT, so clients read it like the other branch columns.
--   * staff.ranking_opt_in (default false): the master's consent to be published (name, photo, salon);
--     businesses.ranking_opt_out (default false): the owner keeps the whole business out. Only the
--     server writes them (private.guard_server_only_columns from 20261210090000); they are not granted
--     to client sessions: the web API reads them with the service role.
--   * ranking_config (one row): month_min_reviews 5, year_min_reviews 30, min_participants 5,
--     top_size 10, prior_weight 5 (C of the Bayesian mean). Super-admin only (service role).
--   * staff_ranking_periods / staff_ranking_groups / staff_rankings: one row per computed period, one
--     per (period, city, specialty) with the number of masters who passed the threshold and whether it
--     is published (participants >= min_participants), and the published top places (at most top_size)
--     per group. Lower places are not stored, so nobody can see them. Service role only.
--   * compute_staff_rankings(kind, start, force, actor): computes a finished month or year and freezes
--     it; a second call for the same period returns {status: frozen} and changes nothing unless force
--     (the super-admin's explicit recompute). Counted reviews: reviews written in the period (Asia/Bishkek)
--     of `paid` bookings of an active master who consented, in an approved bookable business that did
--     not opt out, in a branch with a city; one review per client, master, specialty and calendar month
--     (the latest); reviews by the business's owner, its masters and holders of its owner/admin/manager/staff
--     roles do not count (a client role row does not exclude). ranking_config.starts_from (2026-12-01): a
--     month before it and a year ending on or before it answer {status: not_started} unless forced; a
--     forced recompute keeps notified_at of unchanged places (master, group, place). The specialties
--     of a review are those of the booking's services. Score: (C·m + Σ) / (C + n) with m = the mean of
--     all counted reviews of the city and specialty in the period; ties: more reviews, then the share of
--     the master's clients who came twice or more in the period, then the id. Service role only.
--   * staff_ranking_badges(staff ids): for each master who still consents, in a business that did not
--     opt out, the best place (then the latest) of the snapshots of the last 12 months, places 1-10.
--     Public data by design: anon, authenticated and service_role may call it (at most 200 ids).
--
-- Rollback: drop function public.staff_ranking_badges(uuid[]), public.compute_staff_rankings(text, date,
-- boolean, uuid); drop table public.staff_rankings, public.staff_ranking_groups,
-- public.staff_ranking_periods, public.ranking_config; drop trigger staff_guard_ranking_columns on
-- public.staff and businesses_guard_ranking_columns on public.businesses; alter table drop column
-- branches.city, staff.ranking_opt_in, businesses.ranking_opt_out. Re-running this file changes nothing.
begin;

set local lock_timeout = '5s';

do $city$
begin
    if not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'branches' and column_name = 'city') then
        alter table public.branches add column city text;
        update public.branches
           set city = case
                when 2 * 6371 * asin(sqrt(power(sin(radians(lat - 40.5283) / 2), 2)
                        + cos(radians(lat)) * cos(radians(40.5283)) * power(sin(radians(lon - 72.7985) / 2), 2))) <= 40 then 'osh'
                when 2 * 6371 * asin(sqrt(power(sin(radians(lat - 42.8746) / 2), 2)
                        + cos(radians(lat)) * cos(radians(42.8746)) * power(sin(radians(lon - 74.5698) / 2), 2))) <= 40 then 'bishkek'
                else 'other'
            end
         where lat is not null and lon is not null;
    end if;
end
$city$;

alter table public.branches drop constraint if exists branches_city_check;
alter table public.branches add constraint branches_city_check check (city in ('osh', 'bishkek', 'other'));
comment on column public.branches.city is 'City of the branch for the master rankings (docs/RATINGS_V2.md §3): osh, bishkek or other; NULL = not ranked.';

alter table public.staff add column if not exists ranking_opt_in boolean not null default false;
alter table public.businesses add column if not exists ranking_opt_out boolean not null default false;
comment on column public.staff.ranking_opt_in is 'The master agreed to be published in the Kezek master rankings (name, photo, salon). Written only by POST /api/staff/ranking-consent.';
comment on column public.businesses.ranking_opt_out is 'The owner keeps the business out of the master rankings. Written only by POST /api/dashboard/contact-settings.';

drop trigger if exists staff_guard_ranking_columns on public.staff;
create trigger staff_guard_ranking_columns before insert or update on public.staff
    for each row execute function private.guard_server_only_columns('ranking_opt_in=false');
drop trigger if exists businesses_guard_ranking_columns on public.businesses;
create trigger businesses_guard_ranking_columns before insert or update on public.businesses
    for each row execute function private.guard_server_only_columns('ranking_opt_out=false');

create table if not exists public.ranking_config (
    id boolean primary key default true check (id),
    month_min_reviews integer not null default 5 check (month_min_reviews between 1 and 1000),
    year_min_reviews integer not null default 30 check (year_min_reviews between 1 and 10000),
    min_participants integer not null default 5 check (min_participants between 1 and 1000),
    top_size integer not null default 10 check (top_size between 1 and 10),
    prior_weight numeric(6,2) not null default 5 check (prior_weight > 0 and prior_weight <= 100),
    starts_from date not null default date '2026-12-01',
    updated_at timestamptz not null default now(),
    updated_by uuid
);
alter table public.ranking_config add column if not exists starts_from date not null default date '2026-12-01';
insert into public.ranking_config (id) values (true) on conflict (id) do nothing;
comment on column public.ranking_config.starts_from is 'First day the rankings count: a month starting before it and a year ending on or before it are not computed without force (owner decision of 3 December 2026: the first rankings are December 2026 and the year 2026).';
comment on table public.ranking_config is 'Master rankings thresholds (docs/RATINGS_V2.md §3), one row; edited by the super-admin.';

create table if not exists public.staff_ranking_periods (
    period_kind text not null check (period_kind in ('month', 'year')),
    period_start date not null,
    computed_at timestamptz not null default now(),
    computed_by uuid,
    config jsonb not null default '{}'::jsonb,
    primary key (period_kind, period_start),
    check ((period_kind = 'month' and period_start = date_trunc('month', period_start)::date)
        or (period_kind = 'year' and period_start = date_trunc('year', period_start)::date))
);
comment on table public.staff_ranking_periods is 'A frozen master rankings snapshot (docs/RATINGS_V2.md §3): one row per computed month or year.';

create table if not exists public.staff_ranking_groups (
    period_kind text not null,
    period_start date not null,
    city text not null check (city in ('osh', 'bishkek', 'other')),
    specialty_id uuid not null references public.specialties(id) on delete cascade,
    participants integer not null check (participants >= 0),
    reviews_count integer not null check (reviews_count >= 0),
    published boolean not null,
    primary key (period_kind, period_start, city, specialty_id),
    foreign key (period_kind, period_start) references public.staff_ranking_periods (period_kind, period_start) on delete cascade
);
comment on table public.staff_ranking_groups is 'Per period, city and specialty: masters who passed the review threshold and whether the top is published (participants >= min_participants).';

create table if not exists public.staff_rankings (
    id uuid primary key default gen_random_uuid(),
    period_kind text not null,
    period_start date not null,
    city text not null check (city in ('osh', 'bishkek', 'other')),
    specialty_id uuid not null references public.specialties(id) on delete cascade,
    staff_id uuid not null references public.staff(id) on delete cascade,
    biz_id uuid not null references public.businesses(id) on delete cascade,
    place integer not null check (place between 1 and 10),
    score numeric(5,3) not null,
    reviews_count integer not null check (reviews_count > 0),
    return_share numeric(5,4),
    notified_at timestamptz,
    created_at timestamptz not null default now(),
    unique (period_kind, period_start, city, specialty_id, staff_id),
    unique (period_kind, period_start, city, specialty_id, place),
    foreign key (period_kind, period_start) references public.staff_ranking_periods (period_kind, period_start) on delete cascade
);
create index if not exists staff_rankings_staff_idx on public.staff_rankings (staff_id, period_start desc);
create index if not exists staff_rankings_biz_idx on public.staff_rankings (biz_id, period_start desc);
comment on table public.staff_rankings is 'Published top places of the master rankings (docs/RATINGS_V2.md §3); lower places are not stored.';

do $acl$
declare
    t text;
begin
    foreach t in array array['ranking_config', 'staff_ranking_periods', 'staff_ranking_groups', 'staff_rankings'] loop
        execute format('alter table public.%I enable row level security', t);
        execute format('revoke all on table public.%I from public, anon, authenticated', t);
        execute format('grant all on table public.%I to service_role', t);
    end loop;
end
$acl$;

create or replace function public.compute_staff_rankings(p_kind text, p_start date, p_force boolean default false, p_actor uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_end date;
    v_from timestamptz;
    v_to timestamptz;
    v_cfg public.ranking_config;
    v_min integer;
    v_groups integer;
    v_published integer;
    v_rows integer;
    v_notified jsonb := '[]'::jsonb;
begin
    if p_kind is null or p_kind not in ('month', 'year') or p_start is null
       or (p_kind = 'month' and p_start <> date_trunc('month', p_start)::date)
       or (p_kind = 'year' and p_start <> date_trunc('year', p_start)::date) then
        raise exception using errcode = '22023', message = 'INVALID_RANKING_PERIOD';
    end if;
    v_end := (p_start + case when p_kind = 'month' then interval '1 month' else interval '1 year' end)::date;
    if v_end > (now() at time zone 'Asia/Bishkek')::date then
        raise exception using errcode = '22023', message = 'RANKING_PERIOD_NOT_FINISHED';
    end if;
    v_from := p_start::timestamp at time zone 'Asia/Bishkek';
    v_to := v_end::timestamp at time zone 'Asia/Bishkek';

    -- One computation of a period at a time; the second caller sees the frozen snapshot.
    perform pg_advisory_xact_lock(hashtextextended('staff_rankings:' || p_kind || ':' || p_start::text, 0));

    if exists (select 1 from public.staff_ranking_periods where period_kind = p_kind and period_start = p_start) then
        if not coalesce(p_force, false) then
            select count(*)::integer, (count(*) filter (where published))::integer into v_groups, v_published
              from public.staff_ranking_groups where period_kind = p_kind and period_start = p_start;
            select count(*)::integer into v_rows
              from public.staff_rankings where period_kind = p_kind and period_start = p_start;
            return jsonb_build_object('status', 'frozen', 'period_kind', p_kind, 'period_start', p_start,
                'groups', v_groups, 'published', v_published, 'rows', v_rows);
        end if;
        -- A forced recompute keeps notified_at of places that stay the same (master, group and place):
        -- those masters were told already and must not get the push again.
        select coalesce(jsonb_agg(jsonb_build_object('city', city, 'specialty_id', specialty_id, 'staff_id', staff_id,
                   'place', place, 'notified_at', notified_at)), '[]'::jsonb)
          into v_notified
          from public.staff_rankings
         where period_kind = p_kind and period_start = p_start and notified_at is not null;
        delete from public.staff_ranking_periods where period_kind = p_kind and period_start = p_start;
    end if;

    select * into v_cfg from public.ranking_config limit 1;
    if not found then
        raise exception using errcode = 'P0001', message = 'RANKING_CONFIG_MISSING';
    end if;

    -- Periods before the rankings started are not computed unless the super-admin forces it.
    if not coalesce(p_force, false)
       and ((p_kind = 'month' and p_start < v_cfg.starts_from) or (p_kind = 'year' and v_end <= v_cfg.starts_from)) then
        return jsonb_build_object('status', 'not_started', 'period_kind', p_kind, 'period_start', p_start,
            'starts_from', v_cfg.starts_from, 'groups', 0, 'published', 0, 'rows', 0);
    end if;
    v_min := case when p_kind = 'month' then v_cfg.month_min_reviews else v_cfg.year_min_reviews end;

    insert into public.staff_ranking_periods (period_kind, period_start, computed_by, config)
    values (p_kind, p_start, p_actor, to_jsonb(v_cfg) - 'id' - 'updated_at' - 'updated_by');

    with bookable as (
        select unnest(public.public_bookable_business_ids()) as id
    ), counted as (
        select r.id as review_id, r.client_id, r.rating, r.created_at, b.id as booking_id, b.service_id,
               b.staff_id, s.biz_id, br.city,
               date_trunc('month', r.created_at at time zone 'Asia/Bishkek') as review_month
          from public.reviews r
          join public.bookings b on b.id = r.booking_id and b.status = 'paid'
          join public.staff s on s.id = b.staff_id and s.is_active is true and s.ranking_opt_in
          join public.businesses z on z.id = s.biz_id and z.id = b.biz_id and z.is_approved is true and not z.ranking_opt_out
          join public.branches br on br.id = b.branch_id and br.city is not null
         where r.created_at >= v_from and r.created_at < v_to
           and z.id in (select id from bookable)
           and r.client_id is distinct from z.owner_id
           and not exists (select 1 from public.staff s2 where s2.biz_id = z.id and s2.user_id = r.client_id)
           -- Team roles only: a client role row (desk bookings, an ex-master, a client the admin added)
           -- is a real client whose review counts.
           and not exists (select 1 from public.user_roles ur join public.roles ro on ro.id = ur.role_id
                            where ur.biz_id = z.id and ur.user_id = r.client_id
                              and ro.key in ('owner', 'admin', 'manager', 'staff'))
    ), with_specialty as (
        select c.*, sv.specialty_id
          from counted c
          join lateral (
            select distinct s3.specialty_id
              from public.services s3
             where s3.specialty_id is not null
               and (s3.id = c.service_id
                    or s3.id in (select bs.service_id from public.booking_services bs where bs.booking_id = c.booking_id))
          ) sv on true
    ), dedup as (
        select distinct on (client_id, staff_id, city, specialty_id, review_month) *
          from with_specialty
         order by client_id, staff_id, city, specialty_id, review_month, created_at desc, review_id desc
    ), group_mean as (
        select city, specialty_id, avg(rating)::numeric as m, count(*)::integer as n
          from dedup group by city, specialty_id
    ), per_staff as (
        select d.city, d.specialty_id, d.staff_id, d.biz_id, count(*)::integer as n, sum(d.rating)::numeric as total
          from dedup d group by d.city, d.specialty_id, d.staff_id, d.biz_id
    ), eligible as (
        select p.*, round((v_cfg.prior_weight * g.m + p.total) / (v_cfg.prior_weight + p.n), 3) as score
          from per_staff p
          join group_mean g on g.city = p.city and g.specialty_id = p.specialty_id
         where p.n >= v_min
    ), returning_share as (
        select e.staff_id, x.share
          from (select distinct staff_id from eligible) e
          cross join lateral (
            select round((count(*) filter (where v.visits >= 2))::numeric / nullif(count(*), 0), 4) as share
              from (
                select b.client_id, count(*) as visits
                  from public.bookings b
                 where b.staff_id = e.staff_id and b.status = 'paid' and b.client_id is not null
                   and b.start_at >= v_from and b.start_at < v_to
                 group by b.client_id
              ) v
          ) x
    ), ranked as (
        select e.*, rs.share as return_share,
               row_number() over (partition by e.city, e.specialty_id
                                  order by e.score desc, e.n desc, rs.share desc nulls last, e.staff_id) as place,
               count(*) over (partition by e.city, e.specialty_id) as participants
          from eligible e
          left join returning_share rs on rs.staff_id = e.staff_id
    ), groups as (
        select g.city, g.specialty_id, g.n as reviews_count,
               coalesce((select max(r.participants) from ranked r where r.city = g.city and r.specialty_id = g.specialty_id), 0)::integer as participants
          from group_mean g
    ), saved_groups as (
        -- A data-modifying CTE runs once and to completion whether or not it is read.
        insert into public.staff_ranking_groups (period_kind, period_start, city, specialty_id, participants, reviews_count, published)
        select p_kind, p_start, g.city, g.specialty_id, g.participants, g.reviews_count, g.participants >= v_cfg.min_participants
          from groups g
        returning 1
    )
    insert into public.staff_rankings (period_kind, period_start, city, specialty_id, staff_id, biz_id, place, score, reviews_count, return_share)
    select p_kind, p_start, r.city, r.specialty_id, r.staff_id, r.biz_id, r.place, r.score, r.n, r.return_share
      from ranked r
      join groups g on g.city = r.city and g.specialty_id = r.specialty_id
     where g.participants >= v_cfg.min_participants
       and r.place <= v_cfg.top_size;

    update public.staff_rankings r
       set notified_at = (p->>'notified_at')::timestamptz
      from jsonb_array_elements(v_notified) p
     where r.period_kind = p_kind and r.period_start = p_start
       and r.city = p->>'city' and r.specialty_id = (p->>'specialty_id')::uuid
       and r.staff_id = (p->>'staff_id')::uuid and r.place = (p->>'place')::integer;

    select count(*)::integer, (count(*) filter (where published))::integer into v_groups, v_published
      from public.staff_ranking_groups where period_kind = p_kind and period_start = p_start;
    select count(*)::integer into v_rows
      from public.staff_rankings where period_kind = p_kind and period_start = p_start;

    return jsonb_build_object('status', 'computed', 'period_kind', p_kind, 'period_start', p_start,
        'groups', v_groups, 'published', v_published, 'rows', v_rows);
end;
$$;

revoke all on function public.compute_staff_rankings(text, date, boolean, uuid) from public, anon, authenticated;
grant execute on function public.compute_staff_rankings(text, date, boolean, uuid) to service_role;

comment on function public.compute_staff_rankings(text, date, boolean, uuid) is
    'Computes and freezes the master rankings of a finished month or year (docs/RATINGS_V2.md §3); a computed period is returned as frozen unless p_force. Service role only.';

create or replace function public.staff_ranking_badges(p_staff_ids uuid[])
returns table (staff_id uuid, place integer, period_kind text, period_start date, city text, specialty text)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select distinct on (r.staff_id) r.staff_id, r.place, r.period_kind, r.period_start, r.city, sp.slug
      from public.staff_rankings r
      join public.staff s on s.id = r.staff_id and s.is_active is true and s.ranking_opt_in
      join public.businesses z on z.id = s.biz_id and z.is_approved is true and not z.ranking_opt_out
      join public.specialties sp on sp.id = r.specialty_id
     where r.staff_id = any((coalesce(p_staff_ids, '{}'::uuid[]))[1:200])
       and r.place <= 10
       and (r.period_start + case when r.period_kind = 'month' then interval '1 month' else interval '1 year' end)
           > (now() at time zone 'Asia/Bishkek') - interval '12 months'
     order by r.staff_id, r.place, r.period_start desc, r.period_kind desc;
$$;

revoke all on function public.staff_ranking_badges(uuid[]) from public;
grant execute on function public.staff_ranking_badges(uuid[]) to anon, authenticated, service_role;

comment on function public.staff_ranking_badges(uuid[]) is
    'The master badge of the rankings (docs/RATINGS_V2.md §3): best place of the last 12 months per consenting master, at most 200 ids. Public.';

commit;
