-- Supplies («Закупки»), package P1 part 1 of 2: tables, private helpers and the notification outbox
-- (supplies CONTRACT §2, §5 and its architecture review B1-B6, I1-I12). The RPCs are in 20261225090100.
--
-- A per-branch shopping list of salon supplies. Each branch has one current round (open -> shopping ->
-- done); masters and managers add items until the purchase, managers mark them while shopping and finish
-- the round, which carries what was not bought into the next round. Nothing is visible until the website
-- sets SUPPLIES_ENABLED (every route answers 503 before that).
--
-- Data
--   supply_settings             per business: staff_can_add, notify_out, notify_reminders (defaults on).
--   supply_rounds               one current round per branch (partial unique index on status <> 'done');
--                               created lazily by the first write, never by a read (I4).
--   supply_items                items of a round; name_key = private.supply_name_key(name); at most one
--                               pending item per round and key. created_by_kind tells a manager's item from a
--                               master's even after the master's card is deleted (I9).
--   supply_item_requesters      who needs an item («Тоже нужно»); the author is the first requester (I12).
--   supply_log                  append-only journal; client_op_id makes status marks idempotent (B4).
--   supply_notification_outbox  day_off_notification_outbox column for column, plus branch_id and round_id (B6).
--
-- Scoping (B1): every RPC loads the branch (branches.biz_id = p_biz) or the item (supply_items.biz_id =
-- p_biz) first; an item's branch is its own branch_id. Item and round biz_id/branch_id are copied from the
-- locked round, never from parameters, and tenant_reference_guard triggers back that up.
--
-- LOCK ORDER (B2, every writer): the branch's current round row FOR UPDATE first (the one serialization
-- point per branch), then item rows in id order, then requesters, log and outbox rows. A round is never
-- locked after an item. Item commands read the item's round_id without a lock, lock that round, then re-read
-- the item. Finish marks the old round done before it inserts the new one.
--
-- Clock: private.supply_now() is now(); "today", 18:00 and 10:00 are computed from it in businesses.tz. The
-- isolated SQL suite replaces it in its disposable database to walk the reminders.
--
-- Rollback (nothing else depends on these objects):
--   20261225090100's functions first (see its header), then
--   drop table public.supply_notification_outbox, public.supply_log, public.supply_item_requesters,
--   public.supply_items, public.supply_rounds, public.supply_settings;
--   drop function private.supply_now(), private.supply_name_key(text), private.supply_clean_text(text),
--   private.supply_local(uuid), private.supply_user_name(uuid, uuid), private.supply_urgency_rank(text),
--   private.supply_item_json(public.supply_items, uuid), private.supply_round_json(public.supply_rounds),
--   private.supply_history_json(public.supply_rounds), private.supply_suggested_next(public.supply_rounds),
--   private.supply_actor(uuid, uuid, uuid, uuid), private.supply_master_branches(uuid, uuid, date),
--   private.supply_current_round(uuid, uuid, boolean, uuid), private.supply_out_of_quiet(uuid, timestamptz),
--   private.supply_enqueue(uuid, uuid, uuid, text, jsonb, uuid[], text, timestamptz),
--   private.supply_enqueue_out(uuid, uuid, uuid, uuid, uuid);
--   then `supabase migration repair --status reverted 20261225090100 20261225090000`, regenerate
--   apps/web/src/types/supabase.ts and the function catalog.
begin;
set local lock_timeout = '5s';

create schema if not exists private;

-- ---------------------------------------------------------------- tables
create table public.supply_settings (
    biz_id           uuid primary key references public.businesses(id) on delete cascade,
    staff_can_add    boolean     not null default true,
    notify_out       boolean     not null default true,
    notify_reminders boolean     not null default true,
    updated_by       uuid,
    updated_at       timestamptz not null default now()
);
comment on table public.supply_settings is 'Supplies («Закупки») per business: masters may add, push on «Закончилось», reminders. No row = every setting on. Service role only.';

