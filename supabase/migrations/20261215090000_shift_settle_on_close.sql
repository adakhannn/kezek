-- Group A finance fixes (owner-approved 2026-12-05).
--
-- 1. Saving the shift ledger no longer settles bookings. Before, every draft autosave of a row linked to
--    a booking marked the booking paid ("Выполнено") and debited a visit package or used a promotion
--    (20261110113000, save loop). Deleting the row afterwards, or a typo in the client, left the visit
--    debited without a shift row. Now only close_staff_shift_command settles bookings, which it already
--    did. Save stores the price the close will charge: the benefit price of an already settled booking,
--    otherwise a preview from the same pricing functions run in a subtransaction that is rolled back.
--    The price is kept in the new column staff_shift_items.benefit_price, and the close raises
--    SHIFT_PRICING_CHANGED when its real settlement differs from it, including a benefit that no longer
--    applies (another booking used the last package visit in between). The next save refreshes the
--    price; a row still showing a vanished benefit price goes back to the booking's catalog price.
--    Removing a saved row linked to a booking stays allowed in SQL: nothing is settled before the close
--    (the website and the app hide the delete button of booking rows). cancel_booking still refuses a
--    booking that has a shift row (BOOKING_FINANCIAL_REVERSAL_REQUIRED, 20261125150000).
-- 2. A reopened shift (staff_shifts.reopened_at) is recalculated with the split and hourly rate saved on
--    it: save keeps its percent_master/percent_salon, read_staff_shift_close_snapshot reports them and
--    close_staff_shift_command checks the same values. Before, the current staff card was used, so a
--    changed percent rewrote an old day.
--
-- Rollback: re-run the three function definitions from 20261110113000_shift_close_backlog.sql
-- (save_staff_shift_command_internal_v1, close_staff_shift_command) and
-- 20261125110000_reopened_shift_close_cap.sql (read_staff_shift_close_snapshot), then the close
-- timeouts below, then drop column staff_shift_items.benefit_price. No existing data is changed.
begin;

alter table public.staff_shift_items add column if not exists benefit_price numeric(12,2);
comment on column public.staff_shift_items.benefit_price is
    'Package or promotion price the last save showed for the linked booking; null when the amount is the one entered. The close refuses (SHIFT_PRICING_CHANGED) when the settlement gives another price.';

