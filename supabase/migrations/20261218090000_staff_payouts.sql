-- Finance wave 2b, step 2: the payouts ledger (docs/FINANCE_RULES.md «Выплаты мастерам»).
--
-- staff_payouts: append-only. kind payout | advance | correction; amount > 0 for a payout or an
--   advance, a correction may be negative (a payout recorded by mistake) and needs a reason. method
--   cash | card | transfer. A wrong record is fixed by a new correction: no UPDATE or DELETE, for any
--   role (trigger), except the account-deletion SET NULL of created_by. paid_at is the moment the money
--   was handed over; its business-local date puts the payout into a day and a period.
-- record_staff_payout: owner, admin or manager of the business (finance_can_manage_business), through
--   the website's service routes; the staff member and the branch must be of that business (the branch
--   defaults to the master's home branch); an optional request id makes a retried request return the
--   record it already created.
-- read_staff_payouts: one master and a period (<= 366 days): accrued = master share + tips of closed
--   shifts, paid = payouts of the period, to pay = accrued - paid; outstanding = everything accrued minus
--   everything paid up to the end of the period; and the records. The master reads their own.
-- read_business_payouts_summary: the same totals for every master of the business (managers).
-- read_daily_cash_report (replaces 20261216090100): cash payouts of the day and branch leave the
--   register: expectedCash = cash - cashPayouts.
-- All service-only (closed default privileges), scoped by p_biz_id; the actor is checked again.
--
-- Rollback: re-run read_daily_cash_report from 20261216090100; drop function
-- public.record_staff_payout(uuid,uuid,uuid,text,numeric,text,text,timestamptz,uuid,uuid),
-- public.read_staff_payouts(uuid,uuid,uuid,date,date), public.read_business_payouts_summary(uuid,uuid,date,date,uuid),
-- private.staff_payout_json(public.staff_payouts), private.staff_payouts_append_only(); drop table
-- public.staff_payouts (only before real payouts are recorded: it is the payout history).
begin;

create schema if not exists private;

create table if not exists public.staff_payouts (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null references public.businesses(id),
    staff_id uuid not null references public.staff(id),
    branch_id uuid references public.branches(id),
    kind text not null,
    amount numeric(12,2) not null,
    method text not null,
    reason text,
    paid_at timestamptz not null default now(),
    created_by uuid references auth.users(id) on delete set null,
    created_at timestamptz not null default now(),
    request_id uuid,
    constraint staff_payouts_kind_check check (kind in ('payout','advance','correction')),
    constraint staff_payouts_method_check check (method in ('cash','card','transfer')),
    constraint staff_payouts_amount_check check (
        amount between -100000000 and 100000000
        and (case when kind = 'correction' then amount <> 0 else amount > 0 end)),
    constraint staff_payouts_reason_check check (
        (reason is null or length(reason) <= 500)
        and (kind <> 'correction' or length(btrim(coalesce(reason, ''))) >= 3)),
    constraint staff_payouts_request_id_key unique (request_id)
);
comment on table public.staff_payouts is 'Money handed to masters (payout, advance, correction). Append-only: a mistake is fixed by a correction. Service role only.';
comment on column public.staff_payouts.amount is 'Som, 2 decimals. Positive for payout/advance; a correction may be negative.';
comment on column public.staff_payouts.paid_at is 'When the money was handed over; the business-local date puts it into a day (cash report) and a period.';

create index if not exists staff_payouts_staff_paid_idx on public.staff_payouts (biz_id, staff_id, paid_at);
create index if not exists staff_payouts_branch_paid_idx on public.staff_payouts (biz_id, branch_id, paid_at);

alter table public.staff_payouts enable row level security;
revoke all on table public.staff_payouts from public, anon, authenticated;
grant select, insert on table public.staff_payouts to service_role;

