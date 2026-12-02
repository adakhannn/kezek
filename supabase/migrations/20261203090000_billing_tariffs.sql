-- Tariffs v1: the subscription of each business to Kezek (docs/billing/TARIFFS.md).
--
-- Not to be confused with visit packages, which salons sell to their clients. Nothing here changes
-- what a business can do until a super admin launches tariffs (billing_settings.launched_at): before
-- that every limit check returns "unlimited", no invoice can be issued and the daily tick does
-- nothing. Rolling back a launch = clearing launched_at (docs/OPERATIONS.md).
--
-- Tables (all RLS on, no client grants, service_role only — DB-11 closed defaults, stated again):
--   billing_plans               catalog: prices in whole som, limits, paid features (seeded below)
--   billing_settings            singleton: launch time, seller details, tax profile, offer version, day counts
--   business_subscriptions      one row per business: plan, status, periods, pending downgrade, buyer details
--   billing_invoice_counters    gapless invoice numbers per calendar year (row lock while issuing)
--   billing_invoices            immutable documents KZ-YYYY-NNNNNN; only status/paid_at/period/void_reason/esf_number change
--   billing_payments            owner-reported payments, confirmed or rejected by a super admin
--   billing_refunds             append-only refunds of confirmed payments
--   billing_promo_codes         super-admin discounts (percent or fixed), validity, use limit
--   billing_offer_acceptances   append-only acceptance log of the offer (user, business, version, ip, user agent)
--   billing_events              append-only audit of every subscription, invoice and payment change
--   billing_notifications       reminders sent once per (business, kind, period)
--
-- Money is bigint tyiyn (1 som = 100 tyiyn), plan prices are integer som, currency KGS only.
-- Every write goes through the service-role functions below; the web API checks owner/manager rights
-- before calling them. Coded errors: errcode P0001, message CODE[:detail...].
--
-- businesses.plan (text, default 'pro') is a legacy column nothing reads; tariffs do not use it.

begin;

set local lock_timeout = '5s';

comment on column public.businesses.plan is
    'Legacy, unused. The tariff of a business is public.business_subscriptions (20261203090000).';

-- ---------------------------------------------------------------------------------------------
-- Catalog
-- ---------------------------------------------------------------------------------------------

create table public.billing_plans (
    code text primary key check (code ~ '^[a-z][a-z0-9_]{1,30}$'),
    name_ru text not null check (char_length(name_ru) between 1 and 60),
    name_ky text not null check (char_length(name_ky) between 1 and 60),
    name_en text not null check (char_length(name_en) between 1 and 60),
    price_month_som integer not null check (price_month_som between 0 and 10000000),
    price_year_som integer not null check (price_year_som between 0 and 100000000),
    -- null = unlimited
    max_active_staff integer check (max_active_staff is null or max_active_staff >= 1),
    max_branches integer not null check (max_branches >= 1),
    whatsapp_monthly_quota integer not null check (whatsapp_monthly_quota >= 0),
    features text[] not null default '{}' check (features <@ array[
        'finance', 'promotions', 'analytics_full', 'visit_packages', 'branch_analytics', 'priority_support']::text[]),
    is_public boolean not null default true,
    sort integer not null default 0,
    updated_at timestamptz not null default now()
);

insert into public.billing_plans
    (code, name_ru, name_ky, name_en, price_month_som, price_year_som, max_active_staff, max_branches,
     whatsapp_monthly_quota, features, sort)
values
    ('start', 'Старт', 'Старт', 'Start', 0, 0, 2, 1, 0, '{}', 10),
    ('studio', 'Студия', 'Студия', 'Studio', 990, 9900, 5, 1, 150,
        '{finance,promotions,analytics_full}', 20),
    ('salon', 'Салон', 'Салон', 'Salon', 2490, 24900, 12, 3, 500,
        '{finance,promotions,analytics_full,visit_packages,branch_analytics}', 30),
    ('network', 'Сеть', 'Тармак', 'Network', 4990, 49900, null, 5, 1500,
        '{finance,promotions,analytics_full,visit_packages,branch_analytics,priority_support}', 40);

create table public.billing_settings (
    id boolean primary key default true check (id),
    launched_at timestamptz,
    -- name, inn, address, bank_name, bik, account, qr_payload / qr_image_url, phone, email
    seller jsonb not null default '{}' check (jsonb_typeof(seller) = 'object'),
    -- mode none|vat_included, vat_percent, sales_tax_percent, effective_from (date)
    tax_profile jsonb not null default '{"mode": "none"}' check (jsonb_typeof(tax_profile) = 'object'),
    offer_version text check (offer_version is null or offer_version ~ '^[A-Za-z0-9._-]{1,40}$'),
    offer_url text check (offer_url is null or char_length(offer_url) <= 500),
    tariff_rules_url text check (tariff_rules_url is null or char_length(tariff_rules_url) <= 500),
    grace_days integer not null default 7 check (grace_days between 0 and 60),
    trial_days integer not null default 14 check (trial_days between 0 and 365),
    launch_trial_days integer not null default 90 check (launch_trial_days between 0 and 365),
    renewal_notice_days integer not null default 7 check (renewal_notice_days between 1 and 60),
    updated_at timestamptz not null default now(),
    updated_by uuid
);

insert into public.billing_settings (id) values (true);

-- ---------------------------------------------------------------------------------------------
-- Subscriptions
-- ---------------------------------------------------------------------------------------------

create table public.business_subscriptions (
    biz_id uuid primary key references public.businesses(id) on delete cascade,
    plan_code text not null references public.billing_plans(code),
    status text not null check (status in ('trialing', 'active', 'past_due', 'free')),
    billing_cycle text check (billing_cycle in ('month', 'year')),
    trial_ends_at timestamptz,
    current_period_start timestamptz,
    current_period_end timestamptz,
    grace_ends_at timestamptz,
    pending_plan_code text references public.billing_plans(code),
    cancel_at_period_end boolean not null default false,
    -- a renewal before this time keeps the price of the last paid invoice (price change notice, TARIFFS §2)
    price_locked_until timestamptz,
    promo_code text,
    -- legal_name, inn (14 digits), address
    buyer jsonb not null default '{}' check (jsonb_typeof(buyer) = 'object'),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint business_subscriptions_trial_end check (status <> 'trialing' or trial_ends_at is not null),
    constraint business_subscriptions_paid_period check (status not in ('active', 'past_due')
        or (current_period_end is not null and billing_cycle is not null)),
    constraint business_subscriptions_grace check (status <> 'past_due' or grace_ends_at is not null)
);

create index business_subscriptions_status_idx on public.business_subscriptions (status);

create table public.billing_invoice_counters (
    year integer primary key check (year between 2000 and 2999),
    last_no integer not null check (last_no between 0 and 999999)
);

