-- Business refusals no longer use SQLSTATE 40001 (serialization_failure): they raise PT409.
--
-- Bug (prod, 10 Dec 2026): public.mark_booking_attendance_command refused a booking that already has a shift
-- line with errcode 40001 BOOKING_FINANCIAL_REVIEW_REQUIRED. PostgREST (prod behaves like the v13 line) treats
-- 40001 as a transient serialization failure and re-runs the whole transaction again and again, even after the
-- client has gone: POST /api/bookings/[id]/mark-attendance hung 126 s on several connections and ended with 500
-- instead of 409. Reproduced locally with postgrest v13.0.4 and v13.0.7: a function that raises 40001 ran ~5
-- times a second without end; 40P01, P0001 and PT409 ran once (v16.5 no longer retries).
--
-- Every function that raises 40001 itself is re-created here with the same body, signature, attributes,
-- owner and grants (CREATE OR REPLACE keeps the last two), only errcode '40001' -> 'PT409'. Messages are
-- unchanged. PT409: a valid SQLSTATE outside class 40 that nothing retries; PostgREST answers a PT<status>
-- code with that HTTP status (409), and supabase-js returns code 'PT409'. The web maps PT409 like 40001
-- (apps/web/src/lib/sqlConflict.ts). Real serialization failures raised by Postgres itself stay 40001.
-- save_staff_shift_command_internal_v1 re-raises a retryable failure of update_booking_status_with_promotion
-- in the save preview: PT409 joins that list, so a BOOKING_CHANGED still fails the save as before.
-- No function raised 40P01 itself. Rule: never raise 40001/40P01 as a business error (docs/FINANCE_RULES.md);
-- scripts/live-schema.test.mjs fails on a new one in supabase/generated/function-definitions.sql.
--
-- Rollback: re-run this file with 'PT409' replaced by '40001' everywhere (the handler list then reads
--   ('40001','40001','40P01','55P03','57014'), harmless), or the same functions from
--   supabase/generated/function-definitions.sql at commit 3b03d30d. Nothing is stored by this migration.
--   Deploy the web change (PT409 mapped like 40001) before or with this migration; the old web answers
--   PT409 with 500 instead of 409 (still fast, no hang).
begin;
set local lock_timeout = '5s';

-- private.supply_current_round(uuid,uuid,boolean,uuid): 1 refusal(s)
CREATE OR REPLACE FUNCTION private.supply_current_round(p_biz uuid, p_branch uuid, p_create boolean, p_actor uuid)
 RETURNS public.supply_rounds
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_round public.supply_rounds%rowtype;
begin
    for i in 1..5 loop
        select * into v_round from public.supply_rounds
         where branch_id = p_branch and biz_id = p_biz and status <> 'done' for update;
        if found then return v_round; end if;
        if not p_create then
            if i > 1 then return null; end if;
            continue;
        end if;
        insert into public.supply_rounds (biz_id, branch_id, status, created_by)
        values (p_biz, p_branch, 'open', p_actor)
        on conflict (branch_id) where status <> 'done' do nothing;
    end loop;
    raise exception using errcode = 'PT409', message = 'SUPPLY_BUSY';
end;
$function$
;

-- public._assert_booking_transition_access(uuid): 1 refusal(s)
CREATE OR REPLACE FUNCTION public._assert_booking_transition_access(p_booking_id uuid)
 RETURNS public.bookings
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_booking public.bookings;
  v_locked public.bookings;
  v_actor uuid := auth.uid();
  v_role text := coalesce(nullif(current_setting('role',true),'none'),session_user);
begin
  select * into v_booking from public.bookings where id=p_booking_id;
  if not found then raise exception using errcode='P0002',message='BOOKING_NOT_FOUND'; end if;
  if v_role not in ('service_role','postgres','supabase_admin') then
    if v_actor is null then raise exception using errcode='42501',message='BOOKING_FORBIDDEN'; end if;
    if v_booking.client_id is distinct from v_actor
      and not public.finance_can_manage_business(v_actor,v_booking.biz_id)
      and not public.has_branch_admin(v_booking.branch_id)
      and not public.is_super_admin()
      and not exists(select 1 from public.staff s where s.id=v_booking.staff_id
        and s.biz_id=v_booking.biz_id and s.user_id=v_actor and s.is_active) then
      raise exception using errcode='42501',message='BOOKING_FORBIDDEN';
    end if;
  end if;
  perform id from public.staff where id=v_booking.staff_id for update;
  select * into v_locked from public.bookings where id=p_booking_id for update;
  if not found then raise exception using errcode='P0002',message='BOOKING_NOT_FOUND'; end if;
  if row(v_locked.client_id,v_locked.biz_id,v_locked.branch_id,v_locked.staff_id)
    is distinct from row(v_booking.client_id,v_booking.biz_id,v_booking.branch_id,v_booking.staff_id) then
    raise exception using errcode='PT409',message='BOOKING_CHANGED';
  end if;
  return v_locked;
end;
$function$
;

