-- One money formula for a shift (audit 2026-12-21, A6; docs/FINANCE_RULES.md).
-- The shares were computed in two places: saving the rows did it in SQL, while closing a shift and correcting its
-- hours stored the amounts the site had computed in TypeScript. Now private.shift_money is the only formula that
-- writes money; packages/core-domain/src/finance/shift.ts shows the same numbers as a preview. Both are checked on
-- the same cases (scripts/fixtures/shift-money-cases.json).
--
-- The commands keep their signatures, so the site build before this migration works with it and the other way round:
-- the calculation is still required and its totals still have to match the saved rows.
-- Bodies are copies of the latest ones (supabase/generated/function-definitions.sql); the diff there is the change.
-- No table changes and no stored amount changes. Idempotent.
--
-- Rollback: restore the four bodies from the previous supabase/generated/function-definitions.sql, then
-- drop function private.shift_money(numeric, numeric, numeric, numeric, numeric, numeric, numeric);

create or replace function private.shift_money(
    p_total numeric,
    p_consumables numeric,
    p_discount numeric,
    p_percent_master numeric,
    p_percent_salon numeric,
    p_hours numeric,
    p_hourly_rate numeric,
    out total_amount numeric,
    out consumables_amount numeric,
    out percent_master numeric,
    out percent_salon numeric,
    out master_share numeric,
    out salon_share numeric,
    out guaranteed_amount numeric,
    out topup_amount numeric)
language plpgsql
immutable
set search_path = ''
as $$
declare v_pm numeric:=coalesce(p_percent_master,60); v_ps numeric:=coalesce(p_percent_salon,40); v_sum numeric; v_base numeric;
begin
    total_amount:=coalesce(p_total,0); consumables_amount:=coalesce(p_consumables,0);
    if v_pm<0 or v_pm::text in ('NaN','Infinity','-Infinity') then v_pm:=60; end if;
    if v_ps<0 or v_ps::text in ('NaN','Infinity','-Infinity') then v_ps:=40; end if;
    v_sum:=case when v_pm+v_ps=0 then 100 else v_pm+v_ps end;
    percent_master:=v_pm*100/v_sum; percent_salon:=v_ps*100/v_sum;
    -- The master's percent is taken from the price before the discount (the salon pays for promotions), in whole som.
    v_base:=round((total_amount+greatest(coalesce(p_discount,0),0))*v_pm/v_sum);
    guaranteed_amount:=case when p_hours>0 and p_hourly_rate>0 then round(p_hours*p_hourly_rate,2) else 0 end;
    topup_amount:=greatest(guaranteed_amount-v_base,0);
    master_share:=v_base+topup_amount;
    -- The rest goes to the salon, so master + salon = turnover + consumables. Negative when the salon pays the
    -- hourly minimum or a large discount out of its own money (FINANCE_RULES 7).
    salon_share:=total_amount-master_share+consumables_amount;
