-- Weekly owner digest «Итоги недели» (docs/digest/WEEKLY_DIGEST.md). Every Monday around 08:00 in the business time
-- zone the owner gets the past Monday..Sunday: turnover and visits (the «Отчёты» / Finance numbers), bookings, no-shows
-- and cancellations against the week before, up to three regular clients who are overdue, next week's load per master
-- and one or two sentences of advice written by the model from aggregates only. E-mail (the outbox below), push and the
-- «Итоги недели» view on the site and in the app; included in every plan (the web build leaves out the parts the
-- plan locks in «Отчёты»: money and overdue clients without analytics_full, per-master load without branch_analytics).
--
-- 1. businesses.weekly_digest_email and weekly_digest_push (default true): «Итоги недели на почту» and «Итоги недели в
--    приложении». The owner (or a platform admin) switches them in the settings; the letter's unsubscribe link turns the
--    e-mail off. They only stop a channel: the digest is still built and shown in the dashboard and the app.
-- 2. billing_settings.weekly_digest_monthly_cost_cap_micro_usd (default $20): a global safety cap on the model spend of
--    all digests in a UTC calendar month. Reached (or 0): the digest goes out without the advice line. Separate from the
--    «Помощник» question quota and its ledger (assistant_usage): a digest never uses up an owner's questions.
-- 3. public.weekly_digests: one row per business and week (unique (biz_id, week_start): idempotency and at most one digest
--    a week), the stored numbers (data), the advice and its model cost (the ledger of the digest), the unsubscribe token
--    (the token only until delivery, its SHA-256 for 90 days) and the delivery outbox state (lease, attempts, backoff,
--    channels). Rows older than 180 days are deleted by the claim function; the names of overdue regulars are emptied
--    after 30 days and for clients deleting their account (weekly_digest_retention / _forget_client). RLS on, service
--    role only.
-- 4. Service-role functions (each checks the caller role; the web API checks the session first):
--      weekly_digest_claim(p_now, p_limit, p_lease_seconds)  approved businesses with an owner whose local time is from
--                                                  Monday 08:00 to the end of Tuesday (catch-up of a missed run or a
--                                                  late approval; nothing stale from Wednesday): inserts last week's
--                                                  row (on conflict nothing), then leases 'building' rows that are due;
--                                                  sweeps old rows;
--      weekly_digest_reserve_advice(p_id, p_lease)  the global cap under a lock: 'reserved' or 'refused' (once per row);
--      weekly_digest_settle_advice(p_id, p_status, p_model, tokens, p_cost, p_error, p_advice)  the cost and the text,
--                                                  once per reservation (not tied to the lease);
--      weekly_digest_save(p_id, p_lease, p_data, p_advice, p_skip, p_unsubscribe_token)  'pending' (due for delivery) or
--                                                  'skipped' (no activity);
--      weekly_digest_release(p_id, p_lease, p_error)  a failed build: retried after 5 min x 2^(attempts-1), 'failed'
--                                                  after 5 attempts;
--      weekly_digest_claim_deliveries(p_limit, p_lease_seconds, p_id) / weekly_digest_finish_delivery(...)  the outbox:
--                                                  retry after 5 min x 2^(attempt-1) (at most 12 h), failed after 8
--                                                  (also a lease that expired on the 8th attempt);
--      weekly_digest_latest(p_biz, p_actor)        the latest digest and both settings for owner/admin/manager
--                                                  (finance_can_manage_business);
--      weekly_digest_set_channels(p_biz, p_actor, p_email, p_push)  owner or platform admin (null = unchanged);
--      weekly_digest_unsubscribe(p_token_hash, p_apply)  the letter's link: shows the business (p_apply false) or turns the
--                                                  e-mail off (p_apply true); tokens of the last 90 days;
--      weekly_digest_month_stats(p_now)            the super-admin's monthly counts and model spend;
--      weekly_digest_forget_client(p_user) / weekly_digest_retention(p_lapsed_days)  privacy (see 3).
--    assistant_lapsed_clients is recreated with two more fields: lastInitial (the surname initial, null when it is not a
--    letter; the digest names overdue regulars «Айгуль Б.») and regulars (how many of them have 2+ visits). The
--    assistant tool allow-lists its fields, so neither reaches the model. The rest of the body is the 20261230090000 one.
-- 5. pg_cron: kezek_weekly_digest calls /api/cron/weekly-digest at minute 5 of every hour (only where pg_cron exists and
--    the Vault secrets are set, as 20261117090000).
-- Coded errors: 42501 WEEKLY_DIGEST_FORBIDDEN, 22023 WEEKLY_DIGEST_ARGUMENT_INVALID, PT409 WEEKLY_DIGEST_LEASE_LOST (HTTP
-- 409; never 40001, which PostgREST retries).
--
-- Deploy order: this migration, then the web build. Code deployed first is harmless: the cron route answers
-- unavailable, GET /api/dashboard/weekly-digest answers 503 and the site and the app hide the digest card and settings.
--
-- Rollback (the digests hold numbers, first names with an initial and master names; nothing else depends on them):
--   select cron.unschedule('kezek_weekly_digest');
--   drop function public.weekly_digest_retention(integer);
--   drop function public.weekly_digest_forget_client(uuid);
--   drop function public.weekly_digest_month_stats(timestamptz);
--   drop function public.weekly_digest_unsubscribe(text, boolean);
--   drop function public.weekly_digest_set_channels(uuid, uuid, boolean, boolean);
--   drop function public.weekly_digest_latest(uuid, uuid);
--   drop function public.weekly_digest_finish_delivery(uuid, uuid, text, text, text[]);
--   drop function public.weekly_digest_claim_deliveries(integer, integer, uuid);
--   drop function public.weekly_digest_release(uuid, uuid, text);
--   drop function public.weekly_digest_save(uuid, uuid, jsonb, text, boolean, text);
--   drop function public.weekly_digest_settle_advice(uuid, text, text, integer, integer, integer, integer, bigint, text, text);
--   drop function public.weekly_digest_reserve_advice(uuid, uuid);
--   drop function public.weekly_digest_claim(timestamptz, integer, integer);
--   drop function private.weekly_digest_owner_guard(uuid, uuid);
--   drop function private.weekly_digest_service_guard();
--   drop table public.weekly_digests;
--   alter table public.billing_settings drop column weekly_digest_monthly_cost_cap_micro_usd;
--   alter table public.businesses drop column weekly_digest_push;
--   alter table public.businesses drop column weekly_digest_email;
--   re-run the assistant_lapsed_clients statement and its comment of 20261230090000_assistant_quota.sql (create or
--   replace);
--   re-run the update_billing_settings statement of 20261231110000_billing_ai_quotas_in_plans.sql.
begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. The owner's setting and the global cap
-- ---------------------------------------------------------------------------------------------------------------

