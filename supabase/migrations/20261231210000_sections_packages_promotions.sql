-- «Настройки → Разделы», step B2: «Пакеты визитов» and «Акции» can be switched off, and a new business starts with «Закупки»
-- and «Пакеты визитов» hidden (docs/BUSINESS_SECTIONS.md, docs/design/CANCELLATION_AND_SECTIONS_DESIGN.md part B). Nothing a
-- client holds is taken away: sold packages are debited, viewed and refunded as before, and a visit booked while a promotion
-- was offered keeps it. No existing business changes: no row is written here.
--
-- 1. public.promotion_section_stops (promotion_id, stopped_at): when a promotion was stopped together with its section.
--    RLS on, no policies, no client grants; service_role reads, set_business_section writes, a restart of the promotion (2) clears.
-- 2. private.enforce_section_on(): trigger on branch_promotions and visit_package_plans (a new row, or is_active false -> true)
--    and client_visit_packages (a sale). While the section is off it raises PT409 SECTION_OFF (detail: the section) for
--    everybody, the service role included. It shares an advisory lock with the switch, so a sale or a new promotion racing
--    with it is either committed before (and then counted or stopped) or refused. Switching a row off and editing texts stay.
-- 3. public.set_business_section (20261231180000) also accepts visit_packages and promotions. Promotions off: every active
--    promotion of the business is stopped in the same transaction. On again: they stay stopped, the owner starts the ones he
--    wants. Package types are not touched at all, so on again they are sold as before.
-- 4. public.can_use_promotion (20261226090500) with one more case: a visit booked no later than the stop of (3) keeps the
--    promotion. The rest of the body is unchanged.
-- 5. public.business_section_obligations(biz): what the dialog says before switching off (sold packages with visits left,
--    active promotions, future bookings in their branches). Service role only. The menu asks it while «Пакеты визитов» is off.
-- 6. public.init_business_sections(biz): «Закупки» and «Пакеты визитов» off for a business just created; called by the two
--    commands that create one (approval of an application, manual creation by an admin). Existing rows are kept.
--
-- Locks: SHARE ROW EXCLUSIVE on branch_promotions (the foreign key of 1 and a trigger), visit_package_plans and
-- client_visit_packages for the moment of the create: no scan, no rewrite; reads go on, writes wait. lock_timeout 800 ms
-- (supabase/APPLY_MIGRATIONS.md): if busy, it rolls back whole, run it again. businesses, bookings, auth.users: not altered.
-- Deploy order: this migration, then the web build. The live site (B1) on this database: it does not offer the new switches and
-- writes no new rows, so every trigger check passes and nothing changes. The new site on the old database: the two switches
-- answer 503 and a new business is created with everything on (the missing function is logged).
--
-- Rollback: first the web build, then in one transaction
--   update public.business_sections set is_on = true where section in ('visit_packages', 'promotions');
--     -- the old site hides «Пакеты» for a row that is off and has no switch to show it again
--   drop trigger enforce_section_on_promotions on public.branch_promotions;
--   drop trigger enforce_section_on_package_plans on public.visit_package_plans;
--   drop trigger enforce_section_on_package_sales on public.client_visit_packages;
--   drop function private.enforce_section_on();
--   re-run can_use_promotion of 20261226090500_promotions_review_fixes.sql and set_business_section of
--   20261231180000_business_sections.sql as create or replace;
--   drop function public.business_section_obligations(uuid); drop function public.init_business_sections(uuid);
--   drop table public.promotion_section_stops;   -- future bookings then lose the promotions stopped with the section
--   then supabase migration repair --status reverted 20261231210000 and regenerate the types.
--
-- Probe after applying: scripts/sql/probe-sections-packages-promotions.sql (synthetic rows only, always rolled back).
begin;
set local lock_timeout = '800ms'; -- below deadlock_timeout: the migration gives way first, not a user's command
set local statement_timeout = '30s';