end;
$$;
revoke all on function private.shift_money(numeric, numeric, numeric, numeric, numeric, numeric, numeric) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.recompute_open_shift_totals(p_shift_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_shift public.staff_shifts%rowtype; v_staff record; v_total numeric; v_consumables numeric; v_discount numeric;
    v_pm numeric; v_ps numeric; v_money record;
begin
    select * into v_shift from public.staff_shifts where id = p_shift_id for update;
    if not found or v_shift.status <> 'open' then return; end if;
    select * into v_staff from public.staff where id = v_shift.staff_id;
    select coalesce(sum(service_amount),0), coalesce(sum(consumables_amount),0), coalesce(sum(discount_amount),0)
      into v_total, v_consumables, v_discount from public.staff_shift_items where shift_id = p_shift_id;
    if private.shift_uses_own_terms(v_shift) then
        v_pm:=v_shift.percent_master; v_ps:=v_shift.percent_salon;
    else
        v_pm:=v_staff.percent_master; v_ps:=v_staff.percent_salon;
    end if;
    select * into v_money from private.shift_money(v_total,v_consumables,v_discount,v_pm,v_ps,null,null);
    update public.staff_shifts set total_amount=v_total, consumables_amount=v_consumables, discount_amount=v_discount,
        percent_master=v_money.percent_master, percent_salon=v_money.percent_salon,
        master_share=v_money.master_share, salon_share=v_money.salon_share
     where id = p_shift_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_staff_shift_command_internal_v1(p_staff_id uuid, p_biz_id uuid, p_shift_date date, p_items jsonb, p_actor_id uuid DEFAULT NULL::uuid, p_allow_create boolean DEFAULT false, p_expected_revision bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_actor uuid; v_staff record; v_shift public.staff_shifts%rowtype;
    v_item jsonb; v_items jsonb:='[]'; v_id uuid; v_booking_id uuid; v_booking record;
    v_amount numeric; v_consumables numeric; v_tip numeric; v_method text; v_total numeric; v_total_consumables numeric;
    v_total_discount numeric; v_total_tips numeric;
    v_pm numeric; v_ps numeric; v_money record; v_name text; v_service text;
    v_ids uuid[]:='{}'; v_booking_ids uuid[]:='{}'; v_position integer:=0; v_existing_count integer; v_written integer;
    v_prices jsonb:='{}'; v_price numeric; v_discounts jsonb:='{}'; v_packages jsonb:='{}'; v_prepaid boolean;
    v_pending uuid[]:='{}'; v_settled boolean;
    -- 20261226090400 (R4): the amount each booking line is being saved with, as the promotion base, and the
    -- amounts the master typed anew (not the echo of a saved benefit price).
    v_bases jsonb:='{}'; v_typed jsonb:='{}'; v_existing record; v_promo jsonb; v_new_final numeric;
    -- 20261227090000: per booking the benefit facts of its line (final, discount, package part, base, package only).
    v_lines jsonb:='{}'; v_line jsonb;
    -- 20261227090200 (S6): per booking the package chosen for a re-debit after a revert (shift item "packageId").
    v_requested jsonb:='{}'; v_req uuid;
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
    if v_shift.status<>'open' then raise exception using errcode='PT409',message='SHIFT_CLOSED'; end if;
    if p_expected_revision is not null and v_shift.ledger_revision<>p_expected_revision then
        raise exception using errcode='PT409',message='SHIFT_STALE';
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
        if v_booking_id is not null then
            select benefit_price,discount_amount,benefit_base into v_existing from public.staff_shift_items where id=v_id and shift_id=v_shift.id;
            if v_existing.benefit_price is not null and v_amount=v_existing.benefit_price then
                -- 20261227090000: the base the benefit was priced on (a prepaid line's price is not its base).
                v_bases:=v_bases||jsonb_build_object(v_booking_id::text,
                    coalesce(v_existing.benefit_base,v_existing.benefit_price+coalesce(v_existing.discount_amount,0)));
            elsif v_amount>0 then
                v_bases:=v_bases||jsonb_build_object(v_booking_id::text,v_amount);
                v_typed:=v_typed||jsonb_build_object(v_booking_id::text,v_amount);
            else
                v_bases:=v_bases||jsonb_build_object(v_booking_id::text,null);
            end if;
            -- S6: "packageId" chooses the package of a re-debit (a package of this business); absent keeps the saved choice.
            if v_item ? 'packageId' then
                if nullif(v_item->>'packageId','') is not null
                    and (v_item->>'packageId')!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
                    raise exception using errcode='22023',message='SHIFT_ITEMS_INVALID';
                end if;
                v_req:=nullif(v_item->>'packageId','')::uuid;
            else
                v_req:=(select package_requested_id from public.staff_shift_items where id=v_id and shift_id=v_shift.id);
            end if;
            if v_req is not null and not exists(select 1 from public.client_visit_packages c
                join public.visit_package_plans pl on pl.id=c.plan_id where c.id=v_req and pl.biz_id=p_biz_id) then
                raise exception using errcode='22023',message='SHIFT_ITEMS_INVALID';
            end if;
            if v_req is not null then v_requested:=v_requested||jsonb_build_object(v_booking_id::text,v_req); end if;
        end if;
        if v_amount>0 or v_consumables>0 or v_tip>0 or v_booking_id is not null or v_name is not null
            or exists(select 1 from public.staff_shift_items where id=v_id and shift_id=v_shift.id) then
            v_items:=v_items||jsonb_build_array(jsonb_build_object('id',v_id,'booking_id',v_booking_id,
                'client_name',v_name,'service_name',v_service,'service_amount',v_amount,'consumables_amount',v_consumables,
                'tip_amount',v_tip,'payment_method',v_method,
                'package_requested_id',case when v_booking_id is not null then v_requested->>(v_booking_id::text) end,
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
    -- always rolled back. The benefit (catalog - price) is the row's discount; only a prepaid package
    -- visit makes the row's payment method "package" (20261220090000: a discount card keeps the
    -- client's method).
    for v_booking_id in select unnest(v_booking_ids) order by 1 loop
        select * into v_booking from public.bookings where id=v_booking_id;
        -- R4: a settled promotion follows a new amount the master typed on the open shift; never the catalog.
        if v_booking.subscription_applied is null and v_booking.promotion_applied is not null and v_typed ? (v_booking_id::text)
            and (v_typed->>(v_booking_id::text))::numeric is distinct from (v_booking.promotion_applied->>'final_amount')::numeric then
            v_amount:=(v_typed->>(v_booking_id::text))::numeric;
            v_new_final:=case when v_booking.promotion_applied->>'promotion_type'='free_after_n_visits' then 0
                else round(v_amount*(100-least(greatest(coalesce((v_booking.promotion_applied->>'discount_percent')::numeric,0),0),100))/100,2) end;
            v_promo:=v_booking.promotion_applied||jsonb_build_object('original_amount',v_amount,'final_amount',v_new_final,
                'discount_amount',v_amount-v_new_final);
            update public.bookings set promotion_applied=v_promo where id=v_booking_id returning * into v_booking;
            update public.client_promotion_usage set usage_data=coalesce(usage_data,'{}'::jsonb)
                ||jsonb_build_object('original_amount',v_amount,'final_amount',v_new_final,'rebased_at',now())
             where booking_id=v_booking_id;
        -- 20261227090000 (M4): a settled package benefit follows a new amount the master typed, as R4 does.
        elsif v_booking.subscription_applied is not null and v_typed ? (v_booking_id::text)
            and (v_typed->>(v_booking_id::text))::numeric is distinct from (v_booking.subscription_applied->>'final_amount')::numeric then
            perform private.rebase_visit_package_benefit(v_booking_id,(v_typed->>(v_booking_id::text))::numeric);
            select * into v_booking from public.bookings where id=v_booking_id;
        end if;
        -- A prepaid visit: discount 0, its value is the line's package part; a card: base - price; a promotion:
        -- original - final (R4, P13).
        v_line:=private.booking_line_benefit(v_booking_id);
        if v_line is not null then
            v_lines:=v_lines||jsonb_build_object(v_booking_id::text,v_line);
        elsif v_booking.status not in ('paid','no_show')
            or (v_requested ? (v_booking_id::text) and private.visit_package_retry_due(v_booking_id)) then
            -- M2/S6 (20261227090200): a paid booking whose wrong package visit was reverted is settled again only
            -- from the package chosen on its line; without a choice it stays at the normal price.
            v_pending:=array_append(v_pending,v_booking_id);
        end if;
    end loop;
    -- 20261220090000: every unsettled booking of the ledger is settled in ONE subtransaction, in the
    -- close's order (booking id), and rolled back once: a booking sees the package visits and promotion
    -- uses the bookings before it take, exactly as the close will. A booking whose settlement fails keeps
    -- the entered amount (the close, which settles for real, reports it); a race on a package or a lock
    -- wait is retryable and fails the save.
    if cardinality(v_pending)>0 then
        begin
            -- Rolled back with this subtransaction (R4): the promotion is priced on the amounts being saved.
            perform set_config('kezek.promotion_base',v_bases::text,true);
            foreach v_booking_id in array v_pending loop
                v_settled:=true;
                begin
                    if exists(select 1 from public.bookings where id=v_booking_id and status='paid') then
                        perform private.reapply_visit_package(v_booking_id,(v_requested->>(v_booking_id::text))::uuid);
                    else
                        perform public.update_booking_status_with_promotion(v_booking_id,'paid');
                    end if;
                exception when others then
                    if sqlstate in ('PT409','40001','40P01','55P03','57014') then raise; end if;
                    v_settled:=false;
                end;
                if v_settled then
                    v_line:=private.booking_line_benefit(v_booking_id);
                    if v_line is not null then v_lines:=v_lines||jsonb_build_object(v_booking_id::text,v_line); end if;
                end if;
            end loop;
            raise exception using errcode='P0001',message='SHIFT_PRICE_PREVIEW_ROLLBACK';
        exception when others then
            if sqlerrm<>'SHIFT_PRICE_PREVIEW_ROLLBACK' then raise; end if;
        end;
    end if;

    delete from public.staff_shift_items s where s.shift_id=v_shift.id
        and not exists(select 1 from jsonb_array_elements(v_items) i where (i->>'id')::uuid=s.id);
    -- A row whose benefit no longer applies but still carries the benefit price the client echoed back
    -- returns to the price before the benefit (20261227090000, M1: the base it was priced on - the typed
    -- amount or the catalog - never a prepaid visit's value), else the booking's catalog price.
    -- A prepaid visit is the row's package part (package_amount); the row is "package" only when the package
    -- covers all of it, otherwise it keeps the client's method for the other services (H1).
    insert into public.staff_shift_items(id,shift_id,client_name,service_name,service_amount,consumables_amount,booking_id,created_at,
        benefit_price,tip_amount,payment_method,discount_amount,package_amount,benefit_base,package_requested_id)
    select i.id,v_shift.id,i.client_name,i.service_name,
        case when v_lines ? (i.booking_id::text) then (v_lines->(i.booking_id::text)->>'final')::numeric
            when e.benefit_price is not null and e.booking_id is not null and i.service_amount=e.benefit_price
                then coalesce(nullif(e.benefit_base,0),
                    case when e.payment_method<>'package' and coalesce(e.package_amount,0)=0 then nullif(e.benefit_price+coalesce(e.discount_amount,0),0) end,
                    nullif(private.booking_catalog_amount(e.booking_id),0),i.service_amount)
            else i.service_amount end,
        i.consumables_amount,i.booking_id,i.created_at,(v_lines->(i.booking_id::text)->>'final')::numeric,
        i.tip_amount,
        case when coalesce((v_lines->(i.booking_id::text)->>'package_only')::boolean,false) then 'package'
            when i.payment_method='package' then 'cash' else i.payment_method end,
        coalesce((v_lines->(i.booking_id::text)->>'discount')::numeric,0),
        coalesce((v_lines->(i.booking_id::text)->>'package_amount')::numeric,0),
        (v_lines->(i.booking_id::text)->>'base')::numeric,
        i.package_requested_id
    from jsonb_to_recordset(v_items) as i(id uuid,client_name text,service_name text,service_amount numeric,consumables_amount numeric,
        booking_id uuid,created_at timestamptz,tip_amount numeric,payment_method text,package_requested_id uuid)
    left join public.staff_shift_items e on e.id=i.id and e.shift_id=v_shift.id
    on conflict(id) do update set client_name=excluded.client_name,service_name=excluded.service_name,
        service_amount=excluded.service_amount,consumables_amount=excluded.consumables_amount,booking_id=excluded.booking_id,
        benefit_price=excluded.benefit_price,tip_amount=excluded.tip_amount,payment_method=excluded.payment_method,
        discount_amount=excluded.discount_amount,package_amount=excluded.package_amount,benefit_base=excluded.benefit_base,
        package_requested_id=excluded.package_requested_id
    where public.staff_shift_items.shift_id=v_shift.id;
    get diagnostics v_written=row_count;
    if v_written<>jsonb_array_length(v_items) then raise exception using errcode='42501',message='SHIFT_ITEM_SCOPE'; end if;

    select coalesce(sum(service_amount),0),coalesce(sum(consumables_amount),0),coalesce(sum(discount_amount),0),coalesce(sum(tip_amount),0)
        into v_total,v_total_consumables,v_total_discount,v_total_tips
        from public.staff_shift_items where shift_id=v_shift.id;
    -- Terms frozen at open (or the split a reopened shift was closed with); the staff card may have changed since.
    if private.shift_uses_own_terms(v_shift) then
        v_pm:=v_shift.percent_master; v_ps:=v_shift.percent_salon;
    else
        v_pm:=v_staff.percent_master; v_ps:=v_staff.percent_salon;
    end if;
    -- An open shift has no guarantee yet: the hours are known at the close.
    select * into v_money from private.shift_money(v_total,v_total_consumables,v_total_discount,v_pm,v_ps,null,null);
    update public.staff_shifts set total_amount=v_total,consumables_amount=v_total_consumables,
        discount_amount=v_total_discount,tips_amount=v_total_tips,
        percent_master=v_money.percent_master,percent_salon=v_money.percent_salon,
        master_share=v_money.master_share,salon_share=v_money.salon_share
        where id=v_shift.id returning * into v_shift;
    return jsonb_build_object('ok',true,'shift_id',v_shift.id,'revision',v_shift.ledger_revision);
end;
$function$;

CREATE OR REPLACE FUNCTION public.close_staff_shift_command(p_shift_id uuid, p_actor_id uuid, p_expected_revision bigint, p_expected_settings jsonb, p_calculation jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET statement_timeout TO '10s'
 SET lock_timeout TO '2s'
AS $function$
declare v_shift public.staff_shifts%rowtype; v_staff record; v_booking record; v_result jsonb; v_total numeric; v_consumables numeric;
    v_discount numeric; v_settings jsonb; v_closed jsonb; v_money record;
begin
    -- Only the trusted backend closes a shift. Its calculation is a preview: the totals must match the saved
    -- rows, and the shares are computed here (private.shift_money).
    if auth.role() is distinct from 'service_role' then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    select s.* into v_staff from public.staff s join public.staff_shifts sh on sh.staff_id=s.id where sh.id=p_shift_id for update of s;
    select * into v_shift from public.staff_shifts where id=p_shift_id for update;
    if not found then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    perform public.assert_finance_access(v_shift.biz_id,v_shift.staff_id,p_actor_id);
    if v_shift.status='closed' then return jsonb_build_object('ok',true,'action','already_closed','shift',to_jsonb(v_shift)); end if;
    if v_shift.status<>'open' then raise exception using errcode='PT409',message='SHIFT_CLOSED'; end if;
    if p_expected_revision is null or v_shift.ledger_revision<>p_expected_revision then
        raise exception using errcode='PT409',message='SHIFT_STALE';
    end if;
    -- The settings the close snapshot reported (read_staff_shift_close_snapshot): terms frozen at open
    -- (or the split a reopened shift was closed with), otherwise the staff card.
    if private.shift_uses_own_terms(v_shift) then
        v_settings:=jsonb_build_object('percent_master',round(v_shift.percent_master,6),'percent_salon',round(v_shift.percent_salon,6),
            'hourly_rate',v_shift.hourly_rate);
    else
        v_settings:=jsonb_build_object('percent_master',v_staff.percent_master,'percent_salon',v_staff.percent_salon,'hourly_rate',v_staff.hourly_rate);
    end if;
    if v_settings is distinct from p_expected_settings then raise exception using errcode='PT409',message='SHIFT_SETTINGS_CHANGED'; end if;
    if jsonb_typeof(p_calculation) is distinct from 'object' then raise exception using errcode='22023',message='SHIFT_CALCULATION_INVALID'; end if;
    if (p_calculation->>'closedAt')::timestamptz < (v_shift.shift_date::timestamp at time zone public.finance_business_timezone(v_shift.biz_id))
        or (p_calculation->>'closedAt')::timestamptz > ((v_shift.shift_date+1)::timestamp at time zone public.finance_business_timezone(v_shift.biz_id))
        or (v_shift.opened_at is not null and (v_shift.opened_at < (v_shift.shift_date::timestamp at time zone public.finance_business_timezone(v_shift.biz_id))
            or v_shift.opened_at > (p_calculation->>'closedAt')::timestamptz)) then
        raise exception using errcode='22023',message='SHIFT_TIME_OUTSIDE_LOCAL_DAY';
    end if;
    if exists(select 1 from public.staff_shift_items where shift_id=p_shift_id) then
        select sum(service_amount),sum(consumables_amount),sum(discount_amount) into v_total,v_consumables,v_discount
            from public.staff_shift_items where shift_id=p_shift_id;
        if v_total is distinct from (p_calculation->>'totalAmount')::numeric or v_consumables is distinct from (p_calculation->>'totalConsumables')::numeric
            -- The master's share is computed from turnover + discount (20261216090000): a calculation that
            -- carries the discount must have seen the saved one.
            or (p_calculation ? 'totalDiscount' and v_discount is distinct from (p_calculation->>'totalDiscount')::numeric) then
            raise exception using errcode='PT409',message='SHIFT_STALE';
        end if;
    end if;
    -- Validate every persisted relationship under the same transaction before finalizing.
    if exists(select 1 from public.staff_shift_items i left join public.bookings b on b.id=i.booking_id
        where i.shift_id=p_shift_id and i.booking_id is not null and (b.id is null or b.biz_id<>v_shift.biz_id
            or b.staff_id<>v_shift.staff_id or (b.start_at at time zone public.finance_business_timezone(v_shift.biz_id))::date<>v_shift.shift_date)) then
        raise exception using errcode='42501',message='SHIFT_BOOKING_SCOPE';
    end if;
    -- The booking history names who closed the shift (20261231200000); the forgotten-shift cron has no actor: «system».
    perform set_config('kezek.booking_actor',coalesce(p_actor_id::text,''),true);
    for v_booking in select b.* from public.bookings b where (b.biz_id=v_shift.biz_id and b.staff_id=v_shift.staff_id
        and (b.start_at at time zone public.finance_business_timezone(v_shift.biz_id))::date=v_shift.shift_date)
        or exists(select 1 from public.staff_shift_items i where i.shift_id=p_shift_id and i.booking_id=b.id)
        order by b.id for update loop
        if p_actor_id is null and v_booking.status in ('paid','confirmed')
            and not exists(select 1 from public.staff_shift_items where shift_id=p_shift_id) then
            raise exception using errcode='PT409',message='SHIFT_NEEDS_REVIEW';
        end if;
        if exists(select 1 from public.staff_shift_items where shift_id=p_shift_id and booking_id=v_booking.id) then
            if v_booking.status='cancelled' then raise exception using errcode='22023',message='SHIFT_BOOKING_CANCELLED'; end if;
            if v_booking.biz_id is distinct from v_shift.biz_id or v_booking.staff_id is distinct from v_shift.staff_id
                or (v_booking.start_at at time zone public.finance_business_timezone(v_shift.biz_id))::date is distinct from v_shift.shift_date then
                raise exception using errcode='42501',message='SHIFT_BOOKING_SCOPE';
            end if;
            if v_booking.status not in ('paid','no_show') then perform public.update_booking_status_with_promotion(v_booking.id,'paid');
            -- M2/S6 (20261227090200): a paid booking whose wrong package visit was reverted is settled again only from
            -- the package chosen on its line (the save previewed it); without a choice it stays at the normal price.
            elsif private.visit_package_retry_due(v_booking.id) then
                perform private.reapply_visit_package(v_booking.id,(select i.package_requested_id from public.staff_shift_items i
                    where i.shift_id=p_shift_id and i.booking_id=v_booking.id limit 1));
            end if;
        elsif v_booking.status='hold' then
            perform public.update_booking_status_no_check(v_booking.id,'no_show');
        end if;
    end loop;
    perform set_config('kezek.booking_actor','',true);
    -- The settlement must give the price the rows show: a benefit the save did not see, or a previewed
    -- benefit that no longer applies (benefit_price, 20261215090000), stops the close.
    if exists(select 1 from public.staff_shift_items i join public.bookings b on b.id=i.booking_id where i.shift_id=p_shift_id
        and ((coalesce(b.subscription_applied,b.promotion_applied)->>'final_amount' is not null
            and i.service_amount is distinct from (coalesce(b.subscription_applied,b.promotion_applied)->>'final_amount')::numeric)
          or (i.benefit_price is not null
            and i.benefit_price is distinct from (coalesce(b.subscription_applied,b.promotion_applied)->>'final_amount')::numeric))) then
        raise exception using errcode='PT409',message='SHIFT_PRICING_CHANGED';
    end if;
    select * into v_money from private.shift_money(
        coalesce(v_total,(p_calculation->>'totalAmount')::numeric),coalesce(v_consumables,(p_calculation->>'totalConsumables')::numeric),
        coalesce(v_discount,(p_calculation->>'totalDiscount')::numeric),
        (v_settings->>'percent_master')::numeric,(v_settings->>'percent_salon')::numeric,
        (p_calculation->>'hoursWorked')::numeric,(v_settings->>'hourly_rate')::numeric);
    v_result:=public.close_staff_shift_safe(p_shift_id,
        v_money.total_amount,v_money.consumables_amount,v_money.percent_master,v_money.percent_salon,
        v_money.master_share,v_money.salon_share,
        (p_calculation->>'hoursWorked')::numeric,(v_settings->>'hourly_rate')::numeric,
        v_money.guaranteed_amount,v_money.topup_amount,
        (p_calculation->>'closedAt')::timestamptz);
    -- The legacy function catches SQL exceptions. Re-raise so earlier attendance/package writes roll back too.
    if v_result->>'ok' is distinct from 'true' then raise exception using errcode='P0001',message='SHIFT_CLOSE_FAILED'; end if;
    -- The forgotten-shift cron closes without an actor: the owner and the master see «проверьте часы».
    update public.staff_shifts sh set auto_closed=(p_actor_id is null) where sh.id=p_shift_id and sh.auto_closed is distinct from (p_actor_id is null)
        returning to_jsonb(sh.*) into v_closed;
    if v_closed is not null then v_result:=v_result||jsonb_build_object('shift',v_closed); end if;
    return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.adjust_closed_shift_hours_command(p_shift_id uuid, p_biz_id uuid, p_actor_id uuid, p_expected_revision bigint, p_hours_worked numeric, p_calculation jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET lock_timeout TO '5s'
AS $function$
declare v_shift public.staff_shifts%rowtype; v_tz text; v_day_hours numeric; v_key text; v_money record;
    v_role text:=coalesce(nullif(current_setting('role',true),'none'),session_user);
begin
    if v_role not in ('service_role','postgres','supabase_admin') or p_actor_id is null
        or not public.finance_can_manage_business(p_actor_id,p_biz_id) then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    perform st.id from public.staff st join public.staff_shifts sh on sh.staff_id=st.id
        where sh.id=p_shift_id and sh.biz_id=p_biz_id and st.biz_id=p_biz_id for update of st;
    if not found then raise exception using errcode='P0002',message='SHIFT_NOT_FOUND'; end if;
    select * into v_shift from public.staff_shifts where id=p_shift_id and biz_id=p_biz_id for update;
    if v_shift.status<>'closed' or p_expected_revision is distinct from v_shift.ledger_revision then
        raise exception using errcode='PT409',message='SHIFT_STALE_OR_REOPENED';
    end if;
    v_tz:=public.finance_business_timezone(p_biz_id);
    v_day_hours:=extract(epoch from ((v_shift.shift_date+1)::timestamp at time zone v_tz)-(v_shift.shift_date::timestamp at time zone v_tz))/3600;
    if p_hours_worked is null or p_hours_worked::text in ('NaN','Infinity','-Infinity') or p_hours_worked<0 or p_hours_worked>v_day_hours then
        raise exception using errcode='22023',message='SHIFT_HOURS_OUTSIDE_LOCAL_DAY';
    end if;
    if jsonb_typeof(p_calculation) is distinct from 'object' then raise exception using errcode='22023',message='SHIFT_CALCULATION_REQUIRED'; end if;
    foreach v_key in array array['totalAmount','totalConsumables','guaranteedAmount','topupAmount','finalMasterShare','finalSalonShare'] loop
        if jsonb_typeof(p_calculation->v_key) is distinct from 'number'
            -- The salon share may be negative (20261216090000); every other amount is not.
            or (v_key<>'finalSalonShare' and (p_calculation->>v_key)::numeric<0)
            or (p_calculation->>v_key)::numeric::text in ('NaN','Infinity','-Infinity') then raise exception using errcode='22023',message='SHIFT_CALCULATION_INVALID'; end if;
    end loop;
    -- The calculation is the preview the manager saw; the amounts are computed here (private.shift_money).
    -- Every shift UPDATE and every ledger write bumps revision, so that input snapshot cannot silently change.
    if (p_calculation->>'totalAmount')::numeric is distinct from coalesce(v_shift.total_amount,0)
        or (p_calculation->>'totalConsumables')::numeric is distinct from coalesce(v_shift.consumables_amount,0)
        or (p_calculation ? 'totalDiscount' and (p_calculation->>'totalDiscount')::numeric is distinct from coalesce(v_shift.discount_amount,0)) then
        raise exception using errcode='PT409',message='SHIFT_CALCULATION_CHANGED';
    end if;
    -- A manager set the hours: the «closed automatically, check the hours» note is answered.
    select * into v_money from private.shift_money(v_shift.total_amount,v_shift.consumables_amount,v_shift.discount_amount,
        v_shift.percent_master,v_shift.percent_salon,p_hours_worked,v_shift.hourly_rate);
    update public.staff_shifts set hours_worked=p_hours_worked,
        guaranteed_amount=v_money.guaranteed_amount,topup_amount=v_money.topup_amount,
        master_share=v_money.master_share,salon_share=v_money.salon_share,
        auto_closed=false
        where id=p_shift_id returning * into v_shift;
    perform public.update_shift_aggregates(v_shift.staff_id,v_shift.biz_id,v_shift.shift_date,0,0,0,0,0,0);
    return jsonb_build_object('ok',true,'shift',to_jsonb(v_shift));
end;
$function$;
