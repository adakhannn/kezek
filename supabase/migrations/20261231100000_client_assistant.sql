-- Client booking chat «Записаться в чате» (AI assistant v3, docs/assistant/ASSISTANT.md §v3): a signed-in client asks a
-- salon's chat on /b/{slug} about services, prices and free time; the assistant prepares a booking draft and the client
-- books it with «Записаться» through the public client booking command (create_confirmed_booking, the client's own id,
-- the draft id as the idempotency key). The salon opts in and pays; the client chats for free.
--
-- 1. businesses.client_assistant_enabled (default false): the salon's opt-in, set by its owner or a platform admin.
-- 2. Quota per tariff, as the owner assistant's (20261230090000) but its own counters:
--    billing_plans.client_assistant_monthly_quota (messages: start 0, studio 200, salon 1000, network 3000) and
--    billing_plans.client_assistant_monthly_cost_cap_micro_usd (start 0, studio $4, salon $20, network $60);
--    billing_settings.client_assistant_prelaunch_quota / _trial_quota (100) and
--    billing_settings.client_assistant_prelaunch_cost_cap_micro_usd / _trial_cost_cap_micro_usd ($3); a trial gets
--    least(plan, trial value).
-- 3. public.client_assistant_usage: one row per client message (no text: counts, tokens and cost only), a sibling of
--    assistant_usage so the owner's quota functions stay unchanged. RLS on, service role only. Counted while 'reserved'
--    and once 'answered'; spend counts 'answered' and 'failed'.
-- 4. assistant_booking_drafts.kind ('owner' default | 'client'): a client draft has the client as actor_id and a payload
--    without a client part (the client is always the actor).
-- 5. Service-role functions (the web API checks the session first):
--      client_assistant_status(p_biz)                         {enabled, available}: visibility only, no tariff data;
--      client_assistant_reserve_message(p_biz, p_client)       client lock, then business lock; stale reservations
--                                                             (> 10 min) swept; then 'reserved' if the salon opted in,
--                                                             the client has no message in flight (any salon), the
--                                                             salon has fewer than 3 in flight, the client sent fewer
--                                                             than 30 messages to this salon this month, the salon is
--                                                             under its message quota and spent + in-flight x $0.30
--                                                             stays under its cost cap (the order: disabled,
--                                                             client_busy, quota, cost_cap, salon_busy, client_month); else allowed=false with reason
--                                                             'disabled' | 'client_busy' | 'salon_busy' |
--                                                             'client_month' | 'quota' | 'cost_cap';
--      client_assistant_settle_message(...)                    'reserved' -> 'answered' | 'failed', once;
--      client_assistant_settings(p_biz, p_actor)               the owner's counter {enabled, available, used, quota,
--                                                             resets_at, exhausted_reason}; owner or platform admin;
--      client_assistant_set_enabled(p_biz, p_actor, p_enabled) the toggle; owner or platform admin;
--      client_assistant_create_booking_draft(p_biz, p_client, p_payload, p_summary)
--                                                             only while the salon opted in; lazy sweep of this
--                                                             client's expired drafts in this business; kind 'client';
--      client_assistant_claim_booking_draft(p_id, p_biz, p_client)
--      client_assistant_finish_booking_draft(p_id, p_biz, p_client, p_booking_id)
--      client_assistant_cancel_booking_draft(p_id, p_biz, p_client)
--                                                             as the owner draft functions of 20261231090000, scoped
--                                                             to kind 'client', this business and this client.
--                                                             The global sweep of 20261231090000
--                                                             (assistant_sweep_booking_drafts) covers client drafts too.
-- 6. Changes to 20261231090000 (already applied on prod), by create or replace:
--      private.assistant_draft_settle_stale(uuid): the receipt's caller hash by draft kind - 'internal:'||actor for owner
--          drafts (create_internal_booking_request), 'user:'||actor for client drafts (create_confirmed_booking);
--      assistant_claim_booking_draft / assistant_finish_booking_draft / assistant_cancel_booking_draft: kind = 'owner'
--          only, so a client draft is never confirmed through the dashboard path.
--    Coded errors: 42501 CLIENT_ASSISTANT_FORBIDDEN, 22023 CLIENT_ASSISTANT_ARGUMENT_INVALID,
--    55000 CLIENT_ASSISTANT_DISABLED.
--
-- Rollback (nothing else depends on these objects; client drafts are short-lived, the ledger holds no text):
--   first restore the four 20261231090000 functions of section 6: re-run their create statements from
--   20261231090000_assistant_booking_drafts.sql as create or replace (private.assistant_draft_settle_stale,
--   public.assistant_claim_booking_draft, public.assistant_finish_booking_draft, public.assistant_cancel_booking_draft);
--   drop function public.client_assistant_cancel_booking_draft(uuid, uuid, uuid);
--   drop function public.client_assistant_finish_booking_draft(uuid, uuid, uuid, uuid);
--   drop function public.client_assistant_claim_booking_draft(uuid, uuid, uuid);
--   drop function public.client_assistant_create_booking_draft(uuid, uuid, jsonb, jsonb);
--   drop function public.client_assistant_set_enabled(uuid, uuid, boolean);
--   drop function public.client_assistant_settings(uuid, uuid);
--   drop function public.client_assistant_settle_message(uuid, uuid, text, integer, integer, integer, bigint, integer, text, text);
--   drop function public.client_assistant_reserve_message(uuid, uuid);
--   drop function public.client_assistant_status(uuid);
--   drop function private.client_assistant_manager_guard(uuid, uuid);
--   drop function private.client_assistant_service_guard();
--   drop function private.client_assistant_quota_state(uuid);
--   delete from public.assistant_booking_drafts where kind = 'client';
--   alter table public.assistant_booking_drafts drop column kind;
--   drop table public.client_assistant_usage;
--   alter table public.billing_settings drop column client_assistant_prelaunch_quota, drop column client_assistant_trial_quota,
--       drop column client_assistant_prelaunch_cost_cap_micro_usd, drop column client_assistant_trial_cost_cap_micro_usd;
--   alter table public.billing_plans drop column client_assistant_monthly_quota,
--       drop column client_assistant_monthly_cost_cap_micro_usd;
--   alter table public.businesses drop column client_assistant_enabled;
begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. The salon's opt-in
-- ---------------------------------------------------------------------------------------------------------------