-- ---------------------------------------------------------------- 1. promotions stopped with their section
create table public.promotion_section_stops (
    promotion_id uuid primary key references public.branch_promotions(id) on delete cascade,
    stopped_at timestamptz not null
);
comment on table public.promotion_section_stops is
    'Promotions stopped when the owner switched «Акции» off, and when: a visit booked by then keeps the promotion. Service role only (20261231210000).';
alter table public.promotion_section_stops enable row level security;
revoke all on table public.promotion_section_stops from public, anon, authenticated, service_role;
grant select on table public.promotion_section_stops to service_role;

-- ---------------------------------------------------------------- 2. nothing new while the section is off
create function private.enforce_section_on() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_section text := tg_argv[0]; v_biz uuid;
begin
    if tg_table_name = 'client_visit_packages' then
        select p.biz_id into v_biz from public.visit_package_plans p where p.id = new.plan_id;
    else
        v_biz := new.biz_id;
        if tg_op = 'UPDATE' then
            -- Only starting it again is new; an active row stays active, texts and switching off are always allowed.
            if new.is_active is not true or old.is_active is true then return new; end if;
        end if;
    end if;
    -- A missing plan is refused by the foreign key.
    if v_biz is null then return new; end if;
    perform pg_advisory_xact_lock_shared(hashtextextended('section:' || v_biz::text || ':' || v_section, 0));
    if not private.business_section_on(v_biz, v_section) then
        raise exception using errcode = 'PT409', message = 'SECTION_OFF', detail = v_section;
    end if;
    -- Started again by the owner: from here its ordinary switch decides, the stop with the section promises nothing more.
    -- Only a restart gets here on UPDATE (the switch of the section sets is_active = false and returned above).
    if tg_table_name = 'branch_promotions' and tg_op = 'UPDATE' then
        delete from public.promotion_section_stops where promotion_id = new.id;
    end if;
    return new;
end;
$$;
revoke all on function private.enforce_section_on() from public, anon, authenticated, service_role;
comment on function private.enforce_section_on() is
    'Refuses a new or restarted row of a section the owner switched off (PT409 SECTION_OFF), for every role (20261231210000).';

create trigger enforce_section_on_promotions before insert or update of is_active on public.branch_promotions
    for each row execute function private.enforce_section_on('promotions');
create trigger enforce_section_on_package_plans before insert or update of is_active on public.visit_package_plans
    for each row execute function private.enforce_section_on('visit_packages');
create trigger enforce_section_on_package_sales before insert on public.client_visit_packages
    for each row execute function private.enforce_section_on('visit_packages');

-- ---------------------------------------------------------------- 3. switch
create or replace function public.set_business_section(p_biz uuid, p_section text, p_on boolean, p_actor uuid) returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare v_row public.business_sections;
begin
    if not private.business_section_can_edit(p_biz, p_actor) then
        raise exception using errcode = '42501', message = 'SECTION_FORBIDDEN';
    end if;
    -- The sections built so far; finance is the last step of the design.
    if p_on is null or p_section is null or p_section not in ('supplies', 'visit_packages', 'promotions', 'assistant', 'reports') then
        raise exception using errcode = '22023', message = 'SECTION_INVALID';
    end if;
    if p_section = 'promotions' and not p_on then
        -- The rows first, then the section: the order of an update that starts a promotion (its row, then the trigger).
        perform 1 from public.branch_promotions p where p.biz_id = p_biz and p.is_active order by p.id for update;
    end if;
    -- Waits for a sale or a new promotion in flight; a later one sees the new state (private.enforce_section_on).
    perform pg_advisory_xact_lock(hashtextextended('section:' || p_biz::text || ':' || p_section, 0));
    -- A repeated press keeps who changed the section and when.
    insert into public.business_sections as s (biz_id, section, is_on, changed_by, changed_at)
    values (p_biz, p_section, p_on, p_actor, now())
    on conflict (biz_id, section) do update
        set is_on = excluded.is_on, changed_by = excluded.changed_by, changed_at = excluded.changed_at
        where s.is_on is distinct from excluded.is_on;
    if p_section = 'promotions' and not p_on then
        -- Stopped, so the salon page, the booking and the apps stop offering them; visits booked by now keep them
        -- (can_use_promotion). clock_timestamp: a booking made while this command waited for a lock counts as made before.
        with stopped as (
            update public.branch_promotions p set is_active = false where p.biz_id = p_biz and p.is_active returning p.id
        )
        insert into public.promotion_section_stops as t (promotion_id, stopped_at)
        select s.id, clock_timestamp() from stopped s
        on conflict (promotion_id) do update set stopped_at = excluded.stopped_at;
    end if;
    select * into v_row from public.business_sections s where s.biz_id = p_biz and s.section = p_section;
    return jsonb_build_object('section', v_row.section, 'is_on', v_row.is_on, 'changed_at', v_row.changed_at);
