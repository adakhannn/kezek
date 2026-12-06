-- Finance wave 2a, reports (docs/FINANCE_RULES.md «Способ оплаты и касса»).
--
-- read_daily_cash_report: one business day per branch — cash, non-cash (card, transfer), package visits,
--   tips, cash payouts to masters (0 until the payouts ledger of wave 2b) and the cash expected in the
--   register. A line's payment method applies to the whole line (service, consumables and tip).
--   Expected cash = cash turnover + cash consumables - cash payouts; tips are handed to the master and
--   are not counted in the register. Lines of open shifts are included and counted in openShifts, so
--   the page can mark the day as preliminary.
-- export_shift_lines: every shift line of the business for a period (at most 366 days, 50 000 lines),
--   for the owner's CSV export. Owner only: the business owner, a user with the owner role of that
--   business, or a platform admin.
-- Both are service-only (the website checks the session, the functions check the actor again) and
-- scoped by p_biz_id; a branch of another business is refused.
--
-- Rollback: drop function public.read_daily_cash_report(uuid,uuid,date,uuid),
-- public.export_shift_lines(uuid,uuid,date,date,uuid) and private.finance_is_business_owner(uuid,uuid).
-- No data is changed.
begin;

create schema if not exists private;

create or replace function private.finance_is_business_owner(p_actor_id uuid,p_biz_id uuid)
returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
    select p_actor_id is not null and (
        exists(select 1 from public.businesses b where b.id=p_biz_id and b.owner_id=p_actor_id)
        or exists(select 1 from public.user_roles u join public.roles r on r.id=u.role_id
            where u.user_id=p_actor_id and u.biz_id=p_biz_id and r.key='owner')
        or public.finance_is_platform_admin(p_actor_id)
    );
$$;
revoke all on function private.finance_is_business_owner(uuid,uuid) from public,anon,authenticated;

create or replace function public.read_daily_cash_report(p_biz_id uuid,p_actor_id uuid,p_date date,p_branch_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_result jsonb;
begin
    if coalesce(nullif(current_setting('role',true),'none'),session_user) not in ('service_role','postgres','supabase_admin') then
        raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
    end if;
    if p_biz_id is null or p_date is null then raise exception using errcode='22023',message='REPORT_SCOPE_OR_RANGE_INVALID'; end if;
    if not public.finance_can_manage_business(p_actor_id,p_biz_id) then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    if p_branch_id is not null and not exists(select 1 from public.branches where id=p_branch_id and biz_id=p_biz_id) then
        raise exception using errcode='42501',message='REPORT_SCOPE_INVALID';
    end if;
    with shifts as materialized (
        select sh.id,sh.status,coalesce(sh.branch_id,st.branch_id) as branch_id
        from public.staff_shifts sh join public.staff st on st.id=sh.staff_id and st.biz_id=sh.biz_id
        where sh.biz_id=p_biz_id and sh.shift_date=p_date
    ), lines as (
        select s.branch_id,i.payment_method,coalesce(i.service_amount,0)+coalesce(i.consumables_amount,0) as amount,
            coalesce(i.tip_amount,0) as tip
        from shifts s join public.staff_shift_items i on i.shift_id=s.id
    ), per_branch as (
        select b.id,b.name,
            coalesce((select sum(amount) from lines l where l.branch_id=b.id and l.payment_method='cash'),0) as cash,
            coalesce((select sum(amount) from lines l where l.branch_id=b.id and l.payment_method='card'),0) as card,
            coalesce((select sum(amount) from lines l where l.branch_id=b.id and l.payment_method='transfer'),0) as transfer,
            coalesce((select sum(amount) from lines l where l.branch_id=b.id and l.payment_method='package'),0) as package_amount,
            (select count(*) from lines l where l.branch_id=b.id and l.payment_method='package') as package_visits,
            coalesce((select sum(tip) from lines l where l.branch_id=b.id),0) as tips,
            (select count(*) from lines l where l.branch_id=b.id) as lines_count,
            (select count(*) from shifts s where s.branch_id=b.id) as shifts_count,
            (select count(*) from shifts s where s.branch_id=b.id and s.status='open') as open_shifts
        from public.branches b
        where b.biz_id=p_biz_id and (p_branch_id is null or b.id=p_branch_id)
    )
    select jsonb_build_object('date',p_date,
        'branches',coalesce(jsonb_agg(jsonb_build_object('branchId',id,'branchName',name,
            'cash',cash,'card',card,'transfer',transfer,'nonCash',card+transfer,
            'packageAmount',package_amount,'packageVisits',package_visits,'tips',tips,
            -- The payouts ledger arrives with wave 2b; until then nothing is paid out of the register here.
            'cashPayouts',0,'expectedCash',cash,
            'linesCount',lines_count,'shiftsCount',shifts_count,'openShifts',open_shifts) order by name,id),'[]'::jsonb))
        into v_result from per_branch;
    return v_result;
end;
$$;
revoke all on function public.read_daily_cash_report(uuid,uuid,date,uuid) from public,anon,authenticated;
grant execute on function public.read_daily_cash_report(uuid,uuid,date,uuid) to service_role;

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
    select count(*) into v_count from public.staff_shift_items i join public.staff_shifts sh on sh.id=i.shift_id
        where sh.biz_id=p_biz_id and sh.shift_date between p_date_from and p_date_to and (p_branch_id is null or sh.branch_id=p_branch_id);
    if v_count>50000 then raise exception using errcode='22023',message='REPORT_TOO_LARGE'; end if;
    select coalesce(jsonb_agg(jsonb_build_object(
        'shiftDate',sh.shift_date,'branchName',br.name,'staffName',st.full_name,'shiftStatus',sh.status,'autoClosed',sh.auto_closed,
        'clientName',i.client_name,'serviceName',i.service_name,'serviceAmount',i.service_amount,'discountAmount',i.discount_amount,
        'consumablesAmount',i.consumables_amount,'tipAmount',i.tip_amount,'paymentMethod',i.payment_method,
        'percentMaster',sh.percent_master,'bookingId',i.booking_id,'createdAt',i.created_at)
        order by sh.shift_date,br.name nulls last,st.full_name,i.created_at,i.id),'[]'::jsonb) into v_result
    from public.staff_shift_items i
    join public.staff_shifts sh on sh.id=i.shift_id
    join public.staff st on st.id=sh.staff_id and st.biz_id=sh.biz_id
    left join public.branches br on br.id=sh.branch_id and br.biz_id=sh.biz_id
    where sh.biz_id=p_biz_id and sh.shift_date between p_date_from and p_date_to and (p_branch_id is null or sh.branch_id=p_branch_id);
    return v_result;
end;
$$;
revoke all on function public.export_shift_lines(uuid,uuid,date,date,uuid) from public,anon,authenticated;
grant execute on function public.export_shift_lines(uuid,uuid,date,date,uuid) to service_role;
commit;