alter table public.businesses add column client_assistant_enabled boolean not null default false;
comment on column public.businesses.client_assistant_enabled is
    'The salon offers the client booking chat «Записаться в чате» on its page; set by the owner or a platform admin (20261231100000).';

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Quotas
-- ---------------------------------------------------------------------------------------------------------------

alter table public.billing_plans
    add column client_assistant_monthly_quota integer not null default 0
        check (client_assistant_monthly_quota between 0 and 1000000),
    add column client_assistant_monthly_cost_cap_micro_usd bigint not null default 0
        check (client_assistant_monthly_cost_cap_micro_usd between 0 and 100000000000);
update public.billing_plans set
    client_assistant_monthly_quota = case code when 'studio' then 200 when 'salon' then 1000 when 'network' then 3000 else 0 end,
    client_assistant_monthly_cost_cap_micro_usd = case code
        when 'studio' then 4000000 when 'salon' then 20000000 when 'network' then 60000000 else 0 end;
comment on column public.billing_plans.client_assistant_monthly_quota is
    'Client booking chat messages per business and calendar month of the business time zone (20261231100000).';
comment on column public.billing_plans.client_assistant_monthly_cost_cap_micro_usd is
    'Hard ceiling of the client booking chat model cost per business and month, micro-USD (20261231100000).';

alter table public.billing_settings
    add column client_assistant_prelaunch_quota integer not null default 100
        check (client_assistant_prelaunch_quota between 0 and 1000000),
    add column client_assistant_trial_quota integer not null default 100
        check (client_assistant_trial_quota between 0 and 1000000),
    add column client_assistant_prelaunch_cost_cap_micro_usd bigint not null default 3000000
        check (client_assistant_prelaunch_cost_cap_micro_usd between 0 and 100000000000),
    add column client_assistant_trial_cost_cap_micro_usd bigint not null default 3000000
        check (client_assistant_trial_cost_cap_micro_usd between 0 and 100000000000);
comment on column public.billing_settings.client_assistant_prelaunch_quota is
    'Client booking chat messages per business and month while tariffs are not launched (20261231100000).';
comment on column public.billing_settings.client_assistant_trial_quota is
    'Upper bound of client booking chat messages per month during a trial: least(plan, this) (20261231100000).';
comment on column public.billing_settings.client_assistant_prelaunch_cost_cap_micro_usd is
    'Client booking chat cost ceiling per business and month before launch, micro-USD (20261231100000).';
comment on column public.billing_settings.client_assistant_trial_cost_cap_micro_usd is
    'Upper bound of the client booking chat cost ceiling during a trial, micro-USD (20261231100000).';

-- ---------------------------------------------------------------------------------------------------------------
-- 3. The ledger
-- ---------------------------------------------------------------------------------------------------------------