create table public.supply_rounds (
    id           uuid primary key default gen_random_uuid(),
    biz_id       uuid not null references public.businesses(id) on delete cascade,
    branch_id    uuid not null references public.branches(id) on delete cascade,
    status       text not null default 'open' check (status in ('open', 'shopping', 'done')),
    planned_date date,
    note         text check (note is null or length(note) <= 200),
    started_at   timestamptz,
    started_by   uuid,
    finished_at  timestamptz,
    finished_by  uuid,
    total_amount numeric(12, 2) check (total_amount is null or total_amount between 0 and 10000000),
    created_at   timestamptz not null default now(),
    created_by   uuid,
    constraint supply_rounds_done_finished check ((status = 'done') = (finished_at is not null))
);
-- One current round per branch; the conflict target of the lazy insert repeats this predicate.
create unique index supply_rounds_current on public.supply_rounds (branch_id) where status <> 'done';
create index supply_rounds_branch_finished on public.supply_rounds (branch_id, finished_at desc);
create index supply_rounds_biz on public.supply_rounds (biz_id);
create index supply_rounds_planned on public.supply_rounds (planned_date) where status <> 'done';
comment on table public.supply_rounds is 'Purchase rounds of a branch: open -> shopping (-> open) -> done; one not done per branch. Service role only.';

create table public.supply_items (
    id                   uuid primary key default gen_random_uuid(),
    round_id             uuid not null references public.supply_rounds(id) on delete cascade,
    biz_id               uuid not null references public.businesses(id) on delete cascade,
    branch_id            uuid not null references public.branches(id) on delete cascade,
    name                 text not null check (length(name) between 1 and 80 and name = btrim(name)),
    name_key             text not null check (length(name_key) between 1 and 80),
    qty                  text check (qty is null or length(qty) between 1 and 30),
    note                 text check (note is null or length(note) between 1 and 200),
    urgency              text not null default 'none' check (urgency in ('out', 'low', 'none')),
    status               text not null default 'pending' check (status in ('pending', 'bought', 'not_found', 'removed', 'carried')),
    created_by           uuid not null,
    created_by_staff     uuid references public.staff(id) on delete set null,
    created_by_kind      text not null check (created_by_kind in ('staff', 'manager')),
    added_while_shopping boolean not null default false,
    carried_from         uuid references public.supply_items(id) on delete set null,
    marked_by            uuid,
    marked_at            timestamptz,
    created_at           timestamptz not null default now(),
    updated_at           timestamptz not null default now()
);
create index supply_items_round_status on public.supply_items (round_id, status);
create index supply_items_biz_key on public.supply_items (biz_id, name_key, created_at desc);
create unique index supply_items_pending_key on public.supply_items (round_id, name_key) where status = 'pending';
create index supply_items_branch on public.supply_items (branch_id);
create index supply_items_created_by_staff on public.supply_items (created_by_staff) where created_by_staff is not null;
create index supply_items_carried_from on public.supply_items (carried_from) where carried_from is not null;
comment on table public.supply_items is 'Items of a supplies round; one pending item per round and name_key. Service role only.';

create table public.supply_item_requesters (
    item_id    uuid not null references public.supply_items(id) on delete cascade,
    user_id    uuid not null,
    created_at timestamptz not null default now(),
    primary key (item_id, user_id)
);
comment on table public.supply_item_requesters is 'Accounts that need a supplies item («Тоже нужно»); the author first. Written only by the supply RPCs. Service role only.';

create table public.supply_log (
    id           bigint generated always as identity primary key,
    biz_id       uuid not null references public.businesses(id) on delete cascade,
    branch_id    uuid references public.branches(id) on delete cascade,
    round_id     uuid references public.supply_rounds(id) on delete cascade,
    item_id      uuid references public.supply_items(id) on delete set null,
    actor        uuid,
    action       text not null check (action in ('added', 'also', 'edited', 'status', 'round_updated', 'started', 'stopped',
                     'finished', 'settings_changed')),
    payload      jsonb not null default '{}'::jsonb check (octet_length(payload::text) <= 2048),
    client_op_id uuid,
    created_at   timestamptz not null default now()
);
-- A client op id names one status mark of one business (B4).
create unique index supply_log_client_op on public.supply_log (biz_id, client_op_id) where client_op_id is not null;
create index supply_log_round on public.supply_log (round_id) where round_id is not null;
create index supply_log_item on public.supply_log (item_id) where item_id is not null;
create index supply_log_branch on public.supply_log (branch_id) where branch_id is not null;
comment on table public.supply_log is 'Append-only journal of supplies changes; client_op_id makes status marks idempotent. Service role: select and insert only.';

