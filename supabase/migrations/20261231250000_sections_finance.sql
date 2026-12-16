-- «Настройки → Разделы», step B3: «Финансы» can be switched off (docs/BUSINESS_SECTIONS.md, decision of 16 December 2026:
-- docs/design/CANCELLATION_AND_SECTIONS_DESIGN.md B10, option 1). Off means Kezek does not count money and says so: no shift,
-- payout, hours edit or prepaid package sale; visits are finished with «Пришёл», also by their master; every period is kept
-- and named wherever its money would be. Nothing is deleted and no existing business changes: no row is written here.
--
-- 1. public.business_finance_off_periods (biz_id, off_from, off_to): one open row (off_to null) while finance is off.
--    RLS on, no policies, no client grants; service_role reads, only set_business_section writes.
-- 2. private.enforce_finance_on(): refuses with PT409 SECTION_OFF (detail finance), for every role, a new shift, the reopening
--    of a closed one or a change of its hours and money, a payout, and the sale of a prepaid package. Closing an open shift is
--    not asked: none is open while finance is off. It shares an advisory lock with the switch (as in 20261231210000), so a
--    command racing with it is committed before (and counted) or refused.
-- 3. public.business_finance_obligations(biz): open shifts, what the business owes each master (all closed shifts with non-cash tips
--    less all payouts, dismissed masters too: the «outstanding» of read_business_payouts_summary), masters who owe the
--    business, prepaid packages with visits left, past visits nobody finished. Service role only.
-- 4. public.set_business_section (20261231210000) also accepts finance. Off is refused with PT409 SECTION_FINANCE_OPEN while a
--    shift is open, a master is owed money or a prepaid package has visits left; else it opens a period. On closes the period.
-- 5. public.mark_booking_attendance_command (20261231160000): the booking's own active master may mark «Пришёл» (never «не
--    пришёл»), only while finance is off. Managers: unchanged.
-- 6. private.walk_in_evaluate: «only with an open shift» is not asked while finance is off.
-- 7. public.calculate_staff_day_metrics: a day of finance off without a shift has no discipline part (it counted as 100).
-- 8. public.read_finance_off_periods(biz, actor, from, to, branch, staff): the periods inside a range with the visits that have no
--    amount. Managers: any scope; a master: only himself. Service role only.
--
-- Locks: SHARE ROW EXCLUSIVE on businesses (the foreign key of 1), staff_shifts, staff_payouts and client_visit_packages (triggers)
-- for the moment of the create: no scan, no rewrite; reads go on, writes wait. lock_timeout 800 ms
-- (supabase/APPLY_MIGRATIONS.md): if busy, it rolls back whole, run it again.
-- Deploy order: this migration, then the web build. The live site on this database: it does not offer the switch, so no row is
-- written, every check passes and nothing changes. The new site on the old database: the switch answers 503, the rest works.
--
-- Rollback: first the web build, then in one transaction
--   update public.business_sections set is_on = true where section = 'finance';
--   update public.business_finance_off_periods set off_to = greatest(now(), off_from) where off_to is null;
--   drop trigger enforce_finance_on_shift_insert on public.staff_shifts; drop trigger enforce_finance_on_closed_shift on public.staff_shifts;
--   drop trigger enforce_finance_on_payouts on public.staff_payouts; drop trigger enforce_finance_on_package_sales on public.client_visit_packages;
--   drop function private.enforce_finance_on();
--   re-run as create or replace: set_business_section of 20261231210000_sections_packages_promotions.sql,
--   mark_booking_attendance_command of 20261231160000_booking_events.sql, walk_in_evaluate and calculate_staff_day_metrics from
--   supabase/generated/function-definitions.sql of the commit before this one;
--   drop function public.business_finance_obligations(uuid); drop function public.read_finance_off_periods(uuid, uuid, date, date, uuid, uuid);
--   Keep public.business_finance_off_periods if any business has used the switch: it is the only record of the days without
--   amounts. Else: drop table public.business_finance_off_periods;
--   then supabase migration repair --status reverted 20261231250000 and regenerate the types.
--
-- Probe after applying: scripts/sql/probe-sections-finance.sql (synthetic rows only, always rolled back).
begin;
set local lock_timeout = '800ms'; -- below deadlock_timeout: the migration gives way first, not a user's command
set local statement_timeout = '30s';