create table public.client_assistant_usage (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null references public.businesses(id) on delete cascade,
    -- A deleted account keeps the salon's spend counted: the row stays without the person.
    client_id uuid references auth.users(id) on delete set null,
    created_at timestamptz not null default now(),
    status text not null default 'reserved' check (status in ('reserved', 'answered', 'failed')),
    settled_at timestamptz,
    model text check (model is null or char_length(model) <= 100),
    input_tokens integer not null default 0 check (input_tokens >= 0),
    output_tokens integer not null default 0 check (output_tokens >= 0),
    cache_read_tokens integer not null default 0 check (cache_read_tokens >= 0),
    cost_micro_usd bigint not null default 0 check (cost_micro_usd >= 0),
    tool_rounds integer not null default 0 check (tool_rounds between 0 and 100),
    error_code text check (error_code is null or error_code ~ '^[a-z0-9_]{1,60}$')
);
create index client_assistant_usage_biz_created on public.client_assistant_usage (biz_id, created_at);
create index client_assistant_usage_client on public.client_assistant_usage (client_id, biz_id, created_at);
comment on table public.client_assistant_usage is
    'One row per client message to the client booking chat: status, model, tokens, cost in micro-USD. No message text. Service role only (20261231100000).';

alter table public.client_assistant_usage enable row level security;
revoke all on table public.client_assistant_usage from public, anon, authenticated;
grant select, insert, update, delete on table public.client_assistant_usage to service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Client drafts
-- ---------------------------------------------------------------------------------------------------------------

alter table public.assistant_booking_drafts
    add column kind text not null default 'owner' check (kind in ('owner', 'client'));
comment on column public.assistant_booking_drafts.kind is
    'owner: prepared in the business dashboard assistant; client: prepared in the client booking chat, actor_id is the client (20261231100000).';

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Functions
-- ---------------------------------------------------------------------------------------------------------------

create function private.client_assistant_service_guard()
returns void
language plpgsql
stable
set search_path = pg_catalog
as $$
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'CLIENT_ASSISTANT_FORBIDDEN';
    end if;
end;
$$;
revoke all on function private.client_assistant_service_guard() from public, anon, authenticated;

-- The settings permission of the business page: its owner (owner_id or the owner role) or a platform admin.
create function private.client_assistant_manager_guard(p_biz uuid, p_actor uuid)
returns void
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    perform private.client_assistant_service_guard();
    if p_biz is null or p_actor is null or not (
           exists (select 1 from public.businesses b where b.id = p_biz and b.owner_id = p_actor)
        or exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                    where ur.user_id = p_actor and ur.biz_id = p_biz and r.key = 'owner')
        or coalesce(public.finance_is_platform_admin(p_actor), false)) then
        raise exception using errcode = '42501', message = 'CLIENT_ASSISTANT_FORBIDDEN';
    end if;
end;
$$;
revoke all on function private.client_assistant_manager_guard(uuid, uuid) from public, anon, authenticated;

-- The client chat quota of a business this month (business time zone).
create function private.client_assistant_quota_state(p_biz uuid)
returns table (enabled boolean, plan_code text, status text, quota integer, used integer, month_start timestamptz,
               resets_at timestamptz, cost_cap bigint, spent bigint)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_tz text := private.billing_tz(p_biz);
    v_local_month timestamp := date_trunc('month', now() at time zone v_tz);
    v_eff record;
    v_quota integer;
    v_cap bigint;
begin
    select coalesce(b.client_assistant_enabled, false) into enabled from public.businesses b where b.id = p_biz;
    enabled := coalesce(enabled, false);
    select e.launched, e.plan_code, e.status into v_eff from private.business_effective_plan(p_biz) e;
    if not coalesce(v_eff.launched, false) then
        select s.client_assistant_prelaunch_quota, s.client_assistant_prelaunch_cost_cap_micro_usd into v_quota, v_cap
          from public.billing_settings s where s.id;
    else
        select p.client_assistant_monthly_quota, p.client_assistant_monthly_cost_cap_micro_usd into v_quota, v_cap
          from public.billing_plans p where p.code = v_eff.plan_code;
        if v_eff.status = 'trialing' then
            select least(v_quota, s.client_assistant_trial_quota), least(v_cap, s.client_assistant_trial_cost_cap_micro_usd)
              into v_quota, v_cap
              from public.billing_settings s where s.id;
        end if;
    end if;
    plan_code := case when coalesce(v_eff.launched, false) then v_eff.plan_code end;
    status := case when coalesce(v_eff.launched, false) then v_eff.status end;
    quota := coalesce(v_quota, 0);
    cost_cap := coalesce(v_cap, 0);
    month_start := v_local_month at time zone v_tz;
    resets_at := (v_local_month + interval '1 month') at time zone v_tz;
    select count(*)::integer into used
      from public.client_assistant_usage u
     where u.biz_id = p_biz and u.created_at >= month_start and u.status in ('reserved', 'answered');
    select coalesce(sum(u.cost_micro_usd), 0)::bigint into spent
      from public.client_assistant_usage u
     where u.biz_id = p_biz and u.created_at >= month_start and u.status in ('answered', 'failed');
    return next;