create table public.supply_notification_outbox (
    id                 uuid primary key default gen_random_uuid(),
    biz_id             uuid not null references public.businesses(id) on delete cascade,
    branch_id          uuid not null references public.branches(id) on delete cascade,
    round_id           uuid references public.supply_rounds(id) on delete cascade,
    event              text not null check (event in ('items_out', 'reminder_staff', 'reminder_managers', 'overdue')),
    dedupe_key         text not null unique check (length(dedupe_key) <= 200),
    payload            jsonb not null default '{}'::jsonb check (octet_length(payload::text) <= 32768),
    recipient_user_ids uuid[] not null default '{}' check (cardinality(recipient_user_ids) <= 200),
    sent_user_ids      uuid[] not null default '{}',
    status             text not null default 'pending' check (status in ('pending', 'processing', 'sent', 'skipped', 'failed')),
    attempts           integer not null default 0 check (attempts between 0 and 100),
    next_attempt_at    timestamptz not null default now(),
    lease_token        uuid,
    lease_expires_at   timestamptz,
    last_error         text check (last_error is null or length(last_error) <= 200),
    created_at         timestamptz not null default now(),
    updated_at         timestamptz not null default now(),
    sent_at            timestamptz
);
create index supply_notification_outbox_due on public.supply_notification_outbox (next_attempt_at)
    where status in ('pending', 'processing');
-- items_out batching: the pending row of a branch to append to, and the last one sent.
create index supply_notification_outbox_out on public.supply_notification_outbox (branch_id, created_at desc)
    where event = 'items_out';
create index supply_notification_outbox_round on public.supply_notification_outbox (round_id) where round_id is not null;
create index supply_notification_outbox_biz on public.supply_notification_outbox (biz_id);
comment on table public.supply_notification_outbox is 'Supplies push/Telegram notifications to send, one row per dedupe key; the day-off outbox worker protocol. Service role only.';

-- RLS on, no policies; service role only (closed default privileges, granted explicitly).
do $$
declare t text;
begin
    foreach t in array array['supply_settings', 'supply_rounds', 'supply_items', 'supply_item_requesters', 'supply_log',
                             'supply_notification_outbox'] loop
        execute format('alter table public.%I enable row level security', t);
        execute format('revoke all on table public.%I from public, anon, authenticated', t);
        if t = 'supply_log' then
            execute format('revoke all on table public.%I from service_role', t);
            execute format('grant select, insert on table public.%I to service_role', t);
        else
            execute format('grant select, insert, update, delete on table public.%I to service_role', t);
        end if;
    end loop;
end;
$$;
revoke all on sequence public.supply_log_id_seq from public, anon, authenticated;

-- Every reference must belong to the row's business (20261118110000, B1).
create trigger tenant_reference_guard before insert or update on public.supply_rounds
    for each row execute function private.tenant_reference_guard('branch_id:branches');
create trigger tenant_reference_guard before insert or update on public.supply_items
    for each row execute function private.tenant_reference_guard('round_id:supply_rounds', 'branch_id:branches', 'created_by_staff:staff');
create trigger tenant_reference_guard before insert or update on public.supply_log
    for each row execute function private.tenant_reference_guard('branch_id:branches', 'round_id:supply_rounds', 'item_id:supply_items');
create trigger tenant_reference_guard before insert or update on public.supply_notification_outbox
    for each row execute function private.tenant_reference_guard('branch_id:branches', 'round_id:supply_rounds');

-- ---------------------------------------------------------------- private helpers (no grants)
create function private.supply_now() returns timestamptz
    language sql stable set search_path = pg_catalog as $$ select now() $$;

-- A name as stored: spaces collapsed and trimmed.
create function private.supply_clean_text(p_text text) returns text
    language sql immutable set search_path = pg_catalog
as $$ select nullif(btrim(regexp_replace(p_text, '\s+', ' ', 'g')), '') $$;

-- The duplicate key of a name: lower case, spaces collapsed and trimmed, ё -> е (CONTRACT §1).
create function private.supply_name_key(p_name text) returns text
    language sql immutable set search_path = pg_catalog
as $$ select nullif(btrim(regexp_replace(lower(translate(p_name, 'Ёё', 'Ее')), '\s+', ' ', 'g')), '') $$;

-- {time_zone, local (timestamp), today} of a business, from private.supply_now().
create function private.supply_local(p_biz uuid) returns jsonb
    language plpgsql stable set search_path = pg_catalog, public
as $$
declare v_tz text; v_local timestamp;
begin
    select coalesce(b.tz, 'Asia/Bishkek') into v_tz from public.businesses b where b.id = p_biz;
    v_tz := coalesce(v_tz, 'Asia/Bishkek');
    v_local := private.supply_now() at time zone v_tz;
    return jsonb_build_object('time_zone', v_tz, 'local', v_local, 'today', v_local::date);
