-- «Записаться в чате» for guests (docs/assistant/ASSISTANT.md §v3, the owner's decision of 2026-12-18, approved
-- 2026-12-20): a visitor without an account talks to the salon's chat and gets a booking draft; signing in is asked only
-- to press «Записаться». A guest is a random token of one browser tab or app run; the database sees its SHA-256 only.
--
-- 1. client_assistant_usage.guest_hash: a guest's message (client_id is null). The salon pays for guests too, so they
--    have ceilings of their own below the salon's, and whoever rotates tokens runs into them:
--      per guest and salon 10 messages a month; per salon greatest(20, a tenth of the quota) in 24 hours, half of the
--      monthly quota and half of the monthly cost cap; 2 of the salon's 3 messages in flight. Failed messages count too.
-- 2. assistant_booking_drafts.actor_id may be null for a client draft that has guest_hash (and only then).
-- 3. client_assistant_status(p_biz) also answers guest: may guests write now. The web shows guests the chat only then.
-- 4. Service-role functions:
--      client_assistant_reserve_guest_message(p_biz, p_guest_hash)   as client_assistant_reserve_message (guest lock,
--                                                                    then business lock); adds reason 'guest_limit';
--      client_assistant_create_guest_draft(p_biz, p_guest_hash, p_payload, p_summary);
--      client_assistant_cancel_guest_draft(p_id, p_biz, p_guest_hash);
--      client_assistant_adopt_guest_draft(p_id, p_biz, p_client, p_guest_hash)  after signing in: the proposed draft of
--                                                                    this token becomes the client's own, once; the claim,
--                                                                    finish and cancel of 20261231100000 then apply.
--    A guest draft cannot be claimed: those functions match actor_id.
--
-- Rollback:
--   drop function public.client_assistant_adopt_guest_draft(uuid, uuid, uuid, text);
--   drop function public.client_assistant_cancel_guest_draft(uuid, uuid, text);
--   drop function public.client_assistant_create_guest_draft(uuid, text, jsonb, jsonb);
--   drop function public.client_assistant_reserve_guest_message(uuid, text);
--   re-run the create statement of public.client_assistant_status from 20261231100000 as create or replace;
--   drop function private.client_assistant_guest_room(uuid);
--   delete from public.assistant_booking_drafts where actor_id is null;
--   alter table public.assistant_booking_drafts drop constraint assistant_booking_drafts_owner_check,
--       drop column guest_hash, alter column actor_id set not null;
--   alter table public.client_assistant_usage drop column guest_hash;
begin;
set local lock_timeout = '5s';

alter table public.client_assistant_usage
    add column guest_hash text check (guest_hash is null or guest_hash ~ '^[0-9a-f]{64}$');
create index client_assistant_usage_guest on public.client_assistant_usage (biz_id, guest_hash, created_at)
    where guest_hash is not null;
comment on column public.client_assistant_usage.guest_hash is
    'SHA-256 of the random token of a visitor without an account; null for a signed-in client (20261231370000).';

alter table public.assistant_booking_drafts
    alter column actor_id drop not null,
    add column guest_hash text check (guest_hash is null or guest_hash ~ '^[0-9a-f]{64}$'),
    add constraint assistant_booking_drafts_owner_check
        check (actor_id is not null or (kind = 'client' and guest_hash is not null));
create index assistant_booking_drafts_guest on public.assistant_booking_drafts (guest_hash) where guest_hash is not null;
comment on column public.assistant_booking_drafts.guest_hash is
    'SHA-256 of the guest token that prepared a client draft before signing in; actor_id is null until adopted (20261231370000).';

