-- Guest data deletion (client card step 3): the one change of a shift line the deletion may make.
--
-- public.business_client_delete_guest_data (20261228110000_business_client_merge.sql) replaces the client name on
-- the shift lines of the erased guest's bookings with the deleted marker, closed shifts and lines of cancelled bookings
-- included. It sets the transaction-local flag kezek.client_data_erasure = <biz id> around that one update and clears
-- it right after; no trigger is disabled and no table lock is taken.
--   lock_shift_for_item_write: an UPDATE that changes only client_name to the marker, under the flag naming the
--     shift's business, skips the closed-shift / cancelled-booking / finance-access checks (the shift row is still
--     locked; the ledger revision moves only on an open shift). Anything else, or the flag of another business,
--     takes the unchanged path and is refused as before. A caller cannot widen it: the flag permits only writing the
--     marker over a name, which is what the deletion is for.
--   log_shift_items_trigger: that update is logged as item_update without the old or new name.
-- Both bodies are otherwise the live ones (20261226090600 / 20261009110000). Only CREATE OR REPLACE blocks here,
-- so isolated suites holding these functions apply this file with applyMigrationFunctionsWhereExist.
--
-- Rollback: re-run lock_shift_for_item_write from 20261226090600_business_refusals_not_retryable.sql and
--   log_shift_items_trigger from 20261009110000_prod_baseline.sql (the deletion then fails on a closed shift).
begin;
set local lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.lock_shift_for_item_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_shift_id uuid; v_shift record; v_booking record;
begin
    if tg_op='UPDATE' and new.shift_id is distinct from old.shift_id then
        raise exception using errcode='42501',message='SHIFT_ITEM_SCOPE';
    end if;
    -- Client card step 3 (20261228110000): a guest's data deletion blanks the typed client name of the lines of that
    -- guest's bookings, closed shifts too. Only inside business_client_delete_guest_data (the transaction-local flag
    -- names the shift's business) and only that one change: every other column stays as it was.
    if tg_op='UPDATE' and new.client_name='Удалённый пользователь'
       and nullif(current_setting('kezek.client_data_erasure',true),'') is not null
       and (to_jsonb(new)-'client_name')=(to_jsonb(old)-'client_name') then
        select * into v_shift from public.staff_shifts where id=new.shift_id for update;
        if found and v_shift.biz_id::text=current_setting('kezek.client_data_erasure',true) then
            if v_shift.status='open' then
                update public.staff_shifts set ledger_revision=ledger_revision where id=new.shift_id;
            end if;
            return new;
        end if;
    end if;
    v_shift_id:=case when tg_op='DELETE' then old.shift_id else new.shift_id end;
    select * into v_shift from public.staff_shifts where id=v_shift_id for update;
    if found then
        perform public.assert_finance_access(v_shift.biz_id,v_shift.staff_id);
        if v_shift.status<>'open' then raise exception using errcode='PT409',message='SHIFT_CLOSED'; end if;
        if tg_op<>'DELETE' and new.booking_id is not null then
            select * into v_booking from public.bookings where id=new.booking_id for update;
            if not found or v_booking.biz_id is distinct from v_shift.biz_id or v_booking.staff_id is distinct from v_shift.staff_id
                or (v_booking.start_at at time zone public.finance_business_timezone(v_shift.biz_id))::date is distinct from v_shift.shift_date then
                raise exception using errcode='42501',message='SHIFT_BOOKING_SCOPE';
            end if;
            if v_booking.status='cancelled' then raise exception using errcode='22023',message='SHIFT_BOOKING_CANCELLED'; end if;
        end if;
        -- Every writer, including legacy SQL and direct table writes, participates in the fence.
        update public.staff_shifts set ledger_revision=ledger_revision where id=v_shift_id;
    end if;
    if tg_op='DELETE' then return old; end if;
    return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.log_shift_items_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
declare
    v_shift_record record;
    v_operation_type text;
    v_message text;
