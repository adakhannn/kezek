-- The two AI features in the tariff screens (docs/billing/TARIFFS.md §2, docs/assistant/ASSISTANT.md): the owner
-- assistant «Помощник» (questions a month, 20261230090000) and the client booking chat «Чат-запись для клиентов»
-- (client messages a month, 20261231100000) are tariff limits, but the billing screens did not show them and the
-- super-admin could not edit them. All three functions are recreated by create or replace (signatures, owner, grants
-- and the SECURITY DEFINER search_path stay as in 20261203090000):
--
-- 1. business_entitlements(p_biz): limits.assistant_monthly / limits.client_assistant_monthly and
--    usage.assistant_this_month / usage.client_assistant_this_month. The values are the effective ones of the existing
--    quota state functions (private.assistant_quota_state, private.client_assistant_quota_state): the plan's quota after
--    launch, billing_settings.*_prelaunch_quota before it, least(plan, *_trial_quota) during a trial. Used is capped at
--    the quota, as in assistant_quota / client_assistant_settings. The dollar cost caps are platform-internal and are
--    not returned here (the dashboard and the app read this object).
-- 2. update_billing_plan(p_code, p_patch, p_actor): also accepts assistant_monthly_quota,
--    assistant_monthly_cost_cap_micro_usd, client_assistant_monthly_quota and client_assistant_monthly_cost_cap_micro_usd.
--    The column checks (0 .. 1 000 000 questions or messages, 0 .. 100 000 USD in micro-USD) still bound the values.
-- 3. update_billing_settings(p_patch, p_actor): also accepts assistant_prelaunch_quota, assistant_trial_quota,
--    assistant_prelaunch_cost_cap_micro_usd, assistant_trial_cost_cap_micro_usd and the four client_assistant_* twins.
--
-- No table changes, no data changes. Every change is additive: old callers see the same keys and are accepted the same.
--
-- Rollback: re-run the three create statements of 20261203090000_billing_tariffs.sql (business_entitlements,
-- update_billing_plan, update_billing_settings) as create or replace. The web build that sends the new keys must be
-- rolled back first: with the old functions the admin plan and settings saves that include an AI field are refused
-- (BILLING_INVALID_INPUT:<key>), and the billing screens simply stop showing the AI rows.
begin;
set local lock_timeout = '5s';