-- public.adjust_closed_shift_hours_command(uuid,uuid,uuid,bigint,numeric,jsonb): 2 refusal(s)
CREATE OR REPLACE FUNCTION public.adjust_closed_shift_hours_command(p_shift_id uuid, p_biz_id uuid, p_actor_id uuid, p_expected_revision bigint, p_hours_worked numeric, p_calculation jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET lock_timeout TO '5s'
AS $function$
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
    -- Trusted backend uses core-domain with the persisted inputs read at this revision.
    -- Every shift UPDATE and every ledger write bumps revision, so that input snapshot cannot silently change.
    if (p_calculation->>'totalAmount')::numeric is distinct from coalesce(v_shift.total_amount,0)
        or (p_calculation->>'totalConsumables')::numeric is distinct from coalesce(v_shift.consumables_amount,0)
        or (p_calculation ? 'totalDiscount' and (p_calculation->>'totalDiscount')::numeric is distinct from coalesce(v_shift.discount_amount,0)) then
        raise exception using errcode='PT409',message='SHIFT_CALCULATION_CHANGED';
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
$function$
;

-- public.begin_booking_notification_delivery(uuid,uuid,text): 1 refusal(s)
CREATE OR REPLACE FUNCTION public.begin_booking_notification_delivery(p_event_id uuid, p_lease_token uuid, p_delivery_key text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_event public.booking_notification_outbox; v_delivery public.booking_notification_deliveries;
begin
    select * into v_event from public.booking_notification_outbox where id=p_event_id for update;
    if not found or v_event.status<>'processing' or v_event.lease_token is distinct from p_lease_token or v_event.lease_until<=clock_timestamp()+interval '15 seconds' then
        raise exception 'OUTBOX_LEASE_LOST' using errcode='PT409';
    end if;
    if not exists(select 1 from public.bookings where id=v_event.booking_id and notification_revision=v_event.booking_revision) then
        return 'obsolete';
    end if;
    select * into v_delivery from public.booking_notification_deliveries where event_id=p_event_id and delivery_key=p_delivery_key for update;
    if not found then raise exception 'OUTBOX_DELIVERY_NOT_FOUND' using errcode='P0002'; end if;
    if v_delivery.status in ('sent','failed','ambiguous') then return v_delivery.status; end if;
    if (v_delivery.channel<>'email' and v_delivery.status='sending') or
       (v_delivery.channel='email' and v_delivery.first_attempt_at<=now()-interval '23 hours') then
        update public.booking_notification_deliveries set status='ambiguous',last_error_code='provider_outcome_unknown'
            where event_id=p_event_id and delivery_key=p_delivery_key;
        return 'ambiguous';
    end if;
    update public.booking_notification_deliveries set status='sending',attempts=attempts+1,
        first_attempt_at=coalesce(first_attempt_at,now()) where event_id=p_event_id and delivery_key=p_delivery_key;
    return 'send';
end;
$function$
;

-- public.close_staff_shift_command(uuid,uuid,bigint,jsonb,jsonb): 6 refusal(s)
CREATE OR REPLACE FUNCTION public.close_staff_shift_command(p_shift_id uuid, p_actor_id uuid, p_expected_revision bigint, p_expected_settings jsonb, p_calculation jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET statement_timeout TO '10s'
 SET lock_timeout TO '2s'
AS $function$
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
        raise exception using errcode='PT409',message='SHIFT_PRICING_CHANGED';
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
$function$
;

-- public.defer_review_request_quiet_hours(uuid,uuid): 1 refusal(s)
CREATE OR REPLACE FUNCTION public.defer_review_request_quiet_hours(p_event_id uuid, p_lease_token uuid)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_event public.booking_notification_outbox;
    v_tz text;
    v_at timestamptz;
begin
    select * into v_event from public.booking_notification_outbox where id = p_event_id for update;
    if not found or v_event.status <> 'processing' or v_event.lease_token is distinct from p_lease_token
       or v_event.lease_until <= clock_timestamp() then
        raise exception 'OUTBOX_LEASE_LOST' using errcode = 'PT409';
    end if;
    if v_event.event_type not in ('review_request', 'review_reminder') then
        raise exception 'INVALID_REVIEW_REQUEST_EVENT' using errcode = '22023';
    end if;
    select z.tz into v_tz
      from public.bookings b join public.businesses z on z.id = b.biz_id
     where b.id = v_event.booking_id;
    v_at := private.review_request_send_at(now(), v_tz);
    if v_at <= now() then return null; end if;
    update public.booking_notification_outbox
       set status = 'pending', lease_token = null, lease_until = null,
           attempts = greatest(attempts - 1, 0), last_error_code = 'quiet_hours', available_at = v_at
     where id = p_event_id;
    return v_at;
end;
$function$
;

-- public.fail_booking_notification_delivery(uuid,uuid,text,text,text): 1 refusal(s)
CREATE OR REPLACE FUNCTION public.fail_booking_notification_delivery(p_event_id uuid, p_lease_token uuid, p_delivery_key text, p_outcome text, p_error_code text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_event public.booking_notification_outbox;
begin
    select * into v_event from public.booking_notification_outbox where id=p_event_id for update;
    if not found or v_event.status<>'processing' or v_event.lease_token is distinct from p_lease_token or v_event.lease_until<=clock_timestamp() then
        raise exception 'OUTBOX_LEASE_LOST' using errcode='PT409';
    end if;
    if p_outcome is null or p_outcome not in ('retry','failed','ambiguous') then raise exception 'INVALID_DELIVERY_OUTCOME' using errcode='22023'; end if;
    update public.booking_notification_deliveries set status=case when p_outcome='retry' then 'pending' else p_outcome end,
        last_error_code=left(p_error_code,120)
        where event_id=p_event_id and delivery_key=p_delivery_key and status='sending';
    if not found then raise exception 'OUTBOX_DELIVERY_NOT_SENDING' using errcode='P0002'; end if;
end;
$function$
;

-- public.finish_booking_notification(uuid,uuid,text,text,integer): 1 refusal(s)
CREATE OR REPLACE FUNCTION public.finish_booking_notification(p_event_id uuid, p_lease_token uuid, p_outcome text, p_error_code text DEFAULT NULL::text, p_retry_after_seconds integer DEFAULT 0)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_event public.booking_notification_outbox; v_status text;
begin
    select * into v_event from public.booking_notification_outbox where id=p_event_id for update;
    if not found or v_event.status<>'processing' or v_event.lease_token is distinct from p_lease_token or v_event.lease_until<=clock_timestamp() then
        raise exception 'OUTBOX_LEASE_LOST' using errcode='PT409';
    end if;
    if p_outcome is null or p_outcome not in ('sent','retry','continue','obsolete','failed') then raise exception 'INVALID_OUTBOX_OUTCOME' using errcode='22023'; end if;
    if p_outcome='sent' and (v_event.prepared_at is null or exists(
        select 1 from public.booking_notification_deliveries where event_id=p_event_id and sent_at is null
    )) then raise exception 'OUTBOX_DELIVERIES_PENDING' using errcode='22023'; end if;
    v_status:=case when p_outcome='continue' then 'pending' when p_outcome='retry' then case when v_event.attempts>=8 then 'failed' else 'pending' end else p_outcome end;
    update public.booking_notification_outbox set status=v_status,lease_token=null,lease_until=null,
        attempts=case when p_outcome='continue' then greatest(attempts-1,0) else attempts end,
        last_error_code=left(p_error_code,120),completed_at=case when v_status='pending' then null else now() end,
        available_at=case when p_outcome='continue' then now() else now()+make_interval(secs=>greatest(least(coalesce(p_retry_after_seconds,0),3600),least(3600,15*(2^least(v_event.attempts,8))::integer))) end
        where id=p_event_id;
end;
$function$
;

-- public.finish_cron_execution(uuid,text,integer,text): 1 refusal(s)
CREATE OR REPLACE FUNCTION public.finish_cron_execution(p_id uuid, p_outcome text, p_http_status integer, p_error_code text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_run public.cron_executions;
begin
    if p_outcome is null or p_outcome not in ('succeeded','failed') or p_http_status is null
       or p_http_status not between 100 and 599 or length(p_error_code)>80
       or (p_outcome='succeeded' and p_http_status not between 200 and 299) then
        raise exception using errcode='22023',message='CRON_EXECUTION_INVALID';
    end if;
    select * into v_run from public.cron_executions where id=p_id for update;
    if not found then raise exception using errcode='P0002',message='CRON_EXECUTION_NOT_FOUND'; end if;
    if v_run.outcome<>'running' then
        if v_run.outcome=p_outcome and v_run.http_status=p_http_status then return; end if;
        raise exception using errcode='PT409',message='CRON_EXECUTION_ALREADY_FINISHED';
    end if;
    update public.cron_executions set outcome=p_outcome,http_status=p_http_status,error_code=p_error_code,
        completed_at=clock_timestamp() where id=p_id;
end 
$function$
;

-- public.finish_day_off_notification(uuid,uuid,text,text,uuid[]): 1 refusal(s)
CREATE OR REPLACE FUNCTION public.finish_day_off_notification(p_id uuid, p_lease_token uuid, p_outcome text, p_error text DEFAULT NULL::text, p_sent_user_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET lock_timeout TO '5s'
AS $function$
declare v_row public.day_off_notification_outbox%rowtype; v_status text;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'OUTBOX_FORBIDDEN';
    end if;
    if p_outcome is null or p_outcome not in ('sent', 'skipped', 'retry', 'failed') then
        raise exception using errcode = '22023', message = 'OUTBOX_ARGUMENT_INVALID';
    end if;
    select * into v_row from public.day_off_notification_outbox where id = p_id for update;
    if not found or v_row.status <> 'processing' or v_row.lease_token is distinct from p_lease_token then
        raise exception using errcode = 'PT409', message = 'OUTBOX_LEASE_LOST';
    end if;
    v_status := case when p_outcome = 'retry' and v_row.attempts >= 8 then 'failed'
        when p_outcome = 'retry' then 'pending' else p_outcome end;
    update public.day_off_notification_outbox set
        status = v_status,
        sent_user_ids = (select coalesce(array_agg(distinct u), '{}') from unnest(sent_user_ids || coalesce(p_sent_user_ids, '{}')) u
            where u = any(recipient_user_ids)),
        next_attempt_at = case when v_status = 'pending'
            then now() + least(interval '12 hours', interval '5 minutes' * power(2, greatest(v_row.attempts - 1, 0))) else next_attempt_at end,
        lease_token = null, lease_expires_at = null,
        last_error = case when v_status in ('sent', 'skipped') then null else left(p_error, 200) end,
        sent_at = case when v_status = 'sent' then now() else sent_at end,
        updated_at = now()
    where id = p_id;
    return v_status;
end;
$function$
;

-- public.finish_shift_notification(uuid,uuid,text,text,uuid[]): 1 refusal(s)
CREATE OR REPLACE FUNCTION public.finish_shift_notification(p_id uuid, p_lease_token uuid, p_outcome text, p_error text DEFAULT NULL::text, p_sent_user_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_row public.shift_notification_outbox%rowtype; v_status text;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'OUTBOX_FORBIDDEN';
    end if;
    if p_outcome is null or p_outcome not in ('sent', 'skipped', 'retry', 'failed') then
        raise exception using errcode = '22023', message = 'OUTBOX_ARGUMENT_INVALID';
    end if;
    select * into v_row from public.shift_notification_outbox where id = p_id for update;
    if not found or v_row.status <> 'processing' or v_row.lease_token is distinct from p_lease_token then
        raise exception using errcode = 'PT409', message = 'OUTBOX_LEASE_LOST';
    end if;
    v_status := case when p_outcome = 'retry' and v_row.attempts >= 8 then 'failed'
        when p_outcome = 'retry' then 'pending' else p_outcome end;
    update public.shift_notification_outbox set
        status = v_status,
        sent_user_ids = (select coalesce(array_agg(distinct u), '{}') from unnest(sent_user_ids || coalesce(p_sent_user_ids, '{}')) u
            where u = any(recipient_user_ids)),
        next_attempt_at = case when v_status = 'pending'
            then now() + least(interval '12 hours', interval '5 minutes' * power(2, greatest(v_row.attempts - 1, 0))) else next_attempt_at end,
        lease_token = null, lease_expires_at = null,
        last_error = case when v_status in ('sent', 'skipped') then null else left(p_error, 200) end,
        sent_at = case when v_status = 'sent' then now() else sent_at end,
        updated_at = now()
    where id = p_id;
    return v_status;
end;
$function$
;

-- public.finish_supply_notification(uuid,uuid,text,text,uuid[]): 1 refusal(s)
CREATE OR REPLACE FUNCTION public.finish_supply_notification(p_id uuid, p_lease_token uuid, p_outcome text, p_error text DEFAULT NULL::text, p_sent_user_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET lock_timeout TO '5s'
AS $function$
declare v_row public.supply_notification_outbox%rowtype; v_status text;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'OUTBOX_FORBIDDEN';
    end if;
    if p_outcome is null or p_outcome not in ('sent', 'skipped', 'retry', 'failed') then
        raise exception using errcode = '22023', message = 'OUTBOX_ARGUMENT_INVALID';
    end if;
    select * into v_row from public.supply_notification_outbox where id = p_id for update;
    if not found or v_row.status <> 'processing' or v_row.lease_token is distinct from p_lease_token then
        raise exception using errcode = 'PT409', message = 'OUTBOX_LEASE_LOST';
    end if;
    v_status := case when p_outcome = 'retry' and v_row.attempts >= 8 then 'failed'
        when p_outcome = 'retry' then 'pending' else p_outcome end;
    update public.supply_notification_outbox set
        status = v_status,
        sent_user_ids = (select coalesce(array_agg(distinct u), '{}') from unnest(sent_user_ids || coalesce(p_sent_user_ids, '{}')) u
            where u = any(recipient_user_ids)),
        next_attempt_at = case when v_status = 'pending'
            then now() + least(interval '12 hours', interval '5 minutes' * power(2, greatest(v_row.attempts - 1, 0))) else next_attempt_at end,
        lease_token = null, lease_expires_at = null,
        last_error = case when v_status in ('sent', 'skipped') then null else left(p_error, 200) end,
        sent_at = case when v_status = 'sent' then now() else sent_at end,
        updated_at = now()
    where id = p_id;
    return v_status;
end;
$function$
;

-- public.lock_shift_for_item_write(): 1 refusal(s)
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

-- public.mark_booking_attendance_command(uuid,uuid,uuid,boolean): 1 refusal(s)
CREATE OR REPLACE FUNCTION public.mark_booking_attendance_command(p_booking_id uuid, p_biz_id uuid, p_actor_id uuid, p_attended boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET lock_timeout TO '5s'
AS $function$
declare v_booking public.bookings%rowtype; v_target public.booking_status;
    v_role text:=coalesce(nullif(current_setting('role',true),'none'),session_user);
    v_benefit jsonb; v_package boolean; v_has_ledger boolean; v_has_benefit boolean;
begin
    if v_role not in ('service_role','postgres','supabase_admin') or p_actor_id is null
        or not public.finance_can_manage_business(p_actor_id,p_biz_id) then
        raise exception using errcode='42501',message='BOOKING_FORBIDDEN';
    end if;
    if p_attended is null then raise exception using errcode='22023',message='ATTENDANCE_REQUIRED'; end if;
    -- Shared transition helper takes staff before booking, matching Save/Close.
    v_booking:=public._assert_booking_transition_access(p_booking_id);
    if v_booking.biz_id is distinct from p_biz_id then raise exception using errcode='42501',message='BOOKING_FORBIDDEN'; end if;
    v_target:=case when p_attended then 'paid'::public.booking_status else 'no_show'::public.booking_status end;
    v_has_ledger:=exists(select 1 from public.staff_shift_items where booking_id=p_booking_id);
    v_has_benefit:=v_booking.promotion_applied is not null or v_booking.subscription_applied is not null
        or exists(select 1 from public.client_visit_package_uses where booking_id=p_booking_id)
        or exists(select 1 from public.client_promotion_usage where booking_id=p_booking_id);
    if v_booking.status=v_target and (v_target='paid' or not (v_has_ledger or v_has_benefit)) then
        -- Exact replay is read-only; use the persisted benefit snapshot below.
        null;
    else
        if v_has_ledger or v_has_benefit or v_booking.status not in ('hold','confirmed') then
            raise exception using errcode='PT409',message='BOOKING_FINANCIAL_REVIEW_REQUIRED';
        end if;
        if v_booking.start_at is null or v_booking.start_at>=statement_timestamp() then
            raise exception using errcode='22023',message='BOOKING_NOT_IN_PAST';
        end if;
        if v_target='paid' then
            perform public.update_booking_status_with_promotion(p_booking_id,v_target);
        else
            perform public.update_booking_status_no_check(p_booking_id,v_target);
        end if;
        select * into v_booking from public.bookings where id=p_booking_id;
        if v_booking.status<>v_target then raise exception using errcode='P0001',message='ATTENDANCE_UNCONFIRMED'; end if;
    end if;
    v_package:=v_booking.subscription_applied is not null;
    v_benefit:=coalesce(v_booking.subscription_applied,v_booking.promotion_applied);
    return jsonb_build_object('ok',true,'status',v_booking.status,
        'promotion_applied',v_booking.promotion_applied is not null and not v_package,
        'subscription_applied',v_package,
        'promotion_info',case when v_benefit is null then null else jsonb_build_object(
            'title',coalesce(v_benefit->>'plan_name_ru',v_benefit->>'promotion_title',''),
            'discount_percent',coalesce((v_benefit->>'discount_percent')::numeric,0),
            'discount_amount',coalesce((v_benefit->>'discount_amount')::numeric,0),
            'final_amount',coalesce((v_benefit->>'final_amount')::numeric,0)) end);
end;
$function$
;

-- public.open_staff_shift_safe(uuid,uuid,uuid,date,timestamp with time zone,timestamp with time zone,integer,double precision,double precision,double precision): 3 refusal(s)
CREATE OR REPLACE FUNCTION public.open_staff_shift_safe(p_staff_id uuid, p_biz_id uuid, p_branch_id uuid, p_shift_date date, p_opened_at timestamp with time zone, p_expected_start timestamp with time zone DEFAULT NULL::timestamp with time zone, p_late_minutes integer DEFAULT 0, p_lat double precision DEFAULT NULL::double precision, p_lon double precision DEFAULT NULL::double precision, p_accuracy_m double precision DEFAULT NULL::double precision)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_existing public.staff_shifts%rowtype; v_today date; v_tz text;
begin
    perform public.assert_finance_access(p_biz_id,p_staff_id);
    perform 1 from public.staff where id=p_staff_id and biz_id=p_biz_id for update;
    if not found then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    v_tz:=public.finance_business_timezone(p_biz_id);
    v_today:=(statement_timestamp() at time zone v_tz)::date;
    p_shift_date:=coalesce(p_shift_date,v_today);
    if p_shift_date>v_today then raise exception using errcode='PT409',message='SHIFT_FUTURE_DATE'; end if;
    if p_branch_id is not null and not exists(select 1 from public.branches where id=p_branch_id and biz_id=p_biz_id) then
        raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
    end if;
    select * into v_existing from public.staff_shifts where staff_id=p_staff_id and shift_date=p_shift_date for update;
    if found then
        if v_existing.biz_id is distinct from p_biz_id then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
        if v_existing.status='open' then return jsonb_build_object('ok',true,'action','already_open','shift',to_jsonb(v_existing)); end if;
        -- Reopen is a manager operation. A past day keeps its original attendance interval: the
        -- next close is capped at the earlier close time (R25-03).
        if auth.role()<>'service_role' and not public.finance_can_manage_business(auth.uid(),p_biz_id) then
            raise exception using errcode='42501',message='FINANCE_FORBIDDEN';
        end if;
        update public.staff_shifts set status='open',
            reopen_close_cap=case when p_shift_date<v_today
                then coalesce(least(v_existing.closed_at,v_existing.reopen_close_cap),v_existing.closed_at,v_existing.reopen_close_cap)
                else null end,
            closed_at=null,
            reopened_at=statement_timestamp()
            where id=v_existing.id returning * into v_existing;
        perform public.update_shift_aggregates(p_staff_id,p_biz_id,p_shift_date,0,0,0,0,0,0);
        return jsonb_build_object('ok',true,'action','reopened','shift',to_jsonb(v_existing));
    end if;
    if p_shift_date<>v_today then raise exception using errcode='PT409',message='SHIFT_DATE_REQUIRES_EXISTING_SHIFT'; end if;
    -- The caller supplies schedule/late data, but cannot invent a historical opening time.
    if p_opened_at is null or (p_opened_at at time zone v_tz)::date<>v_today then
        raise exception using errcode='PT409',message='SHIFT_OPEN_TIME_MISMATCH';
    end if;
    -- 20261208090000: a master opens the day's shift only near the branch (the business's radius);
    -- managers opening it for a master and the server's own calls are not located.
    if auth.role()<>'service_role' and not public.finance_can_manage_business(auth.uid(),p_biz_id) then
        perform private.assert_shift_open_nearby(p_biz_id,p_branch_id,p_lat,p_lon,p_accuracy_m);
    end if;
    insert into public.staff_shifts(staff_id,biz_id,branch_id,shift_date,status,opened_at,expected_start,late_minutes)
        values(p_staff_id,p_biz_id,p_branch_id,p_shift_date,'open',statement_timestamp(),p_expected_start,p_late_minutes)
        returning * into v_existing;
    return jsonb_build_object('ok',true,'action','created','shift',to_jsonb(v_existing));
end;
$function$
;

-- public.prepare_booking_notification_deliveries(uuid,uuid,jsonb): 2 refusal(s)
CREATE OR REPLACE FUNCTION public.prepare_booking_notification_deliveries(p_event_id uuid, p_lease_token uuid, p_deliveries jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_event public.booking_notification_outbox; v_delivery jsonb;
begin
    select * into v_event from public.booking_notification_outbox where id=p_event_id for update;
    if not found or v_event.status<>'processing' or v_event.lease_token is distinct from p_lease_token or v_event.lease_until<=clock_timestamp() then
        raise exception 'OUTBOX_LEASE_LOST' using errcode='PT409';
    end if;
    if not exists(select 1 from public.bookings where id=v_event.booking_id and notification_revision=v_event.booking_revision) then
        raise exception 'OUTBOX_EVENT_OBSOLETE' using errcode='PT409';
    end if;
    if v_event.prepared_at is not null then return; end if;
    if p_deliveries is null or jsonb_typeof(p_deliveries)<>'array' or jsonb_array_length(p_deliveries)>200 then
        raise exception 'INVALID_OUTBOX_DELIVERIES' using errcode='22023';
    end if;
    for v_delivery in select value from jsonb_array_elements(p_deliveries) loop
        if octet_length((v_delivery->'payload')::text)>262144 then
            raise exception 'OUTBOX_PAYLOAD_TOO_LARGE' using errcode='22023';
        end if;
        insert into public.booking_notification_deliveries(event_id,delivery_key,channel,payload)
            values(p_event_id,v_delivery->>'key',v_delivery->>'channel',v_delivery->'payload');
    end loop;
    update public.booking_notification_outbox set prepared_at=now() where id=p_event_id;
end;
$function$
;

-- public.read_booking_notification_deliveries(uuid,uuid): 1 refusal(s)
CREATE OR REPLACE FUNCTION public.read_booking_notification_deliveries(p_event_id uuid, p_lease_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_event public.booking_notification_outbox; v_result jsonb;
begin
  select * into v_event from public.booking_notification_outbox where id=p_event_id for update;
  if not found or v_event.status<>'processing' or v_event.lease_token is distinct from p_lease_token or v_event.lease_until<=clock_timestamp() then
    raise exception 'OUTBOX_LEASE_LOST' using errcode='PT409';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('delivery_key',d.delivery_key,'channel',d.channel,'payload',d.payload,
    'status',d.status,'sent_at',d.sent_at,'first_attempt_at',d.first_attempt_at,'last_error_code',d.last_error_code) order by d.delivery_key),'[]')
    into v_result from public.booking_notification_deliveries d where d.event_id=p_event_id;
  if jsonb_array_length(v_result)>200 then raise exception 'INVALID_OUTBOX_DELIVERIES'; end if;
  return v_result;
end;
$function$
;

-- public.record_booking_notification_delivery(uuid,uuid,text,text): 1 refusal(s)
CREATE OR REPLACE FUNCTION public.record_booking_notification_delivery(p_event_id uuid, p_lease_token uuid, p_delivery_key text, p_provider_id text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_event public.booking_notification_outbox;
begin
    select * into v_event from public.booking_notification_outbox where id=p_event_id for update;
    if not found or v_event.status<>'processing' or v_event.lease_token is distinct from p_lease_token or v_event.lease_until<=clock_timestamp() then
        raise exception 'OUTBOX_LEASE_LOST' using errcode='PT409';
    end if;
    update public.booking_notification_deliveries set status='sent',sent_at=coalesce(sent_at,now()),provider_id=coalesce(provider_id,left(p_provider_id,200))
        where event_id=p_event_id and delivery_key=p_delivery_key and status in ('sending','sent');
    if not found then raise exception 'OUTBOX_DELIVERY_NOT_FOUND' using errcode='P0002'; end if;
end;
$function$
;

-- public.record_staff_payout(uuid,uuid,uuid,text,numeric,text,text,timestamp with time zone,uuid,uuid): 1 refusal(s)
CREATE OR REPLACE FUNCTION public.record_staff_payout(p_biz_id uuid, p_actor_id uuid, p_staff_id uuid, p_kind text, p_amount numeric, p_method text, p_reason text DEFAULT NULL::text, p_paid_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_branch_id uuid DEFAULT NULL::uuid, p_request_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET lock_timeout TO '5s'
AS $function$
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
    raise exception using errcode = 'PT409', message = 'PAYOUT_REQUEST_CONFLICT';
end;
$function$
;

-- public.reschedule_booking_request(uuid,uuid,timestamp with time zone,uuid): 1 refusal(s)
CREATE OR REPLACE FUNCTION public.reschedule_booking_request(p_request_id uuid, p_booking_id uuid, p_new_start timestamp with time zone, p_actor_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
declare
  v_caller_hash text;
  v_payload_hash text;
  v_receipt public.booking_creation_requests%rowtype;
  v_booking public.bookings;
  v_locked public.bookings;
  v_duration interval;
  v_end timestamptz;
  v_service_id uuid;
  v_response jsonb;
begin
  if p_actor_id is null then
    raise exception using errcode = '42501', message = 'BOOKING_AUTH_REQUIRED';
  end if;
  if p_request_id is null or p_booking_id is null or p_new_start is null or not isfinite(p_new_start) then
    raise exception using errcode = '22023', message = 'INVALID_RESCHEDULE_REQUEST';
  end if;

  v_caller_hash := encode(sha256(convert_to('reschedule:' || p_actor_id::text, 'UTF8')), 'hex');
  v_payload_hash := encode(sha256(convert_to(jsonb_build_object('kind', 'reschedule',
    'booking_id', p_booking_id, 'start_at', extract(epoch from p_new_start))::text, 'UTF8')), 'hex');
  insert into public.booking_creation_requests(request_id, caller_hash, payload_hash)
  values(p_request_id, v_caller_hash, v_payload_hash)
  on conflict(request_id) do nothing;
  select * into strict v_receipt from public.booking_creation_requests
    where request_id = p_request_id for update;
  if v_receipt.caller_hash <> v_caller_hash or v_receipt.payload_hash <> v_payload_hash then
    raise exception using errcode = 'P0001', message = 'BOOKING_REQUEST_CONFLICT';
  end if;
  -- A replay answers what the first call did, even after the booking changed again.
  if v_receipt.response is not null then return v_receipt.response; end if;

  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
  if v_booking.client_id is distinct from p_actor_id then
    raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
  end if;
  -- Staff before booking: the lock order of every booking and finance command.
  perform id from public.staff where id = v_booking.staff_id for update;
  select * into v_locked from public.bookings where id = p_booking_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
  if row(v_locked.client_id, v_locked.biz_id, v_locked.branch_id, v_locked.staff_id)
    is distinct from row(v_booking.client_id, v_booking.biz_id, v_booking.branch_id, v_booking.staff_id) then
    raise exception using errcode = 'PT409', message = 'BOOKING_CHANGED';
  end if;
  -- A place in the walk-in queue is left, not moved: leave the queue and book a time instead.
  if v_locked.source = 'walk_in' then
    raise exception using errcode = 'P0001', message = 'WALK_IN_RESCHEDULE_NOT_ALLOWED';
  end if;

  if v_locked.status = 'paid' or v_locked.promotion_applied is not null
    or v_locked.subscription_applied is not null
    or exists(select 1 from public.staff_shift_items i where i.booking_id = p_booking_id) then
    raise exception using errcode = 'P0001', message = 'BOOKING_FINANCIAL_REVERSAL_REQUIRED';
  end if;
  if v_locked.status <> 'confirmed' then
    raise exception using errcode = 'P0001', message = 'BOOKING_STATUS_NOT_RESCHEDULABLE';
  end if;
  if v_locked.start_at <= now() then
    raise exception using errcode = 'P0001', message = 'BOOKING_ALREADY_STARTED';
  end if;

  if not exists(select 1 from public.businesses where id = v_locked.biz_id and coalesce(is_approved, false)) then
    raise exception using errcode = '22023', message = 'BUSINESS_NOT_BOOKABLE';
  end if;
  if not exists(select 1 from public.branches where id = v_locked.branch_id and biz_id = v_locked.biz_id and is_active) then
    raise exception using errcode = '22023', message = 'branch not found or inactive';
  end if;
  if not exists(select 1 from public.staff where id = v_locked.staff_id and biz_id = v_locked.biz_id and is_active) then
    raise exception using errcode = '22023', message = 'staff not found or inactive';
  end if;
  -- The services of the visit: booking_services for a complex visit, else the booking's service.
  for v_service_id in
    select bs.service_id from public.booking_services bs where bs.booking_id = p_booking_id
    union
    select v_locked.service_id where not exists(select 1 from public.booking_services bs where bs.booking_id = p_booking_id)
  loop
    if not exists(select 1 from public.services s where s.id = v_service_id and s.biz_id = v_locked.biz_id
        and s.branch_id = v_locked.branch_id and s.active) then
      raise exception using errcode = '22023', message = 'service not found or inactive';
    end if;
    if not public._staff_performs_service(v_locked.staff_id, v_service_id, v_locked.branch_id) then
      raise exception using errcode = '22023', message = 'STAFF_DOES_NOT_PERFORM_SERVICE';
    end if;
  end loop;

  if p_new_start <= now() then
    raise exception using errcode = '22023', message = 'SLOT_IN_PAST';
  end if;
  -- 20261201090000: a client cannot move a visit beyond the horizon of a new booking.
  perform public.assert_booking_within_horizon(v_locked.biz_id, p_new_start);
  if p_new_start = v_locked.start_at then
    raise exception using errcode = '22023', message = 'RESCHEDULE_SAME_TIME';
  end if;
  v_duration := v_locked.end_at - v_locked.start_at;
  v_end := p_new_start + v_duration;
  if not public.schedule_contains_booking(v_locked.staff_id, v_locked.branch_id, p_new_start, v_end) then
    raise exception using errcode = '22023', message = 'SCHEDULE_OUTSIDE_WORKING_HOURS';
  end if;
  if exists(select 1 from public.bookings b
      where b.staff_id = v_locked.staff_id and b.id <> p_booking_id
        and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()))
        and tstzrange(b.start_at, b.end_at, '[)') && tstzrange(p_new_start, v_end, '[)')) then
    raise exception 'time slot is already booked';
  end if;

  update public.bookings set start_at = p_new_start, end_at = v_end where id = p_booking_id;
  perform public.enqueue_booking_notification(p_booking_id, 'confirm');

  v_response := jsonb_build_object('booking_id', p_booking_id, 'rescheduled', true,
    'start_at', p_new_start, 'end_at', v_end);
  update public.booking_creation_requests set booking_id = p_booking_id, response = v_response
    where request_id = p_request_id;
  return v_response;
end;
$function$
;

-- public.return_reminder_check(uuid,uuid): 1 refusal(s)
CREATE OR REPLACE FUNCTION public.return_reminder_check(p_event_id uuid, p_lease_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_now timestamptz := private.return_reminder_now();
    v_event public.booking_notification_outbox;
    v_tz text;
    v_start timestamptz;
    v_local timestamp;
    v_reason text;
    v_due record;
    v_until timestamptz;
begin
    select * into v_event from public.booking_notification_outbox where id = p_event_id for update;
    if not found or v_event.status <> 'processing' or v_event.lease_token is distinct from p_lease_token
       or v_event.lease_until <= clock_timestamp() then
        raise exception 'OUTBOX_LEASE_LOST' using errcode = 'PT409';
    end if;
    if v_event.event_type <> 'return_reminder' then
        raise exception 'INVALID_RETURN_REMINDER_EVENT' using errcode = '22023';
    end if;
    select coalesce(nullif(z.tz, ''), 'Asia/Bishkek'), b.start_at into v_tz, v_start
      from public.bookings b join public.businesses z on z.id = b.biz_id
     where b.id = v_event.booking_id;
    if v_tz is null then
        return jsonb_build_object('action', 'skip', 'reason', 'booking_removed');
    end if;
    v_local := v_now at time zone v_tz;
    -- Quiet hours 22:00-09:00 of the business: back to 11:00 (every claim, also for a prepared event).
    if v_local::time >= time '22:00' or v_local::time < time '09:00' then
        return private.return_reminder_defer(p_event_id, private.return_reminder_next_11(v_now, v_tz), 'quiet_hours');
    end if;
    -- Prepared: the decision is taken; a retry does not judge again.
    if v_event.prepared_at is not null then
        return jsonb_build_object('action', 'send');
    end if;
    v_reason := private.return_reminder_skip_reason(v_event.booking_id, 'send');
    if v_reason = 'not_due' then
        -- The term got longer after queueing. Within 3 days: wait for the new due time. Further: end the event
        -- (obsolete / not_due); the scan re-arms it when the cycle is due (review S5).
        select * into v_due from private.return_reminder_due(v_event.booking_id) d limit 1;
        if v_due.due_on is null then
            return jsonb_build_object('action', 'skip', 'reason', 'no_due');
        end if;
        v_until := (v_due.due_on + time '11:00') at time zone v_tz;
        if v_until > v_now + interval '3 days' then
            return jsonb_build_object('action', 'skip', 'reason', 'not_due');
        end if;
        return private.return_reminder_defer(p_event_id, v_until, 'not_due');
    elsif v_reason in ('throttled_business', 'throttled_global') then
        return private.return_reminder_defer(p_event_id, private.return_reminder_next_11(v_now, v_tz), v_reason);
    elsif v_reason is not null then
        return jsonb_build_object('action', 'skip', 'reason', v_reason);
    end if;
    select * into v_due from private.return_reminder_due(v_event.booking_id) d limit 1;
    return jsonb_build_object('action', 'send', 'due_on', v_due.due_on, 'days', v_due.days, 'service_id', v_due.service_id,
        'elapsed_days', (v_local::date - (v_start at time zone v_tz)::date));
end;
$function$
;

-- public.save_staff_shift_command_internal_v1(uuid,uuid,date,jsonb,uuid,boolean,bigint): 2 refusal(s), 1 handler(s) that re-raise retryable errors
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
    v_pm numeric; v_ps numeric; v_sum numeric; v_master numeric; v_name text; v_service text;
    v_ids uuid[]:='{}'; v_booking_ids uuid[]:='{}'; v_position integer:=0; v_existing_count integer; v_written integer;
    v_prices jsonb:='{}'; v_price numeric; v_discounts jsonb:='{}'; v_packages jsonb:='{}'; v_prepaid boolean;
    v_pending uuid[]:='{}'; v_settled boolean;
    -- 20261226090400 (R4): the amount each booking line is being saved with, as the promotion base, and the
    -- amounts the master typed anew (not the echo of a saved benefit price).
    v_bases jsonb:='{}'; v_typed jsonb:='{}'; v_existing record; v_promo jsonb; v_new_final numeric;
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
            select benefit_price,discount_amount into v_existing from public.staff_shift_items where id=v_id and shift_id=v_shift.id;
            if v_existing.benefit_price is not null and v_amount=v_existing.benefit_price then
                v_bases:=v_bases||jsonb_build_object(v_booking_id::text,v_existing.benefit_price+coalesce(v_existing.discount_amount,0));
            elsif v_amount>0 then
                v_bases:=v_bases||jsonb_build_object(v_booking_id::text,v_amount);
                v_typed:=v_typed||jsonb_build_object(v_booking_id::text,v_amount);
            else
                v_bases:=v_bases||jsonb_build_object(v_booking_id::text,null);
            end if;
        end if;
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
        end if;
        v_price:=(coalesce(v_booking.subscription_applied,v_booking.promotion_applied)->>'final_amount')::numeric;
        v_prepaid:=coalesce((v_booking.subscription_applied->>'prepaid')::boolean,false);
        if v_price is not null then
            v_prices:=v_prices||jsonb_build_object(v_booking_id::text,v_price);
            v_discounts:=v_discounts||jsonb_build_object(v_booking_id::text,
                -- A prepaid package visit 0; a card catalog - price; a promotion original - final (R4, P13).
                private.booking_benefit_discount(v_booking_id));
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
            -- Rolled back with this subtransaction (R4): the promotion is priced on the amounts being saved.
            perform set_config('kezek.promotion_base',v_bases::text,true);
            foreach v_booking_id in array v_pending loop
                v_settled:=true;
                begin
                    perform public.update_booking_status_with_promotion(v_booking_id,'paid');
                exception when others then
                    if sqlstate in ('PT409','40001','40P01','55P03','57014') then raise; end if;
                    v_settled:=false;
                end;
                if v_settled then
                    select (coalesce(subscription_applied,promotion_applied)->>'final_amount')::numeric,
                            coalesce((subscription_applied->>'prepaid')::boolean,false)
                        into v_price,v_prepaid from public.bookings where id=v_booking_id;
                    if v_price is not null then
                        v_prices:=v_prices||jsonb_build_object(v_booking_id::text,v_price);
                        v_discounts:=v_discounts||jsonb_build_object(v_booking_id::text,
                            private.booking_benefit_discount(v_booking_id));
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
                then coalesce(nullif(e.benefit_price+coalesce(e.discount_amount,0),0),nullif(private.booking_catalog_amount(e.booking_id),0),i.service_amount)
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
$function$
;

-- public.save_staff_shift_command(uuid,uuid,date,jsonb,uuid,boolean,bigint,uuid): 5 refusal(s)
CREATE OR REPLACE FUNCTION public.save_staff_shift_command(p_staff_id uuid, p_biz_id uuid, p_shift_date date, p_items jsonb, p_actor_id uuid DEFAULT NULL::uuid, p_allow_create boolean DEFAULT false, p_expected_revision bigint DEFAULT NULL::bigint, p_expected_shift_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
            raise exception using errcode='PT409',message='SHIFT_DATE_MISMATCH';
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
        if v_shift.status<>'open' then raise exception using errcode='PT409',message='SHIFT_CLOSED'; end if;
        if p_expected_shift_id is distinct from v_shift.id or
            p_expected_revision is distinct from v_shift.ledger_revision then
            raise exception using errcode='PT409',message='SHIFT_STALE';
        end if;
    elsif p_expected_shift_id is not null or p_expected_revision is not null then
        raise exception using errcode='PT409',message='SHIFT_STALE';
    end if;
    if p_shift_date>v_today or (v_shift.id is null and p_shift_date<>v_today) then
        raise exception using errcode='PT409',message='SHIFT_DATE_REQUIRES_EXISTING_SHIFT';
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
$function$
;

-- public.update_booking_status_with_promotion(uuid,public.booking_status): 1 refusal(s)
CREATE OR REPLACE FUNCTION public.update_booking_status_with_promotion(p_booking_id uuid, p_new_status public.booking_status)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_booking record; v_result jsonb; v_package uuid; v_candidate jsonb; v_skip_package boolean := false;
    v_catalog numeric; v_promotion_benefit numeric;
begin
    select * into v_booking from public.bookings where id=p_booking_id for update;
    if not found then raise exception using errcode='42501',message='FINANCE_FORBIDDEN'; end if;
    perform public.assert_finance_access(v_booking.biz_id,v_booking.staff_id);
    if p_new_status='paid' and v_booking.status='paid' then
        return jsonb_build_object('applied',v_booking.subscription_applied is not null or v_booking.promotion_applied is not null,
            'already_paid',true)||coalesce(v_booking.subscription_applied,v_booking.promotion_applied,'{}'::jsonb);
    end if;
    perform public.update_booking_status_no_check(p_booking_id,p_new_status);
    if p_new_status<>'paid' then return jsonb_build_object('applied',false,'reason','Status is not paid'); end if;
    if v_booking.client_id is not null
        and not exists(select 1 from public.client_visit_package_uses where booking_id=p_booking_id) then
        -- A prepaid package comes first (N5: it is picked before any card); only a discount card competes.
        v_package:=public.get_applicable_visit_package_for_booking(p_booking_id);
        if v_package is not null and exists(select 1 from public.client_visit_packages where id=v_package and sale_price is null) then
            perform pg_advisory_xact_lock(hashtextextended('promotion:'||v_booking.client_id::text||':'||v_booking.biz_id::text,0));
            v_candidate:=private.promotion_candidate(p_booking_id);
            if v_candidate is not null then
                -- 20261226090500 (S1): both benefits valued on the catalog price, the same in the save preview
                -- and in the close; the promotion that wins is then priced on the recorded amount (R4).
                v_catalog:=greatest(coalesce(private.booking_catalog_amount(p_booking_id),0),0);
                v_promotion_benefit:=case when v_candidate->>'promotion_type'='free_after_n_visits' then v_catalog
                    else v_catalog-round(v_catalog*(100-least(greatest(coalesce((v_candidate->>'discount_percent')::numeric,0),0),100))/100,2) end;
                v_skip_package:=v_promotion_benefit>private.discount_card_benefit(p_booking_id,v_package);
            end if;
        end if;
    end if;
    if not v_skip_package then
        v_result:=public.apply_visit_package_to_booking(p_booking_id);
        if v_result->>'applied'='true' then return v_result; end if;
        -- A failed concurrent package debit is an operational failure, not permission to grant another benefit.
        if v_result->>'reason'='Package visit count race' then
            raise exception using errcode='PT409',message='PACKAGE_CHANGED';
        end if;
    end if;
    v_result:=public.apply_promotion_to_booking(p_booking_id);
    if v_result ? 'error' then raise exception using errcode='P0001',message='PROMOTION_APPLICATION_FAILED'; end if;
    return coalesce(v_result,jsonb_build_object('applied',false));
end;
$function$
;

commit;