end;
$$;
comment on function public.set_business_section(uuid, text, boolean, uuid) is
    'Switches a section of a business on or off; the owner or a platform admin. Promotions off stops the active ones. Service role only (20261231210000).';

-- ---------------------------------------------------------------- 4. a booked visit keeps its promotion
create or replace function public.can_use_promotion(p_client_id uuid, p_branch_id uuid, p_promotion_id uuid, p_booking_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_promotion public.branch_promotions;
    v_booking public.bookings;
    v_tz text; v_day date; v_n integer; v_count integer; v_total integer; v_given integer;
begin
    if p_client_id is null then return false; end if;
    select * into v_promotion from public.branch_promotions where id = p_promotion_id and branch_id = p_branch_id;
    if not found or v_promotion.promotion_type not in ('free_after_n_visits', 'first_visit_discount') then
        return false;
    end if;
    select * into v_booking from public.bookings where id = p_booking_id;
    v_tz := coalesce((select nullif(btrim(z.tz), '') from public.businesses z where z.id = v_promotion.biz_id), 'Asia/Bishkek');
    v_day := coalesce((v_booking.start_at at time zone v_tz)::date, (now() at time zone v_tz)::date);
    -- Active, or switched off after the visit started (R6), or stopped together with the «Акции» section after this visit
    -- was booked (20261231210000): the client booked while the promotion was offered and keeps it.
    if not (v_promotion.is_active
            or (v_booking.id is not null and v_promotion.deactivated_at is not null
                and v_promotion.deactivated_at > v_booking.start_at)
            or (v_booking.id is not null and exists (
                select 1 from public.promotion_section_stops s
                 where s.promotion_id = v_promotion.id and coalesce(v_booking.created_at, '-infinity'::timestamptz) <= s.stopped_at))) then
        return false;
    end if;
    if (v_promotion.valid_from is not null and v_promotion.valid_from > v_day)
        or (v_promotion.valid_to is not null and v_promotion.valid_to < v_day) then
        return false;
    end if;

    if v_promotion.promotion_type = 'free_after_n_visits' then
        v_n := private.promotion_int_param(v_promotion.params, 'visit_count', 2, 1000);
        if v_n is null then return false; end if;
        v_count := public.get_client_visit_count(p_client_id, p_branch_id, p_booking_id);
        if (v_count + 1) % v_n <> 0 then return false; end if;
        -- The same promotion already given to a parallel booking (same start) of this client.
        if v_booking.id is not null and exists (
            select 1 from public.client_promotion_usage u join public.bookings ob on ob.id = u.booking_id
             where u.client_id = p_client_id and u.promotion_id = p_promotion_id
               and u.booking_id <> v_booking.id and ob.start_at = v_booking.start_at) then
            return false;
        end if;
        -- 20261226090500 (B1): never more free visits than earned. All paid visits of the client in the branch
        -- other than this one (earlier or later: a later booking may have been settled first) plus this one
        -- earn (total + 1) / N free visits; the ones this promotion already gave the client count against it.
        select count(*)::integer into v_total from public.bookings b
         where b.client_id = p_client_id and b.branch_id = p_branch_id and b.status = 'paid'
           and b.id is distinct from p_booking_id;
        select count(*)::integer into v_given from public.client_promotion_usage u
         where u.client_id = p_client_id and u.promotion_id = p_promotion_id
           and u.booking_id is distinct from p_booking_id;
        if v_given >= (v_total + 1) / v_n then return false; end if;
        return true;
    end if;

    -- first_visit_discount: the first paid visit to the business, given once per business.
    if private.promotion_int_param(v_promotion.params, 'discount_percent', 1, 100) is null then return false; end if;
    if exists (
        select 1 from public.bookings b
         where b.client_id = p_client_id and b.biz_id = v_promotion.biz_id and b.status = 'paid'
           and b.id is distinct from p_booking_id
           and (v_booking.id is null or b.start_at < v_booking.start_at
                or (b.start_at = v_booking.start_at and b.id < v_booking.id))) then
        return false;
    end if;
    return not exists (
        select 1 from public.client_promotion_usage u
         where u.client_id = p_client_id and u.biz_id = v_promotion.biz_id
           and u.promotion_type = 'first_visit_discount'
           and u.booking_id is distinct from p_booking_id);
end;
$function$;

-- ---------------------------------------------------------------- 5. what the owner has to know before switching off
-- packages: sold, not cancelled, visits left, valid today in the business calendar (the «Активные» filter of the list).
create function public.business_section_obligations(p_biz uuid) returns jsonb
    language sql stable security definer set search_path = pg_catalog, public
as $$
    with today as (
        select (now() at time zone coalesce((select nullif(btrim(b.tz), '') from public.businesses b where b.id = p_biz), 'Asia/Bishkek'))::date as day
    ), packages as (
        select c.id, c.client_id, c.remaining_visits
          from public.client_visit_packages c join public.visit_package_plans p on p.id = c.plan_id, today
         where p.biz_id = p_biz and c.cancelled_at is null and c.remaining_visits > 0 and c.valid_until >= today.day
    ), promotions as (
        select p.id, p.branch_id, (p.valid_to is null or p.valid_to >= today.day) as current
          from public.branch_promotions p, today
         where p.biz_id = p_biz and p.is_active
    )
    select jsonb_build_object(
        'packages', (select count(*) from packages),
        'package_clients', (select count(distinct coalesce(client_id, id)) from packages),
        'package_visits', (select coalesce(sum(remaining_visits), 0) from packages),
        'promotions', (select count(*) from promotions),
        'promotion_bookings', (select count(*) from public.bookings b
            where b.biz_id = p_biz and b.status in ('hold', 'confirmed') and b.start_at > now() and b.client_id is not null
              and b.branch_id in (select branch_id from promotions where current)))
$$;
revoke all on function public.business_section_obligations(uuid) from public, anon, authenticated;
grant execute on function public.business_section_obligations(uuid) to service_role;
comment on function public.business_section_obligations(uuid) is
    'Counts behind switching a section off: sold packages with visits left, active promotions, future bookings. Service role only (20261231210000).';

-- ---------------------------------------------------------------- 6. a new business
create function public.init_business_sections(p_biz uuid) returns void
    language sql security definer set search_path = pg_catalog, public
as $$
    insert into public.business_sections (biz_id, section, is_on)
    values (p_biz, 'supplies', false), (p_biz, 'visit_packages', false)
    on conflict (biz_id, section) do nothing
$$;
revoke all on function public.init_business_sections(uuid) from public, anon, authenticated;
grant execute on function public.init_business_sections(uuid) to service_role;
comment on function public.init_business_sections(uuid) is
    'The sections a new business starts without: supplies and visit packages. Called once by the commands that create a business. Service role only (20261231210000).';

commit;