create or replace function private.staff_payouts_append_only()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
    -- The only change allowed: auth.users ON DELETE SET NULL of the author.
    if tg_op = 'UPDATE' and old.created_by is not null and new.created_by is null
        and (to_jsonb(new) - 'created_by') = (to_jsonb(old) - 'created_by') then
        return new;
    end if;
    raise exception using errcode = '55000', message = 'PAYOUT_APPEND_ONLY';
end;
$$;
revoke all on function private.staff_payouts_append_only() from public, anon, authenticated, service_role;
drop trigger if exists staff_payouts_append_only on public.staff_payouts;
create trigger staff_payouts_append_only before update or delete on public.staff_payouts
    for each row execute function private.staff_payouts_append_only();

create or replace function private.staff_payout_json(p public.staff_payouts)
returns jsonb language sql stable security definer set search_path = pg_catalog, public as $$
    select jsonb_build_object('id', p.id, 'staffId', p.staff_id, 'branchId', p.branch_id, 'kind', p.kind,
        'amount', p.amount, 'method', p.method, 'reason', p.reason, 'paidAt', p.paid_at,
        'createdBy', p.created_by, 'createdByName', (select nullif(btrim(full_name), '') from public.profiles where id = p.created_by),
        'createdAt', p.created_at);
$$;
revoke all on function private.staff_payout_json(public.staff_payouts) from public, anon, authenticated;

create or replace function public.record_staff_payout(
    p_biz_id uuid, p_actor_id uuid, p_staff_id uuid, p_kind text, p_amount numeric, p_method text,
    p_reason text default null, p_paid_at timestamptz default null, p_branch_id uuid default null, p_request_id uuid default null
)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s' as $$
declare v_staff record; v_branch uuid; v_reason text; v_paid_at timestamptz; v_row public.staff_payouts%rowtype;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'FINANCE_FORBIDDEN';
    end if;
    if p_biz_id is null or not public.finance_can_manage_business(p_actor_id, p_biz_id) then
        raise exception using errcode = '42501', message = 'FINANCE_FORBIDDEN';
    end if;
    select id, branch_id into v_staff from public.staff where id = p_staff_id and biz_id = p_biz_id;
    if not found then raise exception using errcode = '42501', message = 'PAYOUT_SCOPE_INVALID'; end if;
    v_branch := coalesce(p_branch_id, v_staff.branch_id);
    if v_branch is not null and not exists (select 1 from public.branches where id = v_branch and biz_id = p_biz_id) then
        raise exception using errcode = '42501', message = 'PAYOUT_SCOPE_INVALID';
    end if;
    v_reason := nullif(btrim(p_reason), '');
    if p_kind is null or p_kind not in ('payout', 'advance', 'correction') or p_method is null or p_method not in ('cash', 'card', 'transfer')
        or p_amount is null or p_amount::text in ('NaN', 'Infinity', '-Infinity') or p_amount <> round(p_amount, 2)
        or abs(p_amount) > 100000000 or (p_kind <> 'correction' and p_amount <= 0) or p_amount = 0
        or length(v_reason) > 500 then
        raise exception using errcode = '22023', message = 'PAYOUT_INVALID';
    end if;
    if p_kind = 'correction' and length(coalesce(v_reason, '')) < 3 then
        raise exception using errcode = '22023', message = 'PAYOUT_REASON_REQUIRED';
    end if;
    v_paid_at := coalesce(p_paid_at, now());
    if v_paid_at > now() + interval '5 minutes' or v_paid_at < now() - interval '400 days' then
        raise exception using errcode = '22023', message = 'PAYOUT_DATE_INVALID';
    end if;
    if p_request_id is not null then
        select * into v_row from public.staff_payouts where request_id = p_request_id;
        if found then
            if v_row.biz_id = p_biz_id and v_row.staff_id = p_staff_id and v_row.kind = p_kind and v_row.amount = p_amount then
                return private.staff_payout_json(v_row) || jsonb_build_object('replayed', true);
            end if;
            raise exception using errcode = '40001', message = 'PAYOUT_REQUEST_CONFLICT';
        end if;
    end if;
    insert into public.staff_payouts (biz_id, staff_id, branch_id, kind, amount, method, reason, paid_at, created_by, request_id)
    values (p_biz_id, p_staff_id, v_branch, p_kind, p_amount, p_method, v_reason, v_paid_at, p_actor_id, p_request_id)
    returning * into v_row;
    return private.staff_payout_json(v_row) || jsonb_build_object('replayed', false);
