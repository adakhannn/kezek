-- Finance wave 2b: visit packages as a prepayment (docs/FINANCE_RULES.md «Пакеты визитов»).
--
-- * visit_package_plans.price: a plan with a price is sold as a prepayment. A plan without a price stays a
--   discount card and keeps the old behaviour (discount_type/discount_value at every visit).
-- * client_visit_packages keeps the sale: sale_price (the plan price at the moment of the sale),
--   payment_method (cash | card | transfer), sold_by, branch_id, client_name and visits_total snapshots.
--   Packages sold before this migration have sale_price null and stay discount cards.
-- * A visit of a prepaid package is worth sale_price / visits_total (rounded to the tyiyn, half up; the
--   last visit takes the remainder). That amount is the booking's final_amount, the shift line's turnover
--   with payment "package", and the master's percent is taken from it (no discount: the save redefinition
--   below gives a prepaid row discount 0). subscription_applied carries prepaid/sale_price/visits_total.
-- * client_visit_package_uses.visit_amount records what each visit was worth; a manager can undo a wrongly
--   debited visit with a reason (revert_visit_package_use): the visit returns to the package, the use row
--   stays, marked reverted (who, when, why), and still blocks a second automatic debit of that booking.
-- * History survives deletions: a deleted client account keeps the package (client_id set null, client_name
--   snapshot); a deleted booking keeps the use (booking_id set null); a package with uses cannot be deleted.
-- * Direct writes by app roles to the package tables are revoked (the website sells through the service
--   role); RLS reads stay as they were.
-- * read_visit_package_finance: package sales of a period by method, uses of the period and the advance
--   still owed in visits (owner/manager). read_daily_cash_report (replaces 20261218090000): packageSales and
--   packageSalesCash per branch, expectedCash = cash + packageSalesCash - cashPayouts; sales without a
--   branch come as unassignedPackageSales.
--
-- Redefined from their latest definitions (bodies verbatim apart from the prepaid branch):
--   public.apply_visit_package_to_booking_impl_20261109(uuid)    20261125140000_booking_price_all_services
--   public.save_staff_shift_command_internal_v1(...)             20261216090000_finance_lines_and_frozen_terms
--   public.read_daily_cash_report(uuid,uuid,date,uuid)           20261218090000_staff_payouts
--
-- Rollback: re-run the three functions from the migrations above; drop function
-- public.revert_visit_package_use(uuid,uuid,uuid,text), public.read_visit_package_finance(uuid,uuid,date,date,uuid);
-- restore the foreign keys (client_visit_packages.client_id and client_visit_package_uses.booking_id and
-- .client_visit_package_id ON DELETE CASCADE, not null again only if no row has a null); the new columns can
-- stay (nullable, unused by the old code) or be dropped; re-grant insert, update on the two tables to
-- authenticated if a direct writer ever needs them.
begin;

-- ---------------------------------------------------------------- plan price
alter table public.visit_package_plans add column if not exists price numeric(12,2);
alter table public.visit_package_plans drop constraint if exists visit_package_plans_price_range;
alter table public.visit_package_plans add constraint visit_package_plans_price_range
    check (price is null or (price > 0 and price <= 100000000));
comment on column public.visit_package_plans.price is 'Sale price of the package (prepayment). Null: a discount card (discount_type/discount_value at each visit).';

-- ---------------------------------------------------------------- sale record
alter table public.client_visit_packages add column if not exists sale_price numeric(12,2);
alter table public.client_visit_packages add column if not exists payment_method text;
alter table public.client_visit_packages add column if not exists sold_by uuid;
alter table public.client_visit_packages add column if not exists branch_id uuid;
alter table public.client_visit_packages add column if not exists client_name text;
alter table public.client_visit_packages add column if not exists visits_total integer;

alter table public.client_visit_packages drop constraint if exists client_visit_packages_sale_price_range;
alter table public.client_visit_packages add constraint client_visit_packages_sale_price_range
    check (sale_price is null or (sale_price > 0 and sale_price <= 100000000));
alter table public.client_visit_packages drop constraint if exists client_visit_packages_payment_method_check;
alter table public.client_visit_packages add constraint client_visit_packages_payment_method_check
    check (payment_method is null or payment_method in ('cash','card','transfer'));
alter table public.client_visit_packages drop constraint if exists client_visit_packages_visits_total_check;
alter table public.client_visit_packages add constraint client_visit_packages_visits_total_check
    check (visits_total is null or (visits_total > 0 and remaining_visits <= visits_total));
