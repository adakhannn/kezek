-- Tariffs: a payment during the free trial keeps the trial's remaining days (TARIFFS §3).
--
-- Before: confirming the first payment while the business was on its trial (90 days of «Салон» at launch)
-- started the paid period at once and the rest of the trial was lost. Now the paid plan still starts at
-- confirmation, and the whole days left of the trial are added to the end of the paid period (day for
-- day, on top of any upgrade bonus). Renewals are unchanged. Same signature, grants and owner.

create or replace function public.confirm_billing_payment(p_payment uuid, p_actor uuid, p_kkm_receipt_no text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_payment public.billing_payments%rowtype;
    v_invoice public.billing_invoices%rowtype;
    v_sub public.business_subscriptions%rowtype;
    v_old_price integer;
    v_new_price integer;
    v_now timestamptz := now();
    v_tz text;
    v_start timestamptz;
    v_end timestamptz;
    v_period_start timestamptz;
    v_left integer := 0;
    v_bonus integer := 0;
    v_trial_left integer := 0;
begin
    select * into v_payment from public.billing_payments pay where pay.id = p_payment for update;
    if not found then
        raise exception using errcode = 'P0001', message = 'BILLING_PAYMENT_NOT_FOUND';
    end if;
    if v_payment.status <> 'pending' then
        raise exception using errcode = 'P0001', message = 'BILLING_PAYMENT_NOT_PENDING';
    end if;
    select * into v_invoice from public.billing_invoices i where i.id = v_payment.invoice_id for update;
    if v_invoice.status <> 'issued' then
        raise exception using errcode = 'P0001', message = 'BILLING_INVOICE_NOT_OPEN';
    end if;
    if v_payment.amount_tyiyn <> v_invoice.total_tyiyn then
        raise exception using errcode = 'P0001', message = format('BILLING_AMOUNT_MISMATCH:%s:%s', v_payment.amount_tyiyn, v_invoice.total_tyiyn);
    end if;
    perform private.billing_ensure_subscription(v_invoice.biz_id);
    select * into v_sub from public.business_subscriptions s where s.biz_id = v_invoice.biz_id for update;
    v_tz := private.billing_tz(v_invoice.biz_id);

    if v_invoice.period_kind = 'renewal' and v_sub.status in ('active', 'past_due') and v_sub.current_period_end is not null then
        v_start := v_sub.current_period_end;
    else
        v_start := v_now;
    end if;
    if v_invoice.period_kind = 'upgrade' and v_sub.status in ('active', 'past_due') and v_sub.current_period_end > v_now then
        select p.price_month_som into v_old_price from public.billing_plans p where p.code = v_sub.plan_code;
        select p.price_month_som into v_new_price from public.billing_plans p where p.code = v_invoice.plan_code;
        v_left := floor(extract(epoch from (v_sub.current_period_end - v_now)) / 86400)::integer;
        if coalesce(v_new_price, 0) > 0 then
            v_bonus := floor(v_left::numeric * coalesce(v_old_price, 0) / v_new_price)::integer;
        end if;
    end if;
    -- Paying during the trial does not burn it: the paid plan starts now and the whole days left of the
    -- trial are added to the paid period, day for day.
    if v_invoice.period_kind <> 'renewal' and v_sub.status = 'trialing' and v_sub.trial_ends_at > v_now then
        v_trial_left := floor(extract(epoch from (v_sub.trial_ends_at - v_now)) / 86400)::integer;
        v_bonus := v_bonus + v_trial_left;
    end if;
    v_end := private.billing_add_cycle(v_start, v_invoice.billing_cycle, v_tz) + make_interval(days => v_bonus);
    -- A renewal paid ahead keeps the running period's start in the subscription.
    v_period_start := case when v_invoice.period_kind = 'renewal' and v_start > v_now and v_sub.current_period_start is not null
        then v_sub.current_period_start else v_start end;

    update public.billing_invoices i set status = 'paid', paid_at = v_now, period_start = v_start, period_end = v_end
     where i.id = v_invoice.id;
    update public.billing_payments pay set status = 'confirmed', confirmed_by = p_actor, confirmed_at = v_now,
        kkm_receipt_no = nullif(btrim(coalesce(p_kkm_receipt_no, '')), '')
     where pay.id = p_payment;
    update public.business_subscriptions s set
        status = 'active',
        plan_code = v_invoice.plan_code,
        billing_cycle = v_invoice.billing_cycle,
        current_period_start = v_period_start,
        current_period_end = v_end,
        grace_ends_at = null,
        cancel_at_period_end = false,
        pending_plan_code = case when v_invoice.period_kind = 'renewal' and s.pending_plan_code is distinct from v_invoice.plan_code
            then s.pending_plan_code else null end,
        updated_at = v_now
     where s.biz_id = v_invoice.biz_id;

    perform private.billing_event(v_invoice.biz_id, p_actor, 'payment.confirmed', jsonb_build_object(
        'payment_id', p_payment, 'invoice_id', v_invoice.id, 'number', v_invoice.number, 'kind', v_invoice.period_kind,
        'plan_code', v_invoice.plan_code, 'from_plan', v_sub.plan_code, 'from_status', v_sub.status,
        'period_start', v_start, 'period_end', v_end, 'bonus_days', v_bonus, 'days_left', v_left, 'trial_days_carried', v_trial_left));
    return jsonb_build_object(
        'payment_id', p_payment, 'invoice_id', v_invoice.id, 'biz_id', v_invoice.biz_id, 'number', v_invoice.number,
        'period_start', v_start, 'period_end', v_end, 'bonus_days', v_bonus, 'trial_days_carried', v_trial_left,
        'plan_code', v_invoice.plan_code);
end;
$$;