-- ---------------------------------------------------------------- 1. when finance was off
create table public.business_finance_off_periods (
    id bigint generated always as identity primary key,
    biz_id uuid not null references public.businesses(id) on delete cascade,
    off_from timestamptz not null default now(),
    off_to timestamptz,
    constraint business_finance_off_periods_order check (off_to is null or off_to >= off_from)
);
create unique index business_finance_off_periods_open on public.business_finance_off_periods (biz_id) where off_to is null;
create index business_finance_off_periods_biz on public.business_finance_off_periods (biz_id, off_from);
comment on table public.business_finance_off_periods is
    'When the owner kept «Финансы» off: visits of these days have no amounts and reports say so. off_to null = off now. Service role only (20261231250000).';
alter table public.business_finance_off_periods enable row level security;
revoke all on table public.business_finance_off_periods from public, anon, authenticated, service_role;
grant select on table public.business_finance_off_periods to service_role;

-- ---------------------------------------------------------------- 2. nothing new while finance is off
create function private.enforce_finance_on() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_biz uuid;
begin
    if tg_table_name = 'client_visit_packages' then
        select p.biz_id into v_biz from public.visit_package_plans p where p.id = new.plan_id;
    else
        v_biz := new.biz_id;
    end if;
    -- A missing plan is refused by the foreign key.
    if v_biz is null then return new; end if;
    perform pg_advisory_xact_lock_shared(hashtextextended('section:' || v_biz::text || ':finance', 0));
    if not private.business_section_on(v_biz, 'finance') then
        raise exception using errcode = 'PT409', message = 'SECTION_OFF', detail = 'finance';
    end if;
    return new;
end;
$$;
revoke all on function private.enforce_finance_on() from public, anon, authenticated, service_role;
comment on function private.enforce_finance_on() is
    'Refuses a new or reopened shift, an edit of a closed one, a payout and a prepaid package sale while «Финансы» are off (PT409 SECTION_OFF), for every role (20261231250000).';

create trigger enforce_finance_on_shift_insert before insert on public.staff_shifts
    for each row execute function private.enforce_finance_on();
create trigger enforce_finance_on_closed_shift before update on public.staff_shifts
    for each row when (old.status = 'closed' and (new.status is distinct from old.status
        or new.hours_worked is distinct from old.hours_worked or new.total_amount is distinct from old.total_amount
        or new.master_share is distinct from old.master_share or new.salon_share is distinct from old.salon_share))
    execute function private.enforce_finance_on();
create trigger enforce_finance_on_payouts before insert on public.staff_payouts
    for each row execute function private.enforce_finance_on();
-- After client_visit_packages_snapshot_terms (triggers fire by name), which sets kind.
create trigger enforce_finance_on_package_sales before insert on public.client_visit_packages
    for each row when (new.sale_price is not null) execute function private.enforce_finance_on();

-- ---------------------------------------------------------------- 3. what has to be finished first
create function public.business_finance_obligations(p_biz uuid) returns jsonb
    language sql stable security definer set search_path = pg_catalog, public
