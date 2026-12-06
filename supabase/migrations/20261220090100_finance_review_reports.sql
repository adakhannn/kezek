-- Finance review fixes, reports (architect's review of the finance overhaul, 7 Dec 2026;
-- docs/FINANCE_RULES.md «Способ оплаты и касса», «Выплаты мастерам», «Пакеты визитов»).
--
-- read_daily_cash_report (replaces 20261219090000):
--   * a tip has the method of its line; a package line's tip counts as cash. Cash tips are handed to the
--     master on the spot: not in the register, not in expectedCash. Card and transfer tips arrive in the
--     salon's account: they count in card / transfer and so in nonCash. tips stays the sum of all tips;
--     tipsCash and tipsNonCash split it (P1-4);
--   * consumables of a package line are paid in cash (the package pays the service only): they count in
--     cash, packageAmount is the service part of package lines only (P2-1);
--   * cashPayouts are the payouts and advances paid in cash that day; corrections paid in cash are a
--     separate line, cashCorrections, and leave expectedCash alone (P2-2). Payouts are placed by the
--     branch they were recorded with (20261220090000 backfilled and fixed it), no longer by the master's
--     current home branch;
--   * shifts with neither a shift branch nor a staff branch, payouts and package sales without a branch,
--     go into a last entry with branchId null («Без филиала», noBranch true) when there is anything to
--     show and no branch filter is set (P2-13). unassignedPackageSales stays for older clients.
--   expectedCash = cash + packageSalesCash - cashPayouts.
-- read_staff_payouts / read_business_payouts_summary (replace 20261218090000): accrued = master share +
--   card/transfer tips of the closed shifts (tips); cash tips (tipsCash) are reported, not accrued (P1-4).
--   The summary's branch filter places a shift by coalesce(shift branch, staff branch), as the cash report.
-- read_visit_package_finance (replaces 20261219090000): the advance is as of the end of the period
--   (p_date_to, at most today): sales up to that day minus visits debited up to it and not reverted by
--   it; asOf is returned; the period is at most 365 days apart like the other reports (P2-8).
-- export_shift_lines (replaces 20261216090100): at most 5 000 lines (a larger JSON answer does not fit
--   the website function's 4.5 MB response); the branch filter and branch name use
--   coalesce(shift branch, staff branch), as the cash report (P2-7).
--
-- Rollback: re-run read_daily_cash_report and read_visit_package_finance from
-- 20261219090000_visit_package_prepayment.sql, read_staff_payouts and read_business_payouts_summary from
-- 20261218090000_staff_payouts.sql, export_shift_lines from 20261216090100_finance_cash_report_and_export.sql.
-- No data is changed.
begin;

-- ---------------------------------------------------------------- cash report
create or replace function public.read_daily_cash_report(p_biz_id uuid,p_actor_id uuid,p_date date,p_branch_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_result jsonb; v_tz text; v_unassigned jsonb;
begin
    if coalesce(nullif(current_setting('role',true),'none'),session_user) not in ('service_role','postgres','supabase_admin') then
        raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
    end if;
    if p_biz_id is null or p_date is null then raise exception using errcode='22023',message='REPORT_SCOPE_OR_RANGE_INVALID'; end if;
    if not public.finance_can_manage_business(p_actor_id,p_biz_id) then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    if p_branch_id is not null and not exists(select 1 from public.branches where id=p_branch_id and biz_id=p_biz_id) then
        raise exception using errcode='42501',message='REPORT_SCOPE_INVALID';
    end if;
    v_tz:=public.finance_business_timezone(p_biz_id);
    with shifts as materialized (
        select sh.id,sh.status,coalesce(sh.branch_id,st.branch_id) as branch_id
        from public.staff_shifts sh join public.staff st on st.id=sh.staff_id and st.biz_id=sh.biz_id
        where sh.biz_id=p_biz_id and sh.shift_date=p_date
    ), lines as materialized (
        -- Where each part of a line's money went (FINANCE_RULES «Способ оплаты и касса»).
        select s.branch_id,
            case when i.payment_method='cash' then coalesce(i.service_amount,0) else 0 end
                + case when i.payment_method in ('cash','package') then coalesce(i.consumables_amount,0) else 0 end as cash,
            case when i.payment_method='card' then coalesce(i.service_amount,0)+coalesce(i.consumables_amount,0)+coalesce(i.tip_amount,0) else 0 end as card,
            case when i.payment_method='transfer' then coalesce(i.service_amount,0)+coalesce(i.consumables_amount,0)+coalesce(i.tip_amount,0) else 0 end as transfer,
            case when i.payment_method='package' then coalesce(i.service_amount,0) else 0 end as package_amount,
            (i.payment_method='package') as package_visit,
            coalesce(i.tip_amount,0) as tip,
            case when i.payment_method in ('cash','package') then coalesce(i.tip_amount,0) else 0 end as tip_cash,
            case when i.payment_method in ('card','transfer') then coalesce(i.tip_amount,0) else 0 end as tip_non_cash
        from shifts s join public.staff_shift_items i on i.shift_id=s.id
    ), payouts as materialized (
        select p.branch_id,p.kind,p.amount
        from public.staff_payouts p
        where p.biz_id=p_biz_id and p.method='cash' and (p.paid_at at time zone v_tz)::date=p_date
    ), package_sales as materialized (
        select cvp.branch_id,cvp.sale_price,cvp.payment_method
        from public.client_visit_packages cvp join public.visit_package_plans pl on pl.id=cvp.plan_id
        where pl.biz_id=p_biz_id and cvp.sale_price is not null and (cvp.purchased_at at time zone v_tz)::date=p_date
    ), buckets as (
        select b.id,b.name from public.branches b
        where b.biz_id=p_biz_id and (p_branch_id is null or b.id=p_branch_id)
        union all
        -- «Без филиала»: money that has no branch, listed only when there is some and no filter is set.
        select null::uuid,null::text
        where p_branch_id is null and (exists(select 1 from shifts where branch_id is null)
            or exists(select 1 from payouts where branch_id is null) or exists(select 1 from package_sales where branch_id is null))
    ), per_branch as (
        select k.id,k.name,
            coalesce((select sum(cash) from lines l where l.branch_id is not distinct from k.id),0) as cash,
            coalesce((select sum(card) from lines l where l.branch_id is not distinct from k.id),0) as card,
            coalesce((select sum(transfer) from lines l where l.branch_id is not distinct from k.id),0) as transfer,
            coalesce((select sum(package_amount) from lines l where l.branch_id is not distinct from k.id),0) as package_amount,
            (select count(*) from lines l where l.branch_id is not distinct from k.id and l.package_visit) as package_visits,
            coalesce((select sum(tip) from lines l where l.branch_id is not distinct from k.id),0) as tips,
            coalesce((select sum(tip_cash) from lines l where l.branch_id is not distinct from k.id),0) as tips_cash,
            coalesce((select sum(tip_non_cash) from lines l where l.branch_id is not distinct from k.id),0) as tips_non_cash,
            coalesce((select sum(amount) from payouts p where p.branch_id is not distinct from k.id and p.kind in ('payout','advance')),0) as cash_payouts,
            coalesce((select sum(amount) from payouts p where p.branch_id is not distinct from k.id and p.kind='correction'),0) as cash_corrections,
            coalesce((select sum(sale_price) from package_sales s where s.branch_id is not distinct from k.id),0) as package_sales,
            coalesce((select sum(sale_price) from package_sales s where s.branch_id is not distinct from k.id and s.payment_method='cash'),0) as package_sales_cash,
            (select count(*) from lines l where l.branch_id is not distinct from k.id) as lines_count,
            (select count(*) from shifts s where s.branch_id is not distinct from k.id) as shifts_count,
            (select count(*) from shifts s where s.branch_id is not distinct from k.id and s.status='open') as open_shifts
        from buckets k
    )
    select jsonb_build_object('date',p_date,
        'branches',coalesce(jsonb_agg(jsonb_build_object('branchId',id,'branchName',name,'noBranch',id is null,
            'cash',cash,'card',card,'transfer',transfer,'nonCash',card+transfer,
            'packageAmount',package_amount,'packageVisits',package_visits,
            'tips',tips,'tipsCash',tips_cash,'tipsNonCash',tips_non_cash,
            'cashPayouts',cash_payouts,'cashCorrections',cash_corrections,
            'packageSales',package_sales,'packageSalesCash',package_sales_cash,
            'expectedCash',cash+package_sales_cash-cash_payouts,
            'linesCount',lines_count,'shiftsCount',shifts_count,'openShifts',open_shifts) order by id is null,name,id),'[]'::jsonb))
        into v_result from per_branch;
    -- Package sales recorded without a branch (also inside the «Без филиала» entry); kept for older clients.
    if p_branch_id is null then
        select jsonb_build_object('total',coalesce(sum(cvp.sale_price),0),
                'cash',coalesce(sum(cvp.sale_price) filter (where cvp.payment_method='cash'),0),'count',count(*))
          into v_unassigned
          from public.client_visit_packages cvp join public.visit_package_plans pl on pl.id=cvp.plan_id
         where pl.biz_id=p_biz_id and cvp.sale_price is not null and cvp.branch_id is null
           and (cvp.purchased_at at time zone v_tz)::date=p_date;
    end if;
    return v_result||jsonb_build_object('unassignedPackageSales',coalesce(v_unassigned,jsonb_build_object('total',0,'cash',0,'count',0)));
end;
$$;

-- ---------------------------------------------------------------- payouts: cash tips are not accrued
create or replace function public.read_staff_payouts(p_biz_id uuid, p_actor_id uuid, p_staff_id uuid, p_date_from date, p_date_to date)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v_tz text; v_result jsonb;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'FINANCE_FORBIDDEN';
    end if;
    if p_biz_id is null or p_staff_id is null or p_date_from is null or p_date_to is null or p_date_to - p_date_from not between 0 and 365 then
        raise exception using errcode = '22023', message = 'REPORT_SCOPE_OR_RANGE_INVALID';
    end if;
    if not exists (select 1 from public.staff where id = p_staff_id and biz_id = p_biz_id) then
        raise exception using errcode = '42501', message = 'FINANCE_FORBIDDEN';
    end if;
    -- A manager of the business, or the master reading their own payouts.
    if not public.finance_can_manage_business(p_actor_id, p_biz_id)
        and not exists (select 1 from public.staff where id = p_staff_id and biz_id = p_biz_id and user_id = p_actor_id and p_actor_id is not null) then
        raise exception using errcode = '42501', message = 'FINANCE_FORBIDDEN';
    end if;
    v_tz := public.finance_business_timezone(p_biz_id);
    with shift_rows as (
        -- Card and transfer tips arrive in the salon's account and are owed to the master; cash tips
        -- (a package line's tip included) were handed over on the spot (20261220090100).
        select sh.status, sh.shift_date, coalesce(sh.master_share, 0) as master_share,
            coalesce(t.tips_non_cash, 0) as tips_non_cash, coalesce(t.tips_cash, 0) as tips_cash
        from public.staff_shifts sh
        left join lateral (
            select sum(i.tip_amount) filter (where i.payment_method in ('card', 'transfer')) as tips_non_cash,
                sum(i.tip_amount) filter (where i.payment_method in ('cash', 'package')) as tips_cash
            from public.staff_shift_items i where i.shift_id = sh.id) t on true
        where sh.biz_id = p_biz_id and sh.staff_id = p_staff_id
    ), shifts as (
        select coalesce(sum(master_share) filter (where status = 'closed' and shift_date between p_date_from and p_date_to), 0) as master_share,
            coalesce(sum(tips_non_cash) filter (where status = 'closed' and shift_date between p_date_from and p_date_to), 0) as tips,
            coalesce(sum(tips_cash) filter (where status = 'closed' and shift_date between p_date_from and p_date_to), 0) as tips_cash,
            count(*) filter (where status = 'closed' and shift_date between p_date_from and p_date_to) as closed_shifts,
            count(*) filter (where status = 'open' and shift_date between p_date_from and p_date_to) as open_shifts,
            coalesce(sum(master_share + tips_non_cash) filter (where status = 'closed' and shift_date <= p_date_to), 0) as accrued_to_date
        from shift_rows
    ), paid as (
        select coalesce(sum(amount) filter (where (paid_at at time zone v_tz)::date between p_date_from and p_date_to), 0) as paid,
            coalesce(sum(amount) filter (where kind = 'payout' and (paid_at at time zone v_tz)::date between p_date_from and p_date_to), 0) as payout,
            coalesce(sum(amount) filter (where kind = 'advance' and (paid_at at time zone v_tz)::date between p_date_from and p_date_to), 0) as advance,
            coalesce(sum(amount) filter (where kind = 'correction' and (paid_at at time zone v_tz)::date between p_date_from and p_date_to), 0) as correction,
            coalesce(sum(amount) filter (where (paid_at at time zone v_tz)::date <= p_date_to), 0) as paid_to_date
        from public.staff_payouts where biz_id = p_biz_id and staff_id = p_staff_id
    )
    select jsonb_build_object('staffId', p_staff_id, 'dateFrom', p_date_from, 'dateTo', p_date_to,
        'totals', jsonb_build_object('masterShare', s.master_share, 'tips', s.tips, 'tipsCash', s.tips_cash, 'accrued', s.master_share + s.tips,
            'paid', p.paid, 'toPay', s.master_share + s.tips - p.paid, 'outstanding', s.accrued_to_date - p.paid_to_date,
            'closedShifts', s.closed_shifts, 'openShifts', s.open_shifts,
            'byKind', jsonb_build_object('payout', p.payout, 'advance', p.advance, 'correction', p.correction)),
        'payouts', coalesce((select jsonb_agg(private.staff_payout_json(x) order by x.paid_at desc, x.created_at desc, x.id)
            from (select * from public.staff_payouts where biz_id = p_biz_id and staff_id = p_staff_id
                and (paid_at at time zone v_tz)::date between p_date_from and p_date_to
                order by paid_at desc, created_at desc, id limit 500) x), '[]'::jsonb))
    into v_result from shifts s, paid p;
    return v_result;
end;
$$;

create or replace function public.read_business_payouts_summary(p_biz_id uuid, p_actor_id uuid, p_date_from date, p_date_to date, p_branch_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v_tz text; v_result jsonb;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'FINANCE_FORBIDDEN';
    end if;
    if p_biz_id is null or p_date_from is null or p_date_to is null or p_date_to - p_date_from not between 0 and 365 then
        raise exception using errcode = '22023', message = 'REPORT_SCOPE_OR_RANGE_INVALID';
    end if;
    if not public.finance_can_manage_business(p_actor_id, p_biz_id) then
        raise exception using errcode = '42501', message = 'FINANCE_FORBIDDEN';
    end if;
    if p_branch_id is not null and not exists (select 1 from public.branches where id = p_branch_id and biz_id = p_biz_id) then
        raise exception using errcode = '42501', message = 'REPORT_SCOPE_INVALID';
    end if;
    v_tz := public.finance_business_timezone(p_biz_id);
    with shift_rows as (
        select sh.staff_id, sh.status, sh.shift_date, coalesce(sh.branch_id, st.branch_id) as branch_id,
            coalesce(sh.master_share, 0) as master_share,
            coalesce(t.tips_non_cash, 0) as tips_non_cash, coalesce(t.tips_cash, 0) as tips_cash
        from public.staff_shifts sh
        join public.staff st on st.id = sh.staff_id and st.biz_id = sh.biz_id
        left join lateral (
            select sum(i.tip_amount) filter (where i.payment_method in ('card', 'transfer')) as tips_non_cash,
                sum(i.tip_amount) filter (where i.payment_method in ('cash', 'package')) as tips_cash
            from public.staff_shift_items i where i.shift_id = sh.id) t on true
        where sh.biz_id = p_biz_id
    ), shift_totals as (
        select staff_id,
            coalesce(sum(master_share) filter (where status = 'closed' and shift_date between p_date_from and p_date_to
                and (p_branch_id is null or branch_id = p_branch_id)), 0) as master_share,
            coalesce(sum(tips_non_cash) filter (where status = 'closed' and shift_date between p_date_from and p_date_to
                and (p_branch_id is null or branch_id = p_branch_id)), 0) as tips,
            coalesce(sum(tips_cash) filter (where status = 'closed' and shift_date between p_date_from and p_date_to
                and (p_branch_id is null or branch_id = p_branch_id)), 0) as tips_cash,
            count(*) filter (where status = 'open' and shift_date between p_date_from and p_date_to
                and (p_branch_id is null or branch_id = p_branch_id)) as open_shifts,
            coalesce(sum(master_share + tips_non_cash) filter (where status = 'closed' and shift_date <= p_date_to), 0) as accrued_to_date
        from shift_rows group by staff_id
    ), payout_totals as (
        select staff_id,
            coalesce(sum(amount) filter (where (paid_at at time zone v_tz)::date between p_date_from and p_date_to
                and (p_branch_id is null or branch_id = p_branch_id)), 0) as paid,
            coalesce(sum(amount) filter (where (paid_at at time zone v_tz)::date <= p_date_to), 0) as paid_to_date
        from public.staff_payouts where biz_id = p_biz_id group by staff_id
    ), rows as (
        select st.id, st.full_name, st.is_active,
            coalesce(s.master_share, 0) as master_share, coalesce(s.tips, 0) as tips, coalesce(s.tips_cash, 0) as tips_cash,
            coalesce(s.open_shifts, 0) as open_shifts,
            coalesce(p.paid, 0) as paid, coalesce(s.accrued_to_date, 0) - coalesce(p.paid_to_date, 0) as outstanding
        from public.staff st
        left join shift_totals s on s.staff_id = st.id
        left join payout_totals p on p.staff_id = st.id
        where st.biz_id = p_biz_id
    )
    select jsonb_build_object('dateFrom', p_date_from, 'dateTo', p_date_to, 'branchId', p_branch_id,
        'staff', coalesce(jsonb_agg(jsonb_build_object('staffId', id, 'staffName', full_name, 'isActive', is_active,
            'masterShare', master_share, 'tips', tips, 'tipsCash', tips_cash, 'accrued', master_share + tips, 'paid', paid,
            'toPay', master_share + tips - paid, 'outstanding', outstanding, 'openShifts', open_shifts)
            order by full_name, id) filter (where is_active or master_share <> 0 or tips <> 0 or tips_cash <> 0 or paid <> 0 or outstanding <> 0), '[]'::jsonb))
    into v_result from rows;
    return v_result;
end;
$$;

-- ---------------------------------------------------------------- package report: the advance as of the period end
create or replace function public.read_visit_package_finance(p_biz_id uuid,p_actor_id uuid,p_date_from date,p_date_to date,p_branch_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_result jsonb; v_tz text; v_as_of date;
begin
    if coalesce(nullif(current_setting('role',true),'none'),session_user) not in ('service_role','postgres','supabase_admin') then
        raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
    end if;
    if p_biz_id is null or p_date_from is null or p_date_to is null or p_date_to-p_date_from not between 0 and 365 then
        raise exception using errcode='22023',message='REPORT_SCOPE_OR_RANGE_INVALID';
    end if;
    if not public.finance_can_manage_business(p_actor_id,p_biz_id) then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    if p_branch_id is not null and not exists(select 1 from public.branches where id=p_branch_id and biz_id=p_biz_id) then
        raise exception using errcode='42501',message='REPORT_SCOPE_INVALID';
    end if;
    v_tz:=public.finance_business_timezone(p_biz_id);
    -- 20261220090100: the advance is the state at the end of the period (not later than today).
    v_as_of:=least(p_date_to,(statement_timestamp() at time zone v_tz)::date);
    with pk as materialized (
        select cvp.id,cvp.client_id,cvp.client_name,cvp.sale_price,cvp.payment_method,cvp.branch_id,cvp.visits_total,
            cvp.remaining_visits,cvp.valid_until,cvp.purchased_at,cvp.sold_by,p.name_ru as plan_name
        from public.client_visit_packages cvp join public.visit_package_plans p on p.id=cvp.plan_id
        where p.biz_id=p_biz_id and (p_branch_id is null or cvp.branch_id=p_branch_id)
    ), sales as (
        select pk.* from pk where pk.sale_price is not null and (pk.purchased_at at time zone v_tz)::date between p_date_from and p_date_to
    ), balance as (
        -- Visits debited by the as-of day and not reverted by then.
        select pk.id,pk.valid_until,pk.visits_total,
            greatest(0,pk.sale_price-coalesce(sum(u.visit_amount),0)) as left_amount,
            count(u.id) as used_visits
        from pk left join public.client_visit_package_uses u on u.client_visit_package_id=pk.id
            and (u.used_at at time zone v_tz)::date<=v_as_of
            and (u.reverted_at is null or (u.reverted_at at time zone v_tz)::date>v_as_of)
        where pk.sale_price is not null and (pk.purchased_at at time zone v_tz)::date<=v_as_of
        group by pk.id,pk.valid_until,pk.visits_total,pk.sale_price
    ), open_balance as (
        select * from balance where used_visits<coalesce(visits_total,used_visits+1)
    ), period_uses as (
        select u.id,u.client_visit_package_id as package_id,u.booking_id,u.used_at,u.visit_amount,u.reverted_at,u.revert_reason,
            u.reverted_by,pk.client_id,pk.client_name,pk.plan_name,pk.sale_price is not null as prepaid
        from public.client_visit_package_uses u join pk on pk.id=u.client_visit_package_id
        where (u.used_at at time zone v_tz)::date between p_date_from and p_date_to
        order by u.used_at desc,u.id limit 500
    )
    select jsonb_build_object('dateFrom',p_date_from,'dateTo',p_date_to,'branchId',p_branch_id,'asOf',v_as_of,
        'sales',jsonb_build_object(
            'count',(select count(*) from sales),
            'total',coalesce((select sum(sale_price) from sales),0),
            'cash',coalesce((select sum(sale_price) from sales where payment_method='cash'),0),
            'card',coalesce((select sum(sale_price) from sales where payment_method='card'),0),
            'transfer',coalesce((select sum(sale_price) from sales where payment_method='transfer'),0)),
        'advanceRemaining',coalesce((select sum(left_amount) from open_balance where valid_until>=v_as_of),0),
        'advancePackages',(select count(*) from open_balance where valid_until>=v_as_of),
        'expiredUnused',coalesce((select sum(left_amount) from open_balance where valid_until<v_as_of),0),
        'salesList',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'soldAt',s.purchased_at,
                'clientName',coalesce(nullif(btrim(pr.full_name),''),s.client_name),'planName',s.plan_name,
                'salePrice',s.sale_price,'paymentMethod',s.payment_method,'branchId',s.branch_id,
                'visitsTotal',s.visits_total,'remainingVisits',s.remaining_visits,'validUntil',s.valid_until,
                'soldByName',sb.full_name) order by s.purchased_at desc,s.id)
            from (select * from sales order by purchased_at desc,id limit 500) s
            left join public.profiles pr on pr.id=s.client_id
            left join public.profiles sb on sb.id=s.sold_by),'[]'::jsonb),
        'uses',coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'packageId',u.package_id,'bookingId',u.booking_id,
                'usedAt',u.used_at,'clientName',coalesce(nullif(btrim(pr.full_name),''),u.client_name),'planName',u.plan_name,
                'visitAmount',u.visit_amount,'prepaid',u.prepaid,'revertedAt',u.reverted_at,'revertReason',u.revert_reason,
                'revertedByName',rb.full_name) order by u.used_at desc,u.id)
            from period_uses u
            left join public.profiles pr on pr.id=u.client_id
            left join public.profiles rb on rb.id=u.reverted_by),'[]'::jsonb))
    into v_result;
    return v_result;