end;
$$;

-- The display name of an account in a business: its staff card there (active first), else the profile.
-- Never a phone number or an e-mail.
create function private.supply_user_name(p_biz uuid, p_user uuid) returns text
    language sql stable set search_path = pg_catalog, public
as $$
    select case when p_user is null then null else coalesce(
        (select nullif(btrim(s.full_name), '') from public.staff s where s.biz_id = p_biz and s.user_id = p_user
          order by s.is_active desc nulls last, s.id limit 1),
        (select nullif(btrim(p.full_name), '') from public.profiles p where p.id = p_user)) end
$$;

-- out > low > none.
create function private.supply_urgency_rank(p_urgency text) returns integer
    language sql immutable set search_path = pg_catalog
as $$ select case p_urgency when 'out' then 3 when 'low' then 2 else 1 end $$;

-- An item as the RPCs return it (CONTRACT §2 Item JSON, I9). is_own: the actor added it.
create function private.supply_item_json(p_item public.supply_items, p_actor uuid) returns jsonb
    language sql stable set search_path = pg_catalog, public
as $$
    select jsonb_build_object(
        'id', p_item.id, 'round_id', p_item.round_id, 'name', p_item.name, 'qty', p_item.qty, 'note', p_item.note,
        'urgency', p_item.urgency, 'status', p_item.status,
        'created_by_name', case when p_item.created_by_kind = 'staff'
            then (select nullif(btrim(s.full_name), '') from public.staff s where s.id = p_item.created_by_staff)
            else private.supply_user_name(p_item.biz_id, p_item.created_by) end,
        'created_by_former', p_item.created_by_kind = 'staff' and not exists (
            select 1 from public.staff s where s.id = p_item.created_by_staff and s.is_active),
        'created_by_kind', p_item.created_by_kind,
        'is_own', p_item.created_by = p_actor,
        'requesters_count', (select count(*)::int from public.supply_item_requesters r where r.item_id = p_item.id),
        'added_while_shopping', p_item.added_while_shopping,
        'carried', p_item.carried_from is not null,
        'marked_by_name', private.supply_user_name(p_item.biz_id, p_item.marked_by),
        'marked_at', p_item.marked_at,
        'created_at', p_item.created_at)
$$;

-- The next planned date to propose at finish (ARCH nit): tomorrow at the earliest, else today + the interval
-- between this round's planned date and the previous done round's (1..60 days), else today + 7.
create function private.supply_suggested_next(p_round public.supply_rounds) returns date
    language sql stable set search_path = pg_catalog, public
as $$
    select case when p_round.status = 'done' then null else greatest(t.today + 1, t.today + coalesce(
        (select least(greatest(p_round.planned_date - prev.planned_date, 1), 60)
           from public.supply_rounds prev
          where prev.branch_id = p_round.branch_id and prev.status = 'done' and prev.planned_date is not null
            and p_round.planned_date is not null
          order by prev.finished_at desc, prev.id desc limit 1), 7)) end
    from (select (private.supply_local(p_round.biz_id) ->> 'today')::date as today) t
$$;

-- A round as the RPCs return it (CONTRACT §2 Round JSON).
create function private.supply_round_json(p_round public.supply_rounds) returns jsonb
    language sql stable set search_path = pg_catalog, public
as $$
    select jsonb_build_object('id', p_round.id, 'branch_id', p_round.branch_id, 'status', p_round.status,
        'planned_date', p_round.planned_date, 'note', p_round.note, 'started_at', p_round.started_at,
        'finished_at', p_round.finished_at, 'total_amount', p_round.total_amount,
        'suggested_next_date', private.supply_suggested_next(p_round))
$$;

-- A finished round with its author and counts (history).
create function private.supply_history_json(p_round public.supply_rounds) returns jsonb
    language sql stable set search_path = pg_catalog, public
as $$
    select private.supply_round_json(p_round) || jsonb_build_object(
        'finished_by_name', private.supply_user_name(p_round.biz_id, p_round.finished_by),
        'bought_count', (select count(*)::int from public.supply_items i where i.round_id = p_round.id and i.status = 'bought'),
        'carried_count', (select count(*)::int from public.supply_items i where i.round_id = p_round.id and i.status = 'carried'),
        'removed_count', (select count(*)::int from public.supply_items i where i.round_id = p_round.id and i.status = 'removed'))
$$;