end;
$$;
revoke all on function private.client_assistant_quota_state(uuid) from public, anon, authenticated;

-- What the salon page needs: is the chat on (the toggle) and can it answer now (quota and cost cap left).
create function public.client_assistant_status(p_biz uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_state record;
begin
    perform private.client_assistant_service_guard();
    if p_biz is null then
        raise exception using errcode = '22023', message = 'CLIENT_ASSISTANT_ARGUMENT_INVALID';
    end if;
    select * into v_state from private.client_assistant_quota_state(p_biz);
    return jsonb_build_object('enabled', v_state.enabled,
                              'available', v_state.enabled and v_state.used < v_state.quota and v_state.spent < v_state.cost_cap);
end;
$$;

-- One client message: under the business's lock, sweep abandoned reservations, then reserve if the salon allows.
create function public.client_assistant_reserve_message(p_biz uuid, p_client uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    -- One message of the client chat costs at most about $0.30 under its bounds (4 tool rounds, max_tokens 4096,
    -- effort low): a message still in flight is counted at that price against the cost cap.
    c_in_flight_micro_usd constant bigint := 300000;
    c_salon_in_flight constant integer := 3;
    c_client_month constant integer := 30;
    v_state record;
    v_id uuid;
    v_reason text;
    v_salon_in_flight integer;
    v_client_busy boolean;
    v_client_month integer;
begin
    perform private.client_assistant_service_guard();
    if p_biz is null or p_client is null or not exists (select 1 from auth.users u where u.id = p_client) then
        raise exception using errcode = '22023', message = 'CLIENT_ASSISTANT_ARGUMENT_INVALID';
    end if;
    -- Always the client lock first, then the business lock: no deadlock between two salons of one client.
    perform pg_advisory_xact_lock(hashtextextended('client_assistant_client:' || p_client::text, 0));
    perform pg_advisory_xact_lock(hashtextextended('client_assistant_quota:' || p_biz::text, 0));

    update public.client_assistant_usage u
       set status = 'failed', settled_at = now(), error_code = 'stale_reservation'
     where u.status = 'reserved' and u.created_at < now() - interval '10 minutes'
       and (u.biz_id = p_biz or u.client_id = p_client);

    select * into v_state from private.client_assistant_quota_state(p_biz);
    select count(*)::integer into v_salon_in_flight
      from public.client_assistant_usage u where u.biz_id = p_biz and u.status = 'reserved';
    select exists (select 1 from public.client_assistant_usage u where u.client_id = p_client and u.status = 'reserved')
      into v_client_busy;
    select count(*)::integer into v_client_month
      from public.client_assistant_usage u
     where u.client_id = p_client and u.biz_id = p_biz and u.created_at >= v_state.month_start
       and u.status in ('reserved', 'answered');
    v_reason := case when not v_state.enabled then 'disabled'
                     when v_client_busy then 'client_busy'
                     when v_state.used >= v_state.quota then 'quota'
                     when v_state.spent + v_salon_in_flight * c_in_flight_micro_usd >= v_state.cost_cap
                         then 'cost_cap'
                     when v_salon_in_flight >= c_salon_in_flight then 'salon_busy'
                     when v_client_month >= c_client_month then 'client_month' end;
    if v_reason is not null then
        return jsonb_build_object('allowed', false, 'reason', v_reason);
    end if;
    insert into public.client_assistant_usage (biz_id, client_id) values (p_biz, p_client) returning id into v_id;
    return jsonb_build_object('allowed', true, 'usage_id', v_id);
end;
$$;

create function public.client_assistant_settle_message(
    p_usage_id uuid,
    p_biz uuid,
    p_status text,
    p_input_tokens integer default 0,
    p_output_tokens integer default 0,
    p_cache_read_tokens integer default 0,
    p_cost_micro_usd bigint default 0,
    p_tool_rounds integer default 0,
    p_error_code text default null,
    p_model text default null
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_count integer;
begin
    perform private.client_assistant_service_guard();
    if p_usage_id is null or p_biz is null or p_status is null or p_status not in ('answered', 'failed') then
        raise exception using errcode = '22023', message = 'CLIENT_ASSISTANT_ARGUMENT_INVALID';
    end if;
    update public.client_assistant_usage u
       set status = p_status,
           settled_at = now(),
           input_tokens = greatest(coalesce(p_input_tokens, 0), 0),
           output_tokens = greatest(coalesce(p_output_tokens, 0), 0),
           cache_read_tokens = greatest(coalesce(p_cache_read_tokens, 0), 0),
           cost_micro_usd = greatest(coalesce(p_cost_micro_usd, 0), 0),
           tool_rounds = least(greatest(coalesce(p_tool_rounds, 0), 0), 100),
           error_code = case when p_error_code ~ '^[a-z0-9_]{1,60}$' then p_error_code end,
           model = left(p_model, 100)
     where u.id = p_usage_id and u.biz_id = p_biz and u.status = 'reserved';
    get diagnostics v_count = row_count;
    return v_count = 1;
end;
$$;

-- The owner's settings card: the toggle and this month's counter (no money: spend stays on the server).
create function public.client_assistant_settings(p_biz uuid, p_actor uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_state record;
begin
    perform private.client_assistant_manager_guard(p_biz, p_actor);
    select * into v_state from private.client_assistant_quota_state(p_biz);
    return jsonb_build_object(
        'enabled', v_state.enabled,
        'available', v_state.enabled and v_state.used < v_state.quota and v_state.spent < v_state.cost_cap,
        'used', least(v_state.used, v_state.quota),
        'quota', v_state.quota,
        'plan_code', v_state.plan_code,
        'resets_at', v_state.resets_at,
        'exhausted_reason', case when v_state.quota = 0 then 'not_in_plan'
                                 when v_state.used >= v_state.quota then 'quota'
                                 when v_state.spent >= v_state.cost_cap then 'cost_cap' end);
end;
$$;

create function public.client_assistant_set_enabled(p_biz uuid, p_actor uuid, p_enabled boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
begin
    perform private.client_assistant_manager_guard(p_biz, p_actor);
    if p_enabled is null then
        raise exception using errcode = '22023', message = 'CLIENT_ASSISTANT_ARGUMENT_INVALID';
    end if;
    update public.businesses set client_assistant_enabled = p_enabled where id = p_biz;
    return public.client_assistant_settings(p_biz, p_actor);
end;
$$;

create function public.client_assistant_create_booking_draft(p_biz uuid, p_client uuid, p_payload jsonb, p_summary jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_row public.assistant_booking_drafts;
begin
    perform private.client_assistant_service_guard();
    if p_biz is null or p_client is null
       or p_payload is null or jsonb_typeof(p_payload) <> 'object' or octet_length(p_payload::text) > 8192
       or p_summary is null or jsonb_typeof(p_summary) <> 'object' or octet_length(p_summary::text) > 8192 then
        raise exception using errcode = '22023', message = 'CLIENT_ASSISTANT_ARGUMENT_INVALID';
    end if;
    if not exists (select 1 from public.businesses b where b.id = p_biz and b.client_assistant_enabled) then
        raise exception using errcode = '55000', message = 'CLIENT_ASSISTANT_DISABLED';
    end if;
    -- Lazy sweep of this client's drafts in this business.
    update public.assistant_booking_drafts
       set status = 'expired', finished_at = now(), contact = null
     where biz_id = p_biz and actor_id = p_client and kind = 'client' and status = 'proposed' and expires_at <= now();
    delete from public.assistant_booking_drafts
     where biz_id = p_biz and actor_id = p_client and kind = 'client'
       and status in ('confirmed', 'cancelled', 'expired') and created_at < now() - interval '30 days';

    insert into public.assistant_booking_drafts (biz_id, actor_id, payload, summary, kind)
    values (p_biz, p_client, p_payload, p_summary, 'client')
    returning * into v_row;
    return jsonb_build_object('id', v_row.id, 'expires_at', v_row.expires_at);
end;
$$;

create function public.client_assistant_claim_booking_draft(p_id uuid, p_biz uuid, p_client uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_row public.assistant_booking_drafts;
begin
    perform private.client_assistant_service_guard();
    if p_id is null or p_biz is null or p_client is null then
        raise exception using errcode = '22023', message = 'CLIENT_ASSISTANT_ARGUMENT_INVALID';
    end if;
    select * into v_row from public.assistant_booking_drafts
     where id = p_id and biz_id = p_biz and actor_id = p_client and kind = 'client'
       for update;
    if not found then
        return jsonb_build_object('outcome', 'not_found');
    end if;
    if v_row.status = 'confirmed' then
        return jsonb_build_object('outcome', 'confirmed', 'booking_id', v_row.booking_id);
    end if;
    if v_row.status = 'cancelled' then
        return jsonb_build_object('outcome', 'cancelled');
    end if;
    if v_row.status = 'confirming' then
        if v_row.claimed_at > now() - interval '60 seconds' then
            return jsonb_build_object('outcome', 'busy');
        end if;
        -- Too late for a retry: the booking receipt settles it (the booking made, or expired), as for owner drafts.
        -- The client's confirm books with p_actor_id = the client, so the receipt's internal caller hash matches.
        if now() > v_row.expires_at + interval '10 minutes' then
            return private.assistant_draft_settle_stale(v_row.id);
        end if;
        -- A confirm that died with an unknown outcome: the same idempotent request again.
        update public.assistant_booking_drafts set claimed_at = now() where id = v_row.id;
        return jsonb_build_object('outcome', 'claimed', 'payload', v_row.payload, 'retry', true);
    end if;
    if v_row.status = 'expired' or v_row.expires_at <= now() then
        update public.assistant_booking_drafts
           set status = 'expired', finished_at = coalesce(finished_at, now())
         where id = v_row.id;
        return jsonb_build_object('outcome', 'expired');
    end if;
    update public.assistant_booking_drafts set status = 'confirming', claimed_at = now() where id = v_row.id;
    return jsonb_build_object('outcome', 'claimed', 'payload', v_row.payload, 'retry', false);
end;
$$;

create function public.client_assistant_finish_booking_draft(p_id uuid, p_biz uuid, p_client uuid, p_booking_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_count integer;
begin
    perform private.client_assistant_service_guard();
    if p_id is null or p_biz is null or p_client is null then
        raise exception using errcode = '22023', message = 'CLIENT_ASSISTANT_ARGUMENT_INVALID';
    end if;
    if p_booking_id is not null then
        update public.assistant_booking_drafts
           set status = 'confirmed', booking_id = p_booking_id, finished_at = now()
         where id = p_id and biz_id = p_biz and actor_id = p_client and kind = 'client' and status = 'confirming';
    else
        update public.assistant_booking_drafts
           set status = 'proposed', claimed_at = null
         where id = p_id and biz_id = p_biz and actor_id = p_client and kind = 'client' and status = 'confirming';
    end if;
    get diagnostics v_count = row_count;
    return jsonb_build_object('outcome', case when v_count = 1 then (case when p_booking_id is null then 'released' else 'confirmed' end)
                                              else 'not_claimed' end);
end;
$$;

create function public.client_assistant_cancel_booking_draft(p_id uuid, p_biz uuid, p_client uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_row public.assistant_booking_drafts;
begin
    perform private.client_assistant_service_guard();
    if p_id is null or p_biz is null or p_client is null then
        raise exception using errcode = '22023', message = 'CLIENT_ASSISTANT_ARGUMENT_INVALID';
    end if;
    select * into v_row from public.assistant_booking_drafts
     where id = p_id and biz_id = p_biz and actor_id = p_client and kind = 'client'
       for update;
    if not found then
        return jsonb_build_object('outcome', 'not_found');
    end if;
    if v_row.status = 'confirmed' then
        return jsonb_build_object('outcome', 'confirmed', 'booking_id', v_row.booking_id);
    end if;
    if v_row.status = 'confirming' then
        return jsonb_build_object('outcome', 'busy');
    end if;
    if v_row.status in ('cancelled', 'expired') then
        return jsonb_build_object('outcome', v_row.status);
    end if;
    update public.assistant_booking_drafts set status = 'cancelled', finished_at = now() where id = v_row.id;
    return jsonb_build_object('outcome', 'cancelled');
end;
$$;

revoke all on function public.client_assistant_status(uuid) from public, anon, authenticated;
revoke all on function public.client_assistant_reserve_message(uuid, uuid) from public, anon, authenticated;
revoke all on function public.client_assistant_settle_message(uuid, uuid, text, integer, integer, integer, bigint, integer, text, text)
    from public, anon, authenticated;
revoke all on function public.client_assistant_settings(uuid, uuid) from public, anon, authenticated;
revoke all on function public.client_assistant_set_enabled(uuid, uuid, boolean) from public, anon, authenticated;
revoke all on function public.client_assistant_create_booking_draft(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.client_assistant_claim_booking_draft(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.client_assistant_finish_booking_draft(uuid, uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.client_assistant_cancel_booking_draft(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.client_assistant_status(uuid) to service_role;
-- ---------------------------------------------------------------------------------------------------------------
-- 6. Changes to 20261231090000 (applied on prod): create or replace, same signatures, grants kept
-- ---------------------------------------------------------------------------------------------------------------

-- A client draft is booked by create_confirmed_booking, whose receipt hashes 'user:'||client; an owner draft by
-- create_internal_booking_request ('internal:'||actor). Without this a real client booking was settled as expired.
create or replace function private.assistant_draft_settle_stale(p_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_row public.assistant_booking_drafts;
    v_booking uuid;
begin
    select * into v_row from public.assistant_booking_drafts where id = p_id and status = 'confirming';
    if not found then
        return null;
    end if;
    select r.booking_id into v_booking
      from public.booking_creation_requests r
      join public.bookings b on b.id = r.booking_id
     where r.request_id = v_row.id
       and r.booking_id is not null
       -- The hash of the command that booked it: create_internal_booking_request for an owner draft,
       -- create_confirmed_booking (the signed-in client) for a client draft.
       and r.caller_hash = encode(sha256(convert_to(
               case when v_row.kind = 'client' then 'user:' else 'internal:' end || v_row.actor_id::text, 'UTF8')), 'hex');
    update public.assistant_booking_drafts
       set status = case when v_booking is null then 'expired' else 'confirmed' end,
           booking_id = v_booking, finished_at = now(), contact = null, payload = private.assistant_draft_scrub(payload)
     where id = v_row.id;
    if v_booking is null then
        return jsonb_build_object('outcome', 'expired');
    end if;
    return jsonb_build_object('outcome', 'confirmed', 'booking_id', v_booking);
end;
$$;

-- The dashboard path handles owner drafts only (kind = 'owner'); client drafts have their own functions above.
create or replace function public.assistant_claim_booking_draft(p_id uuid, p_biz uuid, p_actor uuid, p_contact jsonb default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_row public.assistant_booking_drafts;
begin
    perform private.assistant_draft_guard(p_biz, p_actor);
    if p_id is null or (p_contact is not null and (jsonb_typeof(p_contact) <> 'object' or octet_length(p_contact::text) > 512)) then
        raise exception using errcode = '22023', message = 'ASSISTANT_ARGUMENT_INVALID';
    end if;
    select * into v_row from public.assistant_booking_drafts
     where id = p_id and biz_id = p_biz and actor_id = p_actor and kind = 'owner'
       for update;
    if not found then
        return jsonb_build_object('outcome', 'not_found');
    end if;
    if v_row.status = 'confirmed' then
        return jsonb_build_object('outcome', 'confirmed', 'booking_id', v_row.booking_id);
    end if;
    if v_row.status = 'cancelled' then
        return jsonb_build_object('outcome', 'cancelled');
    end if;
    if v_row.status = 'confirming' then
        if v_row.claimed_at > now() - interval '60 seconds' then
            return jsonb_build_object('outcome', 'busy');
        end if;
        -- Too late for a retry: settle it from the booking receipt (the booking made, or expired).
        if now() > v_row.expires_at + interval '10 minutes' then
            return private.assistant_draft_settle_stale(v_row.id);
        end if;
        -- A confirm that died with an unknown outcome: the same request again (the booking command is idempotent).
        update public.assistant_booking_drafts set claimed_at = now() where id = v_row.id;
        return jsonb_build_object('outcome', 'claimed', 'payload', v_row.payload, 'contact', v_row.contact, 'retry', true);
    end if;
    if v_row.status = 'expired' or v_row.expires_at <= now() then
        update public.assistant_booking_drafts
           set status = 'expired', finished_at = coalesce(finished_at, now()), contact = null,
               payload = private.assistant_draft_scrub(payload)
         where id = v_row.id;
        return jsonb_build_object('outcome', 'expired');
    end if;
    update public.assistant_booking_drafts
       set status = 'confirming', claimed_at = now(), contact = p_contact
     where id = v_row.id;
    return jsonb_build_object('outcome', 'claimed', 'payload', v_row.payload, 'contact', p_contact, 'retry', false);
end;
$$;

create or replace function public.assistant_finish_booking_draft(p_id uuid, p_biz uuid, p_actor uuid, p_booking_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_count integer;
begin
    perform private.assistant_draft_guard(p_biz, p_actor);
    if p_id is null then
        raise exception using errcode = '22023', message = 'ASSISTANT_ARGUMENT_INVALID';
    end if;
    if p_booking_id is not null then
        update public.assistant_booking_drafts
           set status = 'confirmed', booking_id = p_booking_id, finished_at = now(), contact = null,
               payload = private.assistant_draft_scrub(payload)
         where id = p_id and biz_id = p_biz and actor_id = p_actor and kind = 'owner' and status = 'confirming';
    else
        update public.assistant_booking_drafts
           set status = 'proposed', claimed_at = null, contact = null
         where id = p_id and biz_id = p_biz and actor_id = p_actor and kind = 'owner' and status = 'confirming';
    end if;
    get diagnostics v_count = row_count;
    return jsonb_build_object('outcome', case when v_count = 1 then (case when p_booking_id is null then 'released' else 'confirmed' end)
                                              else 'not_claimed' end);
end;
$$;

create or replace function public.assistant_cancel_booking_draft(p_id uuid, p_biz uuid, p_actor uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_row public.assistant_booking_drafts;
begin
    perform private.assistant_draft_guard(p_biz, p_actor);
    if p_id is null then
        raise exception using errcode = '22023', message = 'ASSISTANT_ARGUMENT_INVALID';
    end if;
    select * into v_row from public.assistant_booking_drafts
     where id = p_id and biz_id = p_biz and actor_id = p_actor and kind = 'owner'
       for update;
    if not found then
        return jsonb_build_object('outcome', 'not_found');
    end if;
    if v_row.status = 'confirmed' then
        return jsonb_build_object('outcome', 'confirmed', 'booking_id', v_row.booking_id);
    end if;
    if v_row.status = 'confirming' then
        return jsonb_build_object('outcome', 'busy');
    end if;
    if v_row.status in ('cancelled', 'expired') then
        return jsonb_build_object('outcome', v_row.status);
    end if;
    update public.assistant_booking_drafts
       set status = 'cancelled', finished_at = now(), contact = null, payload = private.assistant_draft_scrub(payload)
     where id = v_row.id;
    return jsonb_build_object('outcome', 'cancelled');
end;
$$;

grant execute on function public.client_assistant_reserve_message(uuid, uuid) to service_role;
grant execute on function public.client_assistant_settle_message(uuid, uuid, text, integer, integer, integer, bigint, integer, text, text)
    to service_role;
grant execute on function public.client_assistant_settings(uuid, uuid) to service_role;
grant execute on function public.client_assistant_set_enabled(uuid, uuid, boolean) to service_role;
grant execute on function public.client_assistant_create_booking_draft(uuid, uuid, jsonb, jsonb) to service_role;
grant execute on function public.client_assistant_claim_booking_draft(uuid, uuid, uuid) to service_role;
grant execute on function public.client_assistant_finish_booking_draft(uuid, uuid, uuid, uuid) to service_role;
grant execute on function public.client_assistant_cancel_booking_draft(uuid, uuid, uuid) to service_role;

comment on function public.client_assistant_status(uuid) is
    'Client booking chat: {enabled, available} of a salon, visibility only. Service role. 20261231100000.';
comment on function public.client_assistant_reserve_message(uuid, uuid) is
    'Client booking chat: reserve one message of the salon''s monthly quota (business lock, stale reservations swept). Service role. 20261231100000.';
comment on function public.client_assistant_settle_message(uuid, uuid, text, integer, integer, integer, bigint, integer, text, text) is
    'Client booking chat: settle a reserved message as answered or failed, once. Service role. 20261231100000.';
comment on function public.client_assistant_settings(uuid, uuid) is
    'Client booking chat: the toggle and monthly counter for the salon settings. Service role; owner or platform admin. 20261231100000.';
comment on function public.client_assistant_set_enabled(uuid, uuid, boolean) is
    'Client booking chat: turn the salon''s chat on or off. Service role; owner or platform admin. 20261231100000.';
comment on function public.client_assistant_create_booking_draft(uuid, uuid, jsonb, jsonb) is
    'Client booking chat: store a client''s booking draft (30 minutes) while the salon offers the chat. Service role. 20261231100000.';
comment on function public.client_assistant_claim_booking_draft(uuid, uuid, uuid) is
    'Client booking chat: claim the client''s own proposed draft for one confirm (row lock). Service role. 20261231100000.';
comment on function public.client_assistant_finish_booking_draft(uuid, uuid, uuid, uuid) is
    'Client booking chat: a claimed draft becomes confirmed with its booking, or proposed again. Service role. 20261231100000.';
comment on function public.client_assistant_cancel_booking_draft(uuid, uuid, uuid) is
    'Client booking chat: cancel the client''s own proposed draft. Service role. 20261231100000.';

commit;