end;
$$;

-- ---------------------------------------------------------------- line export
create or replace function public.export_shift_lines(p_biz_id uuid,p_actor_id uuid,p_date_from date,p_date_to date,p_branch_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_count integer; v_result jsonb;
begin
    if coalesce(nullif(current_setting('role',true),'none'),session_user) not in ('service_role','postgres','supabase_admin') then
        raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
    end if;
    if p_biz_id is null or p_date_from is null or p_date_to is null or p_date_to-p_date_from not between 0 and 365 then
        raise exception using errcode='22023',message='REPORT_SCOPE_OR_RANGE_INVALID';
    end if;
    if not private.finance_is_business_owner(p_actor_id,p_biz_id) then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    if p_branch_id is not null and not exists(select 1 from public.branches where id=p_branch_id and biz_id=p_biz_id) then
        raise exception using errcode='42501',message='REPORT_SCOPE_INVALID';
    end if;
    -- 20261220090100: 5 000 lines keep the website's JSON answer under the 4.5 MB response limit; the
    -- branch of a line is coalesce(shift branch, staff branch), as in the cash report.
    select count(*) into v_count from public.staff_shift_items i join public.staff_shifts sh on sh.id=i.shift_id
        join public.staff st on st.id=sh.staff_id and st.biz_id=sh.biz_id
        where sh.biz_id=p_biz_id and sh.shift_date between p_date_from and p_date_to
          and (p_branch_id is null or coalesce(sh.branch_id,st.branch_id)=p_branch_id);
    if v_count>5000 then raise exception using errcode='22023',message='REPORT_TOO_LARGE'; end if;
    select coalesce(jsonb_agg(jsonb_build_object(
        'shiftDate',sh.shift_date,'branchName',br.name,'staffName',st.full_name,'shiftStatus',sh.status,'autoClosed',sh.auto_closed,
        'clientName',i.client_name,'serviceName',i.service_name,'serviceAmount',i.service_amount,'discountAmount',i.discount_amount,
        'consumablesAmount',i.consumables_amount,'tipAmount',i.tip_amount,'paymentMethod',i.payment_method,
        'percentMaster',sh.percent_master,'bookingId',i.booking_id,'createdAt',i.created_at)
        order by sh.shift_date,br.name nulls last,st.full_name,i.created_at,i.id),'[]'::jsonb) into v_result
    from public.staff_shift_items i
    join public.staff_shifts sh on sh.id=i.shift_id
    join public.staff st on st.id=sh.staff_id and st.biz_id=sh.biz_id
    left join public.branches br on br.id=coalesce(sh.branch_id,st.branch_id) and br.biz_id=sh.biz_id
    where sh.biz_id=p_biz_id and sh.shift_date between p_date_from and p_date_to
      and (p_branch_id is null or coalesce(sh.branch_id,st.branch_id)=p_branch_id);
    return v_result;
end;
$$;

-- Privileges are unchanged by CREATE OR REPLACE; restated for a reader of this file.
revoke all on function public.read_daily_cash_report(uuid,uuid,date,uuid) from public,anon,authenticated;
grant execute on function public.read_daily_cash_report(uuid,uuid,date,uuid) to service_role;
revoke all on function public.read_staff_payouts(uuid,uuid,uuid,date,date) from public,anon,authenticated;
grant execute on function public.read_staff_payouts(uuid,uuid,uuid,date,date) to service_role;
revoke all on function public.read_business_payouts_summary(uuid,uuid,date,date,uuid) from public,anon,authenticated;
grant execute on function public.read_business_payouts_summary(uuid,uuid,date,date,uuid) to service_role;
revoke all on function public.read_visit_package_finance(uuid,uuid,date,date,uuid) from public,anon,authenticated;
grant execute on function public.read_visit_package_finance(uuid,uuid,date,date,uuid) to service_role;
revoke all on function public.export_shift_lines(uuid,uuid,date,date,uuid) from public,anon,authenticated;
grant execute on function public.export_shift_lines(uuid,uuid,date,date,uuid) to service_role;

commit;