alter table public.businesses add column weekly_digest_email boolean not null default true;
comment on column public.businesses.weekly_digest_email is
    '«Итоги недели на почту»: the weekly digest e-mail to the owner; the owner, a platform admin or the letter''s unsubscribe link sets it (20261231120000).';

alter table public.businesses add column weekly_digest_push boolean not null default true;
comment on column public.businesses.weekly_digest_push is
    '«Итоги недели в приложении»: the weekly digest push to the owner''s devices; the owner or a platform admin sets it (20261231120000).';

alter table public.billing_settings
    add column weekly_digest_monthly_cost_cap_micro_usd bigint not null default 20000000
        check (weekly_digest_monthly_cost_cap_micro_usd between 0 and 100000000000);
comment on column public.billing_settings.weekly_digest_monthly_cost_cap_micro_usd is
    'Weekly digest: model spend of all digests in a UTC month, micro-USD; reached or 0 = no advice line (20261231120000).';

-- ---------------------------------------------------------------------------------------------------------------
-- 2. The digests: data, advice ledger and delivery outbox
-- ---------------------------------------------------------------------------------------------------------------

create table public.weekly_digests (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null references public.businesses(id) on delete cascade,
    week_start date not null check (extract(isodow from week_start) = 1),
    status text not null default 'building'
        check (status in ('building', 'pending', 'processing', 'sent', 'skipped', 'failed')),
    data jsonb check (data is null or (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 32768)),
    advice text check (advice is null or char_length(advice) between 1 and 600),
    advice_status text not null default 'none' check (advice_status in ('none', 'reserved', 'ok', 'failed', 'refused')),
    advice_model text check (advice_model is null or char_length(advice_model) <= 100),
    input_tokens integer not null default 0 check (input_tokens >= 0),
    output_tokens integer not null default 0 check (output_tokens >= 0),
    cache_read_tokens integer not null default 0 check (cache_read_tokens >= 0),
    cache_write_tokens integer not null default 0 check (cache_write_tokens >= 0),
    cost_micro_usd bigint not null default 0 check (cost_micro_usd >= 0),
    advice_error text check (advice_error is null or advice_error ~ '^[a-z0-9_]{1,60}$'),
    advice_reserved_at timestamptz,
    advice_settled_at timestamptz,
    unsubscribe_token_hash text unique check (unsubscribe_token_hash is null or unsubscribe_token_hash ~ '^[0-9a-f]{64}$'),
    -- The link's token itself, only until the letter is delivered or given up (then null; the hash stays).
    unsubscribe_token text check (unsubscribe_token is null or unsubscribe_token ~ '^[A-Za-z0-9_-]{43}$'),
    channels text[] not null default '{}' check (cardinality(channels) <= 5),
    attempts integer not null default 0 check (attempts between 0 and 100),
    next_attempt_at timestamptz not null default now(),
    lease_token uuid,
    lease_expires_at timestamptz,
    last_error text check (last_error is null or char_length(last_error) <= 200),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    sent_at timestamptz,
    constraint weekly_digests_biz_week_key unique (biz_id, week_start)
);
create index weekly_digests_due_idx on public.weekly_digests (next_attempt_at)
    where status in ('building', 'pending', 'processing');
