-- Finance wave 2b, step 1: the shift-close e-mail goes through an outbox (docs/FINANCE_RULES.md
-- «Закрытие смены»). Before, the website sent the letter fire-and-forget after the close: a Resend
-- outage or a cut-off function lost it, and the forgotten-shift cron sent nothing at all.
--
-- shift_notification_outbox: one row per (shift_id, event). A trigger on staff_shifts enqueues
--   'shift_closed' in the same transaction that closes the shift (every path: the master, a manager,
--   the cron). A re-close of a reopened shift puts the row back to pending: the new totals go out again.
--   recipient_user_ids: the master's account and the business owner, as the letter had them;
--   sent_user_ids: who already has the letter, so a retry after a partial failure does not send twice.
-- claim_shift_notifications / finish_shift_notification: the worker (website right after the close,
--   and the booking-notifications cron for retries) takes rows under a lease and reports the outcome;
--   a retry waits 5 min x 2^(attempt-1), at most 12 h; after 8 attempts the row is failed.
-- Service role only: RLS on, no policies, no grants to anon/authenticated (closed default privileges).
--
-- Rollback: drop trigger staff_shifts_enqueue_close_notification on public.staff_shifts; drop function
-- private.enqueue_shift_close_notification(), public.claim_shift_notifications(integer,integer,uuid),
-- public.finish_shift_notification(uuid,uuid,text,text,uuid[]); drop table public.shift_notification_outbox.
-- The website falls back to the direct send when the claim function is missing.
begin;

create schema if not exists private;

create table if not exists public.shift_notification_outbox (
    id uuid primary key default gen_random_uuid(),
    shift_id uuid not null references public.staff_shifts(id) on delete cascade,
    biz_id uuid not null references public.businesses(id) on delete cascade,
    event text not null,
    recipient_user_ids uuid[] not null default '{}',
    sent_user_ids uuid[] not null default '{}',
    status text not null default 'pending',
    attempts integer not null default 0,
    next_attempt_at timestamptz not null default now(),
    lease_token uuid,
    lease_expires_at timestamptz,
    last_error text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    sent_at timestamptz,
    constraint shift_notification_outbox_event_check check (event in ('shift_closed')),
    constraint shift_notification_outbox_status_check check (status in ('pending','processing','sent','skipped','failed')),
    constraint shift_notification_outbox_attempts_range check (attempts between 0 and 100),
    constraint shift_notification_outbox_error_length check (last_error is null or length(last_error) <= 200),
    constraint shift_notification_outbox_recipients_size check (cardinality(recipient_user_ids) <= 10),
    constraint shift_notification_outbox_shift_event_key unique (shift_id, event)
);
comment on table public.shift_notification_outbox is 'Shift notifications to send (the shift-close e-mail): one row per shift and event, retried by the worker. Service role only.';
comment on column public.shift_notification_outbox.recipient_user_ids is 'Accounts that get the letter: the master (staff.user_id) and the business owner.';
comment on column public.shift_notification_outbox.sent_user_ids is 'Recipients that already have the letter; a retry skips them.';

create index if not exists shift_notification_outbox_due_idx
    on public.shift_notification_outbox (next_attempt_at) where status in ('pending','processing');

alter table public.shift_notification_outbox enable row level security;
revoke all on table public.shift_notification_outbox from public, anon, authenticated;
grant select, insert, update, delete on table public.shift_notification_outbox to service_role;

create or replace function private.enqueue_shift_close_notification()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_recipients uuid[];
begin
    select coalesce(array_agg(distinct u) filter (where u is not null), '{}') into v_recipients
    from (
        select st.user_id as u from public.staff st where st.id = new.staff_id and st.biz_id = new.biz_id
        union all
        select b.owner_id from public.businesses b where b.id = new.biz_id
    ) r;
    insert into public.shift_notification_outbox (shift_id, biz_id, event, recipient_user_ids)
    values (new.id, new.biz_id, 'shift_closed', v_recipients)
    on conflict (shift_id, event) do update set
        status = 'pending', attempts = 0, next_attempt_at = now(), recipient_user_ids = excluded.recipient_user_ids,
        sent_user_ids = '{}', lease_token = null, lease_expires_at = null, last_error = null, sent_at = null,
        updated_at = now();
    return null;