create table public.billing_promo_codes (
    code text primary key check (code ~ '^[A-Z0-9_-]{3,32}$'),
    percent integer check (percent is null or percent between 1 and 99),
    fixed_tyiyn bigint check (fixed_tyiyn is null or fixed_tyiyn > 0),
    valid_until timestamptz,
    max_uses integer check (max_uses is null or max_uses >= 1),
    uses integer not null default 0 check (uses >= 0),
    is_active boolean not null default true,
    description text check (description is null or char_length(description) <= 300),
    created_by uuid,
    created_at timestamptz not null default now(),
    constraint billing_promo_codes_one_discount check ((percent is null) <> (fixed_tyiyn is null))
);

-- Documents keep their business id when a business is deleted (no foreign key): invoices,
-- payments, refunds, acceptances and events are accounting and legal records.
create table public.billing_invoices (
    id uuid primary key default gen_random_uuid(),
    number text not null unique check (number ~ '^KZ-[0-9]{4}-[0-9]{6}$'),
    biz_id uuid not null,
    plan_code text not null references public.billing_plans(code),
    billing_cycle text not null check (billing_cycle in ('month', 'year')),
    period_kind text not null check (period_kind in ('new', 'renewal', 'upgrade')),
    -- set when the payment is confirmed
    period_start timestamptz,
    period_end timestamptz,
    -- the period end a renewal invoice continues (one renewal invoice per period)
    renewal_of_period_end timestamptz,
    price_tyiyn bigint not null check (price_tyiyn > 0),
    discount_tyiyn bigint not null default 0 check (discount_tyiyn >= 0),
    total_tyiyn bigint not null check (total_tyiyn > 0),
    tax_line jsonb not null check (jsonb_typeof(tax_line) = 'object'),
    seller jsonb not null check (jsonb_typeof(seller) = 'object'),
    buyer jsonb not null check (jsonb_typeof(buyer) = 'object'),
    offer_version text not null,
    promo_code text,
    status text not null default 'issued' check (status in ('issued', 'paid', 'void')),
    issued_at timestamptz not null default now(),
    issued_by uuid,
    due_at timestamptz not null,
    paid_at timestamptz,
    void_reason text check (void_reason is null or char_length(void_reason) between 3 and 500),
    esf_number text check (esf_number is null or char_length(esf_number) between 1 and 64),
    constraint billing_invoices_total check (total_tyiyn = price_tyiyn - discount_tyiyn),
    constraint billing_invoices_void_reason check (status <> 'void' or void_reason is not null),
    constraint billing_invoices_paid check (status <> 'paid'
        or (paid_at is not null and period_start is not null and period_end is not null)),
    constraint billing_invoices_renewal check ((period_kind = 'renewal') = (renewal_of_period_end is not null))
);

create index billing_invoices_biz_idx on public.billing_invoices (biz_id, issued_at desc);
create index billing_invoices_issued_at_idx on public.billing_invoices (issued_at);
create unique index billing_invoices_one_renewal_per_period on public.billing_invoices (biz_id, renewal_of_period_end)
    where period_kind = 'renewal' and status <> 'void';

create table public.billing_payments (
    id uuid primary key default gen_random_uuid(),
    invoice_id uuid not null references public.billing_invoices(id),
    biz_id uuid not null,
    method text not null check (method in ('qr', 'bank_transfer', 'card')),
    amount_tyiyn bigint not null check (amount_tyiyn > 0),
    paid_on date not null,
    bank_reference text check (bank_reference is null or char_length(bank_reference) between 1 and 100),
    payer_name text check (payer_name is null or char_length(payer_name) between 1 and 200),
    payer_inn text check (payer_inn is null or payer_inn ~ '^[0-9]{14}$'),
    receipt_path text check (receipt_path is null or char_length(receipt_path) between 1 and 300),
    reported_by uuid,
    reported_at timestamptz not null default now(),
    status text not null default 'pending' check (status in ('pending', 'confirmed', 'rejected')),
    reject_reason text check (reject_reason is null or char_length(reject_reason) between 3 and 500),
    confirmed_by uuid,
    confirmed_at timestamptz,
    rejected_by uuid,
    rejected_at timestamptz,
    kkm_receipt_no text check (kkm_receipt_no is null or char_length(kkm_receipt_no) between 1 and 64),
    constraint billing_payments_evidence check (bank_reference is not null or receipt_path is not null),
    constraint billing_payments_confirmed check (status <> 'confirmed' or confirmed_at is not null),
    constraint billing_payments_rejected check (status <> 'rejected' or (reject_reason is not null and rejected_at is not null))
);

create index billing_payments_invoice_idx on public.billing_payments (invoice_id);
create index billing_payments_biz_idx on public.billing_payments (biz_id, reported_at desc);
create index billing_payments_pending_idx on public.billing_payments (reported_at) where status = 'pending';

create table public.billing_refunds (
    id uuid primary key default gen_random_uuid(),
    payment_id uuid not null references public.billing_payments(id),
    invoice_id uuid not null references public.billing_invoices(id),
    biz_id uuid not null,
    amount_tyiyn bigint not null check (amount_tyiyn > 0),
    reason text not null check (char_length(reason) between 3 and 500),
    reference text check (reference is null or char_length(reference) between 1 and 100),
    full_refund boolean not null,
    created_by uuid,
    created_at timestamptz not null default now()
);

create index billing_refunds_payment_idx on public.billing_refunds (payment_id);

create table public.billing_offer_acceptances (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null,
    biz_id uuid not null,
    offer_version text not null,
    accepted_at timestamptz not null default now(),
    ip text check (ip is null or char_length(ip) <= 64),
    user_agent text check (user_agent is null or char_length(user_agent) <= 500)
);

create index billing_offer_acceptances_biz_idx on public.billing_offer_acceptances (biz_id, offer_version);

create table public.billing_events (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid,
    actor uuid,
    kind text not null check (kind ~ '^[a-z_]+\.[a-z_]+$'),
    payload jsonb not null default '{}' check (jsonb_typeof(payload) = 'object'),
    at timestamptz not null default now()
);

create index billing_events_biz_idx on public.billing_events (biz_id, at desc);

create table public.billing_notifications (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null references public.businesses(id) on delete cascade,
    kind text not null check (kind ~ '^[a-z_]{3,40}$'),
    period_key text not null check (char_length(period_key) between 1 and 60),
    payload jsonb not null default '{}' check (jsonb_typeof(payload) = 'object'),
    created_at timestamptz not null default now(),
    sent_at timestamptz,
    attempts integer not null default 0 check (attempts >= 0),
    channels text[] not null default '{}',
    unique (biz_id, kind, period_key)
);

create index billing_notifications_unsent_idx on public.billing_notifications (created_at) where sent_at is null;

-- Closed to clients: RLS without policies, no grants; the service role only.
do $grants$
declare
    t text;
begin
    foreach t in array array['billing_plans', 'billing_settings', 'business_subscriptions', 'billing_invoice_counters',
        'billing_promo_codes', 'billing_invoices', 'billing_payments', 'billing_refunds', 'billing_offer_acceptances',
        'billing_events', 'billing_notifications'] loop
        execute format('alter table public.%I enable row level security', t);
        execute format('revoke all on table public.%I from public, anon, authenticated', t);
        execute format('grant select, insert, update, delete on table public.%I to service_role', t);
    end loop;