create index weekly_digests_advice_month_idx on public.weekly_digests (advice_settled_at) where advice_settled_at is not null;
create index weekly_digests_created_idx on public.weekly_digests (created_at);
comment on table public.weekly_digests is
    'Weekly owner digest «Итоги недели»: one row per business and week with the numbers, the advice and its model cost, and the delivery state. Service role only (20261231120000).';

alter table public.weekly_digests enable row level security;
revoke all on table public.weekly_digests from public, anon, authenticated;
grant select, insert, update, delete on table public.weekly_digests to service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Guards
-- ---------------------------------------------------------------------------------------------------------------

create function private.weekly_digest_service_guard()
returns void
language plpgsql
stable
set search_path = pg_catalog
as $$
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'WEEKLY_DIGEST_FORBIDDEN';
    end if;
end;
$$;
revoke all on function private.weekly_digest_service_guard() from public, anon, authenticated;

-- The setting's permission: the owner (owner_id or the owner role) or a platform admin.
create function private.weekly_digest_owner_guard(p_biz uuid, p_actor uuid)
returns void
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    perform private.weekly_digest_service_guard();
    if p_biz is null or p_actor is null or not (
           exists (select 1 from public.businesses b where b.id = p_biz and b.owner_id = p_actor)
        or exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                    where ur.user_id = p_actor and ur.biz_id = p_biz and r.key = 'owner')
        or coalesce(public.finance_is_platform_admin(p_actor), false)) then
        raise exception using errcode = '42501', message = 'WEEKLY_DIGEST_FORBIDDEN';
    end if;