alter table public.client_visit_packages drop constraint if exists client_visit_packages_prepaid_complete;
alter table public.client_visit_packages add constraint client_visit_packages_prepaid_complete
    check (sale_price is null or (payment_method is not null and visits_total is not null));
alter table public.client_visit_packages drop constraint if exists client_visit_packages_client_name_length;
alter table public.client_visit_packages add constraint client_visit_packages_client_name_length
    check (client_name is null or length(client_name) <= 200);

alter table public.client_visit_packages drop constraint if exists client_visit_packages_sold_by_fkey;
alter table public.client_visit_packages add constraint client_visit_packages_sold_by_fkey
    foreign key (sold_by) references auth.users(id) on delete set null;
alter table public.client_visit_packages drop constraint if exists client_visit_packages_branch_id_fkey;
alter table public.client_visit_packages add constraint client_visit_packages_branch_id_fkey
    foreign key (branch_id) references public.branches(id) on delete set null;
create index if not exists client_visit_packages_purchased_idx on public.client_visit_packages (purchased_at) where sale_price is not null;

-- Snapshots for the packages already sold: the visits of the plan (at least what is left) and the name.
update public.client_visit_packages cvp
   set visits_total = greatest(p.visit_count, cvp.remaining_visits)
  from public.visit_package_plans p
 where p.id = cvp.plan_id and cvp.visits_total is null;
update public.client_visit_packages cvp
   set client_name = left(pr.full_name, 200)
  from public.profiles pr
 where pr.id = cvp.client_id and cvp.client_name is null and nullif(btrim(pr.full_name), '') is not null;

-- A deleted client account keeps the sale history.
alter table public.client_visit_packages alter column client_id drop not null;
alter table public.client_visit_packages drop constraint if exists client_visit_packages_client_id_fkey;
alter table public.client_visit_packages add constraint client_visit_packages_client_id_fkey
    foreign key (client_id) references auth.users(id) on delete set null;

comment on column public.client_visit_packages.sale_price is 'Price the package was sold for (the plan price at the sale). Null: sold before 20261219090000 or a priceless plan (discount card).';
comment on column public.client_visit_packages.client_name is 'Client name at the sale; kept when the account is deleted.';

-- ---------------------------------------------------------------- visits
alter table public.client_visit_package_uses add column if not exists visit_amount numeric(12,2);
alter table public.client_visit_package_uses add column if not exists reverted_at timestamptz;
alter table public.client_visit_package_uses add column if not exists reverted_by uuid;
alter table public.client_visit_package_uses add column if not exists revert_reason text;
alter table public.client_visit_package_uses drop constraint if exists client_visit_package_uses_visit_amount_range;
alter table public.client_visit_package_uses add constraint client_visit_package_uses_visit_amount_range
    check (visit_amount is null or (visit_amount >= 0 and visit_amount <= 100000000));
alter table public.client_visit_package_uses drop constraint if exists client_visit_package_uses_revert_complete;
alter table public.client_visit_package_uses add constraint client_visit_package_uses_revert_complete
    check ((reverted_at is null and revert_reason is null)
        or (reverted_at is not null and length(btrim(revert_reason)) between 3 and 500));
alter table public.client_visit_package_uses drop constraint if exists client_visit_package_uses_reverted_by_fkey;
alter table public.client_visit_package_uses add constraint client_visit_package_uses_reverted_by_fkey
    foreign key (reverted_by) references auth.users(id) on delete set null;

-- A deleted booking keeps the visit; a package with visits cannot be deleted.
alter table public.client_visit_package_uses alter column booking_id drop not null;
alter table public.client_visit_package_uses drop constraint if exists client_visit_package_uses_booking_id_fkey;
alter table public.client_visit_package_uses add constraint client_visit_package_uses_booking_id_fkey
    foreign key (booking_id) references public.bookings(id) on delete set null;
alter table public.client_visit_package_uses drop constraint if exists client_visit_package_uses_client_visit_package_id_fkey;
alter table public.client_visit_package_uses add constraint client_visit_package_uses_client_visit_package_id_fkey
    foreign key (client_visit_package_id) references public.client_visit_packages(id);
create index if not exists client_visit_package_uses_used_at_idx on public.client_visit_package_uses (used_at);

-- Sales, prices and visits are written only by the server (service role) and the SQL functions.
revoke insert, update, delete on table public.client_visit_packages from anon, authenticated;
revoke insert, update, delete on table public.client_visit_package_uses from anon, authenticated;

