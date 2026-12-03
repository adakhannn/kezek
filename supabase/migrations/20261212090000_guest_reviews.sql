-- Reviews of guest bookings (docs/REVIEW_REQUESTS.md, owner decision of 4 December 2026). A review link
-- is sent after every visit, also of bookings without an account (client_id IS NULL), and the public
-- rating and the master rankings count only client reviews. reviews.client_id was NOT NULL, so a guest
-- could not leave one.
--
--   * reviews.client_id becomes nullable; reviews.guest_phone (E.164, public.normalize_booking_phone of the
--     booking phone) is the author of a guest review. Every review has an author: client_id or guest_phone
--     (check reviews_author_check). Only the server writes guest_phone (submit_review_by_token, next
--     migration); client sessions cannot set or change it.
--   * reviews_set_client_id(): a client session still gets client_id = auth.uid() on insert. The service
--     role and SECURITY DEFINER commands keep the client_id they insert (before: always auth.uid(), so a
--     server-side insert could not name the booking's client). Updates: guest_phone joins the read-only
--     fields of client sessions.
--   * review_count/review_avg (20261210090000) count reviews by booking and need no change.
--   * compute_staff_rankings(): the author of a review is client_id, else 'guest:' || guest_phone, so the
--     rule «one review per client, master, city, specialty and month» holds for guests (before, DISTINCT ON
--     would have folded every guest review of a master and month into one). A guest review whose phone is
--     the phone of the business's team (a master card, or the profile of the owner, a master's account or an
--     owner/admin/manager/staff role holder) does not count, like a team member's own review. A guest review
--     counts in the rankings only when the booking came through the public guest form (bookings.source =
--     'guest', 20261201090000): a phone a business typed at the desk cannot be used to write reviews for its
--     own masters. The public review_avg still shows every guest review. The returning part still counts
--     accounts only (unchanged).
--   * private.is_business_team_phone(biz, phone) is that phone rule; private.is_business_team_member(biz,
--     client, phone) adds the account rule of the rankings; the review requests use both.
--
-- Rollback: delete guest reviews (client_id is null) or keep them out first; then re-create
-- compute_staff_rankings and reviews_set_client_id from 20261211090000 / 20261118160000, drop the two private
-- functions, alter table public.reviews drop constraint reviews_author_check, drop column guest_phone, alter
-- column client_id set not null. Re-running this file changes nothing.
begin;

set local lock_timeout = '5s';

alter table public.reviews alter column client_id drop not null;
alter table public.reviews add column if not exists guest_phone text;
alter table public.reviews drop constraint if exists reviews_author_check;
alter table public.reviews add constraint reviews_author_check
    check (client_id is not null or (guest_phone is not null and guest_phone ~ '^\+[1-9][0-9]{7,14}$'));
comment on column public.reviews.client_id is 'Author account; NULL for a guest review (then guest_phone is the author).';
comment on column public.reviews.guest_phone is 'Author of a guest review: E.164 phone of the booking (docs/REVIEW_REQUESTS.md). Server-written only.';

create or replace function public.reviews_set_client_id()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
    if tg_op = 'INSERT' then
        if current_user in ('anon', 'authenticated') then
            new.client_id := auth.uid();
            new.guest_phone := null;
            new.created_at := now();
        else
            -- Service role and SECURITY DEFINER commands (submit_review_by_token) name the author themselves.
            new.client_id := coalesce(new.client_id, auth.uid());
        end if;
    elsif current_user in ('anon', 'authenticated')
          and (new.id, new.booking_id, new.client_id, new.created_at, new.guest_phone)
              is distinct from (old.id, old.booking_id, old.client_id, old.created_at, old.guest_phone) then
        raise exception 'REVIEW_FIELD_READ_ONLY' using errcode = '42501';
    end if;
    new.updated_at := now();
    return new;
end;
$$;