end;
$grants$;

-- ---------------------------------------------------------------------------------------------
-- Document guards: invoices change only in the allowed columns, append-only logs never change.
-- ---------------------------------------------------------------------------------------------

create function private.billing_append_only()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
    raise exception using errcode = 'P0001', message = format('BILLING_IMMUTABLE:%s', tg_table_name);
end;
$$;

revoke all on function private.billing_append_only() from public;

create trigger billing_events_append_only before update or delete on public.billing_events
    for each row execute function private.billing_append_only();
create trigger billing_events_no_truncate before truncate on public.billing_events
    for each statement execute function private.billing_append_only();
create trigger billing_refunds_append_only before update or delete on public.billing_refunds
    for each row execute function private.billing_append_only();
create trigger billing_offer_acceptances_append_only before update or delete on public.billing_offer_acceptances
    for each row execute function private.billing_append_only();
create trigger billing_invoices_no_delete before delete on public.billing_invoices
    for each row execute function private.billing_append_only();
create trigger billing_invoices_no_truncate before truncate on public.billing_invoices
    for each statement execute function private.billing_append_only();
create trigger billing_payments_no_delete before delete on public.billing_payments
    for each row execute function private.billing_append_only();

-- An issued invoice: status issued -> paid | void once; period and paid_at only together with paid;
-- void_reason only with void; esf_number may be entered (once) on a paid invoice. Nothing else.
create function private.billing_invoice_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
    if (to_jsonb(new) - array['status', 'paid_at', 'period_start', 'period_end', 'void_reason', 'esf_number'])
        is distinct from (to_jsonb(old) - array['status', 'paid_at', 'period_start', 'period_end', 'void_reason', 'esf_number']) then
        raise exception using errcode = 'P0001', message = 'BILLING_IMMUTABLE:billing_invoices';
    end if;
    if new.status is distinct from old.status then
        if old.status <> 'issued' or new.status not in ('paid', 'void') then
            raise exception using errcode = 'P0001', message = 'BILLING_IMMUTABLE:billing_invoices:status';
        end if;
    end if;
    if (new.paid_at, new.period_start, new.period_end) is distinct from (old.paid_at, old.period_start, old.period_end)
        and not (old.status = 'issued' and new.status = 'paid') then
        raise exception using errcode = 'P0001', message = 'BILLING_IMMUTABLE:billing_invoices:period';
    end if;
    if new.void_reason is distinct from old.void_reason and not (old.status = 'issued' and new.status = 'void') then
        raise exception using errcode = 'P0001', message = 'BILLING_IMMUTABLE:billing_invoices:void_reason';
    end if;
    if new.esf_number is distinct from old.esf_number and (old.esf_number is not null or new.status <> 'paid') then
        raise exception using errcode = 'P0001', message = 'BILLING_IMMUTABLE:billing_invoices:esf_number';
    end if;
    return new;
end;
$$;

revoke all on function private.billing_invoice_guard() from public;

create trigger billing_invoices_guard before update on public.billing_invoices
    for each row execute function private.billing_invoice_guard();

-- A reported payment keeps what the owner reported; only the decision is added, once.
create function private.billing_payment_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
    if (to_jsonb(new) - array['status', 'reject_reason', 'confirmed_by', 'confirmed_at', 'rejected_by', 'rejected_at', 'kkm_receipt_no'])
        is distinct from (to_jsonb(old) - array['status', 'reject_reason', 'confirmed_by', 'confirmed_at', 'rejected_by', 'rejected_at', 'kkm_receipt_no']) then
        raise exception using errcode = 'P0001', message = 'BILLING_IMMUTABLE:billing_payments';
    end if;
    if new.status is distinct from old.status and (old.status <> 'pending' or new.status not in ('confirmed', 'rejected')) then
        raise exception using errcode = 'P0001', message = 'BILLING_IMMUTABLE:billing_payments:status';
    end if;
    if old.status <> 'pending' and (new.reject_reason, new.confirmed_by, new.confirmed_at, new.rejected_by, new.rejected_at)
        is distinct from (old.reject_reason, old.confirmed_by, old.confirmed_at, old.rejected_by, old.rejected_at) then
        raise exception using errcode = 'P0001', message = 'BILLING_IMMUTABLE:billing_payments:decision';
    end if;
    if new.kkm_receipt_no is distinct from old.kkm_receipt_no and (old.kkm_receipt_no is not null or new.status <> 'confirmed') then
        raise exception using errcode = 'P0001', message = 'BILLING_IMMUTABLE:billing_payments:kkm_receipt_no';
    end if;
    return new;
end;
$$;

revoke all on function private.billing_payment_guard() from public;

create trigger billing_payments_guard before update on public.billing_payments
    for each row execute function private.billing_payment_guard();

-- ---------------------------------------------------------------------------------------------
-- Helpers (private: callable only by the definer functions and triggers below)
-- ---------------------------------------------------------------------------------------------

create function private.billing_launched()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select coalesce((select s.launched_at is not null and s.launched_at <= now()
        from public.billing_settings s where s.id), false);
$$;

revoke all on function private.billing_launched() from public;

-- The calendar of a business: NULL or empty tz means Asia/Bishkek (as everywhere, ARCH-11).
create function private.billing_tz(p_biz uuid)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select coalesce((select nullif(b.tz, '') from public.businesses b where b.id = p_biz), 'Asia/Bishkek');
$$;

revoke all on function private.billing_tz(uuid) from public;

-- One billing period after p_start, counted in the business calendar (a month from 31 Jan is 28/29 Feb).
create function private.billing_add_cycle(p_start timestamptz, p_cycle text, p_tz text)
returns timestamptz
language sql
stable
set search_path = pg_catalog, public
as $$
    select ((p_start at time zone p_tz)
        + case when p_cycle = 'year' then interval '1 year' else interval '1 month' end) at time zone p_tz;
$$;

revoke all on function private.billing_add_cycle(timestamptz, text, text) from public;

create function private.billing_event(p_biz uuid, p_actor uuid, p_kind text, p_payload jsonb)
returns void
language sql
security definer
set search_path = pg_catalog, public
as $$
    insert into public.billing_events (biz_id, actor, kind, payload) values (p_biz, p_actor, p_kind, coalesce(p_payload, '{}'));
$$;

revoke all on function private.billing_event(uuid, uuid, text, jsonb) from public;