-- ---------------------------------------------------------------- prepaid visit price
CREATE OR REPLACE FUNCTION public.apply_visit_package_to_booking_impl_20261109(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_cvp_id uuid;
    v_booking record;
    v_plan record;
    v_base_price numeric;
    v_final_amount numeric;
    v_remaining_after int;
    v_plan_name_ru text;
    v_sale_price numeric;
    v_visits_total int;
    v_used numeric;
    v_prepaid boolean := false;
begin
    v_cvp_id := public.get_applicable_visit_package_for_booking(p_booking_id);
    if v_cvp_id is null then
        return jsonb_build_object('applied', false, 'reason', 'No applicable visit package');
    end if;

    select b.id, b.client_id, b.branch_id, b.service_id
    into v_booking
    from public.bookings b
    where b.id = p_booking_id;

    select p.id, p.name_ru, p.discount_type, p.discount_value
    into v_plan
    from public.visit_package_plans p
    join public.client_visit_packages cvp on cvp.plan_id = p.id
    where cvp.id = v_cvp_id;

    -- 20261219090000: a package sold at a price is a prepayment.
    select cvp.sale_price, cvp.visits_total into v_sale_price, v_visits_total
    from public.client_visit_packages cvp where cvp.id = v_cvp_id;

    -- R25-04: the catalog price of every service of the booking (booking_services), not only the
    -- primary one; a range price counts at its exact midpoint.
    v_base_price := private.booking_catalog_amount(p_booking_id);

    if v_base_price is null then
        v_base_price := 0;
    end if;

    if v_plan.discount_type = 'percent' then
        v_final_amount := round(v_base_price * (1 - least(v_plan.discount_value, 100) / 100), 2);
    else
        v_final_amount := least(v_plan.discount_value, v_base_price);
    end if;
    v_final_amount := greatest(0, v_final_amount);

    update public.client_visit_packages
    set remaining_visits = remaining_visits - 1
    where id = v_cvp_id
      and remaining_visits > 0
    returning remaining_visits into v_remaining_after;

    if v_remaining_after is null then
        return jsonb_build_object('applied', false, 'reason', 'Package visit count race');
    end if;

    -- A prepaid visit is worth sale_price / visits (rounded to the tyiyn, half up); the last visit takes
    -- the remainder, so the visits of a package add up to its sale price exactly.
    if v_sale_price is not null and coalesce(v_visits_total, 0) > 0 then
        v_prepaid := true;
        if v_remaining_after = 0 then
            select coalesce(sum(u.visit_amount), 0) into v_used
            from public.client_visit_package_uses u
            where u.client_visit_package_id = v_cvp_id and u.reverted_at is null;
            v_final_amount := greatest(0, v_sale_price - v_used);
        else
            v_final_amount := least(v_sale_price, round(v_sale_price / v_visits_total, 2));
        end if;
    end if;

    insert into public.client_visit_package_uses (client_visit_package_id, booking_id, visit_amount)
    values (v_cvp_id, p_booking_id, v_final_amount);

    v_plan_name_ru := v_plan.name_ru;

    update public.bookings
    set subscription_applied = jsonb_build_object(
        'plan_id', v_plan.id,
        'plan_name_ru', v_plan_name_ru,
        'client_visit_package_id', v_cvp_id,
        'final_amount', v_final_amount,
        'remaining_after', v_remaining_after,
        'applied_at', now()
    ) || case when v_prepaid then jsonb_build_object('prepaid', true, 'sale_price', v_sale_price, 'visits_total', v_visits_total)
              else '{}'::jsonb end
    where id = p_booking_id;

    return jsonb_build_object(
        'applied', true,
        'plan_id', v_plan.id,
        'plan_name_ru', v_plan_name_ru,
        'promotion_title', v_plan_name_ru,
        'final_amount', v_final_amount,
        'remaining_after', v_remaining_after,
        'prepaid', v_prepaid
    );
end;
$function$
;

-- ---------------------------------------------------------------- shift save: a prepaid row has no discount
create or replace function public.save_staff_shift_command_internal_v1(
    p_staff_id uuid,p_biz_id uuid,p_shift_date date,p_items jsonb,
    p_actor_id uuid default null,p_allow_create boolean default false,p_expected_revision bigint default null
)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
    v_actor uuid; v_staff record; v_shift public.staff_shifts%rowtype;
    v_item jsonb; v_items jsonb:='[]'; v_id uuid; v_booking_id uuid; v_booking record;
    v_amount numeric; v_consumables numeric; v_tip numeric; v_method text; v_total numeric; v_total_consumables numeric;
    v_total_discount numeric; v_total_tips numeric;
    v_pm numeric; v_ps numeric; v_sum numeric; v_master numeric; v_name text; v_service text;
    v_ids uuid[]:='{}'; v_booking_ids uuid[]:='{}'; v_position integer:=0; v_existing_count integer; v_written integer;
    v_prices jsonb:='{}'; v_price numeric; v_discounts jsonb:='{}'; v_packages jsonb:='{}'; v_is_package boolean; v_prepaid boolean;
begin
    v_actor:=case when auth.role()='service_role' then p_actor_id else auth.uid() end;
    if v_actor is null then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    perform public.assert_finance_access(p_biz_id,p_staff_id,p_actor_id);
    if p_shift_date is null or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)>1000 then
        raise exception using errcode='22023',message='SHIFT_ITEMS_INVALID';
    end if;
    -- The same lock order is used by close: staff, shift, sorted bookings, package.
    select * into v_staff from public.staff where id=p_staff_id and biz_id=p_biz_id for update;
    if not found then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    select * into v_shift from public.staff_shifts where staff_id=p_staff_id and shift_date=p_shift_date for update;
    if not found then
        if not p_allow_create or not public.finance_can_manage_business(v_actor,p_biz_id) then
            raise exception using errcode='22023',message='SHIFT_NOT_OPEN';
        end if;
        insert into public.staff_shifts(staff_id,biz_id,branch_id,shift_date,status,opened_at)
        values(p_staff_id,p_biz_id,v_staff.branch_id,p_shift_date,'open',now())
        on conflict(staff_id,shift_date) do nothing;
        select * into v_shift from public.staff_shifts where staff_id=p_staff_id and shift_date=p_shift_date for update;
    end if;
    if v_shift.biz_id is distinct from p_biz_id then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    if v_shift.status<>'open' then raise exception using errcode='40001',message='SHIFT_CLOSED'; end if;
    if p_expected_revision is not null and v_shift.ledger_revision<>p_expected_revision then
        raise exception using errcode='40001',message='SHIFT_STALE';
    end if;

    -- Validate all supplied identities and amounts before any booking/ledger mutation.
    for v_item in select value from jsonb_array_elements(p_items) loop
        if jsonb_typeof(v_item)<>'object' then raise exception using errcode='22023',message='SHIFT_ITEMS_INVALID'; end if;
        v_id:=coalesce(nullif(v_item->>'id','')::uuid,nullif(v_item->>'clientId','')::uuid,gen_random_uuid());
        if v_id=any(v_ids) then raise exception using errcode='22023',message='SHIFT_ITEM_DUPLICATE'; end if;
        v_ids:=array_append(v_ids,v_id);
        if exists(select 1 from public.staff_shift_items where id=v_id and shift_id<>v_shift.id)
            or (nullif(v_item->>'id','') is not null and not exists(select 1 from public.staff_shift_items where id=v_id and shift_id=v_shift.id)) then
            raise exception using errcode='42501',message='SHIFT_ITEM_SCOPE';
        end if;
        v_booking_id:=nullif(v_item->>'bookingId','')::uuid;
        if v_booking_id is not null then
            if v_booking_id=any(v_booking_ids) then raise exception using errcode='22023',message='SHIFT_BOOKING_DUPLICATE'; end if;
            v_booking_ids:=array_append(v_booking_ids,v_booking_id);
        end if;
        v_amount:=coalesce((v_item->>'serviceAmount')::numeric,0);
        v_consumables:=coalesce((v_item->>'consumablesAmount')::numeric,0);
        -- A client that does not know the wave 2a fields (an older app) keeps what the row already has.
        v_tip:=case when v_item ? 'tipAmount' then coalesce((v_item->>'tipAmount')::numeric,0)
            else coalesce((select tip_amount from public.staff_shift_items where id=v_id and shift_id=v_shift.id),0) end;
        v_method:=case when v_item ? 'paymentMethod' then coalesce(nullif(v_item->>'paymentMethod',''),'cash')
            else coalesce((select payment_method from public.staff_shift_items where id=v_id and shift_id=v_shift.id),'cash') end;
        v_name:=nullif(btrim(v_item->>'clientName'),''); v_service:=nullif(btrim(v_item->>'serviceName'),'');
        if v_amount::text in ('NaN','Infinity','-Infinity') or v_consumables::text in ('NaN','Infinity','-Infinity')
            or v_tip::text in ('NaN','Infinity','-Infinity')
            or v_amount<0 or v_consumables<0 or v_tip<0 or v_amount>100000000 or v_consumables>100000000 or v_tip>100000000
            or v_method not in ('cash','card','transfer','package')
            or length(v_name)>200 or length(v_service)>200 then raise exception using errcode='22023',message='SHIFT_ITEMS_INVALID'; end if;
        if v_amount>0 or v_consumables>0 or v_tip>0 or v_booking_id is not null or v_name is not null
            or exists(select 1 from public.staff_shift_items where id=v_id and shift_id=v_shift.id) then
            v_items:=v_items||jsonb_build_array(jsonb_build_object('id',v_id,'booking_id',v_booking_id,
                'client_name',v_name,'service_name',v_service,'service_amount',v_amount,'consumables_amount',v_consumables,
                'tip_amount',v_tip,'payment_method',v_method,
                'created_at',now()+v_position*interval '1 millisecond'));
        end if;
        v_position:=v_position+1;
    end loop;
    -- A saved row linked to a booking stays, with the same booking (FINANCE_RULES «Закрытие смены»).
    if exists(select 1 from public.staff_shift_items s where s.shift_id=v_shift.id and s.booking_id is not null
        and not exists(select 1 from jsonb_array_elements(v_items) i
            where (i->>'id')::uuid=s.id and nullif(i->>'booking_id','')::uuid is not distinct from s.booking_id)) then
        raise exception using errcode='22023',message='SHIFT_BOOKING_ROW_LOCKED';
    end if;
    for v_booking_id in select unnest(v_booking_ids) order by 1 loop
        select * into v_booking from public.bookings where id=v_booking_id for update;
        if not found or v_booking.biz_id is distinct from p_biz_id or v_booking.staff_id is distinct from p_staff_id
            or (v_booking.start_at at time zone public.finance_business_timezone(p_biz_id))::date is distinct from p_shift_date then
            raise exception using errcode='42501',message='SHIFT_BOOKING_SCOPE';
        end if;
        if v_booking.status='cancelled' then raise exception using errcode='22023',message='SHIFT_BOOKING_CANCELLED'; end if;
    end loop;
    select count(*) into v_existing_count from public.staff_shift_items where shift_id=v_shift.id;
    if v_existing_count>10 and jsonb_array_length(v_items)=0 then
        raise exception using errcode='22023',message='SHIFT_CLEAR_REQUIRES_REVIEW';
    end if;
    -- Save never settles a booking (20261215090000): the price the close will charge is the benefit price
    -- of an already settled booking, otherwise the result of settling it in a subtransaction that is
    -- always rolled back. The benefit (catalog - price) is the row's discount; a package benefit makes
    -- the row's payment method "package".
    for v_booking_id in select unnest(v_booking_ids) order by 1 loop
        select * into v_booking from public.bookings where id=v_booking_id;
        v_price:=(coalesce(v_booking.subscription_applied,v_booking.promotion_applied)->>'final_amount')::numeric;
        v_is_package:=v_booking.subscription_applied is not null;
        v_prepaid:=coalesce((v_booking.subscription_applied->>'prepaid')::boolean,false);
        if v_price is null and v_booking.status not in ('paid','no_show') then
            begin
                perform public.update_booking_status_with_promotion(v_booking_id,'paid');
                select (coalesce(subscription_applied,promotion_applied)->>'final_amount')::numeric,subscription_applied is not null,
                        coalesce((subscription_applied->>'prepaid')::boolean,false)
                    into v_price,v_is_package,v_prepaid from public.bookings where id=v_booking_id;
                raise exception using errcode='P0001',message='SHIFT_PRICE_PREVIEW_ROLLBACK';
            exception when others then
                if sqlerrm<>'SHIFT_PRICE_PREVIEW_ROLLBACK' then
                    -- A race on the package or a lock wait is retryable; any other failure leaves the
                    -- entered amount, and the close (which settles for real) reports it.
                    if sqlstate in ('40001','40P01','55P03','57014') then raise; end if;
                    v_price:=null; v_is_package:=false; v_prepaid:=false;
                end if;
            end;
        end if;
        if v_price is not null then
            v_prices:=v_prices||jsonb_build_object(v_booking_id::text,v_price);
            v_discounts:=v_discounts||jsonb_build_object(v_booking_id::text,
                -- A prepaid package visit is paid in full by the sale: no discount for the salon to cover.
                case when v_prepaid then 0 else greatest(coalesce(private.booking_catalog_amount(v_booking_id),0)-v_price,0) end);
            if v_is_package then v_packages:=v_packages||jsonb_build_object(v_booking_id::text,true); end if;
        end if;
    end loop;

    delete from public.staff_shift_items s where s.shift_id=v_shift.id
        and not exists(select 1 from jsonb_array_elements(v_items) i where (i->>'id')::uuid=s.id);
    -- A row whose benefit no longer applies but still carries the benefit price the client echoed back
    -- returns to the booking's catalog price instead of keeping, say, a free package visit.
    insert into public.staff_shift_items(id,shift_id,client_name,service_name,service_amount,consumables_amount,booking_id,created_at,
        benefit_price,tip_amount,payment_method,discount_amount)
    select i.id,v_shift.id,i.client_name,i.service_name,
        case when v_prices ? (i.booking_id::text) then (v_prices->>(i.booking_id::text))::numeric
            when e.benefit_price is not null and e.booking_id is not null and i.service_amount=e.benefit_price
                then coalesce(nullif(private.booking_catalog_amount(e.booking_id),0),i.service_amount)
            else i.service_amount end,
        i.consumables_amount,i.booking_id,i.created_at,(v_prices->>(i.booking_id::text))::numeric,
        i.tip_amount,
        case when v_packages ? (i.booking_id::text) then 'package' when i.payment_method='package' then 'cash' else i.payment_method end,
        coalesce((v_discounts->>(i.booking_id::text))::numeric,0)
    from jsonb_to_recordset(v_items) as i(id uuid,client_name text,service_name text,service_amount numeric,consumables_amount numeric,
        booking_id uuid,created_at timestamptz,tip_amount numeric,payment_method text)
    left join public.staff_shift_items e on e.id=i.id and e.shift_id=v_shift.id
    on conflict(id) do update set client_name=excluded.client_name,service_name=excluded.service_name,
        service_amount=excluded.service_amount,consumables_amount=excluded.consumables_amount,booking_id=excluded.booking_id,
        benefit_price=excluded.benefit_price,tip_amount=excluded.tip_amount,payment_method=excluded.payment_method,
        discount_amount=excluded.discount_amount
    where public.staff_shift_items.shift_id=v_shift.id;
    get diagnostics v_written=row_count;
    if v_written<>jsonb_array_length(v_items) then raise exception using errcode='42501',message='SHIFT_ITEM_SCOPE'; end if;

    select coalesce(sum(service_amount),0),coalesce(sum(consumables_amount),0),coalesce(sum(discount_amount),0),coalesce(sum(tip_amount),0)
        into v_total,v_total_consumables,v_total_discount,v_total_tips
        from public.staff_shift_items where shift_id=v_shift.id;
    -- Terms frozen at open (or the split a reopened shift was closed with); the staff card may have changed since.
    if private.shift_uses_own_terms(v_shift) then
        v_pm:=coalesce(v_shift.percent_master,60); v_ps:=coalesce(v_shift.percent_salon,40);
    else
        v_pm:=coalesce(v_staff.percent_master,60); v_ps:=coalesce(v_staff.percent_salon,40);
    end if;
    if v_pm<0 or v_pm::text in ('NaN','Infinity','-Infinity') then v_pm:=60; end if;
    if v_ps<0 or v_ps::text in ('NaN','Infinity','-Infinity') then v_ps:=40; end if;
    v_sum:=case when v_pm+v_ps=0 then 100 else v_pm+v_ps end;
    -- The master's percent is taken from the price before the discount (the salon pays for promotions).
    v_master:=round((v_total+v_total_discount)*v_pm/v_sum);
    update public.staff_shifts set total_amount=v_total,consumables_amount=v_total_consumables,
        discount_amount=v_total_discount,tips_amount=v_total_tips,
        percent_master=v_pm*100/v_sum,percent_salon=v_ps*100/v_sum,
        master_share=v_master,salon_share=v_total-v_master+v_total_consumables
        where id=v_shift.id returning * into v_shift;
    return jsonb_build_object('ok',true,'shift_id',v_shift.id,'revision',v_shift.ledger_revision);