as $$
    with today as (
        select (now() at time zone public.finance_business_timezone(p_biz))::date as day
    ), accrued as (
        select sh.staff_id, sum(coalesce(sh.master_share, 0) + coalesce((
                   select sum(i.tip_amount) from public.staff_shift_items i
                    where i.shift_id = sh.id and i.payment_method in ('card', 'transfer')), 0)) as amount
          from public.staff_shifts sh where sh.biz_id = p_biz and sh.status = 'closed' group by sh.staff_id
    ), paid as (
        select p.staff_id, sum(p.amount) as amount from public.staff_payouts p where p.biz_id = p_biz group by p.staff_id
    ), balance as (
        select st.id, st.full_name, st.is_active, round(coalesce(a.amount, 0) - coalesce(p.amount, 0), 2) as amount
          from public.staff st left join accrued a on a.staff_id = st.id left join paid p on p.staff_id = st.id
         where st.biz_id = p_biz
    ), packages as (
        select c.id, c.client_id, c.remaining_visits
          from public.client_visit_packages c join public.visit_package_plans p on p.id = c.plan_id, today
         where p.biz_id = p_biz and c.kind = 'prepaid' and c.cancelled_at is null and c.remaining_visits > 0 and c.valid_until >= today.day
    )
    select jsonb_build_object(
        'open_shifts', coalesce((select jsonb_agg(jsonb_build_object('staff_id', st.id, 'name', st.full_name, 'date', sh.shift_date)
                                        order by sh.shift_date, st.full_name, st.id)
                                   from public.staff_shifts sh join public.staff st on st.id = sh.staff_id
                                  where sh.biz_id = p_biz and sh.status = 'open'), '[]'::jsonb),
        'debts', coalesce((select jsonb_agg(jsonb_build_object('staff_id', b.id, 'name', b.full_name, 'is_active', b.is_active, 'amount', b.amount)
                                  order by b.amount desc, b.full_name, b.id) from balance b where b.amount > 0), '[]'::jsonb),
        'advances', coalesce((select jsonb_agg(jsonb_build_object('staff_id', b.id, 'name', b.full_name, 'amount', -b.amount)
                                     order by b.amount, b.full_name, b.id) from balance b where b.amount < 0), '[]'::jsonb),
        'prepaid_packages', (select count(*) from packages),
        'prepaid_clients', (select count(distinct coalesce(client_id, id)) from packages),
        'prepaid_visits', (select coalesce(sum(remaining_visits), 0) from packages),
        'unfinished_visits', (select count(*) from public.bookings b
            where b.biz_id = p_biz and b.status = 'confirmed' and b.start_at < now() and b.start_at > now() - interval '30 days'))
$$;
revoke all on function public.business_finance_obligations(uuid) from public, anon, authenticated;
grant execute on function public.business_finance_obligations(uuid) to service_role;
comment on function public.business_finance_obligations(uuid) is
    'What has to be settled before «Финансы» are switched off: open shifts, debts to masters, prepaid packages; and what to warn about. Service role only (20261231250000).';