create or replace function public.save_staff_shift_command_internal_v1(
    p_staff_id uuid,p_biz_id uuid,p_shift_date date,p_items jsonb,
    p_actor_id uuid default null,p_allow_create boolean default false,p_expected_revision bigint default null
)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
    v_actor uuid; v_staff record; v_shift public.staff_shifts%rowtype;
    v_item jsonb; v_items jsonb:='[]'; v_id uuid; v_booking_id uuid; v_booking record;
    v_amount numeric; v_consumables numeric; v_total numeric; v_total_consumables numeric;
    v_pm numeric; v_ps numeric; v_sum numeric; v_master numeric; v_name text; v_service text;
    v_ids uuid[]:='{}'; v_booking_ids uuid[]:='{}'; v_position integer:=0; v_existing_count integer; v_written integer;
    v_prices jsonb:='{}'; v_price numeric;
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
        v_name:=nullif(btrim(v_item->>'clientName'),''); v_service:=nullif(btrim(v_item->>'serviceName'),'');
        if v_amount::text in ('NaN','Infinity','-Infinity') or v_consumables::text in ('NaN','Infinity','-Infinity')
            or v_amount<0 or v_consumables<0 or v_amount>100000000 or v_consumables>100000000
            or length(v_name)>200 or length(v_service)>200 then raise exception using errcode='22023',message='SHIFT_ITEMS_INVALID'; end if;
        if v_amount>0 or v_consumables>0 or v_booking_id is not null or v_name is not null
            or exists(select 1 from public.staff_shift_items where id=v_id and shift_id=v_shift.id) then
            v_items:=v_items||jsonb_build_array(jsonb_build_object('id',v_id,'booking_id',v_booking_id,
                'client_name',v_name,'service_name',v_service,'service_amount',v_amount,'consumables_amount',v_consumables,
                'created_at',now()+v_position*interval '1 millisecond'));
        end if;
        v_position:=v_position+1;
    end loop;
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
    -- Save never settles a booking: the visit is marked done and a package visit or promotion is used
    -- only by close_staff_shift_command. A row shows the price the close will charge: the benefit price
    -- of an already settled booking, otherwise the result of settling it in a subtransaction that is
    -- always rolled back (same functions as the close, no package debit, status or usage left behind).
    for v_booking_id in select unnest(v_booking_ids) order by 1 loop
        select * into v_booking from public.bookings where id=v_booking_id;
        v_price:=(coalesce(v_booking.subscription_applied,v_booking.promotion_applied)->>'final_amount')::numeric;
        if v_price is null and v_booking.status not in ('paid','no_show') then
            begin
                perform public.update_booking_status_with_promotion(v_booking_id,'paid');
                select (coalesce(subscription_applied,promotion_applied)->>'final_amount')::numeric into v_price
                    from public.bookings where id=v_booking_id;
                raise exception using errcode='P0001',message='SHIFT_PRICE_PREVIEW_ROLLBACK';
            exception when others then
                if sqlerrm<>'SHIFT_PRICE_PREVIEW_ROLLBACK' then
                    -- A race on the package or a lock wait is retryable; any other failure leaves the
                    -- entered amount, and the close (which settles for real) reports it.
                    if sqlstate in ('40001','40P01','55P03','57014') then raise; end if;
                    v_price:=null;
                end if;
            end;
        end if;
        if v_price is not null then v_prices:=v_prices||jsonb_build_object(v_booking_id::text,v_price); end if;
    end loop;

    delete from public.staff_shift_items s where s.shift_id=v_shift.id
        and not exists(select 1 from jsonb_array_elements(v_items) i where (i->>'id')::uuid=s.id);
    -- A row whose benefit no longer applies but still carries the benefit price the client echoed back
    -- returns to the booking's catalog price instead of keeping, say, a free package visit.
    insert into public.staff_shift_items(id,shift_id,client_name,service_name,service_amount,consumables_amount,booking_id,created_at,benefit_price)
    select i.id,v_shift.id,i.client_name,i.service_name,
        case when v_prices ? (i.booking_id::text) then (v_prices->>(i.booking_id::text))::numeric
            when e.benefit_price is not null and e.booking_id is not null and i.service_amount=e.benefit_price
                then coalesce(nullif(private.booking_catalog_amount(e.booking_id),0),i.service_amount)
            else i.service_amount end,
        i.consumables_amount,i.booking_id,i.created_at,(v_prices->>(i.booking_id::text))::numeric
    from jsonb_to_recordset(v_items) as i(id uuid,client_name text,service_name text,service_amount numeric,consumables_amount numeric,booking_id uuid,created_at timestamptz)
    left join public.staff_shift_items e on e.id=i.id and e.shift_id=v_shift.id
    on conflict(id) do update set client_name=excluded.client_name,service_name=excluded.service_name,
        service_amount=excluded.service_amount,consumables_amount=excluded.consumables_amount,booking_id=excluded.booking_id,
        benefit_price=excluded.benefit_price
    where public.staff_shift_items.shift_id=v_shift.id;
    get diagnostics v_written=row_count;
    if v_written<>jsonb_array_length(v_items) then raise exception using errcode='42501',message='SHIFT_ITEM_SCOPE'; end if;

    select coalesce(sum(service_amount),0),coalesce(sum(consumables_amount),0) into v_total,v_total_consumables
        from public.staff_shift_items where shift_id=v_shift.id;
    -- A reopened shift keeps the split it was closed with; the staff card may have changed since.
    if v_shift.reopened_at is not null and v_shift.percent_master is not null and v_shift.percent_salon is not null then
        v_pm:=v_shift.percent_master; v_ps:=v_shift.percent_salon;
    else
        v_pm:=coalesce(v_staff.percent_master,60); v_ps:=coalesce(v_staff.percent_salon,40);
    end if;
    if v_pm<0 or v_pm::text in ('NaN','Infinity','-Infinity') then v_pm:=60; end if;
    if v_ps<0 or v_ps::text in ('NaN','Infinity','-Infinity') then v_ps:=40; end if;
    v_sum:=case when v_pm+v_ps=0 then 100 else v_pm+v_ps end;
    v_master:=round(v_total*v_pm/v_sum);
    update public.staff_shifts set total_amount=v_total,consumables_amount=v_total_consumables,
        percent_master=v_pm*100/v_sum,percent_salon=v_ps*100/v_sum,
        master_share=v_master,salon_share=v_total-v_master+v_total_consumables
        where id=v_shift.id returning * into v_shift;
    return jsonb_build_object('ok',true,'shift_id',v_shift.id,'revision',v_shift.ledger_revision);