end;
$$;

-- ---------------------------------------------------------------- undo a wrongly debited visit
create or replace function public.revert_visit_package_use(p_biz_id uuid,p_actor_id uuid,p_use_id uuid,p_reason text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_booking_id uuid; v_use record; v_reason text; v_remaining integer;
begin
    if coalesce(nullif(current_setting('role',true),'none'),session_user) not in ('service_role','postgres','supabase_admin') then
        raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
    end if;
    if p_biz_id is null or p_use_id is null then raise exception using errcode='P0002',message='PACKAGE_USE_NOT_FOUND'; end if;
    if not public.finance_can_manage_business(p_actor_id,p_biz_id) then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    v_reason:=btrim(coalesce(p_reason,''));
    if length(v_reason)<3 or length(v_reason)>500 then raise exception using errcode='22023',message='PACKAGE_REVERT_REASON_REQUIRED'; end if;
    -- Lock order of save/close: the booking first, then the package.
    select u.booking_id into v_booking_id from public.client_visit_package_uses u where u.id=p_use_id;
    if v_booking_id is not null then perform 1 from public.bookings where id=v_booking_id for update; end if;
    select u.id,u.booking_id,u.reverted_at,u.client_visit_package_id as package_id into v_use
      from public.client_visit_package_uses u
      join public.client_visit_packages cvp on cvp.id=u.client_visit_package_id
      join public.visit_package_plans p on p.id=cvp.plan_id
     where u.id=p_use_id and p.biz_id=p_biz_id
     for update of u,cvp;
    if not found then raise exception using errcode='P0002',message='PACKAGE_USE_NOT_FOUND'; end if;
    if v_use.reverted_at is not null then
        select remaining_visits into v_remaining from public.client_visit_packages where id=v_use.package_id;
        return jsonb_build_object('useId',v_use.id,'packageId',v_use.package_id,'remainingVisits',v_remaining,'alreadyReverted',true);
    end if;
    -- A closed shift already counted the visit; its money is not edited after the close.
    if v_use.booking_id is not null and exists(select 1 from public.staff_shift_items i join public.staff_shifts sh on sh.id=i.shift_id
        where i.booking_id=v_use.booking_id and sh.status='closed') then
        raise exception using errcode='22023',message='PACKAGE_USE_SHIFT_CLOSED';
    end if;
    update public.client_visit_packages
       set remaining_visits=case when visits_total is null then remaining_visits+1 else least(visits_total,remaining_visits+1) end
     where id=v_use.package_id
     returning remaining_visits into v_remaining;
    update public.client_visit_package_uses
       set reverted_at=now(),reverted_by=p_actor_id,revert_reason=v_reason
     where id=v_use.id;
    -- The booking returns to its catalog price; the kept use row stops a second automatic debit.
    if v_use.booking_id is not null then
        update public.bookings set subscription_applied=null
         where id=v_use.booking_id and subscription_applied->>'client_visit_package_id'=v_use.package_id::text;
    end if;
    return jsonb_build_object('useId',v_use.id,'packageId',v_use.package_id,'remainingVisits',v_remaining,'alreadyReverted',false);
end;
$$;

-- ---------------------------------------------------------------- owner report
create or replace function public.read_visit_package_finance(p_biz_id uuid,p_actor_id uuid,p_date_from date,p_date_to date,p_branch_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_result jsonb; v_tz text; v_today date;
begin
    if coalesce(nullif(current_setting('role',true),'none'),session_user) not in ('service_role','postgres','supabase_admin') then
        raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
    end if;
    if p_biz_id is null or p_date_from is null or p_date_to is null or p_date_to<p_date_from or p_date_to-p_date_from>366 then
        raise exception using errcode='22023',message='REPORT_SCOPE_OR_RANGE_INVALID';
    end if;
    if not public.finance_can_manage_business(p_actor_id,p_biz_id) then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    if p_branch_id is not null and not exists(select 1 from public.branches where id=p_branch_id and biz_id=p_biz_id) then
        raise exception using errcode='42501',message='REPORT_SCOPE_INVALID';
    end if;
    v_tz:=public.finance_business_timezone(p_biz_id);
    v_today:=(statement_timestamp() at time zone v_tz)::date;
    with pk as materialized (
        select cvp.id,cvp.client_id,cvp.client_name,cvp.sale_price,cvp.payment_method,cvp.branch_id,cvp.visits_total,
            cvp.remaining_visits,cvp.valid_until,cvp.purchased_at,cvp.sold_by,p.name_ru as plan_name
        from public.client_visit_packages cvp join public.visit_package_plans p on p.id=cvp.plan_id
        where p.biz_id=p_biz_id and (p_branch_id is null or cvp.branch_id=p_branch_id)
    ), used as (
        select u.client_visit_package_id as package_id,coalesce(sum(u.visit_amount) filter (where u.reverted_at is null),0) as amount
        from public.client_visit_package_uses u join pk on pk.id=u.client_visit_package_id
        group by u.client_visit_package_id
    ), sales as (
        select pk.* from pk where pk.sale_price is not null and (pk.purchased_at at time zone v_tz)::date between p_date_from and p_date_to
    ), balance as (
        select pk.id,pk.remaining_visits,pk.valid_until,greatest(0,pk.sale_price-coalesce(used.amount,0)) as left_amount
        from pk left join used on used.package_id=pk.id
        where pk.sale_price is not null and pk.remaining_visits>0
    ), period_uses as (
        select u.id,u.client_visit_package_id as package_id,u.booking_id,u.used_at,u.visit_amount,u.reverted_at,u.revert_reason,
            u.reverted_by,pk.client_id,pk.client_name,pk.plan_name,pk.sale_price is not null as prepaid
        from public.client_visit_package_uses u join pk on pk.id=u.client_visit_package_id
        where (u.used_at at time zone v_tz)::date between p_date_from and p_date_to
        order by u.used_at desc,u.id limit 500
    )
    select jsonb_build_object('dateFrom',p_date_from,'dateTo',p_date_to,'branchId',p_branch_id,
        'sales',jsonb_build_object(
            'count',(select count(*) from sales),
            'total',coalesce((select sum(sale_price) from sales),0),
            'cash',coalesce((select sum(sale_price) from sales where payment_method='cash'),0),
            'card',coalesce((select sum(sale_price) from sales where payment_method='card'),0),
            'transfer',coalesce((select sum(sale_price) from sales where payment_method='transfer'),0)),
        'advanceRemaining',coalesce((select sum(left_amount) from balance where valid_until>=v_today),0),
        'advancePackages',(select count(*) from balance where valid_until>=v_today),
        'expiredUnused',coalesce((select sum(left_amount) from balance where valid_until<v_today),0),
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

-- ---------------------------------------------------------------- cash report (replaces 20261218090000)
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
    ), lines as (
        select s.branch_id,i.payment_method,coalesce(i.service_amount,0)+coalesce(i.consumables_amount,0) as amount,
            coalesce(i.tip_amount,0) as tip
        from shifts s join public.staff_shift_items i on i.shift_id=s.id
    ), payouts as materialized (
        select coalesce(p.branch_id,st.branch_id) as branch_id,p.amount
        from public.staff_payouts p join public.staff st on st.id=p.staff_id and st.biz_id=p.biz_id
        where p.biz_id=p_biz_id and p.method='cash' and (p.paid_at at time zone v_tz)::date=p_date
    ), package_sales as materialized (
        select cvp.branch_id,cvp.sale_price,cvp.payment_method
        from public.client_visit_packages cvp join public.visit_package_plans pl on pl.id=cvp.plan_id
        where pl.biz_id=p_biz_id and cvp.sale_price is not null and (cvp.purchased_at at time zone v_tz)::date=p_date
    ), per_branch as (
        select b.id,b.name,
            coalesce((select sum(amount) from lines l where l.branch_id=b.id and l.payment_method='cash'),0) as cash,
            coalesce((select sum(amount) from lines l where l.branch_id=b.id and l.payment_method='card'),0) as card,
            coalesce((select sum(amount) from lines l where l.branch_id=b.id and l.payment_method='transfer'),0) as transfer,
            coalesce((select sum(amount) from lines l where l.branch_id=b.id and l.payment_method='package'),0) as package_amount,
            (select count(*) from lines l where l.branch_id=b.id and l.payment_method='package') as package_visits,
            coalesce((select sum(tip) from lines l where l.branch_id=b.id),0) as tips,
            coalesce((select sum(amount) from payouts p where p.branch_id=b.id),0) as cash_payouts,
            coalesce((select sum(sale_price) from package_sales s where s.branch_id=b.id),0) as package_sales,
            coalesce((select sum(sale_price) from package_sales s where s.branch_id=b.id and s.payment_method='cash'),0) as package_sales_cash,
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
            'cashPayouts',cash_payouts,'packageSales',package_sales,'packageSalesCash',package_sales_cash,
            'expectedCash',cash+package_sales_cash-cash_payouts,
            'linesCount',lines_count,'shiftsCount',shifts_count,'openShifts',open_shifts) order by name,id),'[]'::jsonb))
        into v_result from per_branch;
    -- Package sales recorded without a branch (a business with several branches and a plan for all of them).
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

revoke all on function public.revert_visit_package_use(uuid,uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.read_visit_package_finance(uuid,uuid,date,date,uuid) from public,anon,authenticated;
grant execute on function public.revert_visit_package_use(uuid,uuid,uuid,text) to service_role;
grant execute on function public.read_visit_package_finance(uuid,uuid,date,date,uuid) to service_role;

commit;