-- ---------------------------------------------------------------- 4. the switch
CREATE OR REPLACE FUNCTION public.set_business_section(p_biz uuid, p_section text, p_on boolean, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET lock_timeout TO '5s'
AS $function$
declare v_row public.business_sections; v_open jsonb;
begin
    if not private.business_section_can_edit(p_biz, p_actor) then
        raise exception using errcode = '42501', message = 'SECTION_FORBIDDEN';
    end if;
    if p_on is null or p_section is null or p_section not in ('supplies', 'visit_packages', 'promotions', 'assistant', 'reports', 'finance') then
        raise exception using errcode = '22023', message = 'SECTION_INVALID';
    end if;
    if p_section = 'promotions' and not p_on then
        -- The rows first, then the section: the order of an update that starts a promotion (its row, then the trigger).
        perform 1 from public.branch_promotions p where p.biz_id = p_biz and p.is_active order by p.id for update;
    end if;
    -- Waits for a sale or a new promotion in flight; a later one sees the new state (private.enforce_section_on).
    perform pg_advisory_xact_lock(hashtextextended('section:' || p_biz::text || ':' || p_section, 0));
    if p_section = 'finance' and not p_on and private.business_section_on(p_biz, 'finance') then
        -- Read after the lock: a shift, a payout or a sale in flight is either committed (and counted) or will be refused.
        v_open := public.business_finance_obligations(p_biz);
        if v_open -> 'open_shifts' <> '[]'::jsonb or v_open -> 'debts' <> '[]'::jsonb or (v_open ->> 'prepaid_packages')::integer > 0 then
            raise exception using errcode = 'PT409', message = 'SECTION_FINANCE_OPEN';
        end if;
        insert into public.business_finance_off_periods (biz_id, off_from) values (p_biz, now());
    elsif p_section = 'finance' and p_on then
        update public.business_finance_off_periods set off_to = greatest(now(), off_from) where biz_id = p_biz and off_to is null;
    end if;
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
$function$
;
comment on function public.set_business_section(uuid, text, boolean, uuid) is
    'Switches a section of a business on or off; the owner or a platform admin. Promotions off stops the active ones; finance off is refused while something is open (SECTION_FINANCE_OPEN) and keeps the period. Service role only (20261231250000).';

-- ---------------------------------------------------------------- 5. «Пришёл» by the master
CREATE OR REPLACE FUNCTION public.mark_booking_attendance_command(p_booking_id uuid, p_biz_id uuid, p_actor_id uuid, p_attended boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET lock_timeout TO '5s'
AS $function$
declare v_booking public.bookings%rowtype; v_target public.booking_status;
    v_role text:=coalesce(nullif(current_setting('role',true),'none'),session_user);
    v_benefit jsonb; v_package boolean; v_has_ledger boolean; v_has_benefit boolean; v_manager boolean;
begin
    v_manager:=p_actor_id is not null and public.finance_can_manage_business(p_actor_id,p_biz_id);
    -- 20261231250000: a master may say only «Пришёл»; a visit that did not happen is not his to close (docs/BOOKING_CANCELLATION.md).
    if v_role not in ('service_role','postgres','supabase_admin') or p_actor_id is null
        or not (v_manager or p_attended is not false) then
        raise exception using errcode='42501',message='BOOKING_FORBIDDEN';
    end if;
    if p_attended is null then raise exception using errcode='22023',message='ATTENDANCE_REQUIRED'; end if;
    -- Shared transition helper takes staff before booking, matching Save/Close.
    v_booking:=public._assert_booking_transition_access(p_booking_id);
    if v_booking.biz_id is distinct from p_biz_id then raise exception using errcode='42501',message='BOOKING_FORBIDDEN'; end if;
    if not v_manager then
        if not private.booking_own_master(p_actor_id,p_biz_id,v_booking.staff_id) then
            raise exception using errcode='42501',message='BOOKING_FORBIDDEN';
        end if;
        -- With finance on the master finishes visits in the shift, where the amount is written.
        perform pg_advisory_xact_lock_shared(hashtextextended('section:'||p_biz_id::text||':finance',0));
        if private.business_section_on(p_biz_id,'finance') then
            raise exception using errcode='PT409',message='ATTENDANCE_NEEDS_SHIFT';
        end if;
    end if;
    v_target:=case when p_attended then 'paid'::public.booking_status else 'no_show'::public.booking_status end;
    v_has_ledger:=exists(select 1 from public.staff_shift_items where booking_id=p_booking_id);
    v_has_benefit:=v_booking.promotion_applied is not null or v_booking.subscription_applied is not null
        or exists(select 1 from public.client_visit_package_uses where booking_id=p_booking_id)
        or exists(select 1 from public.client_promotion_usage where booking_id=p_booking_id);
    if v_booking.status=v_target and (v_target='paid' or not (v_has_ledger or v_has_benefit)) then
        -- Exact replay is read-only; use the persisted benefit snapshot below.
        null;
    else
        if v_has_ledger or v_has_benefit or v_booking.status not in ('hold','confirmed') then
            raise exception using errcode='PT409',message='BOOKING_FINANCIAL_REVIEW_REQUIRED';
        end if;
        if v_booking.start_at is null or v_booking.start_at>=statement_timestamp() then
            raise exception using errcode='22023',message='BOOKING_NOT_IN_PAST';
        end if;
        -- The booking history names who marked the visit (20261231160000).
        perform set_config('kezek.booking_actor',p_actor_id::text,true);
        if v_target='paid' then
            perform public.update_booking_status_with_promotion(p_booking_id,v_target);
        else
            perform public.update_booking_status_no_check(p_booking_id,v_target);
        end if;
        select * into v_booking from public.bookings where id=p_booking_id;
        if v_booking.status<>v_target then raise exception using errcode='P0001',message='ATTENDANCE_UNCONFIRMED'; end if;
    end if;
    v_package:=v_booking.subscription_applied is not null;
    v_benefit:=coalesce(v_booking.subscription_applied,v_booking.promotion_applied);
    return jsonb_build_object('ok',true,'status',v_booking.status,
        'promotion_applied',v_booking.promotion_applied is not null and not v_package,
        'subscription_applied',v_package,
        'promotion_info',case when v_benefit is null then null else jsonb_build_object(
            'title',coalesce(v_benefit->>'plan_name_ru',v_benefit->>'promotion_title',''),
            'discount_percent',coalesce((v_benefit->>'discount_percent')::numeric,0),
            'discount_amount',coalesce((v_benefit->>'discount_amount')::numeric,0),
            'final_amount',coalesce((v_benefit->>'final_amount')::numeric,0)) end);
end;
$function$
;
revoke all on function public.mark_booking_attendance_command(uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.mark_booking_attendance_command(uuid, uuid, uuid, boolean) to service_role;

-- ---------------------------------------------------------------- 6. the live queue without shifts
CREATE OR REPLACE FUNCTION private.walk_in_evaluate(p_biz uuid, p_branch uuid, p_staff uuid, p_services jsonb, p_as text, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_biz public.businesses;
    v_staff public.staff;
    v_day record;
    v_minutes integer;
    v_waiting integer;
    v_ahead integer;
    v_from timestamptz;
    v_start timestamptz;
    v_reason text;
begin
    select * into v_biz from public.businesses where id = p_biz;
    select * into v_staff from public.staff where id = p_staff and biz_id = p_biz;
    if not found or v_staff.is_active is not true
        or (p_as = 'client' and p_staff = any(private.online_hidden_staff(p_biz, null))) then
        v_reason := 'staff_unavailable';
    end if;
    if v_reason is null then
        select * into v_day from public.resolve_staff_day(p_staff, p_day) limit 1;
        if not found or v_day.branch_id is distinct from p_branch or jsonb_array_length(coalesce(v_day.intervals, '[]'::jsonb)) = 0 then
            v_reason := 'not_working_today';
        end if;
    end if;
    -- 20261231250000: while «Финансы» are off there are no shifts, so the rule is not asked; the setting itself stays.
    if v_reason is null and p_as = 'client' and v_biz.walk_in_requires_shift and private.business_section_on(p_biz, 'finance')
        and not exists (select 1 from public.staff_shifts sh where sh.staff_id = p_staff and sh.shift_date = p_day and sh.status = 'open') then
        v_reason := 'shift_not_open';
    end if;
    if v_reason is null and exists (select 1 from jsonb_array_elements(p_services) s
                                     where not public._staff_performs_service(p_staff, (s->>'service_id')::uuid, p_branch)) then
        v_reason := 'service_not_performed';
    end if;
    select count(*) filter (where e.status = 'waiting'), count(*) filter (where e.status in ('waiting', 'called'))
      into v_waiting, v_ahead
      from public.walk_in_queue_entries e
     where e.staff_id = p_staff and e.queue_day = p_day and e.status in ('waiting', 'called', 'serving');
    if v_reason is null and v_waiting >= v_biz.walk_in_max_waiting then
        v_reason := 'full';
    end if;
    if v_reason is null then
        select sum((s->>'duration_min')::integer) into v_minutes from jsonb_array_elements(p_services) s;
        -- FIFO: after the end of the last active ticket of the master.
        select greatest(now(), coalesce(max(b.end_at), now())) into v_from
          from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
         where e.staff_id = p_staff and e.queue_day = p_day and e.status in ('waiting', 'called', 'serving');
        v_start := private.walk_in_earliest_fit(p_staff, p_branch, p_day, v_from, v_minutes, null);
        if v_start is null then
            v_reason := 'no_time_today';
        elsif v_start > now() + make_interval(mins => v_biz.walk_in_max_wait_min) then
            v_reason := 'wait_too_long';
        end if;
    end if;
    return jsonb_build_object('staff_id', p_staff, 'available', v_reason is null, 'reason', v_reason,
        'eta_start', v_start, 'position', coalesce(v_ahead, 0) + 1, 'waiting_count', coalesce(v_waiting, 0));
end;
$function$
;
revoke all on function private.walk_in_evaluate(uuid, uuid, uuid, jsonb, text, date) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 7. the rating of a day without finance
CREATE OR REPLACE FUNCTION public.calculate_staff_day_metrics(p_staff_id uuid, p_metric_date date)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
declare
    v_biz_id uuid;
    v_branch_id uuid;
    v_tz text;
    v_w_reviews numeric;
    v_w_productivity numeric;
    v_w_loyalty numeric;
    v_w_discipline numeric;
    v_reviews_avg numeric;
    v_reviews_count integer;
    v_clients_count integer;
    v_revenue numeric;
    v_returning_count integer := 0;
    v_returning_ratio numeric;
    v_late_minutes integer;
    v_shifts_with_late integer;
    v_total_shifts integer;
    v_avg_clients_per_day numeric;
    v_reviews_score numeric;
    v_productivity_score numeric;
    v_loyalty_score numeric;
    v_discipline_score numeric;
    v_weight_sum numeric;
    v_day_score numeric;
begin
    select biz_id, branch_id into v_biz_id, v_branch_id
    from public.staff
    where id = p_staff_id;

    if v_biz_id is null then
        raise exception 'Staff not found or has no business';
    end if;

    -- The business's own configuration wins over the global one.
    select c.reviews_w, c.productivity_w, c.loyalty_w, c.discipline_w
      into v_w_reviews, v_w_productivity, v_w_loyalty, v_w_discipline
      from (
        select staff_reviews_weight as reviews_w, staff_productivity_weight as productivity_w,
               staff_loyalty_weight as loyalty_w, staff_discipline_weight as discipline_w, 1 as priority, valid_from
          from public.rating_biz_config
         where biz_id = v_biz_id and is_active = true
        union all
        select staff_reviews_weight, staff_productivity_weight, staff_loyalty_weight, staff_discipline_weight, 2, valid_from
          from public.rating_global_config
         where is_active = true
      ) c
     order by c.priority, c.valid_from desc
     limit 1;

    if not found then
        raise exception 'No active rating configuration found';
    end if;

    v_tz := coalesce((select nullif(btrim(z.tz), '') from public.businesses z where z.id = v_biz_id), 'Asia/Bishkek');

    -- Reviews of the day's bookings.
    select avg(r.rating), count(*)::integer
      into v_reviews_avg, v_reviews_count
      from public.reviews r
      join public.bookings b on b.id = r.booking_id
     where b.staff_id = p_staff_id
       and b.status in ('confirmed', 'paid')
       and date(b.start_at at time zone v_tz) = p_metric_date;

    -- Clients and revenue of the day.
    select count(distinct b.client_id)::integer, coalesce(sum(ssi.service_amount), 0)
      into v_clients_count, v_revenue
      from public.bookings b
      left join public.staff_shift_items ssi on ssi.booking_id = b.id
     where b.staff_id = p_staff_id
       and b.status in ('confirmed', 'paid')
       and date(b.start_at at time zone v_tz) = p_metric_date;

    -- Shifts of the day.
    select coalesce(sum(late_minutes), 0)::integer,
           count(*) filter (where late_minutes > 0)::integer,
           count(*)::integer
      into v_late_minutes, v_shifts_with_late, v_total_shifts
      from public.staff_shifts
     where staff_id = p_staff_id
       and shift_date = p_metric_date;

    -- No shift, no client, no review: there is no day to score. A row left by an earlier calculation goes.
    if v_total_shifts = 0 and v_clients_count = 0 and v_reviews_count = 0 then
        delete from public.staff_day_metrics where staff_id = p_staff_id and metric_date = p_metric_date;
        return;
    end if;

    -- 1. Reviews: the mean rating on 0-100; a day without reviews has no reviews part.
    if v_reviews_count > 0 then
        v_reviews_score := greatest(0, least(100, (v_reviews_avg / 5.0) * 100.0));
    end if;

    -- 2. Productivity: clients against the branch's mean day of the previous 30 days.
    select coalesce(avg(clients_count), 0) into v_avg_clients_per_day
      from public.staff_day_metrics
     where branch_id = v_branch_id
       and metric_date >= p_metric_date - 30
       and metric_date < p_metric_date;

    if v_avg_clients_per_day > 0 then
        v_productivity_score := least(100.0, (v_clients_count::numeric / v_avg_clients_per_day) * 100.0);
    else
        v_productivity_score := least(100.0, (v_clients_count::numeric / 10.0) * 100.0);
    end if;
    v_productivity_score := greatest(0, v_productivity_score);

    -- 3. Loyalty: clients of the day who already came to this master in the previous 180 days. A day of
    --    new clients scores 50, not 0; a day without clients has no loyalty part.
    if v_clients_count > 0 then
        select count(*)::integer into v_returning_count
          from (
            select distinct b.client_id
              from public.bookings b
             where b.staff_id = p_staff_id
               and b.status in ('confirmed', 'paid')
               and b.client_id is not null
               and date(b.start_at at time zone v_tz) = p_metric_date
          ) today
         where exists (
            select 1 from public.bookings p
             where p.staff_id = p_staff_id
               and p.client_id = today.client_id
               and p.status in ('confirmed', 'paid')
               and date(p.start_at at time zone v_tz) >= p_metric_date - 180
               and date(p.start_at at time zone v_tz) < p_metric_date
         );
        v_returning_ratio := (v_returning_count::numeric / v_clients_count::numeric) * 100.0;
        v_loyalty_score := greatest(50.0, least(100.0, v_returning_ratio));
    end if;

    -- 4. Discipline: 10 points per 30 minutes late (at most 50) plus 0.3 per percent of late shifts.
    --    A day of «Финансы» off has no shifts, so it has no discipline part (20261231250000).
    if v_total_shifts > 0 then
        v_discipline_score := 100.0 - least(50.0, (v_late_minutes::numeric / 30.0) * 10.0);
        if v_shifts_with_late > 0 then
            v_discipline_score := v_discipline_score - ((v_shifts_with_late::numeric / v_total_shifts::numeric) * 100.0 * 0.3);
        end if;
    elsif not exists (select 1 from public.business_finance_off_periods o
                       where o.biz_id = v_biz_id and (o.off_from at time zone v_tz)::date <= p_metric_date
                         and (coalesce(o.off_to, now()) at time zone v_tz)::date >= p_metric_date) then
        v_discipline_score := 100.0;
    end if;
    if v_discipline_score is not null then
        v_discipline_score := greatest(0, least(100, v_discipline_score));
    end if;

    -- The weighted mean of the parts the day has.
    v_weight_sum := v_w_productivity
        + case when v_discipline_score is not null then v_w_discipline else 0 end
        + case when v_reviews_score is not null then v_w_reviews else 0 end
        + case when v_loyalty_score is not null then v_w_loyalty else 0 end;
    if v_weight_sum > 0 then
        v_day_score := (
            coalesce(v_reviews_score * v_w_reviews, 0)
            + v_productivity_score * v_w_productivity
            + coalesce(v_loyalty_score * v_w_loyalty, 0)
            + coalesce(v_discipline_score * v_w_discipline, 0)
        ) / v_weight_sum;
        v_day_score := round(greatest(0, least(100, v_day_score)), 2);
    end if;

    insert into public.staff_day_metrics (
        staff_id, biz_id, branch_id, metric_date,
        avg_rating, reviews_count,
        clients_count, revenue,
        returning_clients_count, returning_clients_ratio,
        late_minutes, shifts_with_late, total_shifts,
        day_score
    ) values (
        p_staff_id, v_biz_id, v_branch_id, p_metric_date,
        v_reviews_avg, v_reviews_count,
        v_clients_count, v_revenue,
        v_returning_count, v_returning_ratio,
        v_late_minutes, v_shifts_with_late, v_total_shifts,
        v_day_score
    )
    on conflict (staff_id, metric_date) do update set
        biz_id = excluded.biz_id,
        branch_id = excluded.branch_id,
        avg_rating = excluded.avg_rating,
        reviews_count = excluded.reviews_count,
        clients_count = excluded.clients_count,
        revenue = excluded.revenue,
        returning_clients_count = excluded.returning_clients_count,
        returning_clients_ratio = excluded.returning_clients_ratio,
        late_minutes = excluded.late_minutes,
        shifts_with_late = excluded.shifts_with_late,
        total_shifts = excluded.total_shifts,
        day_score = excluded.day_score,
        updated_at = timezone('utc'::text, now());
end;
$function$
;
revoke all on function public.calculate_staff_day_metrics(uuid, date) from public, anon, authenticated;
grant execute on function public.calculate_staff_day_metrics(uuid, date) to service_role;

-- ---------------------------------------------------------------- 8. the days without amounts
-- Whole days of the business calendar; periods that touch or overlap are one. visits: finished visits without a shift line, so
-- without an amount. package_*: those of them paid by a prepaid package (its advance went down, the turnover did not go up).
-- A period shorter than a day with no such visit lost nothing and is left out. whole: every day of the range so far was off
-- and no money was recorded on them before the switch. At most twenty years: «за всё время» of a master asks from 2020.
-- A business that never switched finance off is answered at once.
create function public.read_finance_off_periods(p_biz uuid, p_actor uuid, p_from date, p_to date, p_branch uuid default null, p_staff uuid default null)
    returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public
as $$
declare v_tz text; v_today date; v_result jsonb;
begin
    if p_biz is null or p_from is null or p_to is null or p_to - p_from not between 0 and 7305 then
        raise exception using errcode = '22023', message = 'REPORT_SCOPE_OR_RANGE_INVALID';
    end if;
    if not (coalesce(public.finance_can_manage_business(p_actor, p_biz), false)
            or (p_staff is not null and private.booking_own_master(p_actor, p_biz, p_staff))) then
        raise exception using errcode = '42501', message = 'FINANCE_FORBIDDEN';
    end if;
    if not exists (select 1 from public.business_finance_off_periods o where o.biz_id = p_biz) then
        return jsonb_build_object('off_now', not private.business_section_on(p_biz, 'finance'), 'whole', false, 'periods', '[]'::jsonb);
    end if;
    v_tz := public.finance_business_timezone(p_biz);
    v_today := (now() at time zone v_tz)::date;
    with raw as (
        select (o.off_from at time zone v_tz)::date as d_from, (coalesce(o.off_to, now()) at time zone v_tz)::date as d_to, o.off_to is null as is_open
          from public.business_finance_off_periods o where o.biz_id = p_biz
    ), marked as (
        select r.*, case when r.d_from <= max(r.d_to) over (order by r.d_from, r.d_to rows between unbounded preceding and 1 preceding) + 1 then 0 else 1 end as starts
          from raw r
    ), grouped as (
        select m.*, sum(m.starts) over (order by m.d_from, m.d_to rows unbounded preceding) as grp from marked m
    ), periods as (
        select min(d_from) as d_from, max(d_to) as d_to, bool_or(is_open) as is_open from grouped group by grp
    ), counted as (
        select p.*, c.visits, c.package_visits, c.package_amount
          from periods p
          cross join lateral (
            select count(*) as visits, count(u.amount) as package_visits, coalesce(sum(u.amount), 0) as package_amount
              from public.bookings b
              left join lateral (select sum(x.visit_amount) as amount from public.client_visit_package_uses x
                                   join public.client_visit_packages k on k.id = x.client_visit_package_id and k.kind = 'prepaid'
                                  where x.booking_id = b.id and x.reverted_at is null) u on true
             where b.biz_id = p_biz and b.status = 'paid'
               and b.start_at >= greatest(p.d_from, p_from)::timestamp at time zone v_tz
               and b.start_at < (least(p.d_to, p_to) + 1)::timestamp at time zone v_tz
               and (p_branch is null or b.branch_id = p_branch) and (p_staff is null or b.staff_id = p_staff)
               and not exists (select 1 from public.staff_shift_items i where i.booking_id = b.id)) c
         where p.d_from <= p_to and p.d_to >= p_from and (p.is_open or p.d_to > p.d_from or c.visits > 0)
    )
    select jsonb_build_object(
        'off_now', not private.business_section_on(p_biz, 'finance'),
        'whole', p_from <= v_today and not exists (
            select 1 from generate_series(p_from, least(p_to, v_today), interval '1 day') d(day)
             where not exists (select 1 from counted c where d.day::date between c.d_from and c.d_to))
            -- The day of the switch may hold a shift, a payout or a sale made before it: then there are sums to show.
            and not exists (select 1 from public.staff_shifts sh where sh.biz_id = p_biz and sh.shift_date between p_from and p_to
                and (p_branch is null or sh.branch_id = p_branch) and (p_staff is null or sh.staff_id = p_staff))
            and not exists (select 1 from public.staff_payouts sp where sp.biz_id = p_biz and (p_staff is null or sp.staff_id = p_staff)
                and (sp.paid_at at time zone v_tz)::date between p_from and p_to)
            and (p_staff is not null or not exists (select 1 from public.client_visit_packages k join public.visit_package_plans l on l.id = k.plan_id
                where l.biz_id = p_biz and k.sale_price is not null and (k.purchased_at at time zone v_tz)::date between p_from and p_to)),
        'periods', coalesce((select jsonb_agg(jsonb_build_object('from', c.d_from, 'to', case when not c.is_open then c.d_to end,
            'visits', c.visits, 'package_visits', c.package_visits, 'package_amount', c.package_amount) order by c.d_from) from counted c), '[]'::jsonb))
      into v_result;
    return v_result;
end;
$$;
revoke all on function public.read_finance_off_periods(uuid, uuid, date, date, uuid, uuid) from public, anon, authenticated;
grant execute on function public.read_finance_off_periods(uuid, uuid, date, date, uuid, uuid) to service_role;
comment on function public.read_finance_off_periods(uuid, uuid, date, date, uuid, uuid) is
    'The days of a range on which «Финансы» were off and the visits without amounts; a manager, or a master for himself. Service role only (20261231250000).';

commit;