end;
$$;
revoke all on function public.record_staff_payout(uuid, uuid, uuid, text, numeric, text, text, timestamptz, uuid, uuid) from public, anon, authenticated;
grant execute on function public.record_staff_payout(uuid, uuid, uuid, text, numeric, text, text, timestamptz, uuid, uuid) to service_role;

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
    with shifts as (
        select coalesce(sum(master_share) filter (where status = 'closed' and shift_date between p_date_from and p_date_to), 0) as master_share,
            coalesce(sum(tips_amount) filter (where status = 'closed' and shift_date between p_date_from and p_date_to), 0) as tips,
            count(*) filter (where status = 'closed' and shift_date between p_date_from and p_date_to) as closed_shifts,
            count(*) filter (where status = 'open' and shift_date between p_date_from and p_date_to) as open_shifts,
            coalesce(sum(coalesce(master_share, 0) + coalesce(tips_amount, 0)) filter (where status = 'closed' and shift_date <= p_date_to), 0) as accrued_to_date
        from public.staff_shifts where biz_id = p_biz_id and staff_id = p_staff_id
    ), paid as (
        select coalesce(sum(amount) filter (where (paid_at at time zone v_tz)::date between p_date_from and p_date_to), 0) as paid,
            coalesce(sum(amount) filter (where kind = 'payout' and (paid_at at time zone v_tz)::date between p_date_from and p_date_to), 0) as payout,
            coalesce(sum(amount) filter (where kind = 'advance' and (paid_at at time zone v_tz)::date between p_date_from and p_date_to), 0) as advance,
            coalesce(sum(amount) filter (where kind = 'correction' and (paid_at at time zone v_tz)::date between p_date_from and p_date_to), 0) as correction,
            coalesce(sum(amount) filter (where (paid_at at time zone v_tz)::date <= p_date_to), 0) as paid_to_date
        from public.staff_payouts where biz_id = p_biz_id and staff_id = p_staff_id
    )
    select jsonb_build_object('staffId', p_staff_id, 'dateFrom', p_date_from, 'dateTo', p_date_to,
        'totals', jsonb_build_object('masterShare', s.master_share, 'tips', s.tips, 'accrued', s.master_share + s.tips,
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
revoke all on function public.read_staff_payouts(uuid, uuid, uuid, date, date) from public, anon, authenticated;
grant execute on function public.read_staff_payouts(uuid, uuid, uuid, date, date) to service_role;

-- Every master of the business for a period. A branch filter narrows the shifts and payouts of the
-- period to that branch; outstanding stays the master's whole balance.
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
    with shift_totals as (
        select staff_id,
            coalesce(sum(master_share) filter (where status = 'closed' and shift_date between p_date_from and p_date_to
                and (p_branch_id is null or branch_id = p_branch_id)), 0) as master_share,
            coalesce(sum(tips_amount) filter (where status = 'closed' and shift_date between p_date_from and p_date_to
                and (p_branch_id is null or branch_id = p_branch_id)), 0) as tips,
            count(*) filter (where status = 'open' and shift_date between p_date_from and p_date_to
                and (p_branch_id is null or branch_id = p_branch_id)) as open_shifts,
            coalesce(sum(coalesce(master_share, 0) + coalesce(tips_amount, 0)) filter (where status = 'closed' and shift_date <= p_date_to), 0) as accrued_to_date
        from public.staff_shifts where biz_id = p_biz_id group by staff_id
    ), payout_totals as (
        select staff_id,
            coalesce(sum(amount) filter (where (paid_at at time zone v_tz)::date between p_date_from and p_date_to
                and (p_branch_id is null or branch_id = p_branch_id)), 0) as paid,
            coalesce(sum(amount) filter (where (paid_at at time zone v_tz)::date <= p_date_to), 0) as paid_to_date
        from public.staff_payouts where biz_id = p_biz_id group by staff_id
    ), rows as (
        select st.id, st.full_name, st.is_active,
            coalesce(s.master_share, 0) as master_share, coalesce(s.tips, 0) as tips, coalesce(s.open_shifts, 0) as open_shifts,
            coalesce(p.paid, 0) as paid, coalesce(s.accrued_to_date, 0) - coalesce(p.paid_to_date, 0) as outstanding
        from public.staff st
        left join shift_totals s on s.staff_id = st.id
        left join payout_totals p on p.staff_id = st.id
        where st.biz_id = p_biz_id
    )
    select jsonb_build_object('dateFrom', p_date_from, 'dateTo', p_date_to, 'branchId', p_branch_id,
        'staff', coalesce(jsonb_agg(jsonb_build_object('staffId', id, 'staffName', full_name, 'isActive', is_active,
            'masterShare', master_share, 'tips', tips, 'accrued', master_share + tips, 'paid', paid,
            'toPay', master_share + tips - paid, 'outstanding', outstanding, 'openShifts', open_shifts)
            order by full_name, id) filter (where is_active or master_share <> 0 or tips <> 0 or paid <> 0 or outstanding <> 0), '[]'::jsonb))
    into v_result from rows;
    return v_result;
end;
$$;
revoke all on function public.read_business_payouts_summary(uuid, uuid, date, date, uuid) from public, anon, authenticated;
grant execute on function public.read_business_payouts_summary(uuid, uuid, date, date, uuid) to service_role;

-- 20261216090100 with the payouts: cash payouts of the day and branch leave the register.
create or replace function public.read_daily_cash_report(p_biz_id uuid,p_actor_id uuid,p_date date,p_branch_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_result jsonb; v_tz text;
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
    ), lines as (
        select s.branch_id,i.payment_method,coalesce(i.service_amount,0)+coalesce(i.consumables_amount,0) as amount,
            coalesce(i.tip_amount,0) as tip
        from shifts s join public.staff_shift_items i on i.shift_id=s.id
    ), payouts as materialized (
        select coalesce(p.branch_id,st.branch_id) as branch_id,p.amount
        from public.staff_payouts p join public.staff st on st.id=p.staff_id and st.biz_id=p.biz_id
        where p.biz_id=p_biz_id and p.method='cash' and (p.paid_at at time zone v_tz)::date=p_date
    ), per_branch as (
        select b.id,b.name,
            coalesce((select sum(amount) from lines l where l.branch_id=b.id and l.payment_method='cash'),0) as cash,
            coalesce((select sum(amount) from lines l where l.branch_id=b.id and l.payment_method='card'),0) as card,
            coalesce((select sum(amount) from lines l where l.branch_id=b.id and l.payment_method='transfer'),0) as transfer,
            coalesce((select sum(amount) from lines l where l.branch_id=b.id and l.payment_method='package'),0) as package_amount,
            (select count(*) from lines l where l.branch_id=b.id and l.payment_method='package') as package_visits,
            coalesce((select sum(tip) from lines l where l.branch_id=b.id),0) as tips,
            coalesce((select sum(amount) from payouts p where p.branch_id=b.id),0) as cash_payouts,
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
            'cashPayouts',cash_payouts,'expectedCash',cash-cash_payouts,
            'linesCount',lines_count,'shiftsCount',shifts_count,'openShifts',open_shifts) order by name,id),'[]'::jsonb))
        into v_result from per_branch;
    return v_result;
end;
$$;
revoke all on function public.read_daily_cash_report(uuid,uuid,date,uuid) from public,anon,authenticated;
grant execute on function public.read_daily_cash_report(uuid,uuid,date,uuid) to service_role;

commit;