-- Branches a master works in on p_today (I3): the card's home branch and assignments valid that day.
create function private.supply_master_branches(p_biz uuid, p_staff uuid, p_today date) returns uuid[]
    language sql stable set search_path = pg_catalog, public
as $$
    select coalesce(array_agg(distinct x.b order by x.b), '{}')
    from (select s.branch_id as b from public.staff s where s.id = p_staff and s.biz_id = p_biz
          union all
          select a.branch_id from public.staff_branch_assignments a
          where a.staff_id = p_staff and a.biz_id = p_biz and a.valid_from <= p_today
            and (a.valid_to is null or a.valid_to >= p_today)) x
    where x.b is not null
$$;

-- The actor's role for a branch: 'manager' (p_staff null; owner/admin/manager or super admin) or 'master'
-- (p_staff = the actor's own active card in p_biz, master of p_branch today in businesses.tz). Raises
-- 42501 SUPPLY_FORBIDDEN otherwise (I3).
create function private.supply_actor(p_actor uuid, p_biz uuid, p_branch uuid, p_staff uuid) returns text
    language plpgsql stable set search_path = pg_catalog, public
as $$
begin
    if p_staff is null then
        if public.schedule_actor_can_manage(p_actor, p_biz) then return 'manager'; end if;
        raise exception using errcode = '42501', message = 'SUPPLY_FORBIDDEN';
    end if;
    if not exists (select 1 from public.staff s where s.id = p_staff and s.biz_id = p_biz and s.user_id = p_actor and s.is_active) then
        raise exception using errcode = '42501', message = 'SUPPLY_FORBIDDEN';
    end if;
    if p_branch is null or not (p_branch = any(private.supply_master_branches(p_biz, p_staff,
                                                (private.supply_local(p_biz) ->> 'today')::date))) then
        raise exception using errcode = '42501', message = 'SUPPLY_FORBIDDEN';
    end if;
    return 'master';
end;
$$;

-- The branch's current round, locked FOR UPDATE (B2). With p_create, a missing one is inserted first
-- (insert ... on conflict do nothing with the index predicate, then select again in a new statement, so a
-- round committed meanwhile by another writer is seen). Without p_create the select runs once more in a new
-- statement (a finish that held the lock may have committed a new round); null when there is still none.
create function private.supply_current_round(p_biz uuid, p_branch uuid, p_create boolean, p_actor uuid)
returns public.supply_rounds
    language plpgsql volatile set search_path = pg_catalog, public
as $$
declare v_round public.supply_rounds%rowtype;
begin
    for i in 1..5 loop
        select * into v_round from public.supply_rounds
         where branch_id = p_branch and biz_id = p_biz and status <> 'done' for update;
        if found then return v_round; end if;
        if not p_create then
            if i > 1 then return null; end if;
            continue;
        end if;
        insert into public.supply_rounds (biz_id, branch_id, status, created_by)
        values (p_biz, p_branch, 'open', p_actor)
        on conflict (branch_id) where status <> 'done' do nothing;
    end loop;
    raise exception using errcode = '40001', message = 'SUPPLY_BUSY';
end;
$$;

-- An instant (p_at, on the now() clock) moved out of the business's quiet hours [22:00, 09:00) to 09:00
-- local. Local time is read on the private.supply_now() clock (the same instant in production; the SQL suite
-- moves it), as day_off_enqueue does.
create function private.supply_out_of_quiet(p_biz uuid, p_at timestamptz) returns timestamptz
    language plpgsql stable set search_path = pg_catalog, public
as $$
declare
    v_tz text := (private.supply_local(p_biz) ->> 'time_zone');
    v_shift interval := private.supply_now() - now();
    v_local timestamp := (p_at + v_shift) at time zone v_tz;
begin
    if v_local::time >= time '22:00' then return (((v_local::date + 1) + time '09:00') at time zone v_tz) - v_shift; end if;
    if v_local::time < time '09:00' then return ((v_local::date + time '09:00') at time zone v_tz) - v_shift; end if;
    return p_at;
end;
$$;

-- Queues one notification at p_at (moved out of the quiet hours). Recipients are deduplicated and capped at
-- 200; none -> nothing is queued. A repeated dedupe key is ignored. Returns the number of rows queued (0, 1).
create function private.supply_enqueue(p_biz uuid, p_branch uuid, p_round uuid, p_event text, p_payload jsonb,
                                       p_recipients uuid[], p_dedupe text, p_at timestamptz)
returns integer
    language plpgsql volatile set search_path = pg_catalog, public
as $$
declare v_ids uuid[]; v_n integer;
begin
    select coalesce(array_agg(distinct u order by u), '{}') into v_ids from unnest(coalesce(p_recipients, '{}')) u where u is not null;
    if cardinality(v_ids) = 0 then
        -- Nobody to tell: a skipped row keeps the dedupe key, so the reminder cron does not pick the round again.
        insert into public.supply_notification_outbox (biz_id, branch_id, round_id, event, dedupe_key, payload, status)
        values (p_biz, p_branch, p_round, p_event, p_dedupe, coalesce(p_payload, '{}'::jsonb), 'skipped')
        on conflict (dedupe_key) do nothing;
        return 0;
    end if;
    insert into public.supply_notification_outbox (biz_id, branch_id, round_id, event, dedupe_key, payload, recipient_user_ids, next_attempt_at)
    values (p_biz, p_branch, p_round, p_event, p_dedupe, coalesce(p_payload, '{}'::jsonb), v_ids[1:200],
            private.supply_out_of_quiet(p_biz, coalesce(p_at, now())))
    on conflict (dedupe_key) do nothing;
    get diagnostics v_n = row_count;
    return v_n;
end;
$$;

-- An item marked «Закончилось» (B6): appended to the branch's pending items_out row that was never tried
-- (a retried row has reached some recipients already, so they would never hear of the new item), at most
-- once per item, or a new row due one hour after the branch's last one (sent or being sent), out of the
-- quiet hours. Recipients: managers
-- except the actor; the worker sends each one the items other people marked. Called under the round lock.
create function private.supply_enqueue_out(p_biz uuid, p_branch uuid, p_round uuid, p_item uuid, p_actor uuid)
returns void
    language plpgsql volatile set search_path = pg_catalog, public
as $$
declare v_ids uuid[]; v_entry jsonb; v_row uuid; v_last timestamptz;
begin
    if not coalesce((select s.notify_out from public.supply_settings s where s.biz_id = p_biz), true) then return; end if;
    v_ids := array_remove(private.day_off_manager_ids(p_biz), p_actor);
    if cardinality(v_ids) = 0 then return; end if;
    v_entry := jsonb_build_object('item_id', p_item, 'actor', p_actor);
    select o.id into v_row from public.supply_notification_outbox o
     where o.branch_id = p_branch and o.event = 'items_out' and o.status = 'pending'
       and o.attempts = 0 and cardinality(o.sent_user_ids) = 0
     order by o.created_at desc limit 1 for update;
    if found then
        update public.supply_notification_outbox o set
            payload = case when coalesce(o.payload -> 'items', '[]'::jsonb) @> jsonb_build_array(jsonb_build_object('item_id', p_item))
                           then o.payload
                           else jsonb_set(o.payload, '{items}', coalesce(o.payload -> 'items', '[]'::jsonb) || jsonb_build_array(v_entry)) end,
            recipient_user_ids = (select coalesce(array_agg(distinct u order by u), '{}') from unnest(o.recipient_user_ids || v_ids) u)[1:200],
            updated_at = now()
        where o.id = v_row;
        return;
    end if;
    select max(case when o.status = 'sent' then o.sent_at else now() end) into v_last
      from public.supply_notification_outbox o
     where o.branch_id = p_branch and o.event = 'items_out' and o.status in ('sent', 'processing');
    perform private.supply_enqueue(p_biz, p_branch, p_round, 'items_out',
        jsonb_build_object('items', jsonb_build_array(v_entry)), v_ids,
        'out:' || p_branch || ':' || gen_random_uuid(), greatest(now(), coalesce(v_last + interval '1 hour', now())));
end;
$$;

revoke all on function private.supply_now(), private.supply_clean_text(text), private.supply_name_key(text),
    private.supply_local(uuid), private.supply_user_name(uuid, uuid), private.supply_urgency_rank(text),
    private.supply_item_json(public.supply_items, uuid), private.supply_suggested_next(public.supply_rounds),
    private.supply_round_json(public.supply_rounds), private.supply_history_json(public.supply_rounds),
    private.supply_master_branches(uuid, uuid, date), private.supply_actor(uuid, uuid, uuid, uuid),
    private.supply_current_round(uuid, uuid, boolean, uuid), private.supply_out_of_quiet(uuid, timestamptz),
    private.supply_enqueue(uuid, uuid, uuid, text, jsonb, uuid[], text, timestamptz),
    private.supply_enqueue_out(uuid, uuid, uuid, uuid, uuid)
    from public, anon, authenticated, service_role;

commit;