begin
    -- Получаем информацию о смене
    select staff_id, biz_id, shift_date, id
    into v_shift_record
    from public.staff_shifts
    where id = coalesce(new.shift_id, old.shift_id);
    
    if v_shift_record is null then
        return coalesce(new, old);
    end if;
    
    -- Определяем тип операции
    if tg_op = 'INSERT' then
        v_operation_type := 'item_create';
        v_message := format('Создана позиция смены: клиент "%s", услуга "%s", сумма %s', 
            coalesce(new.client_name, 'не указан'),
            coalesce(new.service_name, 'не указана'),
            new.service_amount
        );
        
        perform public.log_finance_operation(
            v_shift_record.staff_id,
            v_shift_record.biz_id,
            v_operation_type,
            v_message,
            'info',
            v_shift_record.id,
            v_shift_record.shift_date,
            jsonb_build_object(
                'item_id', new.id,
                'client_name', new.client_name,
                'service_name', new.service_name,
                'service_amount', new.service_amount,
                'consumables_amount', new.consumables_amount,
                'booking_id', new.booking_id
            ),
            null, -- before_data
            jsonb_build_object(
                'id', new.id,
                'client_name', new.client_name,
                'service_amount', new.service_amount
            ) -- after_data
        );
    elsif tg_op = 'DELETE' then
        v_operation_type := 'item_delete';
        v_message := format('Удалена позиция смены: клиент "%s", услуга "%s", сумма %s', 
            coalesce(old.client_name, 'не указан'),
            coalesce(old.service_name, 'не указана'),
            old.service_amount
        );
        
        perform public.log_finance_operation(
            v_shift_record.staff_id,
            v_shift_record.biz_id,
            v_operation_type,
            v_message,
            'info',
            v_shift_record.id,
            v_shift_record.shift_date,
            jsonb_build_object(
                'item_id', old.id,
                'client_name', old.client_name,
                'service_name', old.service_name,
                'service_amount', old.service_amount
            ),
            jsonb_build_object(
                'id', old.id,
                'client_name', old.client_name,
                'service_amount', old.service_amount
            ), -- before_data
            null -- after_data
        );
    elsif tg_op = 'UPDATE' and new.client_name = 'Удалённый пользователь'
          and current_setting('kezek.client_data_erasure', true) = v_shift_record.biz_id::text
          and (to_jsonb(new) - 'client_name') = (to_jsonb(old) - 'client_name') then
        -- Client card step 3: a guest's data deletion is logged without the name it removes.
        perform public.log_finance_operation(
            v_shift_record.staff_id,
            v_shift_record.biz_id,
            'item_update',
            'Обновлена позиция смены: данные клиента удалены по его запросу',
            'info',
            v_shift_record.id,
            v_shift_record.shift_date,
            jsonb_build_object('item_id', new.id, 'booking_id', new.booking_id, 'client_data_erased', true),
            jsonb_build_object('id', old.id, 'service_amount', old.service_amount),
            jsonb_build_object('id', new.id, 'service_amount', new.service_amount)
        );
    elsif tg_op = 'UPDATE' then
        v_operation_type := 'item_update';
        v_message := format('Обновлена позиция смены: клиент "%s"', 
            coalesce(new.client_name, 'не указан')
        );
        
        perform public.log_finance_operation(
            v_shift_record.staff_id,
            v_shift_record.biz_id,
            v_operation_type,
            v_message,
            'info',
            v_shift_record.id,
            v_shift_record.shift_date,
            jsonb_build_object(
                'item_id', new.id,
                'changes', jsonb_build_object(
                    'client_name', jsonb_build_object('old', old.client_name, 'new', new.client_name),
                    'service_name', jsonb_build_object('old', old.service_name, 'new', new.service_name),
                    'service_amount', jsonb_build_object('old', old.service_amount, 'new', new.service_amount),
                    'consumables_amount', jsonb_build_object('old', old.consumables_amount, 'new', new.consumables_amount)
                )
            ),
            jsonb_build_object(
                'id', old.id,
                'client_name', old.client_name,
                'service_amount', old.service_amount
            ), -- before_data
            jsonb_build_object(
                'id', new.id,
                'client_name', new.client_name,
                'service_amount', new.service_amount
            ) -- after_data
        );
    end if;
    
    return coalesce(new, old);
end;
$function$
;

commit;