end;
$$;
revoke all on function private.weekly_digest_owner_guard(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Building
-- ---------------------------------------------------------------------------------------------------------------

-- Inserts last week's row for every business whose local time is between Monday 08:00 and the end of Tuesday of the
-- current ISO week (approved, with an owner): a missed hourly run or a business approved on Monday afternoon still gets
-- its digest, and from Wednesday nothing stale is sent. unique (biz_id, week_start): a re-run never builds twice. Then
-- leases the 'building' rows that are due (next_attempt_at: a failed build waits 5 min x 2^(attempts-1)).
-- advice: the advice line a previous attempt already paid for (settled), reused instead of a second model call.
create function public.weekly_digest_claim(p_now timestamptz default now(), p_limit integer default 20,
    p_lease_seconds integer default 120)
returns table (id uuid, biz_id uuid, week_start date, lease_token uuid, owner_id uuid, tz text, attempts integer, advice text)
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
begin
    perform private.weekly_digest_service_guard();
    if p_now is null or p_limit is null or p_limit not between 1 and 200
       or p_lease_seconds is null or p_lease_seconds not between 10 and 900 then
        raise exception using errcode = '22023', message = 'WEEKLY_DIGEST_ARGUMENT_INVALID';
    end if;

    -- Housekeeping, bounded: old digests go (180 days); a build stuck past its day gives up.
    delete from public.weekly_digests d
     where d.id in (select o.id from public.weekly_digests o where o.created_at < now() - interval '180 days' limit 500);
    update public.weekly_digests d set status = 'failed', lease_token = null, lease_expires_at = null,
           last_error = coalesce(d.last_error, 'build_expired'), updated_at = now()
     where d.status = 'building' and d.created_at < now() - interval '1 day';

    insert into public.weekly_digests (biz_id, week_start)
    select l.id, date_trunc('week', l.local_now)::date - 7
      from (select b.id, p_now at time zone coalesce(nullif(b.tz, ''), 'Asia/Bishkek') as local_now
              from public.businesses b
             where b.is_approved is true and b.owner_id is not null) l
     where (extract(isodow from l.local_now) = 1 and extract(hour from l.local_now) >= 8)
        or extract(isodow from l.local_now) = 2
    on conflict on constraint weekly_digests_biz_week_key do nothing;

    return query
    update public.weekly_digests d set
        lease_token = gen_random_uuid(),
        lease_expires_at = now() + make_interval(secs => p_lease_seconds),
        attempts = least(d.attempts + 1, 100),
        updated_at = now()
      from public.businesses b
     where b.id = d.biz_id
       and d.id in (
           select c.id from public.weekly_digests c
            where c.status = 'building' and c.next_attempt_at <= now()
              and (c.lease_expires_at is null or c.lease_expires_at < now())
            order by c.next_attempt_at, c.id
            limit p_limit
              for update skip locked)
    returning d.id, d.biz_id, d.week_start, d.lease_token, b.owner_id, coalesce(nullif(b.tz, ''), 'Asia/Bishkek'), d.attempts,
              case when d.advice_status = 'ok' then d.advice end;
end;
$$;
revoke all on function public.weekly_digest_claim(timestamptz, integer, integer) from public, anon, authenticated;
grant execute on function public.weekly_digest_claim(timestamptz, integer, integer) to service_role;

-- The advice line's cost guard: one reservation per digest, under the global cap of the UTC month. In-flight
-- reservations count at the worst price of one advice ($0.10), so concurrent runs cannot overshoot by much.
create function public.weekly_digest_reserve_advice(p_id uuid, p_lease uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_row public.weekly_digests;
    v_cap bigint;
    v_spent bigint;
    v_inflight bigint;
    v_worst constant bigint := 100000;
begin
    perform private.weekly_digest_service_guard();
    perform pg_advisory_xact_lock(hashtext('kezek.weekly_digest.advice'));
    select * into v_row from public.weekly_digests d where d.id = p_id for update;
    if not found or v_row.status <> 'building' or v_row.lease_token is distinct from p_lease then
        raise exception using errcode = 'PT409', message = 'WEEKLY_DIGEST_LEASE_LOST';
    end if;
    if v_row.advice_status <> 'none' then
        return false;
    end if;
    select coalesce(s.weekly_digest_monthly_cost_cap_micro_usd, 0) into v_cap from public.billing_settings s where s.id;
    select coalesce(sum(d.cost_micro_usd), 0) into v_spent from public.weekly_digests d
     where d.advice_settled_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC';
    select count(*) * v_worst into v_inflight from public.weekly_digests d
     where d.advice_status = 'reserved' and d.advice_reserved_at > now() - interval '15 minutes';
    if coalesce(v_cap, 0) <= 0 or v_spent + v_inflight + v_worst > v_cap then
        update public.weekly_digests set advice_status = 'refused', advice_error = 'cost_cap', updated_at = now() where id = p_id;
        return false;
    end if;
    update public.weekly_digests set advice_status = 'reserved', advice_reserved_at = now(), updated_at = now() where id = p_id;
    return true;
end;
$$;
revoke all on function public.weekly_digest_reserve_advice(uuid, uuid) from public, anon, authenticated;
grant execute on function public.weekly_digest_reserve_advice(uuid, uuid) to service_role;

-- The advice's model cost and text, once ('ok' or 'failed'; a failed call that spent tokens still costs). By the
-- reservation, not the lease: money spent is recorded even when the build lost its lease meanwhile; the stored text is
-- reused by a later attempt of the same digest (weekly_digest_claim returns it) instead of a second model call.
create function public.weekly_digest_settle_advice(p_id uuid, p_status text, p_model text,
    p_input_tokens integer, p_output_tokens integer, p_cache_read_tokens integer, p_cache_write_tokens integer,
    p_cost_micro_usd bigint, p_error text default null, p_advice text default null)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_count integer;
begin
    perform private.weekly_digest_service_guard();
    if p_status is null or p_status not in ('ok', 'failed')
       or coalesce(p_input_tokens, -1) < 0 or coalesce(p_output_tokens, -1) < 0 or coalesce(p_cache_read_tokens, -1) < 0
       or coalesce(p_cache_write_tokens, -1) < 0 or coalesce(p_cost_micro_usd, -1) < 0
       or (p_error is not null and p_error !~ '^[a-z0-9_]{1,60}$')
       or (p_model is not null and char_length(p_model) > 100)
       or (p_advice is not null and char_length(btrim(p_advice)) > 600) then
        raise exception using errcode = '22023', message = 'WEEKLY_DIGEST_ARGUMENT_INVALID';
    end if;
    update public.weekly_digests set
        advice_status = p_status, advice_model = p_model,
        input_tokens = p_input_tokens, output_tokens = p_output_tokens,
        cache_read_tokens = p_cache_read_tokens, cache_write_tokens = p_cache_write_tokens,
        cost_micro_usd = p_cost_micro_usd, advice_error = p_error, advice_settled_at = now(), updated_at = now(),
        advice = case when p_status = 'ok' then nullif(btrim(p_advice), '') end
     where id = p_id and advice_status = 'reserved';
    get diagnostics v_count = row_count;
    return v_count = 1;
end;
$$;
revoke all on function public.weekly_digest_settle_advice(uuid, text, text, integer, integer, integer, integer, bigint, text, text)
    from public, anon, authenticated;
grant execute on function public.weekly_digest_settle_advice(uuid, text, text, integer, integer, integer, integer, bigint, text, text)
    to service_role;

-- The built digest: 'pending' (due for delivery now) or 'skipped' (nothing happened and nothing is booked).
create function public.weekly_digest_save(p_id uuid, p_lease uuid, p_data jsonb, p_advice text, p_skip boolean,
    p_unsubscribe_token text)
returns text
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_row public.weekly_digests;
    v_status text;
begin
    perform private.weekly_digest_service_guard();
    if p_skip is null or (not p_skip and (p_data is null or jsonb_typeof(p_data) <> 'object'))
       or (p_unsubscribe_token is not null and p_unsubscribe_token !~ '^[A-Za-z0-9_-]{43}$') then
        raise exception using errcode = '22023', message = 'WEEKLY_DIGEST_ARGUMENT_INVALID';
    end if;
    select * into v_row from public.weekly_digests d where d.id = p_id for update;
    if not found or v_row.status <> 'building' or v_row.lease_token is distinct from p_lease then
        raise exception using errcode = 'PT409', message = 'WEEKLY_DIGEST_LEASE_LOST';
    end if;
    v_status := case when p_skip then 'skipped' else 'pending' end;
    update public.weekly_digests set
        status = v_status,
        data = case when p_skip then null else p_data end,
        advice = case when p_skip then null else coalesce(nullif(btrim(p_advice), ''), advice) end,
        -- A reservation the caller never settled (it crashed between the calls) is closed as failed, free.
        advice_status = case when advice_status = 'reserved' then 'failed' else advice_status end,
        advice_error = case when advice_status = 'reserved' then 'not_settled' else advice_error end,
        unsubscribe_token = case when p_skip then null else p_unsubscribe_token end,
        unsubscribe_token_hash = case when p_skip or p_unsubscribe_token is null then null
            else encode(sha256(convert_to(p_unsubscribe_token, 'UTF8')), 'hex') end,
        attempts = 0, next_attempt_at = now(), lease_token = null, lease_expires_at = null, last_error = null,
        updated_at = now()
     where id = p_id;
    return v_status;
end;
$$;
revoke all on function public.weekly_digest_save(uuid, uuid, jsonb, text, boolean, text) from public, anon, authenticated;
grant execute on function public.weekly_digest_save(uuid, uuid, jsonb, text, boolean, text) to service_role;

-- A build that failed (a report or the database): back to the queue after 5 min x 2^(attempts-1) (one outage cannot use
-- up every attempt in one run), 'failed' after 5 attempts.
create function public.weekly_digest_release(p_id uuid, p_lease uuid, p_error text)
returns text
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_row public.weekly_digests;
    v_status text;
begin
    perform private.weekly_digest_service_guard();
    select * into v_row from public.weekly_digests d where d.id = p_id for update;
    if not found or v_row.status <> 'building' or v_row.lease_token is distinct from p_lease then
        raise exception using errcode = 'PT409', message = 'WEEKLY_DIGEST_LEASE_LOST';
    end if;
    v_status := case when v_row.attempts >= 5 then 'failed' else 'building' end;
    update public.weekly_digests set status = v_status, lease_token = null, lease_expires_at = null,
           next_attempt_at = now() + least(interval '12 hours', interval '5 minutes' * power(2, greatest(v_row.attempts - 1, 0))),
           advice_status = case when advice_status = 'reserved' then 'failed' else advice_status end,
           last_error = left(p_error, 200), updated_at = now()
     where id = p_id;
    return v_status;
end;
$$;
revoke all on function public.weekly_digest_release(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.weekly_digest_release(uuid, uuid, text) to service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Delivery (the outbox of 20261217090000)
-- ---------------------------------------------------------------------------------------------------------------

create function public.weekly_digest_claim_deliveries(p_limit integer default 20, p_lease_seconds integer default 90,
    p_id uuid default null)
returns table (id uuid, biz_id uuid, week_start date, lease_token uuid, attempts integer, unsubscribe_token text)
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
begin
    perform private.weekly_digest_service_guard();
    if p_limit is null or p_limit not between 1 and 200 or p_lease_seconds is null or p_lease_seconds not between 10 and 600 then
        raise exception using errcode = '22023', message = 'WEEKLY_DIGEST_ARGUMENT_INVALID';
    end if;
    -- A worker that died on its last attempt: given up, not retried forever.
    update public.weekly_digests d set status = 'failed', lease_token = null, lease_expires_at = null, unsubscribe_token = null,
           last_error = coalesce(d.last_error, 'lease_expired'), updated_at = now()
     where d.status = 'processing' and d.lease_expires_at < now() and d.attempts >= 8;
    return query
    update public.weekly_digests d set
        status = 'processing', lease_token = gen_random_uuid(),
        lease_expires_at = now() + make_interval(secs => p_lease_seconds),
        attempts = least(d.attempts + 1, 100), updated_at = now()
     where d.id in (
         select c.id from public.weekly_digests c
          where (p_id is null or c.id = p_id)
            and ((c.status = 'pending' and c.next_attempt_at <= now())
              or (c.status = 'processing' and c.lease_expires_at < now()))
          order by c.next_attempt_at, c.id
          limit p_limit
            for update skip locked)
    returning d.id, d.biz_id, d.week_start, d.lease_token, d.attempts, d.unsubscribe_token;
end;
$$;
revoke all on function public.weekly_digest_claim_deliveries(integer, integer, uuid) from public, anon, authenticated;
grant execute on function public.weekly_digest_claim_deliveries(integer, integer, uuid) to service_role;

-- p_outcome: sent | skipped (no channel) | retry | failed. p_channels: where it went (email, push).
create function public.weekly_digest_finish_delivery(p_id uuid, p_lease uuid, p_outcome text, p_error text default null,
    p_channels text[] default '{}')
returns text
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_row public.weekly_digests;
    v_status text;
begin
    perform private.weekly_digest_service_guard();
    if p_outcome is null or p_outcome not in ('sent', 'skipped', 'retry', 'failed')
       or exists (select 1 from unnest(coalesce(p_channels, '{}')) c where c not in ('email', 'push')) then
        raise exception using errcode = '22023', message = 'WEEKLY_DIGEST_ARGUMENT_INVALID';
    end if;
    select * into v_row from public.weekly_digests d where d.id = p_id for update;
    if not found or v_row.status <> 'processing' or v_row.lease_token is distinct from p_lease then
        raise exception using errcode = 'PT409', message = 'WEEKLY_DIGEST_LEASE_LOST';
    end if;
    v_status := case when p_outcome = 'retry' and v_row.attempts >= 8 then 'failed'
        when p_outcome = 'retry' then 'pending' else p_outcome end;
    update public.weekly_digests set
        status = v_status,
        channels = (select coalesce(array_agg(distinct c order by c), '{}')
                      from unnest(channels || coalesce(p_channels, '{}')) c),
        next_attempt_at = case when v_status = 'pending'
            then now() + least(interval '12 hours', interval '5 minutes' * power(2, greatest(v_row.attempts - 1, 0)))
            else next_attempt_at end,
        lease_token = null, lease_expires_at = null,
        last_error = case when v_status in ('sent', 'skipped') then null else left(p_error, 200) end,
        sent_at = case when v_status = 'sent' then now() else sent_at end,
        unsubscribe_token = case when v_status = 'pending' then unsubscribe_token end,
        updated_at = now()
     where id = p_id;
    return v_status;
end;
$$;
revoke all on function public.weekly_digest_finish_delivery(uuid, uuid, text, text, text[]) from public, anon, authenticated;
grant execute on function public.weekly_digest_finish_delivery(uuid, uuid, text, text, text[]) to service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 6. The dashboard and the app
-- ---------------------------------------------------------------------------------------------------------------

-- The latest built digest and the e-mail setting, for the people who read «Отчёты» (owner, admin, manager).
create function public.weekly_digest_latest(p_biz uuid, p_actor uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_enabled boolean;
    v_push boolean;
    v_row public.weekly_digests;
begin
    perform private.weekly_digest_service_guard();
    if p_biz is null or p_actor is null or not coalesce(public.finance_can_manage_business(p_actor, p_biz), false) then
        raise exception using errcode = '42501', message = 'WEEKLY_DIGEST_FORBIDDEN';
    end if;
    select b.weekly_digest_email, b.weekly_digest_push into v_enabled, v_push from public.businesses b where b.id = p_biz;
    select * into v_row from public.weekly_digests d
     where d.biz_id = p_biz and d.data is not null and d.status in ('pending', 'processing', 'sent', 'skipped', 'failed')
     order by d.week_start desc
     limit 1;
    return jsonb_build_object(
        'email_enabled', coalesce(v_enabled, true),
        'push_enabled', coalesce(v_push, true),
        'digest', case when v_row.id is null then null else jsonb_build_object(
            'id', v_row.id,
            'week_start', to_char(v_row.week_start, 'YYYY-MM-DD'),
            'week_end', to_char(v_row.week_start + 6, 'YYYY-MM-DD'),
            'created_at', v_row.created_at,
            'data', v_row.data,
            'advice', v_row.advice) end);
end;
$$;
revoke all on function public.weekly_digest_latest(uuid, uuid) from public, anon, authenticated;
grant execute on function public.weekly_digest_latest(uuid, uuid) to service_role;

-- «Итоги недели на почту» / «Итоги недели в приложении»: null leaves a channel as it is; at least one is required.
create function public.weekly_digest_set_channels(p_biz uuid, p_actor uuid, p_email boolean default null,
    p_push boolean default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_email boolean;
    v_push boolean;
begin
    perform private.weekly_digest_owner_guard(p_biz, p_actor);
    if p_email is null and p_push is null then
        raise exception using errcode = '22023', message = 'WEEKLY_DIGEST_ARGUMENT_INVALID';
    end if;
    update public.businesses set
        weekly_digest_email = coalesce(p_email, weekly_digest_email),
        weekly_digest_push = coalesce(p_push, weekly_digest_push)
     where id = p_biz
    returning weekly_digest_email, weekly_digest_push into v_email, v_push;
    return jsonb_build_object('email_enabled', v_email, 'push_enabled', v_push);
end;
$$;
revoke all on function public.weekly_digest_set_channels(uuid, uuid, boolean, boolean) from public, anon, authenticated;
grant execute on function public.weekly_digest_set_channels(uuid, uuid, boolean, boolean) to service_role;

-- The letter's unsubscribe link: the SHA-256 of its token. p_apply false only reads (the page shows the business and a
-- button; opening a link never changes anything), true turns the e-mail off. Links of the last 90 days.
create function public.weekly_digest_unsubscribe(p_token_hash text, p_apply boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_biz uuid;
    v_name text;
    v_enabled boolean;
begin
    perform private.weekly_digest_service_guard();
    if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' or p_apply is null then
        return jsonb_build_object('found', false);
    end if;
    select d.biz_id into v_biz from public.weekly_digests d
     where d.unsubscribe_token_hash = p_token_hash and d.created_at > now() - interval '90 days';
    if v_biz is null then
        return jsonb_build_object('found', false);
    end if;
    if p_apply then
        update public.businesses set weekly_digest_email = false where id = v_biz;
    end if;
    select b.name, b.weekly_digest_email into v_name, v_enabled from public.businesses b where b.id = v_biz;
    return jsonb_build_object('found', true, 'business_name', v_name, 'email_enabled', coalesce(v_enabled, true));
end;
$$;
revoke all on function public.weekly_digest_unsubscribe(text, boolean) from public, anon, authenticated;
grant execute on function public.weekly_digest_unsubscribe(text, boolean) to service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 6a. Admin statistics and privacy
-- ---------------------------------------------------------------------------------------------------------------

-- The super-admin's line under the cap: digests of this UTC month by outcome and the model spend.
create function public.weekly_digest_month_stats(p_now timestamptz default now())
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_from timestamptz := date_trunc('month', p_now at time zone 'UTC') at time zone 'UTC';
    v_result jsonb;
begin
    perform private.weekly_digest_service_guard();
    select jsonb_build_object(
               'month', to_char(v_from at time zone 'UTC', 'YYYY-MM'),
               'sent', count(*) filter (where d.status = 'sent'),
               'failed', count(*) filter (where d.status = 'failed'),
               'skipped', count(*) filter (where d.status = 'skipped'),
               'in_progress', count(*) filter (where d.status in ('building', 'pending', 'processing')),
               'advice_written', count(*) filter (where d.advice_status = 'ok'),
               'cost_micro_usd', (select coalesce(sum(s.cost_micro_usd), 0) from public.weekly_digests s
                                   where s.advice_settled_at >= v_from),
               'cap_micro_usd', (select coalesce(b.weekly_digest_monthly_cost_cap_micro_usd, 0) from public.billing_settings b where b.id))
      into v_result
      from public.weekly_digests d
     where d.created_at >= v_from;
    return v_result;
end;
$$;
revoke all on function public.weekly_digest_month_stats(timestamptz) from public, anon, authenticated;
grant execute on function public.weekly_digest_month_stats(timestamptz) to service_role;

-- A client who asked to delete the account: the overdue-regulars list of the digests of every business they booked
-- with is emptied (the stored names are first name + initial with no client id, so they cannot be matched one by one;
-- the count stays). Called when the deletion is requested; weekly_digest_retention repeats it daily while it is pending.
create function public.weekly_digest_forget_client(p_user uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_count integer;
begin
    perform private.weekly_digest_service_guard();
    if p_user is null then
        raise exception using errcode = '22023', message = 'WEEKLY_DIGEST_ARGUMENT_INVALID';
    end if;
    update public.weekly_digests d set data = jsonb_set(d.data, '{lapsed,clients}', '[]'::jsonb), updated_at = now()
     where d.biz_id in (select distinct bk.biz_id from public.bookings bk where bk.client_id = p_user)
       and jsonb_typeof(d.data #> '{lapsed,clients}') = 'array' and jsonb_array_length(d.data #> '{lapsed,clients}') > 0;
    get diagnostics v_count = row_count;
    return v_count;
end;
$$;
revoke all on function public.weekly_digest_forget_client(uuid) from public, anon, authenticated;
grant execute on function public.weekly_digest_forget_client(uuid) to service_role;

-- The data-retention cron: names of overdue regulars are kept p_lapsed_days (the numbers stay 180 days), and the lists
-- of businesses of clients with a pending account deletion are emptied again (a digest built after the request).
create function public.weekly_digest_retention(p_lapsed_days integer default 30)
returns integer
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_old integer;
    v_deleting integer;
begin
    perform private.weekly_digest_service_guard();
    if p_lapsed_days is null or p_lapsed_days not between 1 and 180 then
        raise exception using errcode = '22023', message = 'WEEKLY_DIGEST_ARGUMENT_INVALID';
    end if;
    update public.weekly_digests d set data = jsonb_set(d.data, '{lapsed,clients}', '[]'::jsonb), updated_at = now()
     where d.created_at < now() - make_interval(days => p_lapsed_days)
       and jsonb_typeof(d.data #> '{lapsed,clients}') = 'array' and jsonb_array_length(d.data #> '{lapsed,clients}') > 0;
    get diagnostics v_old = row_count;
    update public.weekly_digests d set data = jsonb_set(d.data, '{lapsed,clients}', '[]'::jsonb), updated_at = now()
     where d.biz_id in (select distinct bk.biz_id from public.bookings bk
                          join public.account_deletion_requests r on r.user_id = bk.client_id and r.status = 'pending')
       and jsonb_typeof(d.data #> '{lapsed,clients}') = 'array' and jsonb_array_length(d.data #> '{lapsed,clients}') > 0;
    get diagnostics v_deleting = row_count;
    return v_old + v_deleting;
end;
$$;
revoke all on function public.weekly_digest_retention(integer) from public, anon, authenticated;
grant execute on function public.weekly_digest_retention(integer) to service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 7. assistant_lapsed_clients: + lastInitial (the 20261230090000 body otherwise unchanged)
-- ---------------------------------------------------------------------------------------------------------------

create or replace function public.assistant_lapsed_clients(p_biz uuid, p_actor uuid, p_min_days integer, p_limit integer)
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
    ), named as (
        select l.client_key, l.visits, l.last_visit, l.days_since, coalesce(s.amount, 0) as spent,
               regexp_replace(coalesce(nullif(btrim(pr.full_name), ''), l.booking_name, ''), '\s+', ' ', 'g') as full_name
          from lapsed l
          left join spent s on s.client_key = l.client_key
          left join public.profiles pr on pr.id = l.account_id
    ), top as (
        select n.client_key, n.visits, n.last_visit, n.days_since, n.spent,
               split_part(n.full_name, ' ', 1) as first_name,
               split_part(n.full_name, ' ', 2) as second_word
          from named n
         order by n.visits desc, n.spent desc, n.last_visit desc, n.client_key
         limit p_limit
    )
    select jsonb_build_object(
               'today', to_char(v_today, 'YYYY-MM-DD'),
               'minDays', p_min_days,
               'total', (select count(*) from lapsed),
               -- Regulars (2+ visits) among them: the weekly digest's «Всего» (20261231120000).
               'regulars', (select count(*) from lapsed where lapsed.visits >= 2),
               'clients', coalesce((
                   select jsonb_agg(jsonb_build_object(
                              'ref', 'c_' || left(md5(p_biz::text || ':' || t.client_key), 10),
                              'firstName', case when t.first_name ~ '[0-9@]' then null else nullif(t.first_name, '') end,
                              -- Only a letter: a phone, an e-mail or a symbol typed as the surname is never shown.
                              'lastInitial', case when t.first_name ~ '[0-9@]' or t.second_word ~ '[0-9@+]'
                                                       or upper(left(t.second_word, 1)) = lower(left(t.second_word, 1)) then null
                                                  else upper(left(t.second_word, 1)) end,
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

comment on function public.assistant_lapsed_clients(uuid, uuid, integer, integer) is
    'Overdue clients of a business for «Помощник» and the weekly digest: total, regulars (2+ visits) and up to p_limit rows with first name and surname initial (lastInitial, a letter or null), never phones (20261230090000, 20261231120000).';

-- ---------------------------------------------------------------------------------------------------------------
-- 8. update_billing_settings: + weekly_digest_monthly_cost_cap_micro_usd (the 20261231110000 body otherwise unchanged)
-- ---------------------------------------------------------------------------------------------------------------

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
            'client_assistant_prelaunch_cost_cap_micro_usd', 'client_assistant_trial_cost_cap_micro_usd',
            'weekly_digest_monthly_cost_cap_micro_usd') then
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
        weekly_digest_monthly_cost_cap_micro_usd = coalesce((p_patch ->> 'weekly_digest_monthly_cost_cap_micro_usd')::bigint,
            s.weekly_digest_monthly_cost_cap_micro_usd),
        updated_at = now(),
        updated_by = p_actor
     where s.id
    returning * into v_after;
    perform private.billing_event(null, p_actor, 'settings.updated', jsonb_build_object(
        'before', to_jsonb(v_before), 'after', to_jsonb(v_after)));
    return to_jsonb(v_after);
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- 9. The hourly call (pg_cron + pg_net, 20261117090000); skipped where pg_cron is not installed
-- ---------------------------------------------------------------------------------------------------------------

do $$
begin
    if exists (select 1 from pg_namespace where nspname = 'cron') then
        perform cron.schedule('kezek_weekly_digest', '5 * * * *',
            $job$select private.call_cron_endpoint('/api/cron/weekly-digest')$job$);
    end if;
end;
$$;

commit;
