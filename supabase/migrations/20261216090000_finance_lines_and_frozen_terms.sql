-- Finance wave 2a, database part (docs/FINANCE_RULES.md, product decisions of 2026-12-05).
--
-- 1. Shift lines get a payment method (cash | card | transfer | package), a tip and a discount.
--    Tips go 100% to the master and are outside the turnover and the percentage. The discount is the
--    promotion or package benefit of a booking row (catalog price - charged price), derived by the save,
--    never typed by a client: the salon pays for the promotion, so the master's share is
--    round((turnover + discount) x percent), half up, the same in core-domain (calculateBaseShares).
--    A package booking row is always "package"; no other row can claim "package".
--    The shift keeps the totals staff_shifts.discount_amount and staff_shifts.tips_amount.
-- 2. The salon share may be negative (hourly minimum top-up larger than the salon's part, or a large
--    discount): the non-negative CHECK goes, the hours adjustment accepts it.
--    Master + salon = turnover + consumables always holds.
-- 3. Shift terms are frozen at open: a BEFORE INSERT trigger copies the staff card's percentages
--    (normalised to 100, as save stores them) and hourly rate into the new shift and stamps
--    staff_shifts.terms_frozen_at. Save, the close snapshot and the close check use the shift's terms
--    whenever they are frozen (and, as before, for a reopened shift). Shifts open before this migration
--    keep the old behaviour (staff card) until they are closed.
-- 4. A forgotten shift is closed by the cron at autoCloseAt (read_staff_shift_close_snapshot): the
--    scheduled end of the day, else the end of the last booking or line, never before the opening and
--    never after the end of the day; the close marks it staff_shifts.auto_closed. A manual close clears
--    the flag, an hours adjustment by a manager clears it too (the owner checked the hours).
--    The snapshot also reports ownerId: the cron re-saves the ledger as the owner to refresh a
--    benefit price after SHIFT_PRICING_CHANGED.
-- 5. A saved row linked to a booking can no longer be removed, nor its booking link changed
--    (SHIFT_BOOKING_ROW_LOCKED): the website and the app already hide the delete button.
--
-- Rollback: re-run the function definitions of 20261215090000_shift_settle_on_close.sql
-- (save_staff_shift_command_internal_v1, close_staff_shift_command, read_staff_shift_close_snapshot),
-- save_staff_shift_command and adjust_closed_shift_hours_command as supabase/generated had them before
-- this file (20261110114000 / 20261110131000 bodies), restore the close timeouts, drop trigger
-- staff_shifts_freeze_terms and the private helpers of this file. Re-adding
-- staff_shifts_salon_share_nonnegative needs every negative salon_share fixed first. The new columns can
-- stay (defaults) or be dropped afterwards.
begin;

create schema if not exists private;

alter table public.staff_shift_items add column if not exists payment_method text not null default 'cash';
alter table public.staff_shift_items add column if not exists tip_amount numeric(12,2) not null default 0;
alter table public.staff_shift_items add column if not exists discount_amount numeric(12,2) not null default 0;
alter table public.staff_shift_items drop constraint if exists staff_shift_items_payment_method_check;
alter table public.staff_shift_items add constraint staff_shift_items_payment_method_check
    check (payment_method in ('cash','card','transfer','package'));
alter table public.staff_shift_items drop constraint if exists staff_shift_items_tip_amount_range;
alter table public.staff_shift_items add constraint staff_shift_items_tip_amount_range check (tip_amount between 0 and 100000000);
alter table public.staff_shift_items drop constraint if exists staff_shift_items_discount_amount_range;
alter table public.staff_shift_items add constraint staff_shift_items_discount_amount_range check (discount_amount between 0 and 999999999999.99);
comment on column public.staff_shift_items.payment_method is 'cash | card | transfer (Mbank, O!Dengi, QR) | package (a visit paid by a package; only a booking row with a package benefit).';
comment on column public.staff_shift_items.tip_amount is 'Tip for the master: 100% to the master, outside the turnover and the percentage.';
comment on column public.staff_shift_items.discount_amount is 'Promotion or package benefit of the linked booking (catalog price - charged price), set by the save. The master''s percent is taken from service_amount + discount_amount.';

