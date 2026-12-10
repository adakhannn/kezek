-- Visit packages fix pack, database part 2: cancel / refund a sold package (D2) and the reports
-- (owner «Да, исправляй», 11 Dec 2026; docs/FINANCE_RULES.md «Пакеты визитов»).
--
-- public.cancel_visit_package_sale(biz, actor, package, reason, request_id, expected_refund): service-only;
--   an owner, admin or manager of the business; reason 3..500 characters. The refund is computed here, never
--   typed: prepaid -> sale_price - the value of its non-reverted visits (the "last visit takes the remainder"
--   rule, so the visits and the refund add up to the sale price); a paid discount card ->
--   round(sale_price * remaining / visits_total, 2); a free card -> 0. The package becomes cancelled
--   (remaining 0, who, when, why, refund) and stops matching visits; visits already debited stay as they are.
--   Idempotent: the same request id, or a package already cancelled, returns the stored result
--   (alreadyCancelled true); a request id used for another package -> PT409 PACKAGE_CANCEL_REQUEST_REUSED;
--   expected_refund different from the refund now -> PT409 PACKAGE_REFUND_CHANGED (detail: the refund).
--   Lock: the package row only (the debit locks booking, then package; the revert refuses a cancelled package).
-- read_daily_cash_report (replaces 20261220090100): a line's prepaid part (staff_shift_items.package_amount, or a
--   whole "package" line) is packageAmount, not cash/card/transfer; refunds of the day per branch in
--   packageRefunds / packageRefundsCash, and expectedCash = cash + packageSalesCash - packageRefundsCash -
--   cashPayouts. packageSales stays the gross sales of the day.
-- read_visit_package_finance (replaces 20261219090000/20261220090100): refunds of the period (by cancel date)
--   and refundsList; a sale cancelled by the as-of day owes no advance; the plan name is the sold one;
--   salesList entries carry cancelledAt and refundAmount.
-- export_shift_lines (replaces 20261220090100): each line carries packageAmount.
--
-- Rollback: drop function public.cancel_visit_package_sale(uuid,uuid,uuid,text,uuid,numeric); re-run
-- read_daily_cash_report and export_shift_lines from 20261220090100_finance_review_reports.sql and
-- read_visit_package_finance from 20261220090100_finance_review_reports.sql. Cancelled packages keep
-- remaining_visits = 0 (they stay unusable); their refunds disappear from the reports until re-applied.
begin;
set local lock_timeout = '5s';

