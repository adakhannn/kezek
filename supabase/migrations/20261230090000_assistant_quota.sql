-- AI business assistant «Помощник» v1 (docs/assistant/ASSISTANT.md): the monthly question quota by tariff, the usage
-- ledger and the read-only data the assistant's tools need that no existing function returns.
--
-- 1. billing_plans.assistant_monthly_quota (start 10, studio 100, salon 300, network 1000) and two settings:
--    billing_settings.assistant_prelaunch_quota (50; applies while tariffs are not launched: the assistant is not unlimited
--    before launch) and billing_settings.assistant_trial_quota (50; a trialing business gets least(plan quota, this)).
--    Money has a hard ceiling too (the tariffs still await the owner's confirmation): a monthly spend cap in micro-USD,
--    billing_plans.assistant_monthly_cost_cap_micro_usd (start $2, studio $15, salon $40, network $120) and
--    billing_settings.assistant_prelaunch_cost_cap_micro_usd / assistant_trial_cost_cap_micro_usd ($7 each; a trial gets
--    least(plan cap, this)). The month's cost of answered and failed questions at or over the cap refuses new questions.
-- 2. public.assistant_usage: one row per question (no question or answer text, only counts, tokens and cost). RLS on,
--    no client grants, service role only. A question counts while 'reserved' and once 'answered'; 'failed' does not.
--    The month is the calendar month of the business time zone (businesses.tz, Asia/Bishkek when empty).
-- 3. Service-role functions (the web API checks the session first; each one checks finance_can_manage_business again):
--      assistant_reserve_question(p_biz, p_actor)  per-business advisory lock, stale 'reserved' rows (> 10 min) swept to
--                                                  'failed', then a 'reserved' row if under the question quota and
--                                                  the cost cap, else allowed=false with reason 'quota' / 'cost_cap'
--                                                  and the next plan up;
--      assistant_settle_question(p_usage_id, p_biz, p_status, tokens, cost, tool_rounds, error_code, model)
--                                                  moves a 'reserved' row to 'answered' / 'failed' once (idempotent);
--      assistant_quota(p_biz, p_actor)             {enabled, used, quota, plan_code, resets_at, cost_cap_micro_usd,
--                                                  spent_micro_usd, exhausted_reason} for the counter;
--      assistant_upcoming_load(p_biz, p_actor, p_days, p_branch_id)
--                                                  per business day and master: hold, confirmed and paid bookings (per
--                                                  status) and their minutes; cancelled and no-show left out;
--      assistant_lapsed_clients(p_biz, p_actor, p_min_days, p_limit)
--                                                  clients by card key (private.report_client_keys) without a visit for
--                                                  p_min_days and nothing booked ahead: an opaque ref, the first name only,
--                                                  visits, last visit date, spent on visits. Never a phone, e-mail or note;
--                                                  a first name with a digit or '@' (a phone or e-mail typed as a name)
--                                                  is null.
--    Coded errors: 42501 ASSISTANT_FORBIDDEN, 22023 ASSISTANT_ARGUMENT_INVALID.
--
-- Rollback (nothing else depends on these objects; the ledger holds no text, only counts):
--   drop function public.assistant_lapsed_clients(uuid, uuid, integer, integer);
--   drop function public.assistant_upcoming_load(uuid, uuid, integer, uuid);
--   drop function public.assistant_quota(uuid, uuid);
--   drop function public.assistant_settle_question(uuid, uuid, text, integer, integer, integer, bigint, integer, text, text);
--   drop function public.assistant_reserve_question(uuid, uuid);
--   drop function private.assistant_quota_state(uuid);
--   drop table public.assistant_usage;
--   alter table public.billing_settings drop column assistant_trial_quota, drop column assistant_prelaunch_quota,
--       drop column assistant_trial_cost_cap_micro_usd, drop column assistant_prelaunch_cost_cap_micro_usd;
--   alter table public.billing_plans drop column assistant_monthly_quota, drop column assistant_monthly_cost_cap_micro_usd;
begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Quotas
-- ---------------------------------------------------------------------------------------------------------------

alter table public.billing_plans
    add column assistant_monthly_quota integer not null default 0 check (assistant_monthly_quota between 0 and 1000000);
update public.billing_plans set assistant_monthly_quota = case code
    when 'start' then 10 when 'studio' then 100 when 'salon' then 300 when 'network' then 1000 else 0 end;
comment on column public.billing_plans.assistant_monthly_quota is
    'Questions to the AI assistant «Помощник» per calendar month of the business time zone (20261230090000).';

alter table public.billing_settings
    add column assistant_prelaunch_quota integer not null default 50 check (assistant_prelaunch_quota between 0 and 1000000),
    add column assistant_trial_quota integer not null default 50 check (assistant_trial_quota between 0 and 1000000);
comment on column public.billing_settings.assistant_prelaunch_quota is
    'Assistant questions per month for every business while tariffs are not launched (20261230090000).';
comment on column public.billing_settings.assistant_trial_quota is
    'Upper bound of assistant questions per month during a trial: least(plan quota, this) (20261230090000).';

alter table public.billing_plans
    add column assistant_monthly_cost_cap_micro_usd bigint not null default 0
        check (assistant_monthly_cost_cap_micro_usd between 0 and 100000000000);
update public.billing_plans set assistant_monthly_cost_cap_micro_usd = case code
    when 'start' then 2000000 when 'studio' then 15000000 when 'salon' then 40000000 when 'network' then 120000000 else 0 end;
comment on column public.billing_plans.assistant_monthly_cost_cap_micro_usd is
    'Hard ceiling of the AI assistant model cost per business and calendar month, micro-USD (1 USD = 1 000 000) (20261230090000).';

alter table public.billing_settings
    add column assistant_prelaunch_cost_cap_micro_usd bigint not null default 7000000
        check (assistant_prelaunch_cost_cap_micro_usd between 0 and 100000000000),
    add column assistant_trial_cost_cap_micro_usd bigint not null default 7000000
        check (assistant_trial_cost_cap_micro_usd between 0 and 100000000000);
comment on column public.billing_settings.assistant_prelaunch_cost_cap_micro_usd is
    'AI assistant cost ceiling per business and month while tariffs are not launched, micro-USD (20261230090000).';
comment on column public.billing_settings.assistant_trial_cost_cap_micro_usd is
    'Upper bound of the AI assistant cost ceiling during a trial: least(plan cap, this), micro-USD (20261230090000).';

-- ---------------------------------------------------------------------------------------------------------------
-- 2. The ledger
-- ---------------------------------------------------------------------------------------------------------------

create table public.assistant_usage (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null references public.businesses(id) on delete cascade,
    actor_id uuid not null,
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
create index assistant_usage_biz_created on public.assistant_usage (biz_id, created_at);
comment on table public.assistant_usage is
    'One row per question to the AI assistant: status, model, tokens, cost in micro-USD, tool rounds. No question or answer text. Service role only (20261230090000).';

alter table public.assistant_usage enable row level security;
revoke all on table public.assistant_usage from public, anon, authenticated;
grant select, insert, update, delete on table public.assistant_usage to service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Functions
-- ---------------------------------------------------------------------------------------------------------------

-- The quota of a business this month: plan, status, quota, questions counted and the month bounds (business time zone).
create function private.assistant_quota_state(p_biz uuid)
returns table (plan_code text, status text, quota integer, used integer, month_start timestamptz, resets_at timestamptz,
               cost_cap bigint, spent bigint)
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
    select e.launched, e.plan_code, e.status into v_eff from private.business_effective_plan(p_biz) e;
    if not coalesce(v_eff.launched, false) then
        select s.assistant_prelaunch_quota, s.assistant_prelaunch_cost_cap_micro_usd into v_quota, v_cap
          from public.billing_settings s where s.id;
    else
        select p.assistant_monthly_quota, p.assistant_monthly_cost_cap_micro_usd into v_quota, v_cap
          from public.billing_plans p where p.code = v_eff.plan_code;
        if v_eff.status = 'trialing' then
            select least(v_quota, s.assistant_trial_quota), least(v_cap, s.assistant_trial_cost_cap_micro_usd) into v_quota, v_cap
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
      from public.assistant_usage u
     where u.biz_id = p_biz and u.created_at >= month_start and u.status in ('reserved', 'answered');
    -- Money spent is money spent: failed questions count here.
    select coalesce(sum(u.cost_micro_usd), 0)::bigint into spent
      from public.assistant_usage u
     where u.biz_id = p_biz and u.created_at >= month_start and u.status in ('answered', 'failed');
    return next;
end;
$$;
revoke all on function private.assistant_quota_state(uuid) from public, anon, authenticated;

-- One question: under the business's lock, sweep abandoned reservations, then reserve a row if the quota allows.
create function public.assistant_reserve_question(p_biz uuid, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_state record;
    v_id uuid;
    v_required text;
    v_reason text;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin')
       or p_biz is null or p_actor is null or not coalesce(public.finance_can_manage_business(p_actor, p_biz), false) then
        raise exception using errcode = '42501', message = 'ASSISTANT_FORBIDDEN';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('assistant_quota:' || p_biz::text, 0));

    -- A request that crashed between reserve and settle must not burn the quota for ever.
    update public.assistant_usage u
       set status = 'failed', settled_at = now(), error_code = 'stale_reservation'
     where u.biz_id = p_biz and u.status = 'reserved' and u.created_at < now() - interval '10 minutes';

    select * into v_state from private.assistant_quota_state(p_biz);
    v_reason := case when v_state.used >= v_state.quota then 'quota' when v_state.spent >= v_state.cost_cap then 'cost_cap' end;
    if v_reason is null then
        insert into public.assistant_usage (biz_id, actor_id) values (p_biz, p_actor) returning id into v_id;
        return jsonb_build_object('allowed', true, 'usage_id', v_id, 'used', v_state.used + 1, 'quota', v_state.quota,
                                  'plan_code', v_state.plan_code);
    end if;

    -- The next plan up with more questions (or a higher cost cap when that is the limit hit); a trialing business may
    -- buy its own plan to lift the trial bound. Before launch nothing can be bought: null.
    if v_state.plan_code is not null then
        select p.code into v_required
          from public.billing_plans p
          join public.billing_plans cur on cur.code = v_state.plan_code
         where p.is_public
           and case when v_reason = 'quota' then p.assistant_monthly_quota > v_state.quota
                    else p.assistant_monthly_cost_cap_micro_usd > v_state.cost_cap end
           and (p.sort > cur.sort or (v_state.status = 'trialing' and p.code = cur.code))
         order by p.sort, p.code
         limit 1;
    end if;
    return jsonb_build_object('allowed', false, 'reason', v_reason, 'used', v_state.used, 'quota', v_state.quota,
                              'plan_code', v_state.plan_code, 'required_plan', v_required);
end;
$$;
revoke all on function public.assistant_reserve_question(uuid, uuid) from public, anon, authenticated;
grant execute on function public.assistant_reserve_question(uuid, uuid) to service_role;
comment on function public.assistant_reserve_question(uuid, uuid) is
    'AI assistant: reserve one question of the monthly quota (business lock, stale reservations swept). Service role; the actor must manage the business. 20261230090000.';

-- Settle a reserved question once: answered (counts) or failed (does not). Another call changes nothing (false).
create function public.assistant_settle_question(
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
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'ASSISTANT_FORBIDDEN';
    end if;
    if p_usage_id is null or p_biz is null or p_status is null or p_status not in ('answered', 'failed') then
        raise exception using errcode = '22023', message = 'ASSISTANT_ARGUMENT_INVALID';
    end if;
    update public.assistant_usage u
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
revoke all on function public.assistant_settle_question(uuid, uuid, text, integer, integer, integer, bigint, integer, text, text)
    from public, anon, authenticated;
grant execute on function public.assistant_settle_question(uuid, uuid, text, integer, integer, integer, bigint, integer, text, text)
    to service_role;
comment on function public.assistant_settle_question(uuid, uuid, text, integer, integer, integer, bigint, integer, text, text) is
    'AI assistant: settle a reserved question as answered or failed, once. Service role. 20261230090000.';

-- The counter of the page: questions used and the quota this month, when it resets.
create function public.assistant_quota(p_biz uuid, p_actor uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_state record;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin')
       or p_biz is null or p_actor is null or not coalesce(public.finance_can_manage_business(p_actor, p_biz), false) then
        raise exception using errcode = '42501', message = 'ASSISTANT_FORBIDDEN';
    end if;
    select * into v_state from private.assistant_quota_state(p_biz);
    return jsonb_build_object('enabled', v_state.quota > 0 and v_state.cost_cap > 0, 'used', least(v_state.used, v_state.quota),
                              'quota', v_state.quota, 'plan_code', v_state.plan_code, 'resets_at', v_state.resets_at,
                              'cost_cap_micro_usd', v_state.cost_cap, 'spent_micro_usd', v_state.spent,
                              'exhausted_reason', case when v_state.used >= v_state.quota then 'quota'
                                                       when v_state.spent >= v_state.cost_cap then 'cost_cap' end);
end;
$$;
revoke all on function public.assistant_quota(uuid, uuid) from public, anon, authenticated;
grant execute on function public.assistant_quota(uuid, uuid) to service_role;
comment on function public.assistant_quota(uuid, uuid) is
    'AI assistant: the monthly question counter of a business. Service role; the actor must manage the business. 20261230090000.';

-- Upcoming load: per business day (today .. today + p_days - 1) and master, the bookings that hold the time (hold =
-- awaiting confirmation, confirmed, paid = done) and their minutes; cancelled and no-show are left out.
create function public.assistant_upcoming_load(p_biz uuid, p_actor uuid, p_days integer, p_branch_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_tz text;
    v_today date;
    v_result jsonb;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin')
       or p_biz is null or p_actor is null or not coalesce(public.finance_can_manage_business(p_actor, p_biz), false) then
        raise exception using errcode = '42501', message = 'ASSISTANT_FORBIDDEN';
    end if;
    if p_days is null or p_days not between 1 and 14
       or p_branch_id is not null and not exists (select 1 from public.branches br where br.id = p_branch_id and br.biz_id = p_biz) then
        raise exception using errcode = '22023', message = 'ASSISTANT_ARGUMENT_INVALID';
    end if;
    v_tz := private.billing_tz(p_biz);
    v_today := (now() at time zone v_tz)::date;

    with b as (
        select (bk.start_at at time zone v_tz)::date as d, bk.staff_id, bk.status,
               greatest(extract(epoch from (bk.end_at - bk.start_at)) / 60, 0)::integer as minutes
          from public.bookings bk
         where bk.biz_id = p_biz and bk.status in ('hold', 'confirmed', 'paid')
           and bk.start_at >= v_today::timestamp at time zone v_tz
           and bk.start_at < (v_today + p_days)::timestamp at time zone v_tz
           and (p_branch_id is null or bk.branch_id = p_branch_id)
    ), per_staff as (
        select b.d, b.staff_id, count(*) as bookings, sum(b.minutes) as minutes
          from b group by b.d, b.staff_id
    ), per_day as (
        select b.d, count(*) filter (where b.status = 'hold') as pending,
               count(*) filter (where b.status = 'confirmed') as confirmed,
               count(*) filter (where b.status = 'paid') as done
          from b group by b.d
    )
    select jsonb_build_object(
               'from', to_char(v_today, 'YYYY-MM-DD'),
               'to', to_char(v_today + p_days - 1, 'YYYY-MM-DD'),
               'tz', v_tz,
               'days', coalesce((
                   select jsonb_agg(jsonb_build_object(
                              'date', to_char(d.d, 'YYYY-MM-DD'),
                              'bookings', coalesce((select sum(ps.bookings) from per_staff ps where ps.d = d.d::date), 0),
                              'bookedMinutes', coalesce((select sum(ps.minutes) from per_staff ps where ps.d = d.d::date), 0),
                              'pending', coalesce((select pd.pending from per_day pd where pd.d = d.d::date), 0),
                              'confirmed', coalesce((select pd.confirmed from per_day pd where pd.d = d.d::date), 0),
                              'done', coalesce((select pd.done from per_day pd where pd.d = d.d::date), 0),
                              'staff', coalesce((
                                  select jsonb_agg(jsonb_build_object('staffId', ps.staff_id, 'name', st.full_name,
                                                                      'bookings', ps.bookings, 'bookedMinutes', ps.minutes)
                                                   order by ps.minutes desc, st.full_name)
                                    from per_staff ps
                                    left join public.staff st on st.id = ps.staff_id and st.biz_id = p_biz
                                   where ps.d = d.d::date), '[]'::jsonb))
                          order by d.d)
                     from generate_series(v_today, v_today + p_days - 1, interval '1 day') as d(d)), '[]'::jsonb))
      into v_result;
    return v_result;
end;
$$;
revoke all on function public.assistant_upcoming_load(uuid, uuid, integer, uuid) from public, anon, authenticated;
grant execute on function public.assistant_upcoming_load(uuid, uuid, integer, uuid) to service_role;
comment on function public.assistant_upcoming_load(uuid, uuid, integer, uuid) is
    'AI assistant: bookings (hold, confirmed, paid; per status) and booked minutes per business day and master for the next 1..14 days. Service role; the actor must manage the business. 20261230090000.';

-- Clients who stopped coming: the client-card identity (private.report_client_keys, as «Отчёты»), at least one paid visit,
-- the last one p_min_days or more ago, nothing booked ahead. Only an opaque ref, the first name, counts and money.
create function public.assistant_lapsed_clients(p_biz uuid, p_actor uuid, p_min_days integer, p_limit integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_tz text;
    v_today date;
    v_now timestamptz := now();
    v_result jsonb;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin')
       or p_biz is null or p_actor is null or not coalesce(public.finance_can_manage_business(p_actor, p_biz), false) then
        raise exception using errcode = '42501', message = 'ASSISTANT_FORBIDDEN';
    end if;
    if p_min_days is null or p_min_days not between 30 and 365 or p_limit is null or p_limit not between 1 and 20 then
        raise exception using errcode = '22023', message = 'ASSISTANT_ARGUMENT_INVALID';
    end if;
    v_tz := private.billing_tz(p_biz);
    v_today := (v_now at time zone v_tz)::date;

    with k as materialized (
        select ck.client_key, ck.account_id, bk.id, bk.status, bk.start_at, bk.client_name
          from private.report_client_keys(p_biz) ck
          join public.bookings bk on bk.id = ck.booking_id
    ), history as (
        select k.client_key,
               (array_agg(k.account_id) filter (where k.account_id is not null))[1] as account_id,
               count(*) filter (where k.status = 'paid') as visits,
               max(k.start_at) filter (where k.status = 'paid') as last_visit,
               coalesce(bool_or(k.status in ('hold', 'confirmed') and k.start_at > v_now), false) as has_upcoming,
               (array_agg(btrim(k.client_name) order by k.start_at desc, k.id desc)
                    filter (where nullif(btrim(k.client_name), '') is not null))[1] as booking_name
          from k
         group by k.client_key
    ), lapsed as (
        select h.*, v_today - (h.last_visit at time zone v_tz)::date as days_since
          from history h
         where h.visits >= 1 and not h.has_upcoming
           and v_today - (h.last_visit at time zone v_tz)::date >= p_min_days
    ), spent as (
        select k.client_key,
               sum(case when i.payment_method = 'package' then 0
                        else greatest(coalesce(i.service_amount, 0)
                                      - least(coalesce(i.package_amount, 0), coalesce(i.service_amount, 0)), 0) end) as amount
          from k
          join lapsed l on l.client_key = k.client_key
          join public.staff_shift_items i on i.booking_id = k.id
         group by k.client_key
    ), top as (
        select l.client_key, l.visits, l.last_visit, l.days_since, coalesce(s.amount, 0) as spent,
               split_part(coalesce(nullif(btrim(pr.full_name), ''), l.booking_name, ''), ' ', 1) as first_name
          from lapsed l
          left join spent s on s.client_key = l.client_key
          left join public.profiles pr on pr.id = l.account_id
         order by l.visits desc, coalesce(s.amount, 0) desc, l.last_visit desc, l.client_key
         limit p_limit
    )
    select jsonb_build_object(
               'today', to_char(v_today, 'YYYY-MM-DD'),
               'minDays', p_min_days,
               'total', (select count(*) from lapsed),
               'clients', coalesce((
                   select jsonb_agg(jsonb_build_object(
                              'ref', 'c_' || left(md5(p_biz::text || ':' || t.client_key), 10),
                              'firstName', case when t.first_name ~ '[0-9@]' then null else nullif(t.first_name, '') end,
                              'visits', t.visits,
                              'lastVisit', to_char((t.last_visit at time zone v_tz)::date, 'YYYY-MM-DD'),
                              'daysSinceLastVisit', t.days_since,
                              'spent', round(t.spent, 2))
                          order by t.visits desc, t.spent desc, t.last_visit desc, t.client_key)
                     from top t), '[]'::jsonb))
      into v_result;
    return v_result;
end;
$$;
revoke all on function public.assistant_lapsed_clients(uuid, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.assistant_lapsed_clients(uuid, uuid, integer, integer) to service_role;
comment on function public.assistant_lapsed_clients(uuid, uuid, integer, integer) is
    'AI assistant: clients without a visit for p_min_days (30..365) and nothing booked ahead, by client-card key; opaque ref and first name only, never contacts. Service role; the actor must manage the business. 20261230090000.';

commit;