create or replace function public.business_entitlements(p_biz uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_eff record;
    v_sub public.business_subscriptions%rowtype;
    v_plan public.billing_plans%rowtype;
    v_staff integer;
    v_branches integer;
    v_whatsapp integer;
    v_branch_limit integer;
    v_assistant record;
    v_client_assistant record;
begin
    if not exists (select 1 from public.businesses b where b.id = p_biz) then
        return null;
    end if;
    select * into v_eff from private.business_effective_plan(p_biz);
    select * into v_sub from public.business_subscriptions s where s.biz_id = p_biz;
    select * into v_plan from public.billing_plans p where p.code = v_eff.plan_code;
    select count(*)::integer into v_staff from public.staff s where s.biz_id = p_biz and s.is_active is true;
    select count(*)::integer into v_branches from public.branches b where b.biz_id = p_biz;
    v_whatsapp := private.business_whatsapp_used(p_biz, now());
    v_branch_limit := private.business_branch_limit(p_biz);
    -- The AI quotas as the assistants enforce them: prelaunch, trial and plan values are resolved there.
    select q.quota, q.used into v_assistant from private.assistant_quota_state(p_biz) q;
    select q.quota, q.used into v_client_assistant from private.client_assistant_quota_state(p_biz) q;
    return jsonb_build_object(
        'launched', v_eff.launched,
        'plan', case when v_plan.code is null then null else jsonb_build_object(
            'code', v_plan.code, 'name_ru', v_plan.name_ru, 'name_ky', v_plan.name_ky, 'name_en', v_plan.name_en) end,
        'status', v_eff.status,
        'subscription', case when v_sub.biz_id is null then null else jsonb_build_object(
            'plan_code', v_sub.plan_code,
            'status', v_sub.status,
            'billing_cycle', v_sub.billing_cycle,
            'trial_ends_at', v_sub.trial_ends_at,
            'current_period_start', v_sub.current_period_start,
            'current_period_end', v_sub.current_period_end,
            'grace_ends_at', v_sub.grace_ends_at,
            'pending_plan_code', v_sub.pending_plan_code,
            'cancel_at_period_end', v_sub.cancel_at_period_end,
            'price_locked_until', v_sub.price_locked_until,
            'promo_code', v_sub.promo_code,
            'buyer', v_sub.buyer) end,
        'limits', jsonb_build_object(
            'active_staff', v_eff.max_active_staff,
            'branches', v_branch_limit,
            'whatsapp_monthly', v_eff.whatsapp_monthly_quota,
            'assistant_monthly', coalesce(v_assistant.quota, 0),
            'client_assistant_monthly', coalesce(v_client_assistant.quota, 0)),
        'usage', jsonb_build_object(
            'active_staff', v_staff,
            'branches', v_branches,
            'whatsapp_this_month', v_whatsapp,
            'assistant_this_month', least(coalesce(v_assistant.used, 0), coalesce(v_assistant.quota, 0)),
            'client_assistant_this_month', least(coalesce(v_client_assistant.used, 0), coalesce(v_client_assistant.quota, 0))),
        'over_limit', jsonb_build_object(
            'active_staff', v_eff.max_active_staff is not null and v_staff > v_eff.max_active_staff,
            'branches', v_branch_limit is not null and v_branches > v_branch_limit),
        'features', to_jsonb(v_eff.features));
end;
$$;

create or replace function public.update_billing_plan(p_code text, p_patch jsonb, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_before public.billing_plans%rowtype;
    v_after public.billing_plans%rowtype;
    v_key text;
    v_locked integer := 0;
begin
    if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:patch';
    end if;
    for v_key in select jsonb_object_keys(p_patch) loop
        if v_key not in ('name_ru', 'name_ky', 'name_en', 'price_month_som', 'price_year_som', 'max_active_staff',
            'max_branches', 'whatsapp_monthly_quota', 'features', 'is_public', 'sort',
            'assistant_monthly_quota', 'assistant_monthly_cost_cap_micro_usd',
            'client_assistant_monthly_quota', 'client_assistant_monthly_cost_cap_micro_usd') then
            raise exception using errcode = 'P0001', message = format('BILLING_INVALID_INPUT:%s', v_key);
        end if;
    end loop;
    select * into v_before from public.billing_plans p where p.code = p_code for update;
    if not found then
        raise exception using errcode = 'P0001', message = 'BILLING_PLAN_NOT_FOUND';
    end if;
    if p_code = 'start' and ((p_patch ? 'price_month_som' and (p_patch ->> 'price_month_som')::integer <> 0)
        or (p_patch ? 'price_year_som' and (p_patch ->> 'price_year_som')::integer <> 0)) then
        raise exception using errcode = 'P0001', message = 'BILLING_FREE_PLAN';
    end if;
    update public.billing_plans p set
        name_ru = coalesce(p_patch ->> 'name_ru', p.name_ru),
        name_ky = coalesce(p_patch ->> 'name_ky', p.name_ky),
        name_en = coalesce(p_patch ->> 'name_en', p.name_en),
        price_month_som = coalesce((p_patch ->> 'price_month_som')::integer, p.price_month_som),
        price_year_som = coalesce((p_patch ->> 'price_year_som')::integer, p.price_year_som),
        max_active_staff = case when p_patch ? 'max_active_staff' then (p_patch ->> 'max_active_staff')::integer else p.max_active_staff end,
        max_branches = coalesce((p_patch ->> 'max_branches')::integer, p.max_branches),
        whatsapp_monthly_quota = coalesce((p_patch ->> 'whatsapp_monthly_quota')::integer, p.whatsapp_monthly_quota),
        assistant_monthly_quota = coalesce((p_patch ->> 'assistant_monthly_quota')::integer, p.assistant_monthly_quota),
        assistant_monthly_cost_cap_micro_usd = coalesce((p_patch ->> 'assistant_monthly_cost_cap_micro_usd')::bigint,
            p.assistant_monthly_cost_cap_micro_usd),
        client_assistant_monthly_quota = coalesce((p_patch ->> 'client_assistant_monthly_quota')::integer,
            p.client_assistant_monthly_quota),
        client_assistant_monthly_cost_cap_micro_usd = coalesce((p_patch ->> 'client_assistant_monthly_cost_cap_micro_usd')::bigint,
            p.client_assistant_monthly_cost_cap_micro_usd),
        features = case when p_patch ? 'features' then array(select jsonb_array_elements_text(p_patch -> 'features')) else p.features end,
        is_public = coalesce((p_patch ->> 'is_public')::boolean, p.is_public),
        sort = coalesce((p_patch ->> 'sort')::integer, p.sort),
        updated_at = now()
     where p.code = p_code
    returning * into v_after;
    if v_after.price_month_som > v_before.price_month_som or v_after.price_year_som > v_before.price_year_som then
        update public.business_subscriptions s set price_locked_until = greatest(coalesce(s.price_locked_until, now()), now() + interval '30 days'),
            updated_at = now()
         where s.status in ('active', 'past_due') and (s.plan_code = p_code or s.pending_plan_code = p_code);
        get diagnostics v_locked = row_count;
    end if;
    perform private.billing_event(null, p_actor, 'plan.updated', jsonb_build_object(
        'code', p_code, 'before', to_jsonb(v_before), 'after', to_jsonb(v_after), 'price_locked_subscriptions', v_locked));
    return to_jsonb(v_after) || jsonb_build_object('price_locked_subscriptions', v_locked);
end;
$$;

create or replace function public.update_billing_settings(p_patch jsonb, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_before public.billing_settings%rowtype;
    v_after public.billing_settings%rowtype;
    v_tax jsonb;
    v_key text;
begin
    if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:patch';
    end if;
    for v_key in select jsonb_object_keys(p_patch) loop
        if v_key not in ('seller', 'tax_profile', 'offer_version', 'offer_url', 'tariff_rules_url', 'grace_days',
            'trial_days', 'launch_trial_days', 'renewal_notice_days',
            'assistant_prelaunch_quota', 'assistant_trial_quota',
            'assistant_prelaunch_cost_cap_micro_usd', 'assistant_trial_cost_cap_micro_usd',
            'client_assistant_prelaunch_quota', 'client_assistant_trial_quota',
            'client_assistant_prelaunch_cost_cap_micro_usd', 'client_assistant_trial_cost_cap_micro_usd') then
            raise exception using errcode = 'P0001', message = format('BILLING_INVALID_INPUT:%s', v_key);
        end if;
    end loop;
    select * into v_before from public.billing_settings s where s.id for update;
    if p_patch ? 'seller' and jsonb_typeof(p_patch -> 'seller') <> 'object' then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:seller';
    end if;
    if p_patch ? 'tax_profile' then
        v_tax := p_patch -> 'tax_profile';
        if jsonb_typeof(v_tax) <> 'object' or coalesce(v_tax ->> 'mode', '') not in ('none', 'vat_included')
            or coalesce(v_tax ->> 'effective_from', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
            or (v_tax ->> 'mode' = 'vat_included' and (
                coalesce(v_tax ->> 'vat_percent', '') !~ '^[0-9]{1,2}(\.[0-9]{1,2})?$'
                or coalesce(v_tax ->> 'sales_tax_percent', '0') !~ '^[0-9]{1,2}(\.[0-9]{1,2})?$')) then
            raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:tax_profile';
        end if;
    end if;
    if p_patch ? 'offer_version' and (p_patch ->> 'offer_version') is distinct from v_before.offer_version
        and exists (select 1 from public.billing_offer_acceptances a where a.offer_version = p_patch ->> 'offer_version') then
        raise exception using errcode = 'P0001', message = 'BILLING_OFFER_VERSION_USED';
    end if;
    update public.billing_settings s set
        seller = case when p_patch ? 'seller' then p_patch -> 'seller' else s.seller end,
        tax_profile = case when p_patch ? 'tax_profile' then p_patch -> 'tax_profile' else s.tax_profile end,
        offer_version = case when p_patch ? 'offer_version' then p_patch ->> 'offer_version' else s.offer_version end,
        offer_url = case when p_patch ? 'offer_url' then p_patch ->> 'offer_url' else s.offer_url end,
        tariff_rules_url = case when p_patch ? 'tariff_rules_url' then p_patch ->> 'tariff_rules_url' else s.tariff_rules_url end,
        grace_days = case when p_patch ? 'grace_days' then (p_patch ->> 'grace_days')::integer else s.grace_days end,
        trial_days = case when p_patch ? 'trial_days' then (p_patch ->> 'trial_days')::integer else s.trial_days end,
        launch_trial_days = case when p_patch ? 'launch_trial_days' then (p_patch ->> 'launch_trial_days')::integer else s.launch_trial_days end,
        renewal_notice_days = case when p_patch ? 'renewal_notice_days' then (p_patch ->> 'renewal_notice_days')::integer else s.renewal_notice_days end,
        assistant_prelaunch_quota = coalesce((p_patch ->> 'assistant_prelaunch_quota')::integer, s.assistant_prelaunch_quota),
        assistant_trial_quota = coalesce((p_patch ->> 'assistant_trial_quota')::integer, s.assistant_trial_quota),
        assistant_prelaunch_cost_cap_micro_usd = coalesce((p_patch ->> 'assistant_prelaunch_cost_cap_micro_usd')::bigint,
            s.assistant_prelaunch_cost_cap_micro_usd),
        assistant_trial_cost_cap_micro_usd = coalesce((p_patch ->> 'assistant_trial_cost_cap_micro_usd')::bigint,
            s.assistant_trial_cost_cap_micro_usd),
        client_assistant_prelaunch_quota = coalesce((p_patch ->> 'client_assistant_prelaunch_quota')::integer,
            s.client_assistant_prelaunch_quota),
        client_assistant_trial_quota = coalesce((p_patch ->> 'client_assistant_trial_quota')::integer, s.client_assistant_trial_quota),
        client_assistant_prelaunch_cost_cap_micro_usd = coalesce((p_patch ->> 'client_assistant_prelaunch_cost_cap_micro_usd')::bigint,
            s.client_assistant_prelaunch_cost_cap_micro_usd),
        client_assistant_trial_cost_cap_micro_usd = coalesce((p_patch ->> 'client_assistant_trial_cost_cap_micro_usd')::bigint,
            s.client_assistant_trial_cost_cap_micro_usd),
        updated_at = now(),
        updated_by = p_actor
     where s.id
    returning * into v_after;
    perform private.billing_event(null, p_actor, 'settings.updated', jsonb_build_object(
        'before', to_jsonb(v_before), 'after', to_jsonb(v_after)));
    return to_jsonb(v_after);
end;
$$;

commit;