-- May guests write to this salon now: their share of the day, of the monthly quota and of the cost cap.
create function private.client_assistant_guest_room(p_biz uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_state record;
    v_day integer;
    v_month integer;
    v_spent bigint;
begin
    select * into v_state from private.client_assistant_quota_state(p_biz);
    select count(*) filter (where u.created_at > now() - interval '24 hours')::integer,
           count(*) filter (where u.created_at >= v_state.month_start)::integer,
           coalesce(sum(u.cost_micro_usd) filter (where u.created_at >= v_state.month_start), 0)::bigint
      into v_day, v_month, v_spent
      from public.client_assistant_usage u
     where u.biz_id = p_biz and u.guest_hash is not null
       and u.created_at >= least(v_state.month_start, now() - interval '24 hours');
    return v_day < greatest(20, v_state.quota / 10)
       and v_month < v_state.quota / 2
       and v_spent < v_state.cost_cap / 2;
end;
$$;
revoke all on function private.client_assistant_guest_room(uuid) from public, anon, authenticated;

create or replace function public.client_assistant_status(p_biz uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_state record;
    v_available boolean;
begin
    perform private.client_assistant_service_guard();
    if p_biz is null then
        raise exception using errcode = '22023', message = 'CLIENT_ASSISTANT_ARGUMENT_INVALID';
    end if;
    select * into v_state from private.client_assistant_quota_state(p_biz);
    v_available := v_state.enabled and v_state.used < v_state.quota and v_state.spent < v_state.cost_cap;
    return jsonb_build_object('enabled', v_state.enabled, 'available', v_available,
                              'guest', v_available and private.client_assistant_guest_room(p_biz));
end;
$$;

create function public.client_assistant_reserve_guest_message(p_biz uuid, p_guest_hash text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    -- As client_assistant_reserve_message.
    c_in_flight_micro_usd constant bigint := 300000;
    c_salon_in_flight constant integer := 3;
    c_guests_in_flight constant integer := 2;
    c_guest_month constant integer := 10;
    v_state record;
    v_id uuid;
    v_reason text;
    v_salon_in_flight integer;
    v_guests_in_flight integer;
    v_guest_busy boolean;
    v_guest_month integer;
begin
    perform private.client_assistant_service_guard();
    if p_biz is null or p_guest_hash is null or p_guest_hash !~ '^[0-9a-f]{64}$' then
        raise exception using errcode = '22023', message = 'CLIENT_ASSISTANT_ARGUMENT_INVALID';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('client_assistant_guest:' || p_guest_hash, 0));
    perform pg_advisory_xact_lock(hashtextextended('client_assistant_quota:' || p_biz::text, 0));

    update public.client_assistant_usage u
       set status = 'failed', settled_at = now(), error_code = 'stale_reservation'
     where u.status = 'reserved' and u.created_at < now() - interval '10 minutes' and u.biz_id = p_biz;

    select * into v_state from private.client_assistant_quota_state(p_biz);
    select count(*)::integer, count(*) filter (where u.guest_hash is not null)::integer,
           coalesce(bool_or(u.guest_hash = p_guest_hash), false)
      into v_salon_in_flight, v_guests_in_flight, v_guest_busy
      from public.client_assistant_usage u where u.biz_id = p_biz and u.status = 'reserved';
    select count(*)::integer into v_guest_month
      from public.client_assistant_usage u
     where u.biz_id = p_biz and u.guest_hash = p_guest_hash and u.created_at >= v_state.month_start;
    v_reason := case when not v_state.enabled then 'disabled'
                     when v_guest_busy then 'client_busy'
                     when v_state.used >= v_state.quota then 'quota'
                     when v_state.spent + v_salon_in_flight * c_in_flight_micro_usd >= v_state.cost_cap then 'cost_cap'
                     when v_guest_month >= c_guest_month or not private.client_assistant_guest_room(p_biz) then 'guest_limit'
                     when v_salon_in_flight >= c_salon_in_flight or v_guests_in_flight >= c_guests_in_flight then 'salon_busy' end;
    if v_reason is not null then
        return jsonb_build_object('allowed', false, 'reason', v_reason);
    end if;
    insert into public.client_assistant_usage (biz_id, guest_hash) values (p_biz, p_guest_hash) returning id into v_id;
    return jsonb_build_object('allowed', true, 'usage_id', v_id);
end;
$$;

create function public.client_assistant_create_guest_draft(p_biz uuid, p_guest_hash text, p_payload jsonb, p_summary jsonb)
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
    if p_biz is null or p_guest_hash is null or p_guest_hash !~ '^[0-9a-f]{64}$'
       or p_payload is null or jsonb_typeof(p_payload) <> 'object' or octet_length(p_payload::text) > 8192
       or p_summary is null or jsonb_typeof(p_summary) <> 'object' or octet_length(p_summary::text) > 8192 then
        raise exception using errcode = '22023', message = 'CLIENT_ASSISTANT_ARGUMENT_INVALID';
    end if;
    if not exists (select 1 from public.businesses b where b.id = p_biz and b.client_assistant_enabled) then
        raise exception using errcode = '55000', message = 'CLIENT_ASSISTANT_DISABLED';
    end if;
    insert into public.assistant_booking_drafts (biz_id, actor_id, guest_hash, payload, summary, kind)
    values (p_biz, null, p_guest_hash, p_payload, p_summary, 'client')
    returning * into v_row;
    return jsonb_build_object('id', v_row.id, 'expires_at', v_row.expires_at);
end;
$$;

create function public.client_assistant_cancel_guest_draft(p_id uuid, p_biz uuid, p_guest_hash text)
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
    if p_id is null or p_biz is null or p_guest_hash is null then
        raise exception using errcode = '22023', message = 'CLIENT_ASSISTANT_ARGUMENT_INVALID';
    end if;
    select * into v_row from public.assistant_booking_drafts
     where id = p_id and biz_id = p_biz and kind = 'client' and actor_id is null and guest_hash = p_guest_hash
       for update;
    if not found then
        return jsonb_build_object('outcome', 'not_found');
    end if;
    -- Without an owner a draft is never claimed: proposed, cancelled or expired only.
    if v_row.status <> 'proposed' then
        return jsonb_build_object('outcome', v_row.status);
    end if;
    update public.assistant_booking_drafts set status = 'cancelled', finished_at = now() where id = v_row.id;
    return jsonb_build_object('outcome', 'cancelled');
end;
$$;

create function public.client_assistant_adopt_guest_draft(p_id uuid, p_biz uuid, p_client uuid, p_guest_hash text)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_count integer;
begin
    perform private.client_assistant_service_guard();
    if p_id is null or p_biz is null or p_client is null or p_guest_hash is null
       or not exists (select 1 from auth.users u where u.id = p_client) then
        raise exception using errcode = '22023', message = 'CLIENT_ASSISTANT_ARGUMENT_INVALID';
    end if;
    update public.assistant_booking_drafts
       set actor_id = p_client
     where id = p_id and biz_id = p_biz and kind = 'client' and actor_id is null and guest_hash = p_guest_hash;
    get diagnostics v_count = row_count;
    return v_count = 1;
end;
$$;

revoke all on function public.client_assistant_reserve_guest_message(uuid, text) from public, anon, authenticated;
revoke all on function public.client_assistant_create_guest_draft(uuid, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.client_assistant_cancel_guest_draft(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.client_assistant_adopt_guest_draft(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.client_assistant_reserve_guest_message(uuid, text) to service_role;
grant execute on function public.client_assistant_create_guest_draft(uuid, text, jsonb, jsonb) to service_role;
grant execute on function public.client_assistant_cancel_guest_draft(uuid, uuid, text) to service_role;
grant execute on function public.client_assistant_adopt_guest_draft(uuid, uuid, uuid, text) to service_role;

comment on function public.client_assistant_status(uuid) is
    'Client booking chat: {enabled, available, guest} of a salon, visibility only. Service role. 20261231370000.';
comment on function public.client_assistant_reserve_guest_message(uuid, text) is
    'Client booking chat: reserve one message of a visitor without an account, under the guests'' own ceilings. Service role. 20261231370000.';
comment on function public.client_assistant_create_guest_draft(uuid, text, jsonb, jsonb) is
    'Client booking chat: store a booking draft of a visitor without an account (30 minutes). Service role. 20261231370000.';
comment on function public.client_assistant_cancel_guest_draft(uuid, uuid, text) is
    'Client booking chat: cancel a guest''s own proposed draft. Service role. 20261231370000.';
comment on function public.client_assistant_adopt_guest_draft(uuid, uuid, uuid, text) is
    'Client booking chat: after signing in, the draft of this guest token becomes the client''s own, once. Service role. 20261231370000.';

commit;
