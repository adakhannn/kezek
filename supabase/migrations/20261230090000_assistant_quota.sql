-- AI business assistant «Помощник» v1 (docs/assistant/ASSISTANT.md): the monthly question quota by tariff, the usage
-- ledger and the read-only data the assistant's tools need that no existing function returns.
--
-- 1. billing_plans.assistant_monthly_quota (start 10, studio 100, salon 300, network 1000) and two settings:
--    billing_settings.assistant_prelaunch_quota (50; applies while tariffs are not launched: the assistant is not unlimited
--    before launch) and billing_settings.assistant_trial_quota (50; a trialing business gets least(plan quota, this)).
-- 2. public.assistant_usage: one row per question (no question or answer text, only counts, tokens and cost). RLS on,
--    no client grants, service role only. A question counts while 'reserved' and once 'answered'; 'failed' does not.
--    The month is the calendar month of the business time zone (businesses.tz, Asia/Bishkek when empty).
-- 3. Service-role functions (the web API checks the session first; each one checks finance_can_manage_business again):
--      assistant_reserve_question(p_biz, p_actor)  per-business advisory lock, stale 'reserved' rows (> 10 min) swept to
--                                                  'failed', then a 'reserved' row if under quota, else allowed=false
--                                                  with the next plan up;
--      assistant_settle_question(p_usage_id, p_biz, p_status, tokens, cost, tool_rounds, error_code, model)
--                                                  moves a 'reserved' row to 'answered' / 'failed' once (idempotent);
--      assistant_quota(p_biz, p_actor)             {enabled, used, quota, plan_code, resets_at} for the counter;
--      assistant_upcoming_load(p_biz, p_actor, p_days, p_branch_id)
--                                                  per business day and master: confirmed bookings and their minutes;
--      assistant_lapsed_clients(p_biz, p_actor, p_min_days, p_limit)
--                                                  clients by card key (private.report_client_keys) without a visit for
--                                                  p_min_days and nothing booked ahead: an opaque ref, the first name only,
--                                                  visits, last visit date, spent on visits. Never a phone, e-mail or note.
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
--   alter table public.billing_settings drop column assistant_trial_quota, drop column assistant_prelaunch_quota;
--   alter table public.billing_plans drop column assistant_monthly_quota;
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
returns table (plan_code text, status text, quota integer, used integer, month_start timestamptz, resets_at timestamptz)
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
begin
    select e.launched, e.plan_code, e.status into v_eff from private.business_effective_plan(p_biz) e;
    if not coalesce(v_eff.launched, false) then
        select s.assistant_prelaunch_quota into v_quota from public.billing_settings s where s.id;
    else
        select p.assistant_monthly_quota into v_quota from public.billing_plans p where p.code = v_eff.plan_code;
        if v_eff.status = 'trialing' then
            v_quota := least(v_quota, (select s.assistant_trial_quota from public.billing_settings s where s.id));
        end if;
    end if;
    plan_code := case when coalesce(v_eff.launched, false) then v_eff.plan_code end;
    status := case when coalesce(v_eff.launched, false) then v_eff.status end;
    quota := coalesce(v_quota, 0);
    month_start := v_local_month at time zone v_tz;
    resets_at := (v_local_month + interval '1 month') at time zone v_tz;
    select count(*)::integer into used
      from public.assistant_usage u
     where u.biz_id = p_biz and u.created_at >= month_start and u.status in ('reserved', 'answered');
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
    if v_state.used < v_state.quota then
        insert into public.assistant_usage (biz_id, actor_id) values (p_biz, p_actor) returning id into v_id;
        return jsonb_build_object('allowed', true, 'usage_id', v_id, 'used', v_state.used + 1, 'quota', v_state.quota,
                                  'plan_code', v_state.plan_code);
    end if;

    -- The next plan up with more questions (a trialing business may buy its own plan to lift the trial bound).
    -- Before launch nothing can be bought: null.
    if v_state.plan_code is not null then
        select p.code into v_required
          from public.billing_plans p
          join public.billing_plans cur on cur.code = v_state.plan_code
         where p.is_public and p.assistant_monthly_quota > v_state.quota
           and (p.sort > cur.sort or (v_state.status = 'trialing' and p.code = cur.code))
         order by p.sort, p.code
         limit 1;
    end if;
    return jsonb_build_object('allowed', false, 'used', v_state.used, 'quota', v_state.quota,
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
    return jsonb_build_object('enabled', v_state.quota > 0, 'used', least(v_state.used, v_state.quota),
                              'quota', v_state.quota, 'plan_code', v_state.plan_code, 'resets_at', v_state.resets_at);
end;
$$;
revoke all on function public.assistant_quota(uuid, uuid) from public, anon, authenticated;
grant execute on function public.assistant_quota(uuid, uuid) to service_role;
comment on function public.assistant_quota(uuid, uuid) is
    'AI assistant: the monthly question counter of a business. Service role; the actor must manage the business. 20261230090000.';

-- Upcoming load: per business day (today .. today + p_days - 1) and master, confirmed bookings and their minutes.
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
        select (bk.start_at at time zone v_tz)::date as d, bk.staff_id,
               greatest(extract(epoch from (bk.end_at - bk.start_at)) / 60, 0)::integer as minutes
          from public.bookings bk
         where bk.biz_id = p_biz and bk.status = 'confirmed'
           and bk.start_at >= v_today::timestamp at time zone v_tz
           and bk.start_at < (v_today + p_days)::timestamp at time zone v_tz
           and (p_branch_id is null or bk.branch_id = p_branch_id)
    ), per_staff as (
        select b.d, b.staff_id, count(*) as bookings, sum(b.minutes) as minutes
          from b group by b.d, b.staff_id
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
    'AI assistant: confirmed bookings and booked minutes per business day and master for the next 1..14 days. Service role; the actor must manage the business. 20261230090000.';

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
                              'firstName', nullif(t.first_name, ''),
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