create or replace function public.cancel_visit_package_sale(p_biz_id uuid, p_actor_id uuid, p_package_id uuid, p_reason text,
    p_request_id uuid, p_expected_refund numeric default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
set lock_timeout = '5s' as $$
declare v_pkg public.client_visit_packages; v_reason text; v_used numeric; v_refund numeric;
begin
    if coalesce(nullif(current_setting('role',true),'none'),session_user) not in ('service_role','postgres','supabase_admin') then
        raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
    end if;
    if p_biz_id is null or p_package_id is null then raise exception using errcode='P0002',message='PACKAGE_NOT_FOUND'; end if;
    if not public.finance_can_manage_business(p_actor_id,p_biz_id) then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    v_reason:=btrim(coalesce(p_reason,''));
    if length(v_reason)<3 or length(v_reason)>500 or p_request_id is null then
        raise exception using errcode='22023',message='PACKAGE_CANCEL_REASON_REQUIRED';
    end if;
    select cvp.* into v_pkg from public.client_visit_packages cvp
      join public.visit_package_plans p on p.id=cvp.plan_id
     where cvp.id=p_package_id and p.biz_id=p_biz_id
     for update of cvp;
    if not found then raise exception using errcode='P0002',message='PACKAGE_NOT_FOUND'; end if;
    if v_pkg.cancelled_at is null and exists(select 1 from public.client_visit_packages where cancel_request_id=p_request_id) then
        raise exception using errcode='PT409',message='PACKAGE_CANCEL_REQUEST_REUSED';
    end if;
    if v_pkg.cancelled_at is not null then
        return jsonb_build_object('packageId',v_pkg.id,'refundAmount',v_pkg.refund_amount,
            'refundMethod',case when v_pkg.refund_amount>0 then v_pkg.payment_method end,
            'cancelledAt',v_pkg.cancelled_at,'branchId',v_pkg.branch_id,'alreadyCancelled',true);
    end if;
    if v_pkg.sale_price is null then
        v_refund:=0;
    elsif v_pkg.kind='prepaid' then
        select coalesce(sum(u.visit_amount),0) into v_used from public.client_visit_package_uses u
         where u.client_visit_package_id=v_pkg.id and u.reverted_at is null;
        v_refund:=greatest(0,v_pkg.sale_price-v_used);
    else
        v_refund:=greatest(0,least(v_pkg.sale_price,round(v_pkg.sale_price*v_pkg.remaining_visits/greatest(coalesce(v_pkg.visits_total,1),1),2)));
    end if;
    if p_expected_refund is not null and p_expected_refund is distinct from v_refund then
        raise exception using errcode='PT409',message='PACKAGE_REFUND_CHANGED',detail=v_refund::text;
    end if;
    update public.client_visit_packages
       set cancelled_at=now(),cancelled_by=p_actor_id,cancel_reason=v_reason,refund_amount=v_refund,
           cancel_request_id=p_request_id,remaining_visits=0
     where id=v_pkg.id
     returning * into v_pkg;
    return jsonb_build_object('packageId',v_pkg.id,'refundAmount',v_refund,
        'refundMethod',case when v_refund>0 then v_pkg.payment_method end,
        'cancelledAt',v_pkg.cancelled_at,'branchId',v_pkg.branch_id,'alreadyCancelled',false);
end;
$$;
revoke all on function public.cancel_visit_package_sale(uuid,uuid,uuid,text,uuid,numeric) from public, anon, authenticated;
grant execute on function public.cancel_visit_package_sale(uuid,uuid,uuid,text,uuid,numeric) to service_role;

CREATE OR REPLACE FUNCTION public.read_daily_cash_report(p_biz_id uuid, p_actor_id uuid, p_date date, p_branch_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
    ), raw_lines as materialized (
        -- 20261227090000: the prepaid part of a line (package_amount) is not money of the day; a "package" line
        -- is wholly prepaid, a line with other services keeps the client's method for the rest.
        select s.branch_id,i.payment_method,coalesce(i.service_amount,0) as service,coalesce(i.consumables_amount,0) as consumables,
            coalesce(i.tip_amount,0) as tip,
            case when i.payment_method='package' then coalesce(i.service_amount,0)
                else least(coalesce(i.package_amount,0),coalesce(i.service_amount,0)) end as prepaid
        from shifts s join public.staff_shift_items i on i.shift_id=s.id
    ), lines as materialized (
        -- Where each part of a line's money went (FINANCE_RULES «Способ оплаты и касса»).
        select branch_id,
            case when payment_method='cash' then service-prepaid else 0 end
                + case when payment_method in ('cash','package') then consumables else 0 end as cash,
            case when payment_method='card' then service-prepaid+consumables+tip else 0 end as card,
            case when payment_method='transfer' then service-prepaid+consumables+tip else 0 end as transfer,
            prepaid as package_amount,
            (payment_method='package' or prepaid>0) as package_visit,
            tip,
            case when payment_method in ('cash','package') then tip else 0 end as tip_cash,
            case when payment_method in ('card','transfer') then tip else 0 end as tip_non_cash
        from raw_lines
    ), payouts as materialized (
        select p.branch_id,p.kind,p.amount
        from public.staff_payouts p
        where p.biz_id=p_biz_id and p.method='cash' and (p.paid_at at time zone v_tz)::date=p_date
    ), package_sales as materialized (
        select cvp.branch_id,cvp.sale_price,cvp.payment_method
        from public.client_visit_packages cvp join public.visit_package_plans pl on pl.id=cvp.plan_id
        where pl.biz_id=p_biz_id and cvp.sale_price is not null and (cvp.purchased_at at time zone v_tz)::date=p_date
    ), package_refunds as materialized (
        -- D2: a cancelled sale's refund, on the cancel's business day, in the sale's branch and method.
        select cvp.branch_id,cvp.refund_amount,cvp.payment_method
        from public.client_visit_packages cvp join public.visit_package_plans pl on pl.id=cvp.plan_id
        where pl.biz_id=p_biz_id and cvp.cancelled_at is not null and coalesce(cvp.refund_amount,0)>0
          and (cvp.cancelled_at at time zone v_tz)::date=p_date
    ), buckets as (
        select b.id,b.name from public.branches b
        where b.biz_id=p_biz_id and (p_branch_id is null or b.id=p_branch_id)
        union all
        -- «Без филиала»: money that has no branch, listed only when there is some and no filter is set.
        select null::uuid,null::text
        where p_branch_id is null and (exists(select 1 from shifts where branch_id is null)
            or exists(select 1 from payouts where branch_id is null) or exists(select 1 from package_sales where branch_id is null)
            or exists(select 1 from package_refunds where branch_id is null))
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
            coalesce((select sum(refund_amount) from package_refunds r where r.branch_id is not distinct from k.id),0) as package_refunds,
            coalesce((select sum(refund_amount) from package_refunds r where r.branch_id is not distinct from k.id and r.payment_method='cash'),0) as package_refunds_cash,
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
            'packageRefunds',package_refunds,'packageRefundsCash',package_refunds_cash,
            'expectedCash',cash+package_sales_cash-package_refunds_cash-cash_payouts,
            'linesCount',lines_count,'shiftsCount',shifts_count,'openShifts',open_shifts) order by id is null,name,id),'[]'::jsonb))
        into v_result from per_branch;
    -- Package sales recorded without a branch (also inside the «Без филиала» entry); kept for older clients.
    if p_branch_id is null then
        -- Gross sales; refunds of the day are in the «Без филиала» entry (packageRefunds).
        select jsonb_build_object('total',coalesce(sum(cvp.sale_price),0),
                'cash',coalesce(sum(cvp.sale_price) filter (where cvp.payment_method='cash'),0),'count',count(*))
          into v_unassigned
          from public.client_visit_packages cvp join public.visit_package_plans pl on pl.id=cvp.plan_id
         where pl.biz_id=p_biz_id and cvp.sale_price is not null and cvp.branch_id is null
           and (cvp.purchased_at at time zone v_tz)::date=p_date;
    end if;
    return v_result||jsonb_build_object('unassignedPackageSales',coalesce(v_unassigned,jsonb_build_object('total',0,'cash',0,'count',0)));