-- The phone belongs to the business's team: a master card of the business, or the profile of its owner, of a
-- master's linked account or of an owner/admin/manager/staff role holder. NULL phone: false.
create or replace function private.is_business_team_phone(p_biz_id uuid, p_phone text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select p_phone is not null and (
        exists (select 1 from public.staff s
                 where s.biz_id = p_biz_id and public.normalize_booking_phone(s.phone) = p_phone)
        or exists (select 1
                     from (select z.owner_id as id from public.businesses z where z.id = p_biz_id
                           union select s.user_id from public.staff s where s.biz_id = p_biz_id
                           union select ur.user_id from public.user_roles ur join public.roles ro on ro.id = ur.role_id
                                  where ur.biz_id = p_biz_id and ro.key in ('owner', 'admin', 'manager', 'staff')) team
                     join public.profiles p on p.id = team.id
                    where public.normalize_booking_phone(p.phone) = p_phone));
$$;

-- The rankings' team rule (owner, master account, team role) for an account, plus the phone rule.
create or replace function private.is_business_team_member(p_biz_id uuid, p_client_id uuid, p_phone text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select (p_client_id is not null and (
                exists (select 1 from public.businesses z where z.id = p_biz_id and z.owner_id = p_client_id)
                or exists (select 1 from public.staff s where s.biz_id = p_biz_id and s.user_id = p_client_id)
                or exists (select 1 from public.user_roles ur join public.roles ro on ro.id = ur.role_id
                            where ur.biz_id = p_biz_id and ur.user_id = p_client_id
                              and ro.key in ('owner', 'admin', 'manager', 'staff'))))
        or private.is_business_team_phone(p_biz_id, p_phone);
$$;

revoke all on function private.is_business_team_phone(uuid, text), private.is_business_team_member(uuid, uuid, text)
    from public, anon, authenticated;

comment on function private.is_business_team_phone(uuid, text) is
    'The E.164 phone belongs to the business team (master card, profile of the owner, a master account or a team role holder).';
comment on function private.is_business_team_member(uuid, uuid, text) is
    'The client account or phone belongs to the business team: the exclusion of the master rankings and the review requests.';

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
        -- The author: the account, else the phone of a guest review (docs/REVIEW_REQUESTS.md).
        select r.id as review_id, coalesce(r.client_id::text, 'guest:' || r.guest_phone) as author, r.rating, r.created_at,
               b.id as booking_id, b.service_id, b.staff_id, s.biz_id, br.city,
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
           -- A guest review from a team phone does not count either.
           and (r.client_id is not null or not private.is_business_team_phone(z.id, r.guest_phone))
           -- A guest review counts only for a booking the guest made online (not a phone typed at the desk).
           and (r.client_id is not null or b.source = 'guest')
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
        select distinct on (author, staff_id, city, specialty_id, review_month) *
          from with_specialty
         order by author, staff_id, city, specialty_id, review_month, created_at desc, review_id desc
    ), group_mean as (
        select city, specialty_id, avg(rating)::numeric as m, count(*)::integer as n
          from dedup group by city, specialty_id
    ), per_staff as (
        select d.city, d.specialty_id, d.staff_id, d.biz_id, count(*)::integer as n, sum(d.rating)::numeric as total
          from dedup d group by d.city, d.specialty_id, d.staff_id, d.biz_id
    ), eligible as (
        select p.*, round((v_cfg.prior_weight * g.m + p.total) / (v_cfg.prior_weight + p.n), 3) as review_score
          from per_staff p
          join group_mean g on g.city = p.city and g.specialty_id = p.specialty_id
         where p.n >= v_min
    ), period_clients as (
        -- Paid visits in the period of every master with counted reviews; the business's own team (owner,
        -- masters, owner/admin/manager/staff roles) is left out as for reviews. Identity: client_id, as the
        -- loyalty part of the work index (guests without an account are not counted).
        select b.staff_id, b.client_id, min(b.start_at) as first_visit, count(*)::integer as visits
          from public.bookings b
          join public.staff s on s.id = b.staff_id
          join public.businesses z on z.id = s.biz_id
         where b.staff_id in (select staff_id from per_staff)
           and b.status = 'paid' and b.client_id is not null
           and b.start_at >= v_from and b.start_at < v_to
           and b.client_id is distinct from z.owner_id
           and not exists (select 1 from public.staff s2 where s2.biz_id = z.id and s2.user_id = b.client_id)
           and not exists (select 1 from public.user_roles ur join public.roles ro on ro.id = ur.role_id
                            where ur.biz_id = z.id and ur.user_id = b.client_id
                              and ro.key in ('owner', 'admin', 'manager', 'staff'))
         group by b.staff_id, b.client_id
    ), master_returning as (
        -- A client returns: two or more paid visits in the period, or a paid visit with the same master in
        -- the 365 days before the first visit of the period.
        select pc.staff_id, count(*)::integer as clients_n,
               (count(*) filter (where pc.visits >= 2 or exists (
                    select 1 from public.bookings e
                     where e.staff_id = pc.staff_id and e.client_id = pc.client_id and e.status = 'paid'
                       and e.start_at >= pc.first_visit - interval '365 days' and e.start_at < pc.first_visit)))::integer as returning_n
          from period_clients pc
         group by pc.staff_id
    ), group_returning as (
        -- m_r: the pooled share of returning clients of the masters of the city and specialty.
        select p.city, p.specialty_id,
               sum(coalesce(mr.returning_n, 0))::numeric / nullif(sum(coalesce(mr.clients_n, 0)), 0) as m_r
          from (select distinct city, specialty_id, staff_id from per_staff) p
          left join master_returning mr on mr.staff_id = p.staff_id
         group by p.city, p.specialty_id
    ), scored as (
        select e.*, coalesce(mr.clients_n, 0) as clients_n, coalesce(mr.returning_n, 0) as returning_n,
               case when coalesce(mr.clients_n, 0) > 0 then round(mr.returning_n::numeric / mr.clients_n, 4) end as returning_share,
               (10 * coalesce(gr.m_r, 0) + coalesce(mr.returning_n, 0)) / (10 + coalesce(mr.clients_n, 0)) as smoothed_share
          from eligible e
          left join master_returning mr on mr.staff_id = e.staff_id
          left join group_returning gr on gr.city = e.city and gr.specialty_id = e.specialty_id
    ), final as (
        -- Score on the 1-5 scale: reviews and the smoothed returning share mapped to 1 + 4·share.
        select s.*, round((1 - v_cfg.returning_weight) * s.review_score
                          + v_cfg.returning_weight * (1 + 4 * s.smoothed_share), 3) as score
          from scored s
    ), ranked as (
        select f.*,
               row_number() over (partition by f.city, f.specialty_id
                                  order by f.score desc, f.n desc, f.returning_share desc nulls last, f.staff_id) as place,
               count(*) over (partition by f.city, f.specialty_id) as participants
          from final f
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
    insert into public.staff_rankings (period_kind, period_start, city, specialty_id, staff_id, biz_id, place, score, reviews_count,
                                       returning_share, clients_count, returning_count)
    select p_kind, p_start, r.city, r.specialty_id, r.staff_id, r.biz_id, r.place, r.score, r.n,
           r.returning_share, r.clients_n, r.returning_n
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
    'Computes and freezes the master rankings of a finished month or year (docs/RATINGS_V2.md §3): Bayesian review score blended with the smoothed returning-client share (ranking_config.returning_weight); one review per author (account or guest phone), master and month; the team is left out; a computed period is returned as frozen unless p_force. Service role only.';

commit;