end;
$$;
create or replace function public.close_staff_shift_command(
    p_shift_id uuid,p_actor_id uuid,p_expected_revision bigint,p_expected_settings jsonb,p_calculation jsonb
)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_shift public.staff_shifts%rowtype; v_staff record; v_booking record; v_result jsonb; v_total numeric; v_consumables numeric; v_settings jsonb;
begin
    -- Only the trusted backend may submit a result computed by core-domain.
    if auth.role() is distinct from 'service_role' then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    select s.* into v_staff from public.staff s join public.staff_shifts sh on sh.staff_id=s.id where sh.id=p_shift_id for update of s;
    select * into v_shift from public.staff_shifts where id=p_shift_id for update;
    if not found then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    perform public.assert_finance_access(v_shift.biz_id,v_shift.staff_id,p_actor_id);
    if v_shift.status='closed' then return jsonb_build_object('ok',true,'action','already_closed','shift',to_jsonb(v_shift)); end if;
    if v_shift.status<>'open' then raise exception using errcode='40001',message='SHIFT_CLOSED'; end if;
    if p_expected_revision is null or v_shift.ledger_revision<>p_expected_revision then
        raise exception using errcode='40001',message='SHIFT_STALE';
    end if;
    -- The settings the close snapshot reported (read_staff_shift_close_snapshot): a reopened shift is
    -- recalculated with the percentages and hourly rate saved on it, not the current staff card.
    if v_shift.reopened_at is not null and v_shift.percent_master is not null and v_shift.percent_salon is not null then
        v_settings:=jsonb_build_object('percent_master',round(v_shift.percent_master,6),'percent_salon',round(v_shift.percent_salon,6),
            'hourly_rate',v_shift.hourly_rate);
    else
        v_settings:=jsonb_build_object('percent_master',v_staff.percent_master,'percent_salon',v_staff.percent_salon,'hourly_rate',v_staff.hourly_rate);
    end if;
    if v_settings is distinct from p_expected_settings then raise exception using errcode='40001',message='SHIFT_SETTINGS_CHANGED'; end if;
    if jsonb_typeof(p_calculation) is distinct from 'object' then raise exception using errcode='22023',message='SHIFT_CALCULATION_INVALID'; end if;
    if (p_calculation->>'closedAt')::timestamptz < (v_shift.shift_date::timestamp at time zone public.finance_business_timezone(v_shift.biz_id))
        or (p_calculation->>'closedAt')::timestamptz > ((v_shift.shift_date+1)::timestamp at time zone public.finance_business_timezone(v_shift.biz_id))
        or (v_shift.opened_at is not null and (v_shift.opened_at < (v_shift.shift_date::timestamp at time zone public.finance_business_timezone(v_shift.biz_id))
            or v_shift.opened_at > (p_calculation->>'closedAt')::timestamptz)) then
        raise exception using errcode='22023',message='SHIFT_TIME_OUTSIDE_LOCAL_DAY';
    end if;
    if exists(select 1 from public.staff_shift_items where shift_id=p_shift_id) then
        select sum(service_amount),sum(consumables_amount) into v_total,v_consumables from public.staff_shift_items where shift_id=p_shift_id;
        if v_total is distinct from (p_calculation->>'totalAmount')::numeric or v_consumables is distinct from (p_calculation->>'totalConsumables')::numeric then
            raise exception using errcode='40001',message='SHIFT_STALE';
        end if;
    end if;
    -- Validate every persisted relationship under the same transaction before finalizing.
    if exists(select 1 from public.staff_shift_items i left join public.bookings b on b.id=i.booking_id
        where i.shift_id=p_shift_id and i.booking_id is not null and (b.id is null or b.biz_id<>v_shift.biz_id
            or b.staff_id<>v_shift.staff_id or (b.start_at at time zone public.finance_business_timezone(v_shift.biz_id))::date<>v_shift.shift_date)) then
        raise exception using errcode='42501',message='SHIFT_BOOKING_SCOPE';
    end if;
    for v_booking in select b.* from public.bookings b where (b.biz_id=v_shift.biz_id and b.staff_id=v_shift.staff_id
        and (b.start_at at time zone public.finance_business_timezone(v_shift.biz_id))::date=v_shift.shift_date)
        or exists(select 1 from public.staff_shift_items i where i.shift_id=p_shift_id and i.booking_id=b.id)
        order by b.id for update loop
        if p_actor_id is null and v_booking.status in ('paid','confirmed')
            and not exists(select 1 from public.staff_shift_items where shift_id=p_shift_id) then
            raise exception using errcode='40001',message='SHIFT_NEEDS_REVIEW';
        end if;
        if exists(select 1 from public.staff_shift_items where shift_id=p_shift_id and booking_id=v_booking.id) then
            if v_booking.status='cancelled' then raise exception using errcode='22023',message='SHIFT_BOOKING_CANCELLED'; end if;
            if v_booking.biz_id is distinct from v_shift.biz_id or v_booking.staff_id is distinct from v_shift.staff_id
                or (v_booking.start_at at time zone public.finance_business_timezone(v_shift.biz_id))::date is distinct from v_shift.shift_date then
                raise exception using errcode='42501',message='SHIFT_BOOKING_SCOPE';
            end if;
            if v_booking.status not in ('paid','no_show') then perform public.update_booking_status_with_promotion(v_booking.id,'paid'); end if;
        elsif v_booking.status='hold' then
            perform public.update_booking_status_no_check(v_booking.id,'no_show');
        end if;
    end loop;
    -- The settlement must give the price the rows show: a benefit the save did not see, or a previewed
    -- benefit that no longer applies (benefit_price, 20261215090000), stops the close.
    if exists(select 1 from public.staff_shift_items i join public.bookings b on b.id=i.booking_id where i.shift_id=p_shift_id
        and ((coalesce(b.subscription_applied,b.promotion_applied)->>'final_amount' is not null
            and i.service_amount is distinct from (coalesce(b.subscription_applied,b.promotion_applied)->>'final_amount')::numeric)
          or (i.benefit_price is not null
            and i.benefit_price is distinct from (coalesce(b.subscription_applied,b.promotion_applied)->>'final_amount')::numeric))) then
        raise exception using errcode='40001',message='SHIFT_PRICING_CHANGED';
    end if;
    v_result:=public.close_staff_shift_safe(p_shift_id,
        (p_calculation->>'totalAmount')::numeric,(p_calculation->>'totalConsumables')::numeric,
        (p_calculation->>'normalizedPercentMaster')::numeric,(p_calculation->>'normalizedPercentSalon')::numeric,
        (p_calculation->>'finalMasterShare')::numeric,(p_calculation->>'finalSalonShare')::numeric,
        (p_calculation->>'hoursWorked')::numeric,(p_calculation->>'hourlyRate')::numeric,
        (p_calculation->>'guaranteedAmount')::numeric,(p_calculation->>'topupAmount')::numeric,
        (p_calculation->>'closedAt')::timestamptz);
    -- The legacy function catches SQL exceptions. Re-raise so earlier attendance/package writes roll back too.
    if v_result->>'ok' is distinct from 'true' then raise exception using errcode='P0001',message='SHIFT_CLOSE_FAILED'; end if;
    return v_result;