end;
$function$;

CREATE OR REPLACE FUNCTION public.read_visit_package_finance(p_biz_id uuid, p_actor_id uuid, p_date_from date, p_date_to date, p_branch_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
            cvp.remaining_visits,cvp.valid_until,cvp.purchased_at,cvp.sold_by,coalesce(cvp.plan_name_ru,p.name_ru) as plan_name,
            cvp.cancelled_at,cvp.cancelled_by,cvp.cancel_reason,cvp.refund_amount
        from public.client_visit_packages cvp join public.visit_package_plans p on p.id=cvp.plan_id
        where p.biz_id=p_biz_id and (p_branch_id is null or cvp.branch_id=p_branch_id)
    ), sales as (
        select pk.* from pk where pk.sale_price is not null and (pk.purchased_at at time zone v_tz)::date between p_date_from and p_date_to
    ), refunds as (
        -- D2: cancelled sales, on the cancel's business day.
        select pk.* from pk where pk.sale_price is not null and pk.cancelled_at is not null
            and (pk.cancelled_at at time zone v_tz)::date between p_date_from and p_date_to
    ), balance as (
        -- Visits debited by the as-of day and not reverted by then.
        select pk.id,pk.valid_until,pk.visits_total,
            greatest(0,pk.sale_price-coalesce(sum(u.visit_amount),0)) as left_amount,
            count(u.id) as used_visits
        from pk left join public.client_visit_package_uses u on u.client_visit_package_id=pk.id
            and (u.used_at at time zone v_tz)::date<=v_as_of
            and (u.reverted_at is null or (u.reverted_at at time zone v_tz)::date>v_as_of)
        where pk.sale_price is not null and (pk.purchased_at at time zone v_tz)::date<=v_as_of
            -- A sale cancelled by the as-of day was refunded: no advance is owed for it any more.
            and (pk.cancelled_at is null or (pk.cancelled_at at time zone v_tz)::date>v_as_of)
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
        'refunds',jsonb_build_object(
            'count',(select count(*) from refunds),
            'total',coalesce((select sum(refund_amount) from refunds),0),
            'cash',coalesce((select sum(refund_amount) from refunds where payment_method='cash'),0),
            'card',coalesce((select sum(refund_amount) from refunds where payment_method='card'),0),
            'transfer',coalesce((select sum(refund_amount) from refunds where payment_method='transfer'),0)),
        'advanceRemaining',coalesce((select sum(left_amount) from open_balance where valid_until>=v_as_of),0),
        'advancePackages',(select count(*) from open_balance where valid_until>=v_as_of),
        'expiredUnused',coalesce((select sum(left_amount) from open_balance where valid_until<v_as_of),0),
        'salesList',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'soldAt',s.purchased_at,
                'clientName',coalesce(nullif(btrim(pr.full_name),''),s.client_name),'planName',s.plan_name,
                'salePrice',s.sale_price,'paymentMethod',s.payment_method,'branchId',s.branch_id,
                'visitsTotal',s.visits_total,'remainingVisits',s.remaining_visits,'validUntil',s.valid_until,
                'soldByName',sb.full_name,'cancelledAt',s.cancelled_at,'refundAmount',s.refund_amount) order by s.purchased_at desc,s.id)
            from (select * from sales order by purchased_at desc,id limit 500) s
            left join public.profiles pr on pr.id=s.client_id
            left join public.profiles sb on sb.id=s.sold_by),'[]'::jsonb),
        'refundsList',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'cancelledAt',r.cancelled_at,'soldAt',r.purchased_at,
                'clientName',coalesce(nullif(btrim(pr.full_name),''),r.client_name),'planName',r.plan_name,
                'salePrice',r.sale_price,'refundAmount',r.refund_amount,'paymentMethod',r.payment_method,'branchId',r.branch_id,
                'reason',r.cancel_reason,'cancelledByName',cb.full_name) order by r.cancelled_at desc,r.id)
            from (select * from refunds order by cancelled_at desc,id limit 500) r
            left join public.profiles pr on pr.id=r.client_id
            left join public.profiles cb on cb.id=r.cancelled_by),'[]'::jsonb),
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
$function$;

CREATE OR REPLACE FUNCTION public.export_shift_lines(p_biz_id uuid, p_actor_id uuid, p_date_from date, p_date_to date, p_branch_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
        'consumablesAmount',i.consumables_amount,'tipAmount',i.tip_amount,'paymentMethod',i.payment_method,'packageAmount',i.package_amount,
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
$function$;

commit;
