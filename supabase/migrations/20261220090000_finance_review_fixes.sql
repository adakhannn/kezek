-- Finance review fixes, commands and data (architect's review of the finance overhaul, 7 Dec 2026;
-- docs/FINANCE_RULES.md as updated the same day).
--
-- P1-1 A booking with a discount card (a package without a price) is no longer a "package" line: only a
--      prepaid package visit is. The line keeps the method the client paid with (default cash).
--      Data: lines marked "package" whose booking is not a prepaid visit become "cash" (open and closed
--      shifts; the shift totals do not depend on the method, so nothing else is recomputed).
-- P1-2 The save previews every booking line of the ledger in ONE rolled-back subtransaction, in the order
--      the close settles them (booking id): two bookings competing for the last package visit or for a
--      once-per-client promotion get the prices the close will charge, not both the benefit.
-- P1-3 Package and promotion validity is the booking's business-local date, not the moment of the
--      settlement: the forgotten-shift cron settles after midnight and must keep a benefit valid on the
--      visit day (get_applicable_visit_package_for_booking, apply_promotion_to_booking,
--      can_use_promotion; without a booking date the business's today, as before).
-- Forgotten shift: the close time is the later of the scheduled end and the end of the last booking or
--      line, never before the opening, never after the end of the day (read_staff_shift_close_snapshot).
-- P2-3 claim_shift_notifications fails a row whose worker crashed after the last attempt (attempts >= 8
--      and an expired lease) instead of leaving it "processing" for ever.
-- P2-4 delete_staff/branch/business_without_history also count payouts (staff_payouts) and packages
--      sold in a branch as history: STAFF/BRANCH/BUSINESS_HAS_HISTORY instead of a raw 23503.
-- P2-5 record_staff_payout: a concurrent identical request id no longer fails with 23505 (insert ... on
--      conflict do nothing, then read the winner); a replay must also match the method, the reason, and
--      the paid_at / branch when the request gives them (PAYOUT_REQUEST_CONFLICT otherwise).
-- P2-6 A payout keeps the branch of the moment it was recorded: the request's branch, else the master's
--      home branch, else the only branch of the business. Data: payouts recorded without a branch get
--      the master's current home branch (or the only branch); the append-only trigger is suspended for
--      that one update.
--
-- Redefined from their latest definitions (supabase/generated/function-definitions.sql before this file):
--   public.save_staff_shift_command_internal_v1(...)            20261219090000_visit_package_prepayment
--   public.get_applicable_visit_package_for_booking(uuid)        20261125100000_business_time_zone_days
--   public.apply_promotion_to_booking(uuid)                      20261125140000_booking_price_all_services
--   public.can_use_promotion(uuid,uuid,uuid,uuid)                20261125100000_business_time_zone_days
--   public.read_staff_shift_close_snapshot(uuid,uuid,uuid)       20261216090000_finance_lines_and_frozen_terms
--   public.claim_shift_notifications(integer,integer,uuid)       20261217090000_shift_notification_outbox
--   public.record_staff_payout(...)                              20261218090000_staff_payouts
--   public.delete_staff_without_history(uuid,uuid), public.delete_branch_without_history(uuid,uuid),
--   public.delete_business_without_history(uuid)                 live definitions (keep_history_on_delete chain)
--
-- Rollback: re-run the definitions above from supabase/generated/function-definitions.sql of the commit
-- before this file (git show <commit>^:supabase/generated/function-definitions.sql). The data changes need
-- not be undone (a "cash" line of a discount-card visit is what the old code should have written; a
-- payout branch is only read by the reports); to restore them exactly, the changed ids and old values are
-- kept in private.finance_review_fix_20261220.
begin;

set local lock_timeout = '5s';

create schema if not exists private;

-- ---------------------------------------------------------------- rollback record of the data fixes
create table if not exists private.finance_review_fix_20261220 (
    kind text not null,
    row_id uuid not null,
    old_value text,
    primary key (kind, row_id)
);
revoke all on table private.finance_review_fix_20261220 from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- P1-3 package validity on the booking day
CREATE OR REPLACE FUNCTION public.get_applicable_visit_package_for_booking(p_booking_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_booking record; v_package_id uuid; v_day date;
begin
    perform public.assert_booking_finance_access(p_booking_id);
    select b.id, b.biz_id, b.client_id, b.branch_id, b.service_id, b.status, b.start_at, coalesce(z.tz, 'Asia/Bishkek') as tz
      into v_booking
      from public.bookings b
      join public.businesses z on z.id = b.biz_id
     where b.id = p_booking_id;
    if v_booking.client_id is null or v_booking.status<>'paid'
        or exists(select 1 from public.client_visit_package_uses where booking_id=p_booking_id) then return null; end if;
    -- 20261220090000: the package must be valid on the visit's business-local date (the cron settles a
    -- forgotten shift after midnight), else, without a visit time, on the business's today.
    v_day := coalesce((v_booking.start_at at time zone v_booking.tz)::date, (now() at time zone v_booking.tz)::date);
    select cvp.id into v_package_id
    from public.client_visit_packages cvp join public.visit_package_plans p on p.id=cvp.plan_id
    where cvp.client_id=v_booking.client_id and p.biz_id=v_booking.biz_id
        and cvp.remaining_visits>0 and cvp.valid_until>=v_day and p.is_active=true
        and (p.service_id is null or p.service_id=v_booking.service_id)
        and (p.branch_ids is null or array_length(p.branch_ids,1) is null or v_booking.branch_id=any(p.branch_ids))
    order by cvp.valid_until,cvp.id limit 1;
    return v_package_id;
end;
$function$
;

-- ---------------------------------------------------------------- P1-3 promotion validity on the booking day
CREATE OR REPLACE FUNCTION public.can_use_promotion(p_client_id uuid, p_branch_id uuid, p_promotion_id uuid, p_booking_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_promotion public.branch_promotions;
    v_visit_count integer;
    v_has_referral boolean;
    v_is_first_visit boolean;
    v_today_birthday boolean;
    v_tz text;
    v_day date;
begin
    -- 20261220090000: valid on the business-local date of the booking being priced, else today.
    select coalesce((select nullif(btrim(z.tz),'') from public.businesses z where z.id=p.biz_id),'Asia/Bishkek')
      into v_tz from public.branch_promotions p where p.id = p_promotion_id;
    v_tz := coalesce(v_tz, 'Asia/Bishkek');
    select (b.start_at at time zone v_tz)::date into v_day from public.bookings b where b.id = p_booking_id;
    v_day := coalesce(v_day, (now() at time zone v_tz)::date);

    -- Получаем акцию
    select * into v_promotion
    from public.branch_promotions
    where id = p_promotion_id
      and branch_id = p_branch_id
      and is_active = true
      and (valid_from is null or valid_from <= v_day)
      and (valid_to is null or valid_to >= v_day);

    if v_promotion is null then
        return false; -- Акция не найдена или неактивна
    end if;

    -- Проверяем по типу акции
    case v_promotion.promotion_type
        when 'free_after_n_visits' then
            -- Для free_after_n_visits: проверяем, что текущее количество посещений кратно N-1
            -- Например, для 7-й услуги бесплатно: visit_count должно быть 6, 13, 20, и т.д.
            v_visit_count := public.get_client_visit_count(p_client_id, p_branch_id, p_booking_id);
            declare
                v_n integer := (v_promotion.params->>'visit_count')::integer;
            begin
                if v_n is null or v_n < 1 then
                    return false;
                end if;
                -- Проверяем, что следующее посещение будет N-м (например, 7-м)
                return (v_visit_count + 1) % v_n = 0;
            end;

        when 'referral_free', 'referral_discount_50' then
            -- Для реферальных акций: проверяем, что у клиента есть неиспользованный бонус
            select exists (
                select 1
                from public.client_referrals
                where referrer_id = p_client_id
                  and branch_id = p_branch_id
                  and referrer_bonus_used = false
            ) into v_has_referral;
            return v_has_referral;

        when 'first_visit_discount' then
            -- Для скидки за первый визит: проверяем, что это первый визит в этот филиал
            v_visit_count := public.get_client_visit_count(p_client_id, p_branch_id, p_booking_id);
            return v_visit_count = 0;

        when 'birthday_discount' then
            -- Для скидки в день рождения: проверяем, что сегодня день рождения клиента
            -- TODO: Нужно добавить поле birthday в profiles или clients
            -- Пока возвращаем false
            return false;

        else
            return false;
    end case;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.apply_promotion_to_booking(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_booking record;
    v_base_price numeric;
    v_client_id uuid;
    v_branch_id uuid;
    v_biz_id uuid;
    v_service_id uuid;
    v_promotions public.branch_promotions[];
    v_applied_promotion public.branch_promotions;
    v_discount_percent numeric;
    v_final_amount numeric;
    v_visit_count integer;
    v_promotion_type text;
    v_result jsonb;
    v_usage_data jsonb;
    v_has_referral boolean;
    v_referral_id uuid;
    v_tz text;
    v_day date;
begin
    perform 1 from public.bookings where id=p_booking_id for update;
    perform public.assert_booking_finance_access(p_booking_id);
    if exists(select 1 from public.bookings where id=p_booking_id and promotion_applied is not null) then
        return (select jsonb_build_object('applied',true)||promotion_applied from public.bookings where id=p_booking_id);
    end if;
    -- Получаем данные бронирования
    select b.id, b.client_id, b.branch_id, b.biz_id, b.service_id, b.status, b.start_at
    into v_booking
    from public.bookings b
    where b.id = p_booking_id;

    if v_booking is null then
        raise exception 'Booking not found';
    end if;

    -- Проверяем, что статус = 'paid' (услуга выполнена)
    if v_booking.status != 'paid' then
        return jsonb_build_object('applied', false, 'reason', 'Booking status is not paid');
    end if;

    -- Проверяем, что есть client_id (только для авторизованных клиентов)
    if v_booking.client_id is null then
        return jsonb_build_object('applied', false, 'reason', 'No client_id (guest booking)');
    end if;

    v_client_id := v_booking.client_id;
    v_branch_id := v_booking.branch_id;
    v_biz_id := v_booking.biz_id;
    v_service_id := v_booking.service_id;
    -- 20261220090000: a promotion valid on the visit's business-local date applies, even when the
    -- forgotten-shift cron settles the visit after midnight; without a visit time, the business's today.
    v_tz := coalesce((select nullif(btrim(z.tz),'') from public.businesses z where z.id=v_biz_id),'Asia/Bishkek');
    v_day := coalesce((v_booking.start_at at time zone v_tz)::date, (now() at time zone v_tz)::date);

    -- Получаем все активные и допустимые по условиям использования акции для этого филиала
    select array_agg(p order by case p.promotion_type
        when 'first_visit_discount' then 1 when 'birthday_discount' then 2
        when 'referral_free' then 3 when 'referral_discount_50' then 4 when 'free_after_n_visits' then 5 else 99 end,p.id)
    into v_promotions from public.branch_promotions p
    where p.branch_id=v_branch_id and p.biz_id=v_biz_id and p.is_active=true
        and (p.valid_from is null or p.valid_from<=v_day)
        and (p.valid_to is null or p.valid_to>=v_day)
        and public.can_use_promotion(v_client_id,v_branch_id,p.id,p_booking_id);

    -- Если нет доступных акций, возвращаем без изменений
    if v_promotions is null or array_length(v_promotions, 1) = 0 then
        return jsonb_build_object('applied', false, 'reason', 'No applicable promotions');
    end if;

    -- Берем первую подходящую акцию (с наивысшим приоритетом)
    v_applied_promotion := v_promotions[1];
    v_promotion_type := v_applied_promotion.promotion_type;

    -- Проверяем, не использована ли уже эта акция для этого бронирования
    if exists (
        select 1 from public.client_promotion_usage
        where booking_id = p_booking_id and promotion_id = v_applied_promotion.id
    ) then
        return jsonb_build_object('applied', false, 'reason', 'Promotion already applied to this booking');
    end if;

    -- R25-04: the catalog price of every service of the booking (booking_services), not only the
    -- primary one; a range price counts at its exact midpoint.
        v_base_price := private.booking_catalog_amount(p_booking_id);

        -- Применяем акцию
        case v_promotion_type
            when 'free_after_n_visits', 'referral_free' then
                -- Бесплатная услуга
                v_final_amount := 0;
                v_discount_percent := 100;

            when 'referral_discount_50' then
                -- Скидка 50%
                v_final_amount := round(v_base_price * 0.5, 2);
                v_discount_percent := 50;

            when 'first_visit_discount', 'birthday_discount' then
                -- Скидка в процентах из параметров
                v_discount_percent := (v_applied_promotion.params->>'discount_percent')::numeric;
                if v_discount_percent is null or v_discount_percent < 0 or v_discount_percent > 100 then
                    v_discount_percent := 0;
                end if;
                v_final_amount := round(v_base_price * (1 - v_discount_percent / 100), 2);

            else
                v_final_amount := v_base_price;
                v_discount_percent := 0;
        end case;

    -- Записываем использование акции
    v_usage_data := jsonb_build_object(
        'original_amount', v_base_price,
        'final_amount', v_final_amount,
        'discount_percent', v_discount_percent,
        'applied_at', now()
    );

    -- Для free_after_n_visits добавляем счетчик посещений
    if v_promotion_type = 'free_after_n_visits' then
        v_visit_count := public.get_client_visit_count(v_client_id, v_branch_id, p_booking_id);
        v_usage_data := v_usage_data || jsonb_build_object('visit_count', v_visit_count + 1);
    end if;

    -- Для реферальных акций - отмечаем реферальную связь как использованную
    if v_promotion_type in ('referral_free', 'referral_discount_50') then
        -- Находим неиспользованную реферальную связь
        select id into v_referral_id
        from public.client_referrals
        where referrer_id = v_client_id
          and branch_id = v_branch_id
          and referrer_bonus_used = false
        order by id limit 1 for update;

        if v_referral_id is null then raise exception using errcode='40001',message='PROMOTION_CHANGED'; end if;
        if v_referral_id is not null then
            -- Отмечаем реферальную связь как использованную
            update public.client_referrals
            set referrer_bonus_used = true, referrer_booking_id = p_booking_id
            where id = v_referral_id;
        end if;
    end if;

    -- Сохраняем факт использования акции
    insert into public.client_promotion_usage (
        client_id, branch_id, biz_id, promotion_id, promotion_type,
        booking_id, usage_data
    ) values (
        v_client_id, v_branch_id, v_biz_id, v_applied_promotion.id, v_applied_promotion.promotion_type,
        p_booking_id, v_usage_data
    );

    -- Формируем результат
    v_result := jsonb_build_object(
        'applied', true,
        'promotion_id', v_applied_promotion.id,
        'promotion_type', v_promotion_type,
        'promotion_title', v_applied_promotion.title_ru,
        'original_amount', v_base_price,
        'final_amount', v_final_amount,
        'discount_percent', v_discount_percent,
        'discount_amount', v_base_price - v_final_amount
    );

    update public.bookings set promotion_applied=(v_result-'applied')||jsonb_build_object('applied_at',now()) where id=p_booking_id;
    return v_result;
end;
$function$
;

-- ---------------------------------------------------------------- P1-1, P1-2 shift save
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
    v_prices jsonb:='{}'; v_price numeric; v_discounts jsonb:='{}'; v_packages jsonb:='{}'; v_prepaid boolean;
    v_pending uuid[]:='{}'; v_settled boolean;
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
    -- always rolled back. The benefit (catalog - price) is the row's discount; only a prepaid package
    -- visit makes the row's payment method "package" (20261220090000: a discount card keeps the
    -- client's method).
    for v_booking_id in select unnest(v_booking_ids) order by 1 loop
        select * into v_booking from public.bookings where id=v_booking_id;
        v_price:=(coalesce(v_booking.subscription_applied,v_booking.promotion_applied)->>'final_amount')::numeric;
        v_prepaid:=coalesce((v_booking.subscription_applied->>'prepaid')::boolean,false);
        if v_price is not null then
            v_prices:=v_prices||jsonb_build_object(v_booking_id::text,v_price);
            v_discounts:=v_discounts||jsonb_build_object(v_booking_id::text,
                -- A prepaid package visit is paid in full by the sale: no discount for the salon to cover.
                case when v_prepaid then 0 else greatest(coalesce(private.booking_catalog_amount(v_booking_id),0)-v_price,0) end);
            if v_prepaid then v_packages:=v_packages||jsonb_build_object(v_booking_id::text,true); end if;
        elsif v_booking.status not in ('paid','no_show') then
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
            foreach v_booking_id in array v_pending loop
                v_settled:=true;
                begin
                    perform public.update_booking_status_with_promotion(v_booking_id,'paid');
                exception when others then
                    if sqlstate in ('40001','40P01','55P03','57014') then raise; end if;
                    v_settled:=false;
                end;
                if v_settled then
                    select (coalesce(subscription_applied,promotion_applied)->>'final_amount')::numeric,
                            coalesce((subscription_applied->>'prepaid')::boolean,false)
                        into v_price,v_prepaid from public.bookings where id=v_booking_id;
                    if v_price is not null then
                        v_prices:=v_prices||jsonb_build_object(v_booking_id::text,v_price);
                        v_discounts:=v_discounts||jsonb_build_object(v_booking_id::text,
                            case when v_prepaid then 0 else greatest(coalesce(private.booking_catalog_amount(v_booking_id),0)-v_price,0) end);
                        if v_prepaid then v_packages:=v_packages||jsonb_build_object(v_booking_id::text,true); end if;
                    end if;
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

-- ---------------------------------------------------------------- forgotten shift: the later end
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
    -- Forgotten shift (cron, 20261220090000): the later of the scheduled end and the end of the last
    -- booking or line of the day; never before the opening, never after the boundary.
    v_scheduled:=private.shift_scheduled_end(v_shift.staff_id,v_shift.shift_date,v_tz);
    select greatest(
        (select max(b.end_at) from public.bookings b where b.biz_id=v_shift.biz_id and b.staff_id=v_shift.staff_id
            and b.status<>'cancelled' and b.start_at>=v_day_start and b.start_at<v_day_end),
        (select max(b.end_at) from public.staff_shift_items i join public.bookings b on b.id=i.booking_id where i.shift_id=v_shift.id),
        (select max(i.created_at) from public.staff_shift_items i where i.shift_id=v_shift.id)) into v_activity;
    v_auto:=least(v_boundary,greatest(coalesce(v_shift.opened_at,v_day_start),v_scheduled,v_activity));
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

-- ---------------------------------------------------------------- P2-3 a crashed worker's last attempt fails
create or replace function public.claim_shift_notifications(p_limit integer default 20, p_lease_seconds integer default 90, p_shift_id uuid default null)
returns setof public.shift_notification_outbox
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'OUTBOX_FORBIDDEN';
    end if;
    if p_limit is null or p_limit not between 1 and 100 or p_lease_seconds is null or p_lease_seconds not between 10 and 600 then
        raise exception using errcode = '22023', message = 'OUTBOX_ARGUMENT_INVALID';
    end if;
    -- 20261220090000: the worker of the eighth attempt crashed (the lease expired without a finish):
    -- the row is failed, as finish_shift_notification would have made it, instead of being retried for ever.
    update public.shift_notification_outbox o set
        status = 'failed', lease_token = null, lease_expires_at = null,
        last_error = coalesce(o.last_error, 'worker_lease_expired'), updated_at = now()
    where o.status = 'processing' and o.lease_expires_at < now() and o.attempts >= 8
      and (p_shift_id is null or o.shift_id = p_shift_id);
    return query
    update public.shift_notification_outbox o set
        status = 'processing', lease_token = gen_random_uuid(),
        lease_expires_at = now() + make_interval(secs => p_lease_seconds),
        attempts = least(o.attempts + 1, 100), updated_at = now()
    where o.id in (
        select c.id from public.shift_notification_outbox c
        where (p_shift_id is null or c.shift_id = p_shift_id)
          and ((c.status = 'pending' and c.next_attempt_at <= now())
            or (c.status = 'processing' and c.lease_expires_at < now()))
        order by c.next_attempt_at, c.id
        limit p_limit
        for update skip locked)
    returning o.*;
end;
$$;

-- ---------------------------------------------------------------- P2-5, P2-6 payouts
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
    -- 20261220090000: the branch is fixed when the payout is recorded (the master's home branch may
    -- change later): the request's branch, else the home branch, else the business's only branch.
    v_branch := coalesce(p_branch_id, v_staff.branch_id);
    if v_branch is null then
        select case when count(*) = 1 then (array_agg(id))[1] end into v_branch from public.branches where biz_id = p_biz_id;
    end if;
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
    -- 20261220090000: a concurrent request with the same id waits for the first one and reads its record
    -- (no 23505); a replay is the same payout only if everything the request states matches.
    insert into public.staff_payouts (biz_id, staff_id, branch_id, kind, amount, method, reason, paid_at, created_by, request_id)
    values (p_biz_id, p_staff_id, v_branch, p_kind, p_amount, p_method, v_reason, v_paid_at, p_actor_id, p_request_id)
    on conflict (request_id) do nothing
    returning * into v_row;
    if found then
        return private.staff_payout_json(v_row) || jsonb_build_object('replayed', false);
    end if;
    select * into v_row from public.staff_payouts where request_id = p_request_id;
    if found and v_row.biz_id = p_biz_id and v_row.staff_id = p_staff_id and v_row.kind = p_kind and v_row.amount = p_amount
        and v_row.method = p_method and v_row.reason is not distinct from v_reason
        and (p_paid_at is null or v_row.paid_at = p_paid_at)
        and (p_branch_id is null or v_row.branch_id is not distinct from p_branch_id) then
        return private.staff_payout_json(v_row) || jsonb_build_object('replayed', true);
    end if;
    raise exception using errcode = '40001', message = 'PAYOUT_REQUEST_CONFLICT';
end;
$$;

-- ---------------------------------------------------------------- P2-4 payouts and package sales are history
CREATE OR REPLACE FUNCTION public.delete_staff_without_history(p_biz_id uuid, p_staff_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_user_id uuid;
begin
    select s.user_id into v_user_id
      from public.staff s
     where s.id = p_staff_id and s.biz_id = p_biz_id
     for update;
    if not found then
        raise exception using errcode = 'P0002', message = 'STAFF_NOT_FOUND';
    end if;

    -- 20261220090000: payouts to the master are history too (staff_payouts keeps the staff id).
    if exists (select 1 from public.bookings where staff_id = p_staff_id)
       or exists (select 1 from public.staff_shifts where staff_id = p_staff_id)
       or exists (select 1 from public.staff_schedule_versions where staff_id = p_staff_id)
       or exists (select 1 from public.staff_home_branch_changes where staff_id = p_staff_id)
       or exists (select 1 from public.staff_finance_operation_logs where staff_id = p_staff_id)
       or exists (select 1 from public.staff_payouts where staff_id = p_staff_id) then
        raise exception using errcode = 'P0001', message = 'STAFF_HAS_HISTORY';
    end if;

    -- staff_branch_assignments has no foreign key to staff; the other per-master rows
    -- (working hours, service links, schedule rules, time off, day metrics, finance settings
    -- audit) cascade with the staff row.
    delete from public.staff_branch_assignments where staff_id = p_staff_id and biz_id = p_biz_id;

    if v_user_id is not null then
        delete from public.user_roles ur
         using public.roles r
         where r.id = ur.role_id and r.key = 'staff' and ur.user_id = v_user_id and ur.biz_id = p_biz_id;
        begin
            insert into public.user_roles(user_id, biz_id, role_id)
            select v_user_id, p_biz_id, r.id from public.roles r where r.key = 'client'
            on conflict do nothing;
        exception when raise_exception then
            -- A suspended account, or one with a pending lifecycle command, takes no new roles;
            -- the staff card is removed all the same.
            if sqlerrm not in ('USER_SUSPENDED', 'USER_LIFECYCLE_ASSIGNMENT_BLOCKED') then
                raise;
            end if;
        end;
    end if;

    delete from public.staff where id = p_staff_id and biz_id = p_biz_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.delete_branch_without_history(p_biz_id uuid, p_branch_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_staff_id uuid;
begin
    perform 1 from public.branches where id = p_branch_id and biz_id = p_biz_id for update;
    if not found then
        raise exception using errcode = 'P0002', message = 'BRANCH_NOT_FOUND';
    end if;

    -- Still used: active masters or services, or a visit package plan sold for its services.
    if exists (select 1 from public.staff where branch_id = p_branch_id and is_active)
       or exists (select 1 from public.services where branch_id = p_branch_id and active)
       or exists (select 1 from public.visit_package_plans p join public.services s on s.id = p.service_id
                   where s.branch_id = p_branch_id) then
        raise exception using errcode = 'P0001', message = 'BRANCH_IN_USE';
    end if;

    -- History of the branch, or of an inactive master homed there (ENG-69's definition);
    -- 20261220090000: payouts and package sales recorded in the branch, and payouts to such a master.
    if exists (select 1 from public.bookings where branch_id = p_branch_id)
       or exists (select 1 from public.bookings b join public.services s on s.id = b.service_id where s.branch_id = p_branch_id)
       or exists (select 1 from public.booking_services bs join public.services s on s.id = bs.service_id where s.branch_id = p_branch_id)
       or exists (select 1 from public.staff_shifts where branch_id = p_branch_id)
       or exists (select 1 from public.staff_schedule_versions where branch_id = p_branch_id)
       or exists (select 1 from public.staff_home_branch_changes where from_branch_id = p_branch_id or to_branch_id = p_branch_id)
       or exists (select 1 from public.client_promotion_usage where branch_id = p_branch_id)
       or exists (select 1 from public.client_referrals where branch_id = p_branch_id)
       or exists (select 1 from public.staff_payouts where branch_id = p_branch_id)
       or exists (select 1 from public.client_visit_packages where branch_id = p_branch_id)
       or exists (select 1 from public.staff st
                   where st.branch_id = p_branch_id
                     and (exists (select 1 from public.bookings where staff_id = st.id)
                          or exists (select 1 from public.staff_shifts where staff_id = st.id)
                          or exists (select 1 from public.staff_schedule_versions where staff_id = st.id)
                          or exists (select 1 from public.staff_home_branch_changes where staff_id = st.id)
                          or exists (select 1 from public.staff_finance_operation_logs where staff_id = st.id)
                          or exists (select 1 from public.staff_payouts where staff_id = st.id))) then
        raise exception using errcode = 'P0001', message = 'BRANCH_HAS_HISTORY';
    end if;

    for v_staff_id in select id from public.staff where branch_id = p_branch_id loop
        perform public.delete_staff_without_history(p_biz_id, v_staff_id);
    end loop;
    delete from public.staff_schedule_rules where branch_id = p_branch_id;
    delete from public.staff_branch_assignments where branch_id = p_branch_id;
    delete from public.services where branch_id = p_branch_id;
    -- Working hours, branch admins, unused promotions and metrics cascade with the branch.
    delete from public.branches where id = p_branch_id and biz_id = p_biz_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.delete_business_without_history(p_biz_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
    perform 1 from public.businesses where id = p_biz_id for update;
    if not found then
        raise exception using errcode = 'P0002', message = 'BUSINESS_NOT_FOUND';
    end if;

    -- 20261220090000: payouts to masters are history too.
    if exists (select 1 from public.bookings where biz_id = p_biz_id)
       or exists (select 1 from public.staff_shifts where biz_id = p_biz_id)
       or exists (select 1 from public.staff_finance_operation_logs where biz_id = p_biz_id)
       or exists (select 1 from public.staff_schedule_versions where biz_id = p_biz_id)
       or exists (select 1 from public.staff_home_branch_changes where biz_id = p_biz_id)
       or exists (select 1 from public.client_promotion_usage where biz_id = p_biz_id)
       or exists (select 1 from public.client_referrals where biz_id = p_biz_id)
       or exists (select 1 from public.staff_payouts where biz_id = p_biz_id)
       or exists (select 1 from public.client_visit_packages cvp join public.visit_package_plans p on p.id = cvp.plan_id
                   where p.biz_id = p_biz_id) then
        raise exception using errcode = 'P0001', message = 'BUSINESS_HAS_HISTORY';
    end if;

    -- Rows without a cascading path (no foreign key, or RESTRICT to a branch) go first.
    delete from public.staff_branch_assignments where biz_id = p_biz_id;
    delete from public.staff_schedule_rules where biz_id = p_biz_id;
    delete from public.user_roles where biz_id = p_biz_id;
    update public.businesses set owner_id = null where id = p_biz_id;
    delete from public.businesses where id = p_biz_id;
end;
$function$
;

-- ---------------------------------------------------------------- P1-1 data: discount-card lines are not "package"
-- A line is a package visit only when its booking was settled with a prepaid package, or (an open shift
-- whose booking the close has not settled yet) when the client still holds a prepaid package of the
-- business with visits left; the next save recomputes such a line anyway. Everything else is cash.
-- The item trigger refuses writes to closed shifts and needs an actor; this one-off fix bypasses it.
alter table public.staff_shift_items disable trigger staff_shift_items_lock_parent;
insert into private.finance_review_fix_20261220 (kind, row_id, old_value)
select 'item_payment_method', i.id, i.payment_method
from public.staff_shift_items i
left join public.bookings b on b.id = i.booking_id
where i.payment_method = 'package'
  and not coalesce((b.subscription_applied->>'prepaid')::boolean, false)
  and not (b.id is not null and b.subscription_applied is null and b.status not in ('paid', 'no_show')
           and exists (select 1 from public.client_visit_packages cvp join public.visit_package_plans p on p.id = cvp.plan_id
                        where cvp.client_id = b.client_id and p.biz_id = b.biz_id and cvp.sale_price is not null
                          and cvp.remaining_visits > 0))
on conflict do nothing;
update public.staff_shift_items i set payment_method = 'cash'
  from private.finance_review_fix_20261220 f
 where f.kind = 'item_payment_method' and f.row_id = i.id and i.payment_method = 'package';
alter table public.staff_shift_items enable trigger staff_shift_items_lock_parent;

-- ---------------------------------------------------------------- P2-6 data: payouts keep a branch
alter table public.staff_payouts disable trigger staff_payouts_append_only;
insert into private.finance_review_fix_20261220 (kind, row_id, old_value)
select 'payout_branch', p.id, null
from public.staff_payouts p
where p.branch_id is null
on conflict do nothing;
update public.staff_payouts p
   set branch_id = coalesce(st.branch_id,
        (select case when count(*) = 1 then (array_agg(b.id))[1] end from public.branches b where b.biz_id = p.biz_id))
  from public.staff st, private.finance_review_fix_20261220 f
 where f.kind = 'payout_branch' and f.row_id = p.id and p.branch_id is null and st.id = p.staff_id and st.biz_id = p.biz_id;
alter table public.staff_payouts enable trigger staff_payouts_append_only;

-- Privileges are unchanged by CREATE OR REPLACE; restated for a reader of this file.
revoke all on function public.save_staff_shift_command_internal_v1(uuid,uuid,date,jsonb,uuid,boolean,bigint) from public,anon,authenticated,service_role;
revoke all on function public.read_staff_shift_close_snapshot(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.read_staff_shift_close_snapshot(uuid,uuid,uuid) to service_role;
revoke all on function public.claim_shift_notifications(integer,integer,uuid) from public,anon,authenticated;
grant execute on function public.claim_shift_notifications(integer,integer,uuid) to service_role;
revoke all on function public.record_staff_payout(uuid,uuid,uuid,text,numeric,text,text,timestamptz,uuid,uuid) from public,anon,authenticated;
grant execute on function public.record_staff_payout(uuid,uuid,uuid,text,numeric,text,text,timestamptz,uuid,uuid) to service_role;
revoke all on function public.delete_staff_without_history(uuid,uuid), public.delete_branch_without_history(uuid,uuid),
    public.delete_business_without_history(uuid) from public, anon, authenticated;
grant execute on function public.delete_staff_without_history(uuid,uuid), public.delete_branch_without_history(uuid,uuid),
    public.delete_business_without_history(uuid) to service_role;

commit;
