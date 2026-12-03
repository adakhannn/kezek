-- Ratings v2, part 1 (docs/RATINGS_V2.md §1, owner decision of 3 December 2026): what clients see is
-- the rating of client reviews only, not the internal work index rating_score (0-100). The public
-- pages divided rating_score by 20, so a new salon showed 2.5 stars and "Тестовый бизнес 2" 0.5.
--
--   * staff, branches, businesses get review_count (integer, default 0) and review_avg (numeric(3,2)):
--     the Bayesian mean (C·m + Σ ratings) / (C + n) with C = 5 and m = 4.0, rounded to two digits,
--     over reviews of bookings in status `paid` that started in the last 365 days. A master counts the
--     reviews of their bookings, a branch those of its bookings, a business all of its bookings, so a
--     master weighs on the salon by the number of their reviews. review_avg is NULL while review_count
--     is below 3: the pages show «Новый», never a default number.
--   * private.refresh_review_ratings(staff, branches, businesses) recomputes the given rows (NULL = every
--     row); the AFTER trigger on reviews (insert, update, delete) refreshes the master, branch and
--     business of the old and new booking, and the trigger on bookings refreshes them when a reviewed
--     booking changes status, master or branch, or is deleted (its review goes by cascade). public.recompute_review_ratings() (service role, called
--     by the nightly ratings cron) drops reviews that left the 365-day window.
--   * anon (20261117150000) and authenticated (20261117170000) have column-level SELECT on staff and
--     businesses, so both get SELECT on the two columns, as description/logo_url (20261130090100);
--     branches keeps its table-level SELECT.
--   * private.guard_server_only_columns(): client sessions (anon, authenticated) cannot write the two
--     columns: an insert gets the defaults, an update that changes them is refused. The service role
--     and the definer functions write them.
--
-- rating_score keeps its grants: the released app still names it in its selects and would fail with
-- 42501. It is removed from every public screen and DTO; the grant goes away after the app release
-- that stops reading it (docs/RATINGS_V2.md «Реализация»).
--
-- Rollback: drop trigger reviews_refresh_review_ratings on public.reviews; drop triggers
-- bookings_refresh_review_ratings and bookings_refresh_review_ratings_delete on public.bookings; drop the guard triggers *_guard_review_columns;
-- drop function public.recompute_review_ratings(), private.refresh_review_ratings(uuid[], uuid[], uuid[]),
-- private.reviews_refresh_review_ratings(), private.bookings_refresh_review_ratings(),
-- private.guard_server_only_columns(); alter table staff/branches/businesses drop column review_avg,
-- drop column review_count. Re-running this file changes nothing.
begin;

set local lock_timeout = '5s';

alter table public.staff add column if not exists review_count integer not null default 0;
alter table public.staff add column if not exists review_avg numeric(3,2);
alter table public.branches add column if not exists review_count integer not null default 0;
alter table public.branches add column if not exists review_avg numeric(3,2);
alter table public.businesses add column if not exists review_count integer not null default 0;
alter table public.businesses add column if not exists review_avg numeric(3,2);

alter table public.staff drop constraint if exists staff_review_rating_check;
alter table public.staff add constraint staff_review_rating_check
    check (review_count >= 0 and (review_avg is null or (review_avg between 1 and 5 and review_count >= 3)));
alter table public.branches drop constraint if exists branches_review_rating_check;
alter table public.branches add constraint branches_review_rating_check
    check (review_count >= 0 and (review_avg is null or (review_avg between 1 and 5 and review_count >= 3)));
alter table public.businesses drop constraint if exists businesses_review_rating_check;
alter table public.businesses add constraint businesses_review_rating_check
    check (review_count >= 0 and (review_avg is null or (review_avg between 1 and 5 and review_count >= 3)));

comment on column public.staff.review_count is 'Public rating (docs/RATINGS_V2.md): reviews of this master''s paid bookings of the last 365 days.';
comment on column public.staff.review_avg is 'Public rating: Bayesian mean of those reviews (C = 5, m = 4.0), 1-5; NULL while review_count < 3 («Новый»).';
comment on column public.branches.review_count is 'Public rating (docs/RATINGS_V2.md): reviews of this branch''s paid bookings of the last 365 days.';
comment on column public.branches.review_avg is 'Public rating: Bayesian mean of those reviews (C = 5, m = 4.0), 1-5; NULL while review_count < 3 («Новый»).';
comment on column public.businesses.review_count is 'Public rating (docs/RATINGS_V2.md): reviews of this business''s paid bookings of the last 365 days.';
comment on column public.businesses.review_avg is 'Public rating: Bayesian mean of those reviews (C = 5, m = 4.0), 1-5; NULL while review_count < 3 («Новый»).';

