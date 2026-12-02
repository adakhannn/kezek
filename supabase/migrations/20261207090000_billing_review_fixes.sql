-- Tariffs: fixes from the independent review of 2026-12-02 (tariffs are launched in production).
--
-- * record_billing_refund: a full refund of a renewal paid ahead removes only that future period; the
--   running paid period stays (before: the business dropped to Start at once).
-- * launch_billing: the launch trial goes to approved businesses only; a business approved later starts
--   its own trial then (before: it kept the launch trial row and lost most of it).
-- * issue_billing_invoice: a replaced invoice is voided only when no payment of it is under review.
-- * billing_daily_tick: no renewal reminder while a payment of that invoice is under review; reminders are
--   claimed for 15 minutes before the cron sends them (an overlapping run does not send them twice) and
--   unsent ones are retried for 14 days, 200 per run.
-- * private.online_hidden_staff: the business's own active masters see every master (the staff workspace
--   reads the slots of the master it books for), like its managers.

alter table public.billing_notifications add column claimed_until timestamptz;

-- The unsent reminders the cron sends now, claimed so an overlapping run skips them.
create function private.billing_claim_notifications()
returns jsonb
language sql
security definer
set search_path = pg_catalog, public
as $$
    with claimed as (
        update public.billing_notifications n set claimed_until = now() + interval '15 minutes'
         where n.id in (
            select c.id from public.billing_notifications c
             where c.sent_at is null and c.attempts < 5 and c.created_at > now() - interval '14 days'
               and (c.claimed_until is null or c.claimed_until < now())
             order by c.created_at
             limit 200
             for update skip locked)
        returning n.id, n.biz_id, n.kind, n.period_key, n.payload, n.attempts, n.created_at
    )
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', c.id, 'biz_id', c.biz_id, 'kind', c.kind, 'period_key', c.period_key, 'payload', c.payload,
        'attempts', c.attempts) order by c.created_at), '[]'::jsonb)
      from claimed c;
$$;

revoke all on function private.billing_claim_notifications() from public;