alter table public.staff_shifts add column if not exists discount_amount numeric(12,2) not null default 0;
alter table public.staff_shifts add column if not exists tips_amount numeric(12,2) not null default 0;
alter table public.staff_shifts add column if not exists terms_frozen_at timestamptz;
alter table public.staff_shifts add column if not exists auto_closed boolean not null default false;
alter table public.staff_shifts drop constraint if exists staff_shifts_salon_share_nonnegative;
comment on column public.staff_shifts.discount_amount is 'Sum of staff_shift_items.discount_amount (the salon pays for promotions).';
comment on column public.staff_shifts.tips_amount is 'Sum of staff_shift_items.tip_amount (100% to the master, outside master_share and the turnover).';
comment on column public.staff_shifts.terms_frozen_at is 'When percent_master, percent_salon and hourly_rate were copied from the staff card (shift open). Set: save and close use these, not the current card.';
comment on column public.staff_shifts.auto_closed is 'Closed by the forgotten-shift cron at the scheduled end / last activity: the owner should check the hours.';
comment on column public.staff_shifts.salon_share is 'Turnover + consumables - master_share. May be negative when the hourly minimum top-up or a promotion is larger than the salon''s part.';

-- 3. Terms frozen at open (open_staff_shift_safe and the manager's save that creates the shift both insert).
create or replace function private.freeze_shift_terms()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_pm numeric; v_ps numeric; v_rate numeric; v_sum numeric;
begin
    if new.status='open' and new.terms_frozen_at is null then
        select percent_master,percent_salon,hourly_rate into v_pm,v_ps,v_rate from public.staff where id=new.staff_id and biz_id=new.biz_id;
        -- The pair save stores: a missing, negative or non-finite value is 60 / 40, normalised to 100.
        v_pm:=coalesce(v_pm,60); v_ps:=coalesce(v_ps,40);
        if v_pm<0 or v_pm::text in ('NaN','Infinity','-Infinity') then v_pm:=60; end if;
        if v_ps<0 or v_ps::text in ('NaN','Infinity','-Infinity') then v_ps:=40; end if;
        v_sum:=case when v_pm+v_ps=0 then 100 else v_pm+v_ps end;
        new.percent_master:=v_pm*100/v_sum; new.percent_salon:=v_ps*100/v_sum;
        new.hourly_rate:=case when v_rate>0 and v_rate::text<>'Infinity' and v_rate::text<>'NaN' then v_rate else null end;
        new.terms_frozen_at:=statement_timestamp();
    end if;
    return new;
end;
$$;
revoke all on function private.freeze_shift_terms() from public,anon,authenticated,service_role;
drop trigger if exists staff_shifts_freeze_terms on public.staff_shifts;
create trigger staff_shifts_freeze_terms before insert on public.staff_shifts
    for each row execute function private.freeze_shift_terms();

-- True when the shift's own percent/hourly rate are the terms (frozen at open, or a reopened shift).
create or replace function private.shift_uses_own_terms(p_shift public.staff_shifts)
returns boolean language sql immutable set search_path=pg_catalog,public as $$
    select p_shift.terms_frozen_at is not null
        or (p_shift.reopened_at is not null and p_shift.percent_master is not null and p_shift.percent_salon is not null);
$$;
revoke all on function private.shift_uses_own_terms(public.staff_shifts) from public,anon,authenticated;

-- 4. Scheduled end of a master's day (the last interval of schedule_effective_day), null when unknown.
create or replace function private.shift_scheduled_end(p_staff_id uuid,p_day date,p_tz text)
returns timestamptz language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_day jsonb; v_end text;
begin
    begin
        v_day:=public.schedule_effective_day(p_staff_id,p_day);
    exception when others then
        -- No schedule model (or an unreadable one): the caller falls back to the last activity.
        return null;
    end;
    select max(i->>'end') into v_end from jsonb_array_elements(coalesce(v_day->'intervals','[]'::jsonb)) i
        where (i->>'end') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$';
    if v_end is null then return null; end if;
    return (p_day+v_end::time)::timestamp at time zone p_tz;
end;
$$;
revoke all on function private.shift_scheduled_end(uuid,date,text) from public,anon,authenticated;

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
    v_prices jsonb:='{}'; v_price numeric; v_discounts jsonb:='{}'; v_packages jsonb:='{}'; v_is_package boolean;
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
        if v_price is null and v_booking.status not in ('paid','no_show') then
            begin
                perform public.update_booking_status_with_promotion(v_booking_id,'paid');
                select (coalesce(subscription_applied,promotion_applied)->>'final_amount')::numeric,subscription_applied is not null
                    into v_price,v_is_package from public.bookings where id=v_booking_id;
                raise exception using errcode='P0001',message='SHIFT_PRICE_PREVIEW_ROLLBACK';
            exception when others then
                if sqlerrm<>'SHIFT_PRICE_PREVIEW_ROLLBACK' then
                    -- A race on the package or a lock wait is retryable; any other failure leaves the
                    -- entered amount, and the close (which settles for real) reports it.
                    if sqlstate in ('40001','40P01','55P03','57014') then raise; end if;
                    v_price:=null; v_is_package:=false;
                end if;
            end;
        end if;
        if v_price is not null then
            v_prices:=v_prices||jsonb_build_object(v_booking_id::text,v_price);
            v_discounts:=v_discounts||jsonb_build_object(v_booking_id::text,
                greatest(coalesce(private.booking_catalog_amount(v_booking_id),0)-v_price,0));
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

create or replace function public.save_staff_shift_command(
    p_staff_id uuid,p_biz_id uuid,p_shift_date date,p_items jsonb,p_actor_id uuid default null,
    p_allow_create boolean default false,p_expected_revision bigint default null,p_expected_shift_id uuid default null
)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_shift public.staff_shifts%rowtype; v_result jsonb; v_items jsonb; v_today date; v_date date;
begin
    perform public.assert_finance_access(p_biz_id,p_staff_id,p_actor_id);
    -- Use the same ordering as Save and Close. The staff lock also serializes
    -- competing creation attempts when there is no shift row to lock yet.
    perform 1 from public.staff where id=p_staff_id and biz_id=p_biz_id for update;
    if not found then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    v_today:=(statement_timestamp() at time zone public.finance_business_timezone(p_biz_id))::date;
    if p_expected_shift_id is not null then
        select shift_date into v_date from public.staff_shifts where id=p_expected_shift_id and staff_id=p_staff_id and biz_id=p_biz_id;
        if not found or (p_shift_date is not null and p_shift_date<>v_date) then
            raise exception using errcode='40001',message='SHIFT_DATE_MISMATCH';
        end if;
        p_shift_date:=v_date;
    else
        p_shift_date:=coalesce(p_shift_date,v_today);
    end if;
    select * into v_shift from public.staff_shifts
        where staff_id=p_staff_id and shift_date=p_shift_date for update;
    if found then
        if v_shift.biz_id is distinct from p_biz_id then
            raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
        end if;
        if v_shift.status<>'open' then raise exception using errcode='40001',message='SHIFT_CLOSED'; end if;
        if p_expected_shift_id is distinct from v_shift.id or
            p_expected_revision is distinct from v_shift.ledger_revision then
            raise exception using errcode='40001',message='SHIFT_STALE';
        end if;
    elsif p_expected_shift_id is not null or p_expected_revision is not null then
        raise exception using errcode='40001',message='SHIFT_STALE';
    end if;
    if p_shift_date>v_today or (v_shift.id is null and p_shift_date<>v_today) then
        raise exception using errcode='40001',message='SHIFT_DATE_REQUIRES_EXISTING_SHIFT';
    end if;
    v_result:=public.save_staff_shift_command_internal_v1(
        p_staff_id,p_biz_id,p_shift_date,p_items,p_actor_id,p_allow_create,p_expected_revision);
    -- The inner command still owns its locks. Return persisted IDs and effective
    -- promotion/package amounts from this transaction, never a later HTTP read.
    select coalesce(jsonb_agg(jsonb_build_object(
        'id',id,'clientName',coalesce(client_name,''),'serviceName',coalesce(service_name,''),
        'serviceAmount',service_amount,'consumablesAmount',consumables_amount,
        'tipAmount',tip_amount,'paymentMethod',payment_method,'discountAmount',discount_amount,
        'bookingId',booking_id,'note',note,'createdAt',created_at
    ) order by created_at desc,id),'[]'::jsonb) into v_items
    from public.staff_shift_items where shift_id=(v_result->>'shift_id')::uuid;
    return v_result||jsonb_build_object('items',v_items);
end;
$$;

create or replace function public.close_staff_shift_command(
    p_shift_id uuid,p_actor_id uuid,p_expected_revision bigint,p_expected_settings jsonb,p_calculation jsonb
)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_shift public.staff_shifts%rowtype; v_staff record; v_booking record; v_result jsonb; v_total numeric; v_consumables numeric;
    v_discount numeric; v_settings jsonb; v_closed jsonb;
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
    -- The settings the close snapshot reported (read_staff_shift_close_snapshot): terms frozen at open
    -- (or the split a reopened shift was closed with), otherwise the staff card.
    if private.shift_uses_own_terms(v_shift) then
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
        select sum(service_amount),sum(consumables_amount),sum(discount_amount) into v_total,v_consumables,v_discount
            from public.staff_shift_items where shift_id=p_shift_id;
        if v_total is distinct from (p_calculation->>'totalAmount')::numeric or v_consumables is distinct from (p_calculation->>'totalConsumables')::numeric
            -- The master's share is computed from turnover + discount (20261216090000): a calculation that
            -- carries the discount must have seen the saved one.
            or (p_calculation ? 'totalDiscount' and v_discount is distinct from (p_calculation->>'totalDiscount')::numeric) then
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
    -- The forgotten-shift cron closes without an actor: the owner and the master see «проверьте часы».
    update public.staff_shifts sh set auto_closed=(p_actor_id is null) where sh.id=p_shift_id and sh.auto_closed is distinct from (p_actor_id is null)
        returning to_jsonb(sh.*) into v_closed;
    if v_closed is not null then v_result:=v_result||jsonb_build_object('shift',v_closed); end if;
    return v_result;
end;
$$;

create or replace function public.read_staff_shift_close_snapshot(p_biz_id uuid,p_staff_id uuid,p_shift_id uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_result jsonb; v_tz text; v_day_start timestamptz; v_day_end timestamptz; v_boundary timestamptz;
    v_shift public.staff_shifts%rowtype; v_scheduled timestamptz; v_activity timestamptz; v_auto timestamptz;
begin
    if p_biz_id is null or p_staff_id is null or p_shift_id is null then raise exception using errcode='22023',message='FINANCE_SCOPE_REQUIRED'; end if;
    select sh.* into v_shift from public.staff_shifts sh join public.staff st on st.id=sh.staff_id and st.biz_id=sh.biz_id
        where sh.id=p_shift_id and sh.staff_id=p_staff_id and sh.biz_id=p_biz_id;
    if not found then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    v_tz:=public.finance_business_timezone(v_shift.biz_id);
    v_day_start:=v_shift.shift_date::timestamp at time zone v_tz;
    v_day_end:=(v_shift.shift_date+1)::timestamp at time zone v_tz;
    -- The close is never later than the end of the shift day, nor than the original close of a
    -- reopened past day (R25-03).
    v_boundary:=least(v_day_end,coalesce(v_shift.reopen_close_cap,v_day_end));
    -- Forgotten shift (cron): the scheduled end, else the end of the last booking or line of the day;
    -- never before the opening, never after the boundary.
    v_scheduled:=private.shift_scheduled_end(v_shift.staff_id,v_shift.shift_date,v_tz);
    select greatest(
        (select max(b.end_at) from public.bookings b where b.biz_id=v_shift.biz_id and b.staff_id=v_shift.staff_id
            and b.status<>'cancelled' and b.start_at>=v_day_start and b.start_at<v_day_end),
        (select max(b.end_at) from public.staff_shift_items i join public.bookings b on b.id=i.booking_id where i.shift_id=v_shift.id),
        (select max(i.created_at) from public.staff_shift_items i where i.shift_id=v_shift.id)) into v_activity;
    v_auto:=least(v_boundary,greatest(coalesce(v_shift.opened_at,v_day_start),coalesce(v_scheduled,v_activity,v_shift.opened_at,v_day_start)));
    select jsonb_build_object('shift',to_jsonb(v_shift),
        -- Frozen or reopened terms are reported rounded so they survive a JSON round trip through the
        -- web exactly; close_staff_shift_command compares the same value.
        'staff',case when private.shift_uses_own_terms(v_shift)
            then jsonb_build_object('percent_master',round(v_shift.percent_master,6),'percent_salon',round(v_shift.percent_salon,6),'hourly_rate',v_shift.hourly_rate)
            else jsonb_build_object('percent_master',st.percent_master,'percent_salon',st.percent_salon,'hourly_rate',st.hourly_rate) end,
        'timezone',v_tz,'dayStart',v_day_start,
        'dayHours',extract(epoch from (v_day_end-v_day_start))/3600,
        'closeBoundary',v_boundary,
        'autoCloseAt',v_auto,
        'ownerId',(select owner_id from public.businesses where id=v_shift.biz_id),
        'items',coalesce((select jsonb_agg(to_jsonb(i) order by i.id) from public.staff_shift_items i where i.shift_id=v_shift.id),'[]'::jsonb)) into v_result
    from public.staff st where st.id=v_shift.staff_id;
    return v_result;
end;
$$;

create or replace function public.adjust_closed_shift_hours_command(p_shift_id uuid,p_biz_id uuid,p_actor_id uuid,p_expected_revision bigint,p_hours_worked numeric,p_calculation jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public set lock_timeout='5s' as $$
declare v_shift public.staff_shifts%rowtype; v_tz text; v_day_hours numeric; v_key text;
    v_role text:=coalesce(nullif(current_setting('role',true),'none'),session_user);
begin
    if v_role not in ('service_role','postgres','supabase_admin') or p_actor_id is null
        or not public.finance_can_manage_business(p_actor_id,p_biz_id) then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    perform st.id from public.staff st join public.staff_shifts sh on sh.staff_id=st.id
        where sh.id=p_shift_id and sh.biz_id=p_biz_id and st.biz_id=p_biz_id for update of st;
    if not found then raise exception using errcode='P0002',message='SHIFT_NOT_FOUND'; end if;
    select * into v_shift from public.staff_shifts where id=p_shift_id and biz_id=p_biz_id for update;
    if v_shift.status<>'closed' or p_expected_revision is distinct from v_shift.ledger_revision then
        raise exception using errcode='40001',message='SHIFT_STALE_OR_REOPENED';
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
    -- Trusted backend uses core-domain with the persisted inputs read at this revision.
    -- Every shift UPDATE and every ledger write bumps revision, so that input snapshot cannot silently change.
    if (p_calculation->>'totalAmount')::numeric is distinct from coalesce(v_shift.total_amount,0)
        or (p_calculation->>'totalConsumables')::numeric is distinct from coalesce(v_shift.consumables_amount,0)
        or (p_calculation ? 'totalDiscount' and (p_calculation->>'totalDiscount')::numeric is distinct from coalesce(v_shift.discount_amount,0)) then
        raise exception using errcode='40001',message='SHIFT_CALCULATION_CHANGED';
    end if;
    -- A manager set the hours: the «closed automatically, check the hours» note is answered.
    update public.staff_shifts set hours_worked=p_hours_worked,
        guaranteed_amount=(p_calculation->>'guaranteedAmount')::numeric,topup_amount=(p_calculation->>'topupAmount')::numeric,
        master_share=(p_calculation->>'finalMasterShare')::numeric,salon_share=(p_calculation->>'finalSalonShare')::numeric,
        auto_closed=false
        where id=p_shift_id returning * into v_shift;
    perform public.update_shift_aggregates(v_shift.staff_id,v_shift.biz_id,v_shift.shift_date,0,0,0,0,0,0);
    return jsonb_build_object('ok',true,'shift',to_jsonb(v_shift));
end;
$$;

-- Closed totals of the period report also carry tips and the hourly-minimum top-up (body otherwise as
-- 20261125100000 left it).
CREATE OR REPLACE FUNCTION public.read_finance_report_snapshot(p_biz_id uuid, p_date_from date, p_date_to date, p_staff_id uuid DEFAULT NULL::uuid, p_branch_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_tz text;
begin
    if p_biz_id is null or p_date_from is null or p_date_to is null or p_date_to-p_date_from not between 0 and 365 then
        raise exception using errcode='22023',message='REPORT_SCOPE_OR_RANGE_INVALID';
    end if;
    if p_staff_id is not null and not exists(select 1 from public.staff where id=p_staff_id and biz_id=p_biz_id)
       or p_branch_id is not null and not exists(select 1 from public.branches where id=p_branch_id and biz_id=p_biz_id) then
        raise exception using errcode='42501',message='REPORT_SCOPE_INVALID';
    end if;
    if exists(select 1 from public.staff_shifts sh left join public.staff st on st.id=sh.staff_id and st.biz_id=p_biz_id
        where sh.biz_id=p_biz_id and sh.shift_date between p_date_from and p_date_to
        and (p_staff_id is null or sh.staff_id=p_staff_id) and (p_branch_id is null or sh.branch_id=p_branch_id) and st.id is null) then
        raise exception using errcode='23514',message='REPORT_STAFF_REFERENCE_INVALID';
    end if;
    v_tz:=public.finance_business_timezone(p_biz_id);
    return (with selected_shifts as materialized (
    select s.* from public.staff_shifts s
    where s.biz_id=p_biz_id and s.shift_date between p_date_from and p_date_to
      and (p_staff_id is null or s.staff_id=p_staff_id)
      and (p_branch_id is null or s.branch_id=p_branch_id)
), selected_staff as materialized (
    select s.id,s.full_name,s.is_active,s.hourly_rate,s.percent_master,s.percent_salon,s.branch_id
    from public.staff s where s.biz_id=p_biz_id and (p_staff_id is null or s.id=p_staff_id)
      and (p_branch_id is null or s.branch_id=p_branch_id or exists(select 1 from selected_shifts sh where sh.staff_id=s.id))
), closed as (
    select staff_id,count(*) as closed_shifts,coalesce(sum(total_amount),0) as total_amount,
        coalesce(sum(master_share),0) as total_master,coalesce(sum(salon_share),0) as total_salon,
        coalesce(sum(consumables_amount),0) as total_consumables,coalesce(sum(late_minutes),0) as total_late_minutes,
        -- 20261216090000: tips (100% to the master) and the salon's top-up to the hourly minimum.
        coalesce(sum(tips_amount),0) as total_tips,coalesce(sum(topup_amount),0) as total_topup
    from selected_shifts where status='closed' group by staff_id
), details as (
    select s.*,v_tz as timezone,
        s.shift_date::timestamp at time zone v_tz as day_start,
        (s.shift_date+1)::timestamp at time zone v_tz as day_end,
        extract(epoch from ((s.shift_date+1)::timestamp at time zone v_tz)-(s.shift_date::timestamp at time zone v_tz))/3600 as day_hours,
        jsonb_build_object('hourly_rate',st.hourly_rate,'percent_master',st.percent_master,'percent_salon',st.percent_salon) as staff,
        coalesce((select jsonb_agg(to_jsonb(i) order by i.created_at,i.id) from public.staff_shift_items i where i.shift_id=s.id),'[]'::jsonb) as items
    from selected_shifts s join selected_staff st on st.id=s.staff_id
    where p_staff_id is not null or s.status='open'
)
select jsonb_build_object(
    'branches',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) order by b.name,b.id) from public.branches b where b.biz_id=p_biz_id),'[]'::jsonb),
    'staff',coalesce((select jsonb_agg(to_jsonb(st) order by st.full_name,st.id) from selected_staff st),'[]'::jsonb),
    'closedStats',coalesce((select jsonb_agg(to_jsonb(c) order by c.staff_id) from closed c),'[]'::jsonb),
    'shifts',coalesce((select jsonb_agg(to_jsonb(d) order by d.shift_date desc,d.id) from details d),'[]'::jsonb)
));
end;
$function$;

