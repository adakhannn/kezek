-- AI business assistant «Помощник» v2 (docs/assistant/ASSISTANT.md §v2): booking drafts. The model prepares a booking,
-- a human confirms it. The model can only store a draft; the booking itself is created by the confirm endpoint with the
-- human's session, through the same command as the dashboard (create_internal_booking_request, idempotency key = the
-- draft id), so slot checks, working hours, branch rules, plan limits, notifications and created_via = 'staff' apply as is.
--
-- 1. public.assistant_booking_drafts: one row per proposed booking. payload = the resolved ids the confirm sends to the
--    booking command (branch, master, start, services with durations, the client: an account id, a guest's card name
--    and phone, or a new client's name); summary = the display fields of the card. A guest's phone and the phone and name typed
--    for a new client (contact) are server-side only and are removed once the draft is confirmed, cancelled or
--    expired. RLS on, no client grants, service role only.
--    Status: proposed -> confirming (claimed by one confirm) -> confirmed | back to proposed (slot taken, a rejected
--    request); proposed -> cancelled | expired. expires_at = created_at + 30 minutes.
-- 2. Service-role functions; the web API checks the session first, each function checks finance_can_manage_business
--    again and scopes by business and actor (a draft of another business or another person is not_found):
--      assistant_create_booking_draft(p_biz, p_actor, p_payload, p_summary)
--          lazy sweep of this business (proposed past expires_at -> expired, contacts removed; finished drafts older
--          than 30 days deleted), then insert; {id, expires_at};
--      assistant_claim_booking_draft(p_id, p_biz, p_actor, p_contact)
--          row lock; proposed and not expired -> confirming (p_contact stored: the new client's phone and confirmed name);
--          confirming for more than 60 s (a confirm that died with an unknown outcome) -> claimed again with the
--          contact it was first claimed with, so the idempotent booking command answers the same booking; once
--          expires_at + 10 minutes has passed no takeover: the booking receipt settles it (confirmed or expired);
--          {outcome: claimed | confirmed (booking_id) | busy | expired | cancelled | not_found, payload, contact};
--      assistant_finish_booking_draft(p_id, p_biz, p_actor, p_booking_id)
--          confirming -> confirmed with the booking (contacts removed), or with null back to proposed (the draft stays
--          for another try); {outcome};
--      assistant_cancel_booking_draft(p_id, p_biz, p_actor)
--          proposed -> cancelled (contacts removed); {outcome: cancelled | confirmed | busy | expired | not_found}.
--      assistant_sweep_booking_drafts(p_limit) (daily data-retention cron, every business)
--          proposed past expires_at -> expired; confirming claimed more than 10 minutes ago -> settled from
--          booking_creation_requests (request_id = draft id): confirmed with its booking, else expired; contacts and
--          the guest phone removed; finished drafts older than 30 days deleted; returns the number of rows.
--    Coded errors: 42501 ASSISTANT_FORBIDDEN, 22023 ASSISTANT_ARGUMENT_INVALID.
--
-- Rollback (nothing else depends on these objects; drafts are short-lived):
--   drop function public.assistant_sweep_booking_drafts(integer);
--   drop function public.assistant_cancel_booking_draft(uuid, uuid, uuid);
--   drop function public.assistant_finish_booking_draft(uuid, uuid, uuid, uuid);
--   drop function public.assistant_claim_booking_draft(uuid, uuid, uuid, jsonb);
--   drop function public.assistant_create_booking_draft(uuid, uuid, jsonb, jsonb);
--   drop function private.assistant_draft_settle_stale(uuid);
--   drop function private.assistant_draft_guard(uuid, uuid);
--   drop function private.assistant_draft_scrub(jsonb);
--   drop table public.assistant_booking_drafts;
begin;
set local lock_timeout = '5s';

create table public.assistant_booking_drafts (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null references public.businesses(id) on delete cascade,
    actor_id uuid not null references auth.users(id) on delete cascade,
    payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 8192),
    summary jsonb not null check (jsonb_typeof(summary) = 'object' and octet_length(summary::text) <= 8192),
    status text not null default 'proposed' check (status in ('proposed', 'confirming', 'confirmed', 'cancelled', 'expired')),
    contact jsonb check (contact is null or (jsonb_typeof(contact) = 'object' and octet_length(contact::text) <= 512)),
    created_at timestamptz not null default now(),
    expires_at timestamptz not null default now() + interval '30 minutes',
    claimed_at timestamptz,
    finished_at timestamptz,
    booking_id uuid references public.bookings(id) on delete set null
);
create index assistant_booking_drafts_biz_status on public.assistant_booking_drafts (biz_id, status, expires_at);
create index assistant_booking_drafts_actor on public.assistant_booking_drafts (actor_id);
create index assistant_booking_drafts_booking on public.assistant_booking_drafts (booking_id) where booking_id is not null;
comment on table public.assistant_booking_drafts is
    'AI assistant booking drafts: proposed by the model, confirmed only by the human through the dashboard booking command. Service role only (20261231090000).';

alter table public.assistant_booking_drafts enable row level security;
revoke all on table public.assistant_booking_drafts from public, anon, authenticated;
grant select, insert, update, delete on table public.assistant_booking_drafts to service_role;

-- The payload without the guest phone: what stays of a finished draft.
create function private.assistant_draft_scrub(p_payload jsonb)
returns jsonb
language sql
immutable
set search_path = pg_catalog
as $$
    select case when jsonb_typeof(p_payload -> 'client') = 'object'
                then jsonb_set(p_payload, '{client}', (p_payload -> 'client') - 'phone')
                else p_payload end;
$$;
revoke all on function private.assistant_draft_scrub(jsonb) from public, anon, authenticated;

create function private.assistant_draft_guard(p_biz uuid, p_actor uuid)
returns void
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin')
       or p_biz is null or p_actor is null or not coalesce(public.finance_can_manage_business(p_actor, p_biz), false) then
        raise exception using errcode = '42501', message = 'ASSISTANT_FORBIDDEN';
    end if;
end;
$$;
revoke all on function private.assistant_draft_guard(uuid, uuid) from public, anon, authenticated;

-- A 'confirming' draft whose confirm never finished: the booking command's receipt (request_id = draft id, the
-- internal caller hash of the draft's actor) says whether the booking was made. Booked -> confirmed with it, otherwise
-- expired; the contact and the guest phone are removed either way. The caller holds the row lock (or runs as the sweep).
create function private.assistant_draft_settle_stale(p_id uuid)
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
       and r.caller_hash = encode(sha256(convert_to('internal:' || v_row.actor_id::text, 'UTF8')), 'hex');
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
revoke all on function private.assistant_draft_settle_stale(uuid) from public, anon, authenticated;

create function public.assistant_create_booking_draft(p_biz uuid, p_actor uuid, p_payload jsonb, p_summary jsonb)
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
    if p_payload is null or jsonb_typeof(p_payload) <> 'object' or octet_length(p_payload::text) > 8192
       or p_summary is null or jsonb_typeof(p_summary) <> 'object' or octet_length(p_summary::text) > 8192 then
        raise exception using errcode = '22023', message = 'ASSISTANT_ARGUMENT_INVALID';
    end if;
    -- Lazy sweep of this business, as the stale reserves of assistant_reserve_question.
    update public.assistant_booking_drafts
       set status = 'expired', finished_at = now(), contact = null, payload = private.assistant_draft_scrub(payload)
     where biz_id = p_biz and status = 'proposed' and expires_at <= now();
    delete from public.assistant_booking_drafts
     where biz_id = p_biz and status in ('confirmed', 'cancelled', 'expired') and created_at < now() - interval '30 days';

    insert into public.assistant_booking_drafts (biz_id, actor_id, payload, summary)
    values (p_biz, p_actor, p_payload, p_summary)
    returning * into v_row;
    return jsonb_build_object('id', v_row.id, 'expires_at', v_row.expires_at);
end;
$$;

create function public.assistant_claim_booking_draft(p_id uuid, p_biz uuid, p_actor uuid, p_contact jsonb default null)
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
     where id = p_id and biz_id = p_biz and actor_id = p_actor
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

create function public.assistant_finish_booking_draft(p_id uuid, p_biz uuid, p_actor uuid, p_booking_id uuid)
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
         where id = p_id and biz_id = p_biz and actor_id = p_actor and status = 'confirming';
    else
        update public.assistant_booking_drafts
           set status = 'proposed', claimed_at = null, contact = null
         where id = p_id and biz_id = p_biz and actor_id = p_actor and status = 'confirming';
    end if;
    get diagnostics v_count = row_count;
    return jsonb_build_object('outcome', case when v_count = 1 then (case when p_booking_id is null then 'released' else 'confirmed' end)
                                              else 'not_claimed' end);
end;
$$;

create function public.assistant_cancel_booking_draft(p_id uuid, p_biz uuid, p_actor uuid)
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
     where id = p_id and biz_id = p_biz and actor_id = p_actor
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

-- The global sweep, run by the daily data-retention cron: drafts of every business, so no phone outlives its draft
-- even when the business never proposes another booking. Returns the number of rows changed or deleted.
create function public.assistant_sweep_booking_drafts(p_limit integer default 500)
returns integer
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_total integer := 0;
    v_count integer;
    v_id uuid;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'ASSISTANT_FORBIDDEN';
    end if;
    if p_limit is null or p_limit < 1 or p_limit > 5000 then
        raise exception using errcode = '22023', message = 'ASSISTANT_ARGUMENT_INVALID';
    end if;

    update public.assistant_booking_drafts
       set status = 'expired', finished_at = now(), contact = null, payload = private.assistant_draft_scrub(payload)
     where id in (select id from public.assistant_booking_drafts
                   where status = 'proposed' and expires_at <= now()
                   order by expires_at limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;

    -- A confirm that never finished (lost response, crashed function): the booking receipt decides.
    for v_id in
        select id from public.assistant_booking_drafts
         where status = 'confirming' and claimed_at < now() - interval '10 minutes'
         order by claimed_at limit p_limit for update skip locked
    loop
        perform private.assistant_draft_settle_stale(v_id);
        v_total := v_total + 1;
    end loop;

    delete from public.assistant_booking_drafts
     where id in (select id from public.assistant_booking_drafts
                   where status in ('confirmed', 'cancelled', 'expired') and created_at < now() - interval '30 days'
                   order by created_at limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    return v_total + v_count;
end;
$$;
revoke all on function public.assistant_sweep_booking_drafts(integer) from public, anon, authenticated;
grant execute on function public.assistant_sweep_booking_drafts(integer) to service_role;
comment on function public.assistant_sweep_booking_drafts(integer) is
    'AI assistant: global draft sweep for the data-retention cron (expire proposed, settle stale confirming from the booking receipt, delete finished after 30 days). Service role. 20261231090000.';

revoke all on function public.assistant_create_booking_draft(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.assistant_claim_booking_draft(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.assistant_finish_booking_draft(uuid, uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.assistant_cancel_booking_draft(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.assistant_create_booking_draft(uuid, uuid, jsonb, jsonb) to service_role;
grant execute on function public.assistant_claim_booking_draft(uuid, uuid, uuid, jsonb) to service_role;
grant execute on function public.assistant_finish_booking_draft(uuid, uuid, uuid, uuid) to service_role;
grant execute on function public.assistant_cancel_booking_draft(uuid, uuid, uuid) to service_role;
comment on function public.assistant_create_booking_draft(uuid, uuid, jsonb, jsonb) is
    'AI assistant: store a booking draft (30 minutes), sweeping this business''s expired drafts. Service role; the actor must manage the business. 20261231090000.';
comment on function public.assistant_claim_booking_draft(uuid, uuid, uuid, jsonb) is
    'AI assistant: claim a proposed draft of this business and actor for one confirm (row lock); a claim older than 60 s is taken over with its first contact. Service role. 20261231090000.';
comment on function public.assistant_finish_booking_draft(uuid, uuid, uuid, uuid) is
    'AI assistant: a claimed draft becomes confirmed with its booking, or proposed again (null booking). Service role. 20261231090000.';
comment on function public.assistant_cancel_booking_draft(uuid, uuid, uuid) is
    'AI assistant: cancel a proposed draft of this business and actor. Service role. 20261231090000.';

commit;