CREATE OR REPLACE FUNCTION public.record_billing_refund(p_payment uuid, p_amount_tyiyn bigint, p_reason text, p_reference text, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_payment public.billing_payments%rowtype;
    v_invoice public.billing_invoices%rowtype;
    v_refunded bigint;
    v_full boolean;
    v_first timestamptz;
    v_refund public.billing_refunds%rowtype;
    v_to_free boolean := false;
begin
    if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 500 then
        raise exception using errcode = 'P0001', message = 'BILLING_REASON_REQUIRED';
    end if;
    select * into v_payment from public.billing_payments pay where pay.id = p_payment for update;
    if not found then
        raise exception using errcode = 'P0001', message = 'BILLING_PAYMENT_NOT_FOUND';
    end if;
    if v_payment.status <> 'confirmed' then
        raise exception using errcode = 'P0001', message = 'BILLING_PAYMENT_NOT_CONFIRMED';
    end if;
    if p_amount_tyiyn is null or p_amount_tyiyn <= 0 then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:amount';
    end if;
    select coalesce(sum(r.amount_tyiyn), 0) into v_refunded from public.billing_refunds r where r.payment_id = p_payment;
    if v_refunded + p_amount_tyiyn > v_payment.amount_tyiyn then
        raise exception using errcode = 'P0001', message = format('BILLING_REFUND_EXCEEDS:%s', v_payment.amount_tyiyn - v_refunded);
    end if;
    v_full := v_refunded + p_amount_tyiyn = v_payment.amount_tyiyn;
    select * into v_invoice from public.billing_invoices i where i.id = v_payment.invoice_id;
    select min(pay.confirmed_at) into v_first from public.billing_payments pay
     where pay.biz_id = v_payment.biz_id and pay.status = 'confirmed';

    insert into public.billing_refunds (payment_id, invoice_id, biz_id, amount_tyiyn, reason, reference, full_refund, created_by)
    values (p_payment, v_payment.invoice_id, v_payment.biz_id, p_amount_tyiyn, btrim(p_reason),
        nullif(btrim(coalesce(p_reference, '')), ''), v_full, p_actor)
    returning * into v_refund;

    if v_full and v_invoice.period_end > now() then
        if v_invoice.period_start is not null and v_invoice.period_start > now() then
            -- 20261207090000: a renewal paid ahead; the running period stays, the refunded one is removed.
            update public.business_subscriptions s set current_period_end = v_invoice.period_start, updated_at = now()
             where s.biz_id = v_payment.biz_id and s.status in ('active', 'past_due')
               and s.current_period_end = v_invoice.period_end;
        else
            update public.business_subscriptions s set status = 'free', plan_code = 'start', grace_ends_at = null,
                pending_plan_code = null, cancel_at_period_end = false, updated_at = now()
             where s.biz_id = v_payment.biz_id and s.status in ('active', 'past_due')
               and s.current_period_end <= v_invoice.period_end;
            v_to_free := found;
        end if;
    end if;
    perform private.billing_event(v_payment.biz_id, p_actor, 'refund.recorded', jsonb_build_object(
        'refund_id', v_refund.id, 'payment_id', p_payment, 'invoice_id', v_payment.invoice_id,
        'amount_tyiyn', p_amount_tyiyn, 'full', v_full, 'moved_to_free', v_to_free));
    return to_jsonb(v_refund) || jsonb_build_object(
        'moved_to_free', v_to_free,
        'within_14_days', v_first is not null and v_first + interval '14 days' > now());
end;
$function$
;

CREATE OR REPLACE FUNCTION public.launch_billing(p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_set public.billing_settings%rowtype;
    v_count integer;
begin
    select * into v_set from public.billing_settings s where s.id for update;
    if v_set.launched_at is not null then
        return jsonb_build_object('already_launched', true, 'launched_at', v_set.launched_at, 'trials_started', 0);
    end if;
    update public.billing_settings s set launched_at = now(), updated_at = now(), updated_by = p_actor where s.id
    returning * into v_set;
    insert into public.business_subscriptions (biz_id, plan_code, status, trial_ends_at)
    select b.id, 'salon', 'trialing', now() + make_interval(days => v_set.launch_trial_days)
      from public.businesses b
     where b.is_approved is true
       and not exists (select 1 from public.business_subscriptions s where s.biz_id = b.id);
    get diagnostics v_count = row_count;
    perform private.billing_event(null, p_actor, 'billing.launched', jsonb_build_object(
        'launched_at', v_set.launched_at, 'trials_started', v_count, 'trial_days', v_set.launch_trial_days));
    return jsonb_build_object('already_launched', false, 'launched_at', v_set.launched_at, 'trials_started', v_count);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.issue_billing_invoice(p_biz uuid, p_plan text, p_cycle text, p_kind text, p_actor uuid, p_promo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_set public.billing_settings%rowtype;
    v_plan public.billing_plans%rowtype;
    v_current public.billing_plans%rowtype;
    v_sub public.business_subscriptions%rowtype;
    v_promo public.billing_promo_codes%rowtype;
    v_invoice public.billing_invoices%rowtype;
    v_paid boolean;
    v_kind text;
    v_promo_code text;
    v_price bigint;
    v_discount bigint := 0;
    v_total bigint;
    v_locked bigint;
    v_tax jsonb;
    v_mode text;
    v_vat numeric;
    v_st numeric;
    v_year integer;
    v_no integer;
begin
    select * into v_set from public.billing_settings s where s.id;
    if v_set.launched_at is null then
        raise exception using errcode = 'P0001', message = 'BILLING_NOT_LAUNCHED';
    end if;
    if coalesce(btrim(v_set.seller ->> 'name'), '') = '' or coalesce(btrim(v_set.seller ->> 'inn'), '') = ''
        or coalesce(btrim(v_set.seller ->> 'address'), '') = '' or coalesce(btrim(v_set.seller ->> 'account'), '') = '' then
        raise exception using errcode = 'P0001', message = 'BILLING_SELLER_MISSING';
    end if;
    if v_set.offer_version is null then
        raise exception using errcode = 'P0001', message = 'BILLING_OFFER_MISSING';
    end if;
    if p_cycle is null or p_cycle not in ('month', 'year') then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:cycle';
    end if;
    select * into v_plan from public.billing_plans p where p.code = p_plan;
    if not found then
        raise exception using errcode = 'P0001', message = 'BILLING_PLAN_NOT_FOUND';
    end if;
    if (case when p_cycle = 'year' then v_plan.price_year_som else v_plan.price_month_som end) <= 0 then
        raise exception using errcode = 'P0001', message = 'BILLING_FREE_PLAN';
    end if;

    perform private.billing_ensure_subscription(p_biz);
    select * into v_sub from public.business_subscriptions s where s.biz_id = p_biz for update;

    if coalesce(btrim(v_sub.buyer ->> 'legal_name'), '') = '' or coalesce(v_sub.buyer ->> 'inn', '') !~ '^[0-9]{14}$'
        or coalesce(btrim(v_sub.buyer ->> 'address'), '') = '' then
        raise exception using errcode = 'P0001', message = 'BILLING_BUYER_MISSING';
    end if;
    if not exists (select 1 from public.billing_offer_acceptances a
                    where a.biz_id = p_biz and a.offer_version = v_set.offer_version) then
        raise exception using errcode = 'P0001', message = format('BILLING_OFFER_NOT_ACCEPTED:%s', v_set.offer_version);
    end if;

    v_paid := v_sub.status in ('active', 'past_due');
    select * into v_current from public.billing_plans p where p.code = v_sub.plan_code;
    if p_kind is null then
        if v_paid and p_plan in (v_sub.plan_code, coalesce(v_sub.pending_plan_code, v_sub.plan_code)) then
            v_kind := 'renewal';
        elsif v_paid and v_plan.price_month_som > v_current.price_month_som then
            v_kind := 'upgrade';
        elsif v_paid then
            raise exception using errcode = 'P0001', message = 'BILLING_DOWNGRADE_NEXT_PERIOD';
        else
            v_kind := 'new';
        end if;
    else
        v_kind := p_kind;
        if v_kind not in ('new', 'renewal', 'upgrade')
            or (v_kind = 'renewal' and not (v_paid and p_plan in (v_sub.plan_code, coalesce(v_sub.pending_plan_code, v_sub.plan_code))))
            or (v_kind = 'upgrade' and not (v_paid and v_plan.price_month_som > v_current.price_month_som))
            or (v_kind = 'new' and v_paid) then
            raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:kind';
        end if;
    end if;

    -- An open invoice for the same thing is the answer (double clicks, the tick and the owner).
    select * into v_invoice from public.billing_invoices i
     where i.biz_id = p_biz and i.status = 'issued' and i.plan_code = p_plan and i.billing_cycle = p_cycle
       and i.period_kind = v_kind
       and (v_kind <> 'renewal' or i.renewal_of_period_end = v_sub.current_period_end)
       and p_promo is null
     order by i.issued_at desc limit 1;
    if found then
        return to_jsonb(v_invoice) || jsonb_build_object('reused', true);
    end if;

    if exists (select 1 from public.billing_payments pay join public.billing_invoices i on i.id = pay.invoice_id
                where i.biz_id = p_biz and i.status = 'issued' and pay.status = 'pending') then
        raise exception using errcode = 'P0001', message = 'BILLING_PAYMENT_PENDING';
    end if;

    update public.billing_invoices i set status = 'void', void_reason = 'superseded'
     where i.biz_id = p_biz and i.status = 'issued'
       and not exists (select 1 from public.billing_payments pay where pay.invoice_id = i.id and pay.status = 'pending');

    -- Promo: an explicit code (super admin) is attached to the subscription and counted once per business.
    v_promo_code := coalesce(p_promo, v_sub.promo_code);
    if v_promo_code is not null then
        select * into v_promo from public.billing_promo_codes c where c.code = v_promo_code for update;
        if not found or not v_promo.is_active or (v_promo.valid_until is not null and v_promo.valid_until <= now()) then
            if p_promo is not null then
                raise exception using errcode = 'P0001', message = 'BILLING_PROMO_INVALID';
            end if;
            v_promo_code := null;
        elsif p_promo is not null and v_sub.promo_code is distinct from p_promo then
            if v_promo.max_uses is not null and v_promo.uses >= v_promo.max_uses then
                raise exception using errcode = 'P0001', message = 'BILLING_PROMO_EXHAUSTED';
            end if;
            update public.billing_promo_codes c set uses = c.uses + 1 where c.code = p_promo;
            update public.business_subscriptions s set promo_code = p_promo, updated_at = now() where s.biz_id = p_biz;
        end if;
    end if;

    v_price := (case when p_cycle = 'year' then v_plan.price_year_som else v_plan.price_month_som end)::bigint * 100;
    -- Notified price change: a renewal before price_locked_until keeps the last paid price of this plan and cycle.
    if v_kind = 'renewal' and v_sub.price_locked_until is not null and v_sub.price_locked_until > now() then
        select i.price_tyiyn into v_locked from public.billing_invoices i
         where i.biz_id = p_biz and i.status = 'paid' and i.plan_code = p_plan and i.billing_cycle = p_cycle
         order by i.paid_at desc limit 1;
        if v_locked is not null then
            v_price := least(v_price, v_locked);
        end if;
    end if;
    if v_promo_code is not null then
        v_discount := case when v_promo.percent is not null then (v_price * v_promo.percent) / 100
            else least(v_promo.fixed_tyiyn, v_price) end;
    end if;
    v_total := v_price - v_discount;
    if v_total <= 0 then
        raise exception using errcode = 'P0001', message = 'BILLING_PROMO_INVALID';
    end if;

    -- Tax line by the profile in force (TARIFFS §6): taxes are included in the price.
    v_mode := coalesce(v_set.tax_profile ->> 'mode', 'none');
    if v_mode = 'vat_included' then
        v_vat := coalesce((v_set.tax_profile ->> 'vat_percent')::numeric, 0);
        v_st := coalesce((v_set.tax_profile ->> 'sales_tax_percent')::numeric, 0);
        v_tax := jsonb_build_object('mode', v_mode, 'vat_percent', v_vat, 'sales_tax_percent', v_st,
            'vat_tyiyn', round(v_total * v_vat / (100 + v_vat + v_st))::bigint,
            'sales_tax_tyiyn', round(v_total * v_st / (100 + v_vat + v_st))::bigint,
            'effective_from', v_set.tax_profile -> 'effective_from');
    else
        v_tax := jsonb_build_object('mode', 'none', 'effective_from', v_set.tax_profile -> 'effective_from');
    end if;

    v_year := extract(year from now() at time zone 'Asia/Bishkek')::integer;
    insert into public.billing_invoice_counters as c (year, last_no) values (v_year, 1)
    on conflict (year) do update set last_no = c.last_no + 1
    returning c.last_no into v_no;

    insert into public.billing_invoices (number, biz_id, plan_code, billing_cycle, period_kind, renewal_of_period_end,
        price_tyiyn, discount_tyiyn, total_tyiyn, tax_line, seller, buyer, offer_version, promo_code, issued_by, due_at)
    values (format('KZ-%s-%s', v_year, lpad(v_no::text, 6, '0')), p_biz, p_plan, p_cycle, v_kind,
        case when v_kind = 'renewal' then v_sub.current_period_end end,
        v_price, v_discount, v_total, v_tax, v_set.seller, v_sub.buyer, v_set.offer_version, v_promo_code, p_actor,
        case when v_kind = 'renewal' then greatest(v_sub.current_period_end, now()) else now() + interval '7 days' end)
    returning * into v_invoice;

    perform private.billing_event(p_biz, p_actor, 'invoice.issued', jsonb_build_object(
        'invoice_id', v_invoice.id, 'number', v_invoice.number, 'plan_code', p_plan, 'cycle', p_cycle,
        'kind', v_kind, 'total_tyiyn', v_total, 'promo_code', v_promo_code));
    return to_jsonb(v_invoice) || jsonb_build_object('reused', false);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.billing_daily_tick(p_now timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_set public.billing_settings%rowtype;
    v_row record;
    v_tz text;
    v_key text;
    v_days integer;
    v_stage text;
    v_invoice jsonb;
    v_trials integer := 0;
    v_past_due integer := 0;
    v_to_free integer := 0;
    v_downgrades integer := 0;
    v_invoices integer := 0;
    v_failures integer := 0;
    v_now timestamptz := coalesce(p_now, now());
begin
    select * into v_set from public.billing_settings s where s.id;
    if v_set.launched_at is null then
        return jsonb_build_object('launched', false, 'notifications', '[]'::jsonb);
    end if;

    -- 1. Trials that ended.
    for v_row in select s.biz_id, s.plan_code, s.trial_ends_at from public.business_subscriptions s
                  where s.status = 'trialing' and s.trial_ends_at <= v_now for update loop
        update public.business_subscriptions s set status = 'free', plan_code = 'start', updated_at = now()
         where s.biz_id = v_row.biz_id;
        perform private.billing_event(v_row.biz_id, null, 'subscription.trial_ended', jsonb_build_object('plan_code', v_row.plan_code));
        v_tz := private.billing_tz(v_row.biz_id);
        perform private.billing_queue_notification(v_row.biz_id, 'trial_ended',
            to_char(v_row.trial_ends_at at time zone v_tz, 'YYYY-MM-DD'), jsonb_build_object('plan_code', v_row.plan_code));
        v_trials := v_trials + 1;
    end loop;

    -- 2. Paid periods that ended.
    for v_row in select s.biz_id, s.plan_code, s.pending_plan_code, s.cancel_at_period_end, s.current_period_end
                   from public.business_subscriptions s
                  where s.status = 'active' and s.current_period_end <= v_now for update loop
        v_tz := private.billing_tz(v_row.biz_id);
        v_key := to_char(v_row.current_period_end at time zone v_tz, 'YYYY-MM-DD');
        if v_row.cancel_at_period_end then
            update public.business_subscriptions s set status = 'free', plan_code = 'start', pending_plan_code = null,
                cancel_at_period_end = false, updated_at = now()
             where s.biz_id = v_row.biz_id;
            perform private.billing_event(v_row.biz_id, null, 'subscription.moved_to_free', jsonb_build_object(
                'plan_code', v_row.plan_code, 'reason', 'renewal_cancelled'));
            perform private.billing_queue_notification(v_row.biz_id, 'moved_to_free', v_key,
                jsonb_build_object('plan_code', v_row.plan_code));
            v_to_free := v_to_free + 1;
        else
            if v_row.pending_plan_code is not null then
                perform private.billing_event(v_row.biz_id, null, 'subscription.downgrade_applied', jsonb_build_object(
                    'from', v_row.plan_code, 'to', v_row.pending_plan_code));
                v_downgrades := v_downgrades + 1;
            end if;
            update public.business_subscriptions s set status = 'past_due',
                plan_code = coalesce(s.pending_plan_code, s.plan_code), pending_plan_code = null,
                grace_ends_at = s.current_period_end + make_interval(days => v_set.grace_days), updated_at = now()
             where s.biz_id = v_row.biz_id;
            perform private.billing_event(v_row.biz_id, null, 'subscription.past_due', jsonb_build_object(
                'plan_code', coalesce(v_row.pending_plan_code, v_row.plan_code), 'grace_days', v_set.grace_days));
            perform private.billing_queue_notification(v_row.biz_id, 'past_due', v_key, jsonb_build_object(
                'plan_code', coalesce(v_row.pending_plan_code, v_row.plan_code),
                'grace_ends_at', v_row.current_period_end + make_interval(days => v_set.grace_days)));
            v_past_due := v_past_due + 1;
        end if;
    end loop;

    -- 3. Grace periods that ended.
    for v_row in select s.biz_id, s.plan_code, s.current_period_end from public.business_subscriptions s
                  where s.status = 'past_due' and s.grace_ends_at <= v_now for update loop
        update public.business_subscriptions s set status = 'free', plan_code = 'start', grace_ends_at = null,
            pending_plan_code = null, cancel_at_period_end = false, updated_at = now()
         where s.biz_id = v_row.biz_id;
        perform private.billing_event(v_row.biz_id, null, 'subscription.moved_to_free', jsonb_build_object(
            'plan_code', v_row.plan_code, 'reason', 'unpaid'));
        v_tz := private.billing_tz(v_row.biz_id);
        perform private.billing_queue_notification(v_row.biz_id, 'moved_to_free',
            to_char(v_row.current_period_end at time zone v_tz, 'YYYY-MM-DD'), jsonb_build_object('plan_code', v_row.plan_code));
        v_to_free := v_to_free + 1;
    end loop;

    -- Grace ending tomorrow.
    for v_row in select s.biz_id, s.plan_code, s.current_period_end, s.grace_ends_at from public.business_subscriptions s
                  where s.status = 'past_due' and s.grace_ends_at > v_now and s.grace_ends_at <= v_now + interval '1 day' loop
        v_tz := private.billing_tz(v_row.biz_id);
        perform private.billing_queue_notification(v_row.biz_id, 'grace_ending',
            to_char(v_row.current_period_end at time zone v_tz, 'YYYY-MM-DD'),
            jsonb_build_object('plan_code', v_row.plan_code, 'grace_ends_at', v_row.grace_ends_at));
    end loop;

    -- Trials ending within 3 days.
    for v_row in select s.biz_id, s.plan_code, s.trial_ends_at from public.business_subscriptions s
                  where s.status = 'trialing' and s.trial_ends_at > v_now and s.trial_ends_at <= v_now + interval '3 days' loop
        v_tz := private.billing_tz(v_row.biz_id);
        perform private.billing_queue_notification(v_row.biz_id, 'trial_ending',
            to_char(v_row.trial_ends_at at time zone v_tz, 'YYYY-MM-DD'),
            jsonb_build_object('plan_code', v_row.plan_code, 'trial_ends_at', v_row.trial_ends_at));
    end loop;

    -- 4. Renewal invoices and reminders.
    for v_row in select s.biz_id, s.plan_code, s.pending_plan_code, s.billing_cycle, s.current_period_end
                   from public.business_subscriptions s
                  where s.status = 'active' and not s.cancel_at_period_end
                    and s.current_period_end > v_now
                    and s.current_period_end <= v_now + make_interval(days => v_set.renewal_notice_days) loop
        v_invoice := null;
        select to_jsonb(i) into v_invoice from public.billing_invoices i
         where i.biz_id = v_row.biz_id and i.period_kind = 'renewal' and i.status <> 'void'
           and i.renewal_of_period_end = v_row.current_period_end
         limit 1;
        -- An open invoice the owner chose (an upgrade, another cycle) is not replaced: it is the one to pay.
        if v_invoice is null then
            select to_jsonb(i) into v_invoice from public.billing_invoices i
             where i.biz_id = v_row.biz_id and i.status = 'issued'
             order by i.issued_at desc limit 1;
        end if;
        if v_invoice is null then
            begin
                v_invoice := public.issue_billing_invoice(v_row.biz_id, coalesce(v_row.pending_plan_code, v_row.plan_code),
                    v_row.billing_cycle, 'renewal', null, null);
                v_invoices := v_invoices + 1;
            exception when others then
                v_failures := v_failures + 1;
                perform private.billing_event(v_row.biz_id, null, 'invoice.renewal_failed', jsonb_build_object('error', sqlerrm));
            end;
        end if;
        if v_invoice is not null and v_invoice ->> 'status' = 'issued'
           and not exists (select 1 from public.billing_payments pay
                            where pay.invoice_id = (v_invoice ->> 'id')::uuid and pay.status = 'pending') then
            v_tz := private.billing_tz(v_row.biz_id);
            v_days := ceil(extract(epoch from (v_row.current_period_end - v_now)) / 86400)::integer;
            v_stage := case when v_days <= 1 then 'd1' when v_days <= 3 then 'd3' else 'd7' end;
            perform private.billing_queue_notification(v_row.biz_id, 'renewal_due',
                to_char(v_row.current_period_end at time zone v_tz, 'YYYY-MM-DD') || ':' || v_stage,
                jsonb_build_object('invoice_id', v_invoice ->> 'id', 'number', v_invoice ->> 'number',
                    'total_tyiyn', (v_invoice ->> 'total_tyiyn')::bigint, 'plan_code', v_invoice ->> 'plan_code',
                    'period_end', v_row.current_period_end));
        end if;
    end loop;

    return jsonb_build_object(
        'launched', true,
        'now', v_now,
        'trials_ended', v_trials,
        'past_due', v_past_due,
        'moved_to_free', v_to_free,
        'downgrades_applied', v_downgrades,
        'renewal_invoices', v_invoices,
        'renewal_failures', v_failures,
        'notifications', private.billing_claim_notifications());
end;
$function$
;

CREATE OR REPLACE FUNCTION public.mark_billing_notification(p_id uuid, p_sent boolean, p_channels text[])
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    update public.billing_notifications n set
        sent_at = case when p_sent then now() else n.sent_at end,
        channels = case when p_sent then coalesce(p_channels, '{}') else n.channels end,
        attempts = n.attempts + 1,
        claimed_until = null
     where n.id = p_id and n.sent_at is null;
$function$
;

CREATE OR REPLACE FUNCTION private.online_hidden_staff(p_biz uuid, p_viewer uuid)
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_limit integer;
begin
    if p_biz is null or not private.billing_launched() then
        return '{}'::uuid[];
    end if;
    if p_viewer is not null and (public.schedule_actor_can_manage(p_viewer, p_biz)
        or exists (select 1 from public.staff own where own.biz_id = p_biz and own.user_id = p_viewer and own.is_active is true)) then
        return '{}'::uuid[];
    end if;
    select e.max_active_staff into v_limit from private.business_effective_plan(p_biz) e;
    if v_limit is null then
        return '{}'::uuid[];
    end if;
    return coalesce((
        select array_agg(ranked.id)
          from (select st.id, row_number() over (order by st.online_pinned desc, st.created_at, st.id) as rank
                  from public.staff st
                 where st.biz_id = p_biz and st.is_active is true) ranked
         where ranked.rank > v_limit), '{}'::uuid[]);
end;
$function$
;

-- Stated again so the migration does not depend on earlier state (create or replace keeps grants).
revoke all on function private.online_hidden_staff(uuid, uuid) from public;