end;
$$;
revoke all on function private.enqueue_shift_close_notification() from public, anon, authenticated, service_role;

drop trigger if exists staff_shifts_enqueue_close_notification on public.staff_shifts;
create trigger staff_shifts_enqueue_close_notification
    after update of status on public.staff_shifts
    for each row when (new.status = 'closed' and old.status is distinct from 'closed')
    execute function private.enqueue_shift_close_notification();

-- Due rows (or one shift's row, for the send right after the close) under a fresh lease.
create or replace function public.claim_shift_notifications(p_limit integer default 20, p_lease_seconds integer default 90, p_shift_id uuid default null)
returns setof public.shift_notification_outbox
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'OUTBOX_FORBIDDEN';
    end if;
    if p_limit is null or p_limit not between 1 and 100 or p_lease_seconds is null or p_lease_seconds not between 10 and 600 then
        raise exception using errcode = '22023', message = 'OUTBOX_ARGUMENT_INVALID';
    end if;
    return query
    update public.shift_notification_outbox o set
        status = 'processing', lease_token = gen_random_uuid(),
        lease_expires_at = now() + make_interval(secs => p_lease_seconds),
        attempts = least(o.attempts + 1, 100), updated_at = now()
    where o.id in (
        select c.id from public.shift_notification_outbox c
        where (p_shift_id is null or c.shift_id = p_shift_id)
          and ((c.status = 'pending' and c.next_attempt_at <= now())
            or (c.status = 'processing' and c.lease_expires_at < now()))
        order by c.next_attempt_at, c.id
        limit p_limit
        for update skip locked)
    returning o.*;
end;
$$;
revoke all on function public.claim_shift_notifications(integer, integer, uuid) from public, anon, authenticated;
grant execute on function public.claim_shift_notifications(integer, integer, uuid) to service_role;

-- p_outcome: sent | skipped (nothing to send) | retry | failed. p_sent_user_ids are added to sent_user_ids.
create or replace function public.finish_shift_notification(p_id uuid, p_lease_token uuid, p_outcome text, p_error text default null, p_sent_user_ids uuid[] default '{}')
returns text
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_row public.shift_notification_outbox%rowtype; v_status text;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'OUTBOX_FORBIDDEN';
    end if;
    if p_outcome is null or p_outcome not in ('sent', 'skipped', 'retry', 'failed') then
        raise exception using errcode = '22023', message = 'OUTBOX_ARGUMENT_INVALID';
    end if;
    select * into v_row from public.shift_notification_outbox where id = p_id for update;
    if not found or v_row.status <> 'processing' or v_row.lease_token is distinct from p_lease_token then
        raise exception using errcode = '40001', message = 'OUTBOX_LEASE_LOST';
    end if;
    v_status := case when p_outcome = 'retry' and v_row.attempts >= 8 then 'failed'
        when p_outcome = 'retry' then 'pending' else p_outcome end;
    update public.shift_notification_outbox set
        status = v_status,
        sent_user_ids = (select coalesce(array_agg(distinct u), '{}') from unnest(sent_user_ids || coalesce(p_sent_user_ids, '{}')) u
            where u = any(recipient_user_ids)),
        next_attempt_at = case when v_status = 'pending'
            then now() + least(interval '12 hours', interval '5 minutes' * power(2, greatest(v_row.attempts - 1, 0))) else next_attempt_at end,
        lease_token = null, lease_expires_at = null,
        last_error = case when v_status in ('sent', 'skipped') then null else left(p_error, 200) end,
        sent_at = case when v_status = 'sent' then now() else sent_at end,
        updated_at = now()
    where id = p_id;
    return v_status;
end;
$$;
revoke all on function public.finish_shift_notification(uuid, uuid, text, text, uuid[]) from public, anon, authenticated;
grant execute on function public.finish_shift_notification(uuid, uuid, text, text, uuid[]) to service_role;

commit;