end;
$$;


create or replace function public.read_staff_shift_close_snapshot(p_biz_id uuid,p_staff_id uuid,p_shift_id uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_result jsonb;
begin
    if p_biz_id is null or p_staff_id is null or p_shift_id is null then raise exception using errcode='22023',message='FINANCE_SCOPE_REQUIRED'; end if;
    select jsonb_build_object('shift',to_jsonb(sh),-- A reopened shift reports the settings it was closed with (rounded so they survive a JSON
        -- round trip through the web exactly); close_staff_shift_command compares the same value.
        'staff',case when sh.reopened_at is not null and sh.percent_master is not null and sh.percent_salon is not null
            then jsonb_build_object('percent_master',round(sh.percent_master,6),'percent_salon',round(sh.percent_salon,6),'hourly_rate',sh.hourly_rate)
            else jsonb_build_object('percent_master',st.percent_master,'percent_salon',st.percent_salon,'hourly_rate',st.hourly_rate) end,
        'timezone',public.finance_business_timezone(sh.biz_id),'dayStart',sh.shift_date::timestamp at time zone public.finance_business_timezone(sh.biz_id),
        'dayHours',extract(epoch from (((sh.shift_date+1)::timestamp at time zone public.finance_business_timezone(sh.biz_id))-(sh.shift_date::timestamp at time zone public.finance_business_timezone(sh.biz_id))))/3600,
        -- The close is never later than the end of the shift day, nor than the original close of a
        -- reopened past day (R25-03).
        'closeBoundary',least((sh.shift_date+1)::timestamp at time zone public.finance_business_timezone(sh.biz_id),
            coalesce(sh.reopen_close_cap,(sh.shift_date+1)::timestamp at time zone public.finance_business_timezone(sh.biz_id))),
        'items',coalesce((select jsonb_agg(to_jsonb(i) order by i.id) from public.staff_shift_items i where i.shift_id=sh.id),'[]'::jsonb)) into v_result
    from public.staff_shifts sh join public.staff st on st.id=sh.staff_id and st.biz_id=sh.biz_id
    where sh.id=p_shift_id and sh.staff_id=p_staff_id and sh.biz_id=p_biz_id;
    if v_result is null then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    return v_result;
end;
$$;

-- CREATE OR REPLACE resets the SET options; restore the close bounds from 20261110114000.
alter function public.close_staff_shift_command(uuid,uuid,bigint,jsonb,jsonb) set statement_timeout='10s';
alter function public.close_staff_shift_command(uuid,uuid,bigint,jsonb,jsonb) set lock_timeout='2s';

-- Privileges are unchanged by CREATE OR REPLACE; restated for a reader of this file.
revoke all on function public.save_staff_shift_command_internal_v1(uuid,uuid,date,jsonb,uuid,boolean,bigint) from public,anon,authenticated,service_role;
revoke all on function public.close_staff_shift_command(uuid,uuid,bigint,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.close_staff_shift_command(uuid,uuid,bigint,jsonb,jsonb) to service_role;
revoke all on function public.read_staff_shift_close_snapshot(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.read_staff_shift_close_snapshot(uuid,uuid,uuid) to service_role;
commit;