-- The subscription row of a business, created as "free" when missing (after launch only).
create function private.billing_ensure_subscription(p_biz uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    if not exists (select 1 from public.businesses b where b.id = p_biz) then
        raise exception using errcode = 'P0001', message = 'BILLING_BUSINESS_NOT_FOUND';
    end if;
    insert into public.business_subscriptions (biz_id, plan_code, status)
    values (p_biz, 'start', 'free')
    on conflict (biz_id) do nothing;
end;
$$;

revoke all on function private.billing_ensure_subscription(uuid) from public;

-- The plan that applies now. Before launch: launched=false and every limit null (unlimited) with all
-- features. After launch the stored status is read with the clock, so a lagging daily tick never
-- extends access: an ended trial or grace period is the free plan already.
create function private.business_effective_plan(p_biz uuid)
returns table (
    launched boolean,
    plan_code text,
    status text,
    max_active_staff integer,
    max_branches integer,
    whatsapp_monthly_quota integer,
    features text[]
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_grace integer;
    v_sub public.business_subscriptions%rowtype;
    v_code text;
    v_status text;
    v_plan public.billing_plans%rowtype;
begin
    if not private.billing_launched() then
        return query select false, null::text, null::text, null::integer, null::integer, null::integer,
            array['finance', 'promotions', 'analytics_full', 'visit_packages', 'branch_analytics', 'priority_support']::text[];
        return;
    end if;
    select s.grace_days into v_grace from public.billing_settings s where s.id;
    select * into v_sub from public.business_subscriptions s where s.biz_id = p_biz;
    if not found then
        v_code := 'start';
        v_status := 'free';
    elsif v_sub.status = 'trialing' and v_sub.trial_ends_at > now() then
        v_code := v_sub.plan_code;
        v_status := 'trialing';
    elsif v_sub.status = 'active' and v_sub.current_period_end > now() then
        v_code := v_sub.plan_code;
        v_status := 'active';
    elsif v_sub.status = 'active' and not v_sub.cancel_at_period_end
        and v_sub.current_period_end + make_interval(days => coalesce(v_grace, 0)) > now() then
        -- the tick has not run yet: the grace period applies with the plan that follows (pending downgrade)
        v_code := coalesce(v_sub.pending_plan_code, v_sub.plan_code);
        v_status := 'past_due';
    elsif v_sub.status = 'past_due' and v_sub.grace_ends_at > now() then
        v_code := v_sub.plan_code;
        v_status := 'past_due';
    else
        v_code := 'start';
        v_status := 'free';
    end if;
    select * into v_plan from public.billing_plans p where p.code = v_code;
    return query select true, v_plan.code, v_status, v_plan.max_active_staff, v_plan.max_branches,
        v_plan.whatsapp_monthly_quota, v_plan.features;
end;
$$;

revoke all on function private.business_effective_plan(uuid) from public;

-- Branches a business may have: the manual limit of a super admin (businesses.branch_limit), and
-- after launch at least the plan's.
create function private.business_branch_limit(p_biz uuid)
returns integer
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select greatest(b.branch_limit, (select e.max_branches from private.business_effective_plan(p_biz) e))
      from public.businesses b
     where b.id = p_biz;
$$;

revoke all on function private.business_branch_limit(uuid) from public;

-- WhatsApp deliveries planned for a business in the current calendar month of its time zone
-- (failed ones do not count).
create function private.business_whatsapp_used(p_biz uuid, p_now timestamptz)
returns integer
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select count(*)::integer
      from public.bookings b
      join public.booking_notification_outbox o on o.booking_id = b.id
      join public.booking_notification_deliveries d on d.event_id = o.id
     where b.biz_id = p_biz
       and d.channel = 'whatsapp'
       and d.status <> 'failed'
       and o.created_at >= (date_trunc('month', p_now at time zone private.billing_tz(p_biz)) at time zone private.billing_tz(p_biz));
$$;

revoke all on function private.business_whatsapp_used(uuid, timestamptz) from public;

create function private.billing_queue_notification(p_biz uuid, p_kind text, p_key text, p_payload jsonb)
returns void
language sql
security definer
set search_path = pg_catalog, public
as $$
    insert into public.billing_notifications (biz_id, kind, period_key, payload)
    values (p_biz, p_kind, p_key, coalesce(p_payload, '{}'))
    on conflict (biz_id, kind, period_key) do nothing;
$$;

revoke all on function private.billing_queue_notification(uuid, text, text, jsonb) from public;

-- ---------------------------------------------------------------------------------------------
-- Limits
-- ---------------------------------------------------------------------------------------------

-- Branch limit: the same trigger, message and code as before (BRANCH_LIMIT_REACHED:current:allowed);
-- the allowed number is now private.business_branch_limit.
create or replace function public.enforce_business_branch_limit()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    allowed_count integer;
    current_count integer;
begin
    perform 1 from public.businesses where id = new.biz_id for update;
    if not found then
        raise exception using errcode = '23503', message = 'BUSINESS_NOT_FOUND';
    end if;

    allowed_count := private.business_branch_limit(new.biz_id);

    select count(*)::integer
      into current_count
      from public.branches
     where biz_id = new.biz_id;

    if current_count >= allowed_count then
        raise exception using
            errcode = 'P0001',
            message = format('BRANCH_LIMIT_REACHED:%s:%s', current_count, allowed_count);
    end if;

    return new;
end;
$$;

-- Active masters: every path that makes a staff card active (insert, is_active false -> true, a move
-- to another business) on every role, including the definer approve_staff_application. The business
-- row is locked so parallel requests cannot both take the last place.
-- STAFF_LIMIT_REACHED:active_now:limit:plan_code
create function private.enforce_staff_plan_limit()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_limit integer;
    v_plan text;
    v_count integer;
begin
    if new.is_active is not true then
        return new;
    end if;
    if tg_op = 'UPDATE' and old.is_active is true and old.biz_id = new.biz_id then
        return new;
    end if;
    if not private.billing_launched() then
        return new;
    end if;
    perform 1 from public.businesses b where b.id = new.biz_id for no key update;
    select e.plan_code, e.max_active_staff into v_plan, v_limit from private.business_effective_plan(new.biz_id) e;
    if v_limit is null then
        return new;
    end if;
    select count(*)::integer into v_count
      from public.staff s
     where s.biz_id = new.biz_id and s.is_active is true and s.id <> new.id;
    if v_count >= v_limit then
        raise exception using errcode = 'P0001', message = format('STAFF_LIMIT_REACHED:%s:%s:%s', v_count, v_limit, v_plan);
    end if;
    return new;
end;
$$;

revoke all on function private.enforce_staff_plan_limit() from public;

create trigger enforce_staff_plan_limit
    before insert or update of is_active, biz_id on public.staff
    for each row execute function private.enforce_staff_plan_limit();

-- A business approved after launch starts its one trial (salon, trial_days). Before launch nothing:
-- the launch gives every existing business its trial.
create function private.billing_start_trial()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_days integer;
begin
    if new.is_approved is not true or (tg_op = 'UPDATE' and old.is_approved is true) then
        return null;
    end if;
    if not private.billing_launched() then
        return null;
    end if;
    select s.trial_days into v_days from public.billing_settings s where s.id;
    insert into public.business_subscriptions (biz_id, plan_code, status, trial_ends_at)
    values (new.id, 'salon', 'trialing', now() + make_interval(days => v_days))
    on conflict (biz_id) do nothing;
    if found then
        perform private.billing_event(new.id, null, 'subscription.trial_started',
            jsonb_build_object('plan_code', 'salon', 'days', v_days));
    end if;
    return null;
end;
$$;

revoke all on function private.billing_start_trial() from public;

create trigger billing_start_trial
    after insert or update of is_approved on public.businesses
    for each row execute function private.billing_start_trial();

-- ---------------------------------------------------------------------------------------------
-- Reads (service role: the web API checks who asks)
-- ---------------------------------------------------------------------------------------------

-- Plan, status and limits without usage counts (feature checks, planner).
create function public.business_plan_access(p_biz uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select jsonb_build_object(
        'launched', e.launched,
        'plan_code', e.plan_code,
        'status', e.status,
        'features', to_jsonb(e.features),
        'limits', jsonb_build_object(
            'active_staff', e.max_active_staff,
            'branches', private.business_branch_limit(p_biz),
            'whatsapp_monthly', e.whatsapp_monthly_quota))
      from private.business_effective_plan(p_biz) e;
$$;

-- WhatsApp messages the business may still send this month; null = no limit (before launch).
create function public.business_whatsapp_allowance(p_biz uuid)
returns integer
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select case when e.whatsapp_monthly_quota is null then null
        else greatest(e.whatsapp_monthly_quota - private.business_whatsapp_used(p_biz, now()), 0) end
      from private.business_effective_plan(p_biz) e;
$$;

-- Everything the billing screens show about one business.
create function public.business_entitlements(p_biz uuid)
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
            'whatsapp_monthly', v_eff.whatsapp_monthly_quota),
        'usage', jsonb_build_object(
            'active_staff', v_staff,
            'branches', v_branches,
            'whatsapp_this_month', v_whatsapp),
        'over_limit', jsonb_build_object(
            'active_staff', v_eff.max_active_staff is not null and v_staff > v_eff.max_active_staff,
            'branches', v_branch_limit is not null and v_branches > v_branch_limit),
        'features', to_jsonb(v_eff.features));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Owner commands (service role; the API checks that the caller owns the business)
-- ---------------------------------------------------------------------------------------------

-- Buyer details for invoices: legal name of the IE/LLC, 14-digit INN, address.
create function public.set_billing_buyer(p_biz uuid, p_legal_name text, p_inn text, p_address text, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_buyer jsonb;
begin
    if not private.billing_launched() then
        raise exception using errcode = 'P0001', message = 'BILLING_NOT_LAUNCHED';
    end if;
    if char_length(btrim(coalesce(p_legal_name, ''))) not between 2 and 300 then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:legal_name';
    end if;
    if coalesce(p_inn, '') !~ '^[0-9]{14}$' then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:inn';
    end if;
    if char_length(btrim(coalesce(p_address, ''))) not between 5 and 500 then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:address';
    end if;
    perform private.billing_ensure_subscription(p_biz);
    v_buyer := jsonb_build_object('legal_name', btrim(p_legal_name), 'inn', p_inn, 'address', btrim(p_address));
    update public.business_subscriptions set buyer = v_buyer, updated_at = now() where biz_id = p_biz;
    perform private.billing_event(p_biz, p_actor, 'subscription.buyer_set', v_buyer);
    return v_buyer;
end;
$$;

-- The owner accepts the current offer version (checkbox, TARIFFS §6a). Idempotent per user, business, version.
create function public.accept_billing_offer(p_biz uuid, p_user uuid, p_offer_version text, p_ip text, p_user_agent text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_current text;
    v_row public.billing_offer_acceptances%rowtype;
begin
    select s.offer_version into v_current from public.billing_settings s where s.id;
    if v_current is null then
        raise exception using errcode = 'P0001', message = 'BILLING_OFFER_MISSING';
    end if;
    if p_offer_version is distinct from v_current then
        raise exception using errcode = 'P0001', message = format('BILLING_OFFER_VERSION_MISMATCH:%s', v_current);
    end if;
    if not exists (select 1 from public.businesses b where b.id = p_biz) then
        raise exception using errcode = 'P0001', message = 'BILLING_BUSINESS_NOT_FOUND';
    end if;
    select * into v_row from public.billing_offer_acceptances a
     where a.biz_id = p_biz and a.user_id = p_user and a.offer_version = v_current
     order by a.accepted_at limit 1;
    if not found then
        insert into public.billing_offer_acceptances (user_id, biz_id, offer_version, ip, user_agent)
        values (p_user, p_biz, v_current, left(p_ip, 64), left(p_user_agent, 500))
        returning * into v_row;
        perform private.billing_event(p_biz, p_user, 'offer.accepted', jsonb_build_object('offer_version', v_current));
    end if;
    return jsonb_build_object('offer_version', v_row.offer_version, 'accepted_at', v_row.accepted_at);
end;
$$;

-- Issues an invoice. p_kind null = decided from the subscription: same plan (or the pending one) of a
-- paid subscription = renewal, a more expensive plan = upgrade, otherwise new; a cheaper plan of a paid
-- subscription is refused (downgrades apply from the next period). An identical open invoice is
-- returned instead of a new one; other open invoices without a reported payment are voided
-- (superseded). The number is taken under the counter row lock, so numbers have no gaps.
-- p_promo is given by a super admin only; otherwise the promo attached to the subscription applies.
create function public.issue_billing_invoice(p_biz uuid, p_plan text, p_cycle text, p_kind text, p_actor uuid, p_promo text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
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
     where i.biz_id = p_biz and i.status = 'issued';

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
$$;

-- The owner or a manager reports a payment of an open invoice (amount = invoice total in v1).
create function public.report_billing_payment(p_invoice uuid, p_biz uuid, p_method text, p_paid_on date,
    p_bank_reference text, p_payer_name text, p_payer_inn text, p_receipt_path text, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_invoice public.billing_invoices%rowtype;
    v_payment public.billing_payments%rowtype;
    v_today date;
begin
    select * into v_invoice from public.billing_invoices i where i.id = p_invoice for update;
    if not found or v_invoice.biz_id <> p_biz then
        raise exception using errcode = 'P0001', message = 'BILLING_INVOICE_NOT_FOUND';
    end if;
    if v_invoice.status <> 'issued' then
        raise exception using errcode = 'P0001', message = 'BILLING_INVOICE_NOT_OPEN';
    end if;
    if p_method is null or p_method not in ('qr', 'bank_transfer') then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:method';
    end if;
    v_today := (now() at time zone private.billing_tz(p_biz))::date;
    if p_paid_on is null or p_paid_on > v_today or p_paid_on < (v_invoice.issued_at at time zone private.billing_tz(p_biz))::date - 1 then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:paid_on';
    end if;
    if nullif(btrim(coalesce(p_bank_reference, '')), '') is null and p_receipt_path is null then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:bank_reference';
    end if;
    if p_payer_inn is not null and p_payer_inn !~ '^[0-9]{14}$' then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:payer_inn';
    end if;
    if (select count(*) from public.billing_payments pay where pay.invoice_id = p_invoice and pay.status = 'pending') >= 3 then
        raise exception using errcode = 'P0001', message = 'BILLING_TOO_MANY_REPORTS';
    end if;
    insert into public.billing_payments (invoice_id, biz_id, method, amount_tyiyn, paid_on, bank_reference, payer_name,
        payer_inn, receipt_path, reported_by)
    values (p_invoice, p_biz, p_method, v_invoice.total_tyiyn, p_paid_on, nullif(btrim(coalesce(p_bank_reference, '')), ''),
        nullif(btrim(coalesce(p_payer_name, '')), ''), p_payer_inn, p_receipt_path, p_actor)
    returning * into v_payment;
    perform private.billing_event(p_biz, p_actor, 'payment.reported', jsonb_build_object(
        'payment_id', v_payment.id, 'invoice_id', p_invoice, 'method', p_method, 'amount_tyiyn', v_payment.amount_tyiyn));
    return to_jsonb(v_payment);
end;
$$;

-- Owner: stop (or resume) the renewal; the paid period runs out and the business moves to Start.
-- Stopping voids an open renewal invoice that has no reported payment.
create function public.set_billing_cancel_at_period_end(p_biz uuid, p_cancel boolean, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_sub public.business_subscriptions%rowtype;
begin
    select * into v_sub from public.business_subscriptions s where s.biz_id = p_biz for update;
    if not found or v_sub.status not in ('active', 'past_due') then
        raise exception using errcode = 'P0001', message = 'BILLING_NO_PAID_PERIOD';
    end if;
    update public.business_subscriptions s set cancel_at_period_end = coalesce(p_cancel, false), updated_at = now()
     where s.biz_id = p_biz;
    if coalesce(p_cancel, false) then
        update public.billing_invoices i set status = 'void', void_reason = 'renewal cancelled'
         where i.biz_id = p_biz and i.status = 'issued' and i.period_kind = 'renewal'
           and not exists (select 1 from public.billing_payments pay where pay.invoice_id = i.id and pay.status = 'pending');
    end if;
    perform private.billing_event(p_biz, p_actor, case when coalesce(p_cancel, false)
        then 'subscription.renewal_cancelled' else 'subscription.renewal_resumed' end, '{}');
    return public.business_entitlements(p_biz);
end;
$$;

-- Owner: a cheaper plan from the next period (null clears). Start is not a downgrade target:
-- stopping the renewal leads there. An open renewal invoice of the old plan without a reported
-- payment is voided; the daily tick issues the next one for the new plan.
create function public.set_billing_pending_downgrade(p_biz uuid, p_plan text, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_sub public.business_subscriptions%rowtype;
    v_current public.billing_plans%rowtype;
    v_target public.billing_plans%rowtype;
begin
    select * into v_sub from public.business_subscriptions s where s.biz_id = p_biz for update;
    if not found or v_sub.status not in ('active', 'past_due') then
        raise exception using errcode = 'P0001', message = 'BILLING_NO_PAID_PERIOD';
    end if;
    if p_plan is not null then
        select * into v_current from public.billing_plans p where p.code = v_sub.plan_code;
        select * into v_target from public.billing_plans p where p.code = p_plan;
        if not found or v_target.price_month_som <= 0 then
            raise exception using errcode = 'P0001', message = 'BILLING_PLAN_NOT_FOUND';
        end if;
        if v_target.price_month_som >= v_current.price_month_som then
            raise exception using errcode = 'P0001', message = 'BILLING_NOT_A_DOWNGRADE';
        end if;
    end if;
    update public.business_subscriptions s set pending_plan_code = p_plan, updated_at = now() where s.biz_id = p_biz;
    update public.billing_invoices i set status = 'void', void_reason = 'plan for next period changed'
     where i.biz_id = p_biz and i.status = 'issued' and i.period_kind = 'renewal'
       and i.plan_code is distinct from coalesce(p_plan, v_sub.plan_code)
       and not exists (select 1 from public.billing_payments pay where pay.invoice_id = i.id and pay.status = 'pending');
    perform private.billing_event(p_biz, p_actor, 'subscription.pending_downgrade',
        jsonb_build_object('from', v_sub.plan_code, 'to', p_plan));
    return public.business_entitlements(p_biz);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Super admin commands
-- ---------------------------------------------------------------------------------------------

-- Confirms a reported payment (amount = invoice total) and applies it in one transaction (TARIFFS §3):
--   new      period starts now;
--   renewal  continues from the end of the paid period (no day is lost; a lapsed free subscription starts now);
--   upgrade  starts now, and the whole days left of the old period become days of the new plan
--            at the ratio of the monthly prices (floor(left * old / new)).
-- The subscription becomes active with the invoice plan and cycle; grace, cancel and a pending downgrade clear
-- (a renewal of the pending plan consumes it).
create function public.confirm_billing_payment(p_payment uuid, p_actor uuid, p_kkm_receipt_no text)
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
        'period_start', v_start, 'period_end', v_end, 'bonus_days', v_bonus, 'days_left', v_left));
    return jsonb_build_object(
        'payment_id', p_payment, 'invoice_id', v_invoice.id, 'biz_id', v_invoice.biz_id, 'number', v_invoice.number,
        'period_start', v_start, 'period_end', v_end, 'bonus_days', v_bonus, 'plan_code', v_invoice.plan_code);
end;
$$;

create function public.reject_billing_payment(p_payment uuid, p_actor uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_payment public.billing_payments%rowtype;
begin
    if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 500 then
        raise exception using errcode = 'P0001', message = 'BILLING_REASON_REQUIRED';
    end if;
    select * into v_payment from public.billing_payments pay where pay.id = p_payment for update;
    if not found then
        raise exception using errcode = 'P0001', message = 'BILLING_PAYMENT_NOT_FOUND';
    end if;
    if v_payment.status <> 'pending' then
        raise exception using errcode = 'P0001', message = 'BILLING_PAYMENT_NOT_PENDING';
    end if;
    update public.billing_payments pay set status = 'rejected', reject_reason = btrim(p_reason),
        rejected_by = p_actor, rejected_at = now()
     where pay.id = p_payment
    returning * into v_payment;
    perform private.billing_event(v_payment.biz_id, p_actor, 'payment.rejected', jsonb_build_object(
        'payment_id', p_payment, 'invoice_id', v_payment.invoice_id, 'reason', v_payment.reject_reason));
    return to_jsonb(v_payment);
end;
$$;

-- A refund of a confirmed payment (credit note = this record). Policy (TARIFFS §3): in full within 14
-- days of the first payment on the owner's request; later only the unused part after a refused price
-- change, or days as compensation. The 14 days are reported (within_14_days), the super admin decides.
-- A full refund of the invoice that pays the running period moves the business to Start at once.
create function public.record_billing_refund(p_payment uuid, p_amount_tyiyn bigint, p_reason text, p_reference text, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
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
        update public.business_subscriptions s set status = 'free', plan_code = 'start', grace_ends_at = null,
            pending_plan_code = null, cancel_at_period_end = false, updated_at = now()
         where s.biz_id = v_payment.biz_id and s.status in ('active', 'past_due')
           and s.current_period_end <= v_invoice.period_end;
        v_to_free := found;
    end if;
    perform private.billing_event(v_payment.biz_id, p_actor, 'refund.recorded', jsonb_build_object(
        'refund_id', v_refund.id, 'payment_id', p_payment, 'invoice_id', v_payment.invoice_id,
        'amount_tyiyn', p_amount_tyiyn, 'full', v_full, 'moved_to_free', v_to_free));
    return to_jsonb(v_refund) || jsonb_build_object(
        'moved_to_free', v_to_free,
        'within_14_days', v_first is not null and v_first + interval '14 days' > now());
end;
$$;

-- Manual change by a super admin (with a reason): free; trialing until p_period_end; active plan and
-- cycle until p_period_end (compensation days, agreements).
create function public.admin_set_subscription(p_biz uuid, p_plan text, p_status text, p_cycle text,
    p_period_end timestamptz, p_reason text, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_before public.business_subscriptions%rowtype;
    v_after public.business_subscriptions%rowtype;
begin
    if char_length(btrim(coalesce(p_reason, ''))) not between 5 and 500 then
        raise exception using errcode = 'P0001', message = 'BILLING_REASON_REQUIRED';
    end if;
    if p_status is null or p_status not in ('free', 'trialing', 'active') then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:status';
    end if;
    if p_status <> 'free' and (p_period_end is null or p_period_end <= now()) then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:period_end';
    end if;
    if p_status <> 'free' and not exists (select 1 from public.billing_plans p where p.code = p_plan and p.price_month_som > 0) then
        raise exception using errcode = 'P0001', message = 'BILLING_PLAN_NOT_FOUND';
    end if;
    if p_status = 'active' and (p_cycle is null or p_cycle not in ('month', 'year')) then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:cycle';
    end if;
    perform private.billing_ensure_subscription(p_biz);
    select * into v_before from public.business_subscriptions s where s.biz_id = p_biz for update;
    update public.business_subscriptions s set
        status = p_status,
        plan_code = case when p_status = 'free' then 'start' else p_plan end,
        billing_cycle = case when p_status = 'active' then p_cycle else s.billing_cycle end,
        trial_ends_at = case when p_status = 'trialing' then p_period_end else s.trial_ends_at end,
        current_period_start = case when p_status = 'active' then coalesce(
            case when s.status = 'active' and s.current_period_start <= now() then s.current_period_start end, now())
            else s.current_period_start end,
        current_period_end = case when p_status = 'active' then p_period_end else s.current_period_end end,
        grace_ends_at = null,
        pending_plan_code = case when p_status = 'active' then s.pending_plan_code end,
        cancel_at_period_end = case when p_status = 'active' then s.cancel_at_period_end else false end,
        updated_at = now()
     where s.biz_id = p_biz
    returning * into v_after;
    perform private.billing_event(p_biz, p_actor, 'subscription.admin_set', jsonb_build_object(
        'reason', btrim(p_reason), 'before', to_jsonb(v_before) - 'buyer', 'after', to_jsonb(v_after) - 'buyer'));
    return public.business_entitlements(p_biz);
end;
$$;

-- Super admin: attach (or with null detach) a promo code to a subscription; it applies to the next
-- invoices while valid. Counted once per business.
create function public.set_billing_promo(p_biz uuid, p_code text, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_sub public.business_subscriptions%rowtype;
    v_promo public.billing_promo_codes%rowtype;
begin
    perform private.billing_ensure_subscription(p_biz);
    select * into v_sub from public.business_subscriptions s where s.biz_id = p_biz for update;
    if p_code is not null and v_sub.promo_code is distinct from p_code then
        select * into v_promo from public.billing_promo_codes c where c.code = p_code for update;
        if not found or not v_promo.is_active or (v_promo.valid_until is not null and v_promo.valid_until <= now()) then
            raise exception using errcode = 'P0001', message = 'BILLING_PROMO_INVALID';
        end if;
        if v_promo.max_uses is not null and v_promo.uses >= v_promo.max_uses then
            raise exception using errcode = 'P0001', message = 'BILLING_PROMO_EXHAUSTED';
        end if;
        update public.billing_promo_codes c set uses = c.uses + 1 where c.code = p_code;
    end if;
    update public.business_subscriptions s set promo_code = p_code, updated_at = now() where s.biz_id = p_biz;
    perform private.billing_event(p_biz, p_actor, 'subscription.promo_set', jsonb_build_object('from', v_sub.promo_code, 'to', p_code));
    return public.business_entitlements(p_biz);
end;
$$;

create function public.create_billing_promo_code(p_code text, p_percent integer, p_fixed_tyiyn bigint,
    p_valid_until timestamptz, p_max_uses integer, p_description text, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_row public.billing_promo_codes%rowtype;
begin
    if coalesce(p_code, '') !~ '^[A-Z0-9_-]{3,32}$' then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:code';
    end if;
    if (p_percent is null) = (p_fixed_tyiyn is null) or (p_percent is not null and p_percent not between 1 and 99)
        or (p_fixed_tyiyn is not null and p_fixed_tyiyn <= 0) then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:discount';
    end if;
    if p_max_uses is not null and p_max_uses < 1 then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:max_uses';
    end if;
    insert into public.billing_promo_codes (code, percent, fixed_tyiyn, valid_until, max_uses, description, created_by)
    values (p_code, p_percent, p_fixed_tyiyn, p_valid_until, p_max_uses, nullif(btrim(coalesce(p_description, '')), ''), p_actor)
    on conflict (code) do nothing
    returning * into v_row;
    if not found then
        raise exception using errcode = 'P0001', message = 'BILLING_PROMO_EXISTS';
    end if;
    perform private.billing_event(null, p_actor, 'promo.created', to_jsonb(v_row));
    return to_jsonb(v_row);
end;
$$;

-- Super admin: void an issued invoice (its number stays used). A reported payment blocks it.
create function public.void_billing_invoice(p_invoice uuid, p_reason text, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_invoice public.billing_invoices%rowtype;
begin
    if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 500 then
        raise exception using errcode = 'P0001', message = 'BILLING_REASON_REQUIRED';
    end if;
    select * into v_invoice from public.billing_invoices i where i.id = p_invoice for update;
    if not found then
        raise exception using errcode = 'P0001', message = 'BILLING_INVOICE_NOT_FOUND';
    end if;
    if v_invoice.status <> 'issued' then
        raise exception using errcode = 'P0001', message = 'BILLING_INVOICE_NOT_OPEN';
    end if;
    if exists (select 1 from public.billing_payments pay where pay.invoice_id = p_invoice and pay.status = 'pending') then
        raise exception using errcode = 'P0001', message = 'BILLING_PAYMENT_PENDING';
    end if;
    update public.billing_invoices i set status = 'void', void_reason = btrim(p_reason) where i.id = p_invoice
    returning * into v_invoice;
    perform private.billing_event(v_invoice.biz_id, p_actor, 'invoice.voided', jsonb_build_object(
        'invoice_id', p_invoice, 'number', v_invoice.number, 'reason', v_invoice.void_reason));
    return to_jsonb(v_invoice);
end;
$$;

-- Super admin: the ESF number the accountant entered in the ESF system for a paid invoice (once).
create function public.set_billing_invoice_esf(p_invoice uuid, p_esf_number text, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_invoice public.billing_invoices%rowtype;
begin
    if char_length(btrim(coalesce(p_esf_number, ''))) not between 1 and 64 then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:esf_number';
    end if;
    select * into v_invoice from public.billing_invoices i where i.id = p_invoice for update;
    if not found then
        raise exception using errcode = 'P0001', message = 'BILLING_INVOICE_NOT_FOUND';
    end if;
    if v_invoice.status <> 'paid' or v_invoice.esf_number is not null then
        raise exception using errcode = 'P0001', message = 'BILLING_INVOICE_NOT_OPEN';
    end if;
    update public.billing_invoices i set esf_number = btrim(p_esf_number) where i.id = p_invoice returning * into v_invoice;
    perform private.billing_event(v_invoice.biz_id, p_actor, 'invoice.esf_set', jsonb_build_object(
        'invoice_id', p_invoice, 'esf_number', v_invoice.esf_number));
    return to_jsonb(v_invoice);
end;
$$;

-- Super admin: seller details, tax profile, offer version and links, day counts (a partial patch).
-- An offer version is never reused: a version that already has acceptances cannot come back.
create function public.update_billing_settings(p_patch jsonb, p_actor uuid)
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
            'trial_days', 'launch_trial_days', 'renewal_notice_days') then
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
        updated_at = now(),
        updated_by = p_actor
     where s.id
    returning * into v_after;
    perform private.billing_event(null, p_actor, 'settings.updated', jsonb_build_object(
        'before', to_jsonb(v_before), 'after', to_jsonb(v_after)));
    return to_jsonb(v_after);
end;
$$;

-- Super admin: catalog change of one plan (a partial patch). A price increase locks the current price
-- for 30 days for the subscriptions on this plan (the notice period of TARIFFS §2/§6a); issued
-- invoices never change. Returns the plan and the number of subscriptions whose price was locked.
create function public.update_billing_plan(p_code text, p_patch jsonb, p_actor uuid)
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
            'max_branches', 'whatsapp_monthly_quota', 'features', 'is_public', 'sort') then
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

-- Super admin: launch tariffs. Idempotent: the first call sets launched_at and gives every business
-- without a subscription a trial of Salon for launch_trial_days (90); later calls change nothing.
create function public.launch_billing(p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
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
     where not exists (select 1 from public.business_subscriptions s where s.biz_id = b.id);
    get diagnostics v_count = row_count;
    perform private.billing_event(null, p_actor, 'billing.launched', jsonb_build_object(
        'launched_at', v_set.launched_at, 'trials_started', v_count, 'trial_days', v_set.launch_trial_days));
    return jsonb_build_object('already_launched', false, 'launched_at', v_set.launched_at, 'trials_started', v_count);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Daily tick (GET /api/cron/billing-daily)
-- ---------------------------------------------------------------------------------------------

-- One pass at p_now (the cron passes now(); tests pass other times):
--   1. ended trials -> free (no grace for trials);
--   2. ended paid periods: cancelled -> free; otherwise a pending downgrade becomes the plan and the
--      subscription is past_due with grace_days of grace;
--   3. ended grace -> free;
--   4. renewal invoices for periods ending within renewal_notice_days (not cancelled; a failure such as
--      missing seller details is logged as an event and retried next day);
--   5. reminders queued once per (business, kind, period): trial_ending (3 days), trial_ended,
--      renewal_due (stages d7, d3, d1 by days left), past_due, grace_ending (1 day), moved_to_free.
-- Returns the transition counts and every queued reminder not yet sent (created in the last 3 days,
-- fewer than 5 attempts); the cron sends them and marks them with mark_billing_notification.
create function public.billing_daily_tick(p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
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
        if v_invoice is not null and v_invoice ->> 'status' = 'issued' then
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
        'notifications', coalesce((select jsonb_agg(jsonb_build_object(
                'id', n.id, 'biz_id', n.biz_id, 'kind', n.kind, 'period_key', n.period_key, 'payload', n.payload,
                'attempts', n.attempts) order by n.created_at)
            from public.billing_notifications n
           where n.sent_at is null and n.attempts < 5 and n.created_at > now() - interval '3 days'), '[]'::jsonb));
end;
$$;

-- The cron marks a reminder: sent (with the channels used) or one more failed attempt.
create function public.mark_billing_notification(p_id uuid, p_sent boolean, p_channels text[])
returns void
language sql
security definer
set search_path = pg_catalog, public
as $$
    update public.billing_notifications n set
        sent_at = case when p_sent then now() else n.sent_at end,
        channels = case when p_sent then coalesce(p_channels, '{}') else n.channels end,
        attempts = n.attempts + 1
     where n.id = p_id and n.sent_at is null;
$$;

-- Service role only for every public function above (the web API checks the caller first).
do $acl$
declare
    f text;
begin
    foreach f in array array[
        'public.business_plan_access(uuid)',
        'public.business_whatsapp_allowance(uuid)',
        'public.business_entitlements(uuid)',
        'public.set_billing_buyer(uuid,text,text,text,uuid)',
        'public.accept_billing_offer(uuid,uuid,text,text,text)',
        'public.issue_billing_invoice(uuid,text,text,text,uuid,text)',
        'public.report_billing_payment(uuid,uuid,text,date,text,text,text,text,uuid)',
        'public.set_billing_cancel_at_period_end(uuid,boolean,uuid)',
        'public.set_billing_pending_downgrade(uuid,text,uuid)',
        'public.confirm_billing_payment(uuid,uuid,text)',
        'public.reject_billing_payment(uuid,uuid,text)',
        'public.record_billing_refund(uuid,bigint,text,text,uuid)',
        'public.admin_set_subscription(uuid,text,text,text,timestamptz,text,uuid)',
        'public.set_billing_promo(uuid,text,uuid)',
        'public.create_billing_promo_code(text,integer,bigint,timestamptz,integer,text,uuid)',
        'public.void_billing_invoice(uuid,text,uuid)',
        'public.set_billing_invoice_esf(uuid,text,uuid)',
        'public.update_billing_settings(jsonb,uuid)',
        'public.update_billing_plan(text,jsonb,uuid)',
        'public.launch_billing(uuid)',
        'public.billing_daily_tick(timestamptz)',
        'public.mark_billing_notification(uuid,boolean,text[])'] loop
        execute format('revoke all on function %s from public, anon, authenticated', f);
        execute format('grant execute on function %s to service_role', f);
    end loop;
end;
$acl$;

commit;