grant select (review_count, review_avg) on table public.staff to anon, authenticated;
grant select (review_count, review_avg) on table public.businesses to anon, authenticated;

-- Columns only the server writes. Trigger arguments: column names, each optionally `name=default`
-- (the value an insert by a client session gets; without it NULL).
create or replace function private.guard_server_only_columns()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
    v_arg text;
    v_column text;
    v_reset jsonb := '{}'::jsonb;
begin
    if current_user not in ('anon', 'authenticated') then
        return new;
    end if;
    foreach v_arg in array tg_argv loop
        v_column := split_part(v_arg, '=', 1);
        if tg_op = 'INSERT' then
            v_reset := v_reset || jsonb_build_object(v_column,
                case when position('=' in v_arg) > 0 then to_jsonb(substr(v_arg, position('=' in v_arg) + 1)) else 'null'::jsonb end);
        elsif (to_jsonb(new) -> v_column) is distinct from (to_jsonb(old) -> v_column) then
            raise exception 'SERVER_ONLY_COLUMN' using errcode = '42501', detail = tg_table_name || '.' || v_column;
        end if;
    end loop;
    if tg_op = 'INSERT' then
        new := jsonb_populate_record(new, v_reset);
    end if;
    return new;
end;
$$;

revoke all on function private.guard_server_only_columns() from public, anon, authenticated;

drop trigger if exists staff_guard_review_columns on public.staff;
create trigger staff_guard_review_columns before insert or update on public.staff
    for each row execute function private.guard_server_only_columns('review_count=0', 'review_avg');
drop trigger if exists branches_guard_review_columns on public.branches;
create trigger branches_guard_review_columns before insert or update on public.branches
    for each row execute function private.guard_server_only_columns('review_count=0', 'review_avg');
drop trigger if exists businesses_guard_review_columns on public.businesses;
create trigger businesses_guard_review_columns before insert or update on public.businesses
    for each row execute function private.guard_server_only_columns('review_count=0', 'review_avg');

-- Recomputes the public rating of the given rows; NULL = every row of that table, an empty array = none.
create or replace function private.refresh_review_ratings(p_staff uuid[], p_branches uuid[], p_businesses uuid[])
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_since timestamptz := now() - interval '365 days';
    v_changed integer := 0;
    v_rows integer;
begin
    if p_staff is null or cardinality(p_staff) > 0 then
        with counted as (
            select b.staff_id as id, count(*)::integer as n, sum(r.rating)::numeric as total
              from public.reviews r
              join public.bookings b on b.id = r.booking_id
             where b.status = 'paid' and b.start_at >= v_since and b.staff_id is not null
               and (p_staff is null or b.staff_id = any(p_staff))
             group by b.staff_id
        ), target as (
            select t.id, coalesce(c.n, 0) as n,
                   case when coalesce(c.n, 0) >= 3 then round((5 * 4.0 + c.total) / (5 + c.n), 2) end as avg
              from public.staff t
              left join counted c on c.id = t.id
             where p_staff is null or t.id = any(p_staff)
        )
        update public.staff t set review_count = x.n, review_avg = x.avg
          from target x
         where t.id = x.id and (t.review_count, t.review_avg) is distinct from (x.n, x.avg);
        get diagnostics v_rows = row_count;
        v_changed := v_changed + v_rows;
    end if;

    if p_branches is null or cardinality(p_branches) > 0 then
        with counted as (
            select b.branch_id as id, count(*)::integer as n, sum(r.rating)::numeric as total
              from public.reviews r
              join public.bookings b on b.id = r.booking_id
             where b.status = 'paid' and b.start_at >= v_since and b.branch_id is not null
               and (p_branches is null or b.branch_id = any(p_branches))
             group by b.branch_id
        ), target as (
            select t.id, coalesce(c.n, 0) as n,
                   case when coalesce(c.n, 0) >= 3 then round((5 * 4.0 + c.total) / (5 + c.n), 2) end as avg
              from public.branches t
              left join counted c on c.id = t.id
             where p_branches is null or t.id = any(p_branches)
        )
        update public.branches t set review_count = x.n, review_avg = x.avg
          from target x
         where t.id = x.id and (t.review_count, t.review_avg) is distinct from (x.n, x.avg);
        get diagnostics v_rows = row_count;
        v_changed := v_changed + v_rows;
    end if;

    if p_businesses is null or cardinality(p_businesses) > 0 then
        with counted as (
            select b.biz_id as id, count(*)::integer as n, sum(r.rating)::numeric as total
              from public.reviews r
              join public.bookings b on b.id = r.booking_id
             where b.status = 'paid' and b.start_at >= v_since and b.biz_id is not null
               and (p_businesses is null or b.biz_id = any(p_businesses))
             group by b.biz_id
        ), target as (
            select t.id, coalesce(c.n, 0) as n,
                   case when coalesce(c.n, 0) >= 3 then round((5 * 4.0 + c.total) / (5 + c.n), 2) end as avg
              from public.businesses t
              left join counted c on c.id = t.id
             where p_businesses is null or t.id = any(p_businesses)
        )
        update public.businesses t set review_count = x.n, review_avg = x.avg
          from target x
         where t.id = x.id and (t.review_count, t.review_avg) is distinct from (x.n, x.avg);
        get diagnostics v_rows = row_count;
        v_changed := v_changed + v_rows;
    end if;

    return v_changed;