-- CREATE OR REPLACE resets the SET options; restore the close bounds from 20261110114000.
alter function public.close_staff_shift_command(uuid,uuid,bigint,jsonb,jsonb) set statement_timeout='10s';
alter function public.close_staff_shift_command(uuid,uuid,bigint,jsonb,jsonb) set lock_timeout='2s';

-- Privileges are unchanged by CREATE OR REPLACE; restated for a reader of this file.
revoke all on function public.save_staff_shift_command_internal_v1(uuid,uuid,date,jsonb,uuid,boolean,bigint) from public,anon,authenticated,service_role;
revoke all on function public.save_staff_shift_command(uuid,uuid,date,jsonb,uuid,boolean,bigint,uuid) from public,anon;
grant execute on function public.save_staff_shift_command(uuid,uuid,date,jsonb,uuid,boolean,bigint,uuid) to authenticated,service_role;
revoke all on function public.close_staff_shift_command(uuid,uuid,bigint,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.close_staff_shift_command(uuid,uuid,bigint,jsonb,jsonb) to service_role;
revoke all on function public.read_staff_shift_close_snapshot(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.read_staff_shift_close_snapshot(uuid,uuid,uuid) to service_role;
revoke all on function public.adjust_closed_shift_hours_command(uuid,uuid,uuid,bigint,numeric,jsonb) from public,anon,authenticated;
grant execute on function public.adjust_closed_shift_hours_command(uuid,uuid,uuid,bigint,numeric,jsonb) to service_role;
revoke all on function public.read_finance_report_snapshot(uuid,date,date,uuid,uuid) from public,anon,authenticated;
grant execute on function public.read_finance_report_snapshot(uuid,date,date,uuid,uuid) to service_role;
commit;
