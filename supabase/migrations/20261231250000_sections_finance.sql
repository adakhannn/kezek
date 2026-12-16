-- «Настройки → Разделы», step B3: «Финансы» can be switched off (docs/BUSINESS_SECTIONS.md, decision of 16 December 2026:
-- docs/design/CANCELLATION_AND_SECTIONS_DESIGN.md B10, option 1). Off means Kezek does not count money and says so: no shift,
-- payout, hours edit or prepaid package sale; visits are finished with «Пришёл», also by their master; every period is kept
-- and named wherever its money would be. Nothing is deleted and no existing business changes: no row is written here.
--
-- 1. public.business_finance_off_periods (biz_id, off_from, off_to): one open row (off_to null) while finance is off.
--    RLS on, no policies, no client grants; service_role reads, only set_business_section writes.
-- 2. private.enforce_finance_on(): refuses with PT409 SECTION_OFF (detail finance), for every role, a new shift, the reopening
--    of a closed one or a change of its hours and money, a payout (the retry of a saved one answers as before), and the sale of a
--    prepaid package. Closing an open shift is
--    not asked: none is open while finance is off. It shares an advisory lock with the switch (as in 20261231210000), so a
--    command racing with it is committed before (and counted) or refused.
-- 3. public.business_finance_obligations(biz): open shifts, what the business owes each master (all closed shifts with non-cash tips
--    less all payouts, dismissed masters too: the «outstanding» of read_business_payouts_summary), masters who owe the
--    business, prepaid packages with visits left, past visits nobody finished. Service role only.
-- 4. public.set_business_section (20261231210000) also accepts finance. Off is refused with PT409 SECTION_FINANCE_OPEN while a
--    shift is open, a master is owed money or a prepaid package has visits left; else it opens a period. On closes the period.
-- 5. public.mark_booking_attendance_command (20261231160000): the booking's own active master may mark «Пришёл» (never «не
--    пришёл»), only while finance is off and only on a visit of a day since the switch (business time zone). Managers: unchanged.
-- 6. private.walk_in_evaluate: «only with an open shift» is not asked while finance is off.
-- 7. public.read_finance_off_periods(biz, actor, from, to, branch, staff): the periods inside a range with the visits that have no
--    shift line, so no turnover. Managers: any scope; a master: only himself. Service role only.
-- The rating is not changed: a day without a shift keeps its full discipline part. A promotion's final_amount and a package's
-- visit_amount are still written with the visit.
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
--   mark_booking_attendance_command of 20261231160000_booking_events.sql, private.walk_in_evaluate from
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
        -- The retry of a saved payout writes nothing (on conflict do nothing): record_staff_payout answers with the saved one.
        if tg_table_name = 'staff_payouts' then
            if new.request_id is not null and exists (select 1 from public.staff_payouts p where p.request_id = new.request_id) then
                return new;
            end if;
        end if;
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
        or new.master_share is distinct from old.master_share or new.salon_share is distinct from old.salon_share
        or new.consumables_amount is distinct from old.consumables_amount or new.tips_amount is distinct from old.tips_amount
        or new.guaranteed_amount is distinct from old.guaranteed_amount or new.topup_amount is distinct from old.topup_amount))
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
    v_benefit jsonb; v_package boolean; v_has_ledger boolean; v_has_benefit boolean; v_manager boolean; v_tz text; v_since date;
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
        -- A visit of an earlier day belongs to a day with sums: only a manager finishes it.
        v_tz:=public.finance_business_timezone(p_biz_id);
        select (o.off_from at time zone v_tz)::date into v_since from public.business_finance_off_periods o
            where o.biz_id=p_biz_id and o.off_to is null;
        if v_since is null or (v_booking.start_at at time zone v_tz)::date<v_since then
            raise exception using errcode='PT409',message='ATTENDANCE_BEFORE_FINANCE_OFF';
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

-- ---------------------------------------------------------------- 7. the days without amounts
-- Days of the business calendar; periods that touch or overlap are one. visits: finished visits without a shift line, so without
-- turnover. package_*: those of them paid by a prepaid package (its advance went down, the turnover did not go up).
-- A closed period that neither covers a whole day nor has such a visit lost nothing and is left out. whole: every day of the range so far was off
-- and no money was recorded on them: no shift, payout, package sale or package refund. At most twenty years: «за всё время» of a master asks from 2020.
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
        -- A period that ends at midnight does not touch the next day.
        select t.is_open, t.l_from::date as d_from, greatest(t.l_from, t.l_to - interval '1 microsecond')::date as d_to,
               date_trunc('day', t.l_from + interval '1 day' - interval '1 microsecond') + interval '1 day' <= t.l_to as full_day
          from (select o.off_from at time zone v_tz as l_from, coalesce(o.off_to, now()) at time zone v_tz as l_to, o.off_to is null as is_open
                  from public.business_finance_off_periods o where o.biz_id = p_biz) t
    ), kept as (
        -- Before the merge: a short press next to a long period must not stretch it.
        select r.* from raw r
         where r.is_open or r.full_day or exists (
            select 1 from public.bookings b
             where b.biz_id = p_biz and b.status = 'paid' and b.start_at >= r.d_from::timestamp at time zone v_tz
               and b.start_at < (r.d_to + 1)::timestamp at time zone v_tz
               and not exists (select 1 from public.staff_shift_items i where i.booking_id = b.id))
    ), marked as (
        select r.*, case when r.d_from <= max(r.d_to) over (order by r.d_from, r.d_to rows between unbounded preceding and 1 preceding) + 1 then 0 else 1 end as starts
          from kept r
    ), grouped as (
        select m.*, sum(m.starts) over (order by m.d_from, m.d_to rows unbounded preceding) as grp from marked m
    ), periods as (
        select min(d_from) as d_from, max(d_to) as d_to, bool_or(is_open) as is_open, bool_or(full_day) as full_day from grouped group by grp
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
         where p.d_from <= p_to and p.d_to >= p_from and (p.is_open or p.full_day or c.visits > 0)
    )
    select jsonb_build_object(
        'off_now', not private.business_section_on(p_biz, 'finance'),
        'whole', p_from <= v_today and not exists (
            select 1 from generate_series(p_from, least(p_to, v_today), interval '1 day') d(day)
             where not exists (select 1 from counted c where d.day::date between c.d_from and c.d_to))
            -- The day of the switch may hold a shift, a payout or a sale made before it, and a refund is allowed while off: then there
            -- are sums to show.
            and not exists (select 1 from public.staff_shifts sh where sh.biz_id = p_biz and sh.shift_date between p_from and p_to
                and (p_branch is null or sh.branch_id = p_branch) and (p_staff is null or sh.staff_id = p_staff))
            and not exists (select 1 from public.staff_payouts sp where sp.biz_id = p_biz and (p_staff is null or sp.staff_id = p_staff)
                and (sp.paid_at at time zone v_tz)::date between p_from and p_to)
            and (p_staff is not null or not exists (select 1 from public.client_visit_packages k join public.visit_package_plans l on l.id = k.plan_id
                where l.biz_id = p_biz and k.sale_price is not null and ((k.purchased_at at time zone v_tz)::date between p_from and p_to
                    or (k.refund_amount > 0 and (k.cancelled_at at time zone v_tz)::date between p_from and p_to)))),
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