end;
$$;

revoke all on function private.refresh_review_ratings(uuid[], uuid[], uuid[]) from public, anon, authenticated;

comment on function private.refresh_review_ratings(uuid[], uuid[], uuid[]) is
    'Public review rating (docs/RATINGS_V2.md): recomputes review_count/review_avg of the given staff, branches and businesses (NULL = all). Returns the number of changed rows.';

-- The nightly recompute (reviews leave the 365-day window without any write). Service role only.
create or replace function public.recompute_review_ratings()
returns integer
language sql
security definer
set search_path = pg_catalog, public
as $$
    select private.refresh_review_ratings(null, null, null);
$$;

revoke all on function public.recompute_review_ratings() from public, anon, authenticated;
grant execute on function public.recompute_review_ratings() to service_role;

comment on function public.recompute_review_ratings() is
    'Recomputes the public review rating of every master, branch and business (nightly ratings cron). Service role only.';

create or replace function private.reviews_refresh_review_ratings()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_staff uuid[];
    v_branches uuid[];
    v_businesses uuid[];
begin
    select coalesce(array_agg(distinct b.staff_id) filter (where b.staff_id is not null), '{}'),
           coalesce(array_agg(distinct b.branch_id) filter (where b.branch_id is not null), '{}'),
           coalesce(array_agg(distinct b.biz_id) filter (where b.biz_id is not null), '{}')
      into v_staff, v_branches, v_businesses
      from public.bookings b
     where b.id in (case when tg_op <> 'INSERT' then old.booking_id end, case when tg_op <> 'DELETE' then new.booking_id end);
    perform private.refresh_review_ratings(v_staff, v_branches, v_businesses);
    return null;
end;
$$;

revoke all on function private.reviews_refresh_review_ratings() from public, anon, authenticated;

drop trigger if exists reviews_refresh_review_ratings on public.reviews;
create trigger reviews_refresh_review_ratings after insert or delete or update of rating, booking_id on public.reviews
    for each row execute function private.reviews_refresh_review_ratings();

create or replace function private.bookings_refresh_review_ratings()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    -- A deleted booking takes its review with it (on delete cascade). The cascade runs as the RI trigger
    -- before this one ("RI_..." sorts first), so the review is gone and the old master, branch and
    -- business are recomputed without it. Bookings are rarely deleted, so no review check is needed.
    if tg_op = 'DELETE' then
        perform private.refresh_review_ratings(
            array_remove(array[old.staff_id], null), array_remove(array[old.branch_id], null), array_remove(array[old.biz_id], null));
        return null;
    end if;
    if not exists (select 1 from public.reviews r where r.booking_id = new.id) then
        return null;
    end if;
    perform private.refresh_review_ratings(
        array_remove(array[old.staff_id, new.staff_id], null),
        array_remove(array[old.branch_id, new.branch_id], null),
        array_remove(array[old.biz_id, new.biz_id], null));
    return null;
end;
$$;

revoke all on function private.bookings_refresh_review_ratings() from public, anon, authenticated;

drop trigger if exists bookings_refresh_review_ratings on public.bookings;
create trigger bookings_refresh_review_ratings after update of status, staff_id, branch_id, biz_id, start_at on public.bookings
    for each row
    when (old.status is distinct from new.status or old.staff_id is distinct from new.staff_id
          or old.branch_id is distinct from new.branch_id or old.biz_id is distinct from new.biz_id
          or old.start_at is distinct from new.start_at)
    execute function private.bookings_refresh_review_ratings();

drop trigger if exists bookings_refresh_review_ratings_delete on public.bookings;
create trigger bookings_refresh_review_ratings_delete after delete on public.bookings
    for each row execute function private.bookings_refresh_review_ratings();

-- Existing reviews.
select private.refresh_review_ratings(null, null, null);

commit;
