-- «Позвать сотрудника» (docs/assistant/ASSISTANT.md §v7), chosen by the owner on 2026-12-20. A signed-in client of the
-- booking chat hands the conversation over to the business; the owner, an admin or an administrator of any open branch
-- answers in the same chat. Until now the chat stored no text at all; this is the only place that does, and only after the
-- client pressed the button that says so.
--
-- 1. businesses.client_chat_staff_enabled: the owner's own switch, off by default (somebody has to answer). The button
--    also needs client_assistant_enabled.
-- 2. client_chat_threads (one open per client and business), client_chat_messages, client_chat_notices (push / Telegram /
--    e-mail to the team and to the client; never the text). RLS on, no grants: service functions only.
-- 3. Who answers: private.client_chat_can_answer = the owner, a role owner / admin, an administrator of an open branch.
--    A platform admin is deliberately not among them: these are private conversations.
-- 4. Limits: 3 conversations a day per client and business, 200 messages each, 1000 characters a message.
-- 5. Kept for 30 days after closing; an open conversation without a message for 3 days closes by itself
--    (client_chat_sweep, the data-retention cron). Deleting the client's account deletes them at once (cascade).
--
-- ORDER: this file first, then the site; the old site does not know about any of it.
-- Locks: ACCESS EXCLUSIVE on businesses for a column with a constant default (no rewrite), SHARE ROW EXCLUSIVE on
-- businesses and auth.users for the foreign keys of empty tables. lock_timeout 5 s: if busy, run the file again.
--
-- Rollback:
--   drop function public.client_chat_status(uuid, uuid), public.client_chat_start(uuid, uuid, text, jsonb),
--     public.client_chat_read_own(uuid, uuid), public.client_chat_client_send(uuid, uuid, text),
--     public.client_chat_client_close(uuid, uuid), public.client_chat_inbox(uuid, uuid), public.client_chat_read(uuid, uuid),
--     public.client_chat_staff_send(uuid, uuid, text), public.client_chat_staff_close(uuid, uuid),
--     public.client_chat_settings(uuid, uuid), public.client_chat_set_enabled(uuid, uuid, boolean),
--     public.client_chat_claim_notices(integer, integer), public.client_chat_sweep(integer),
--     public.client_chat_finish_notice(uuid, uuid, text, uuid[], text, timestamptz);
--   drop function private.client_chat_json(uuid, boolean), private.client_chat_notify(uuid, text),
--     private.client_chat_can_answer(uuid, uuid);
--   drop table public.client_chat_notices, public.client_chat_messages, public.client_chat_threads;
--   alter table public.businesses drop column client_chat_staff_enabled;
begin;
set local lock_timeout = '5s';

alter table public.businesses add column client_chat_staff_enabled boolean not null default false;
comment on column public.businesses.client_chat_staff_enabled is
    'Clients of the booking chat may call a person who answers in the same chat (20261231390000). Also needs client_assistant_enabled.';

create table public.client_chat_threads (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null references public.businesses(id) on delete cascade,
    client_id uuid not null references auth.users(id) on delete cascade,
    status text not null default 'open' check (status in ('open', 'closed')),
    created_at timestamptz not null default now(),
    last_client_at timestamptz not null default now(),
    last_staff_at timestamptz,
    client_seen_at timestamptz not null default now(),
    closed_at timestamptz,
    closed_by text check (closed_by in ('client', 'staff', 'auto')),
    constraint client_chat_threads_closed_check check ((status = 'closed') = (closed_at is not null and closed_by is not null))
);
create unique index client_chat_threads_one_open on public.client_chat_threads (biz_id, client_id) where status = 'open';
create index client_chat_threads_biz on public.client_chat_threads (biz_id, created_at desc);
create index client_chat_threads_client on public.client_chat_threads (client_id);
create index client_chat_threads_closed on public.client_chat_threads (closed_at) where status = 'closed';
comment on table public.client_chat_threads is
    'Conversations a client handed over to the business from the booking chat. Service functions only. 20261231390000.';

create table public.client_chat_messages (
    id bigint generated always as identity primary key,
    thread_id uuid not null references public.client_chat_threads(id) on delete cascade,
    author text not null check (author in ('client', 'assistant', 'staff')),
    author_user_id uuid references auth.users(id) on delete set null,
    before_call boolean not null default false,
    body text not null check (length(body) between 1 and 1000),
    created_at timestamptz not null default now(),
    constraint client_chat_messages_bot_before_call check (author <> 'assistant' or before_call)
);
create index client_chat_messages_thread on public.client_chat_messages (thread_id, id);
create index client_chat_messages_author_user on public.client_chat_messages (author_user_id) where author_user_id is not null;
comment on table public.client_chat_messages is
    'Messages of client_chat_threads. Service functions only. 20261231390000.';
comment on column public.client_chat_messages.before_call is
    'Said to the bot before the person was called. Sent by the client''s own browser, so it is not proof of what the bot said.';

create table public.client_chat_notices (
    id uuid primary key default gen_random_uuid(),
    thread_id uuid not null references public.client_chat_threads(id) on delete cascade,
    audience text not null check (audience in ('staff', 'client')),
    status text not null default 'pending' check (status in ('pending', 'processing', 'sent', 'skipped', 'failed')),
    sent_user_ids uuid[] not null default '{}',
    attempts integer not null default 0,
    due_at timestamptz not null default now(),
    lease_token uuid,
    lease_expires_at timestamptz,
    last_error text,
    created_at timestamptz not null default now(),
    finished_at timestamptz
);
create unique index client_chat_notices_one_waiting on public.client_chat_notices (thread_id, audience) where status = 'pending';
create index client_chat_notices_thread on public.client_chat_notices (thread_id);
create index client_chat_notices_due on public.client_chat_notices (due_at) where status in ('pending', 'processing');
comment on table public.client_chat_notices is
    'Outbox of «a client is waiting» and «you have an answer»: ids only, never the text. Service functions only. 20261231390000.';

alter table public.client_chat_threads enable row level security;
alter table public.client_chat_messages enable row level security;
alter table public.client_chat_notices enable row level security;
revoke all on public.client_chat_threads, public.client_chat_messages, public.client_chat_notices
    from public, anon, authenticated, service_role;

create function private.client_chat_can_answer(p_actor uuid, p_biz uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select p_actor is not null and p_biz is not null and (
           exists (select 1 from public.businesses b where b.id = p_biz and b.owner_id = p_actor)
        or exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                    where ur.user_id = p_actor and ur.biz_id = p_biz and r.key in ('owner', 'admin'))
        or exists (select 1 from public.branch_admins a join public.branches b on b.id = a.branch_id
                    where a.user_id = p_actor and b.biz_id = p_biz and b.is_active));
$$;

-- One conversation as JSON. p_staff adds who of the team wrote, the business and the client's name.
create function private.client_chat_json(p_thread uuid, p_staff boolean)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select jsonb_build_object(
        'id', t.id, 'status', t.status, 'created_at', t.created_at, 'closed_at', t.closed_at, 'closed_by', t.closed_by,
        'unread', t.last_staff_at is not null and t.last_staff_at > t.client_seen_at,
        'messages', coalesce((
            select jsonb_agg(jsonb_build_object('id', m.id, 'author', m.author, 'text', m.body, 'at', m.created_at,
                                                'before_call', m.before_call)
                   || case when p_staff and m.author = 'staff' then jsonb_build_object('name', p.full_name) else '{}'::jsonb end
                   order by m.id)
              from public.client_chat_messages m left join public.profiles p on p.id = m.author_user_id
             where m.thread_id = t.id), '[]'::jsonb))
        || case when p_staff then jsonb_build_object('biz_id', t.biz_id,
                'client_name', (select c.full_name from public.profiles c where c.id = t.client_id)) else '{}'::jsonb end
      from public.client_chat_threads t where t.id = p_thread;
$$;

-- Queues one message to an audience. The team: at once, then at most every 10 minutes until somebody answers. The client:
-- a minute later, and the claim drops it when they have read the answer in the open chat meanwhile.
create function private.client_chat_notify(p_thread uuid, p_audience text)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
begin
    if p_audience = 'staff' and exists (
        select 1 from public.client_chat_notices n join public.client_chat_threads t on t.id = n.thread_id
         where n.thread_id = p_thread and n.audience = 'staff' and n.status in ('processing', 'sent')
           and n.created_at > now() - interval '10 minutes' and n.created_at > coalesce(t.last_staff_at, '-infinity')) then
        return;
    end if;
    insert into public.client_chat_notices (thread_id, audience, due_at)
    values (p_thread, p_audience, case when p_audience = 'client' then now() + interval '1 minute' else now() end)
    on conflict (thread_id, audience) where status = 'pending' do nothing;
end;
$$;

revoke all on function private.client_chat_can_answer(uuid, uuid) from public, anon, authenticated;
revoke all on function private.client_chat_json(uuid, boolean) from public, anon, authenticated;
revoke all on function private.client_chat_notify(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- the client

create function public.client_chat_status(p_biz uuid, p_client uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    perform private.client_assistant_service_guard();
    return jsonb_build_object(
        'enabled', coalesce((select b.client_assistant_enabled and b.client_chat_staff_enabled
                               from public.businesses b where b.id = p_biz), false),
        'open', p_client is not null and exists (
            select 1 from public.client_chat_threads t
             where t.biz_id = p_biz and t.client_id = p_client and t.status = 'open'));
end;
$$;

-- p_history: [{role: user|assistant, content}], what was said to the bot, oldest first. An open conversation is returned
-- as it is: a second press or another device never starts a second one.
create function public.client_chat_start(p_biz uuid, p_client uuid, p_text text, p_history jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_id uuid;
    v_text text := left(btrim(coalesce(p_text, '')), 1000);
begin
    perform private.client_assistant_service_guard();
    if p_biz is null or p_client is null or v_text = '' or p_history is null or jsonb_typeof(p_history) <> 'array'
       or jsonb_array_length(p_history) > 12 then
        raise exception using errcode = '22023', message = 'CLIENT_CHAT_ARGUMENT_INVALID';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('client_chat:' || p_biz::text || ':' || p_client::text, 0));
    select t.id into v_id from public.client_chat_threads t
     where t.biz_id = p_biz and t.client_id = p_client and t.status = 'open';
    if found then
        return private.client_chat_json(v_id, false);
    end if;
    if not exists (select 1 from public.businesses b
                    where b.id = p_biz and b.is_approved and b.client_assistant_enabled and b.client_chat_staff_enabled) then
        raise exception using errcode = '55000', message = 'CLIENT_CHAT_DISABLED';
    end if;
    if (select count(*) from public.client_chat_threads t
         where t.biz_id = p_biz and t.client_id = p_client and t.created_at > now() - interval '24 hours') >= 3 then
        raise exception using errcode = '55000', message = 'CLIENT_CHAT_LIMIT';
    end if;
    insert into public.client_chat_threads (biz_id, client_id) values (p_biz, p_client) returning id into v_id;
    insert into public.client_chat_messages (thread_id, author, author_user_id, before_call, body)
    select v_id, case when h.item ->> 'role' = 'user' then 'client' else 'assistant' end,
           case when h.item ->> 'role' = 'user' then p_client end, true, left(btrim(h.item ->> 'content'), 1000)
      from jsonb_array_elements(p_history) with ordinality as h(item, n)
     where h.item ->> 'role' in ('user', 'assistant') and btrim(coalesce(h.item ->> 'content', '')) <> ''
     order by h.n;
    insert into public.client_chat_messages (thread_id, author, author_user_id, body) values (v_id, 'client', p_client, v_text);
    perform private.client_chat_notify(v_id, 'staff');
    return private.client_chat_json(v_id, false);
end;
$$;

-- The client's open conversation, or the last one closed within a day. Marks the answers as read.
create function public.client_chat_read_own(p_biz uuid, p_client uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_id uuid;
    v_json jsonb;
begin
    perform private.client_assistant_service_guard();
    select t.id into v_id from public.client_chat_threads t
     where t.biz_id = p_biz and t.client_id = p_client and (t.status = 'open' or t.closed_at > now() - interval '1 day')
     order by (t.status = 'open') desc, t.created_at desc limit 1;
    if not found then
        return null;
    end if;
    v_json := private.client_chat_json(v_id, false);
    update public.client_chat_threads set client_seen_at = now() where id = v_id and last_staff_at > client_seen_at;
    return v_json;
end;
$$;

create function public.client_chat_client_send(p_biz uuid, p_client uuid, p_text text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_id uuid;
    v_text text := btrim(coalesce(p_text, ''));
begin
    perform private.client_assistant_service_guard();
    if p_biz is null or p_client is null or length(v_text) not between 1 and 1000 then
        raise exception using errcode = '22023', message = 'CLIENT_CHAT_ARGUMENT_INVALID';
    end if;
    select t.id into v_id from public.client_chat_threads t
     where t.biz_id = p_biz and t.client_id = p_client and t.status = 'open' for update;
    if not found then
        raise exception using errcode = '55000', message = 'CLIENT_CHAT_CLOSED';
    end if;
    if (select count(*) from public.client_chat_messages m where m.thread_id = v_id) >= 200 then
        raise exception using errcode = '55000', message = 'CLIENT_CHAT_LIMIT';
    end if;
    insert into public.client_chat_messages (thread_id, author, author_user_id, body) values (v_id, 'client', p_client, v_text);
    update public.client_chat_threads set last_client_at = clock_timestamp(), client_seen_at = clock_timestamp() where id = v_id;
    perform private.client_chat_notify(v_id, 'staff');
    return private.client_chat_json(v_id, false);
end;
$$;

-- «Вернуться к боту».
create function public.client_chat_client_close(p_biz uuid, p_client uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_id uuid;
begin
    perform private.client_assistant_service_guard();
    update public.client_chat_threads set status = 'closed', closed_at = now(), closed_by = 'client'
     where biz_id = p_biz and client_id = p_client and status = 'open' returning id into v_id;
    if not found then
        return false;
    end if;
    update public.client_chat_notices set status = 'skipped', finished_at = now() where thread_id = v_id and status = 'pending';
    return true;
end;
$$;

-- ---------------------------------------------------------------- the team

-- {enabled, waiting, threads}: the last 100 conversations, those waiting for an answer first.
create function public.client_chat_inbox(p_actor uuid, p_biz uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_threads jsonb;
begin
    perform private.client_assistant_service_guard();
    if not private.client_chat_can_answer(p_actor, p_biz) then
        raise exception using errcode = '42501', message = 'CLIENT_CHAT_FORBIDDEN';
    end if;
    with listed as (
        select t.id, t.client_id, t.status, t.created_at, t.closed_by,
               t.status = 'open' and t.last_client_at > coalesce(t.last_staff_at, '-infinity') as waiting,
               greatest(t.last_client_at, t.last_staff_at) as last_at
          from public.client_chat_threads t
         where t.biz_id = p_biz
         order by (t.status = 'closed'), (t.last_client_at > coalesce(t.last_staff_at, '-infinity')) desc,
                  greatest(t.last_client_at, t.last_staff_at) desc
         limit 100)
    select coalesce(jsonb_agg(jsonb_build_object(
               'id', l.id, 'status', l.status, 'created_at', l.created_at, 'closed_by', l.closed_by, 'waiting', l.waiting,
               'last_at', l.last_at,
               'client_name', (select p.full_name from public.profiles p where p.id = l.client_id),
               'preview', (select left(m.body, 160) from public.client_chat_messages m
                            where m.thread_id = l.id and m.author <> 'assistant' order by m.id desc limit 1))
               order by (l.status = 'closed'), l.waiting desc, l.last_at desc), '[]'::jsonb)
      into v_threads from listed l;
    return jsonb_build_object(
        'enabled', (select b.client_assistant_enabled and b.client_chat_staff_enabled from public.businesses b where b.id = p_biz),
        'waiting', (select count(*) from public.client_chat_threads t
                     where t.biz_id = p_biz and t.status = 'open' and t.last_client_at > coalesce(t.last_staff_at, '-infinity')),
        'threads', v_threads);
end;
$$;

-- A conversation of another business answers as one that does not exist.
create function public.client_chat_read(p_actor uuid, p_thread uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    perform private.client_assistant_service_guard();
    if not exists (select 1 from public.client_chat_threads t
                    where t.id = p_thread and private.client_chat_can_answer(p_actor, t.biz_id)) then
        raise exception using errcode = 'P0002', message = 'CLIENT_CHAT_NOT_FOUND';
    end if;
    return private.client_chat_json(p_thread, true);
end;
$$;

create function public.client_chat_staff_send(p_actor uuid, p_thread uuid, p_text text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_row public.client_chat_threads;
    v_text text := btrim(coalesce(p_text, ''));
begin
    perform private.client_assistant_service_guard();
    if length(v_text) not between 1 and 1000 then
        raise exception using errcode = '22023', message = 'CLIENT_CHAT_ARGUMENT_INVALID';
    end if;
    select * into v_row from public.client_chat_threads t where t.id = p_thread for update;
    if not found or not private.client_chat_can_answer(p_actor, v_row.biz_id) then
        raise exception using errcode = 'P0002', message = 'CLIENT_CHAT_NOT_FOUND';
    end if;
    if v_row.status <> 'open' then
        raise exception using errcode = '55000', message = 'CLIENT_CHAT_CLOSED';
    end if;
    if (select count(*) from public.client_chat_messages m where m.thread_id = p_thread) >= 200 then
        raise exception using errcode = '55000', message = 'CLIENT_CHAT_LIMIT';
    end if;
    insert into public.client_chat_messages (thread_id, author, author_user_id, body) values (p_thread, 'staff', p_actor, v_text);
    update public.client_chat_threads set last_staff_at = clock_timestamp() where id = p_thread;
    -- Somebody answered: the rest of the team needs no message about it.
    update public.client_chat_notices set status = 'skipped', finished_at = now()
     where thread_id = p_thread and audience = 'staff' and status = 'pending';
    perform private.client_chat_notify(p_thread, 'client');
    return private.client_chat_json(p_thread, true);
end;
$$;

create function public.client_chat_staff_close(p_actor uuid, p_thread uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
begin
    perform private.client_assistant_service_guard();
    if not exists (select 1 from public.client_chat_threads t
                    where t.id = p_thread and private.client_chat_can_answer(p_actor, t.biz_id)) then
        raise exception using errcode = 'P0002', message = 'CLIENT_CHAT_NOT_FOUND';
    end if;
    update public.client_chat_threads set status = 'closed', closed_at = now(), closed_by = 'staff'
     where id = p_thread and status = 'open';
    update public.client_chat_notices set status = 'skipped', finished_at = now()
     where thread_id = p_thread and audience = 'staff' and status = 'pending';
    return private.client_chat_json(p_thread, true);
end;
$$;

-- ---------------------------------------------------------------- the owner's switch

create function public.client_chat_settings(p_biz uuid, p_actor uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    perform private.client_assistant_manager_guard(p_biz, p_actor);
    return jsonb_build_object('enabled',
        coalesce((select b.client_chat_staff_enabled from public.businesses b where b.id = p_biz), false));
end;
$$;

create function public.client_chat_set_enabled(p_biz uuid, p_actor uuid, p_enabled boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
begin
    perform private.client_assistant_manager_guard(p_biz, p_actor);
    if p_enabled is null then
        raise exception using errcode = '22023', message = 'CLIENT_CHAT_ARGUMENT_INVALID';
    end if;
    update public.businesses set client_chat_staff_enabled = p_enabled where id = p_biz;
    return public.client_chat_settings(p_biz, p_actor);
end;
$$;

-- ---------------------------------------------------------------- notices and retention

-- Due notices with what the worker needs; one that is no longer needed is dropped here.
create function public.client_chat_claim_notices(p_limit integer default 20, p_lease_seconds integer default 90)
returns table (id uuid, lease_token uuid, audience text, thread_id uuid, biz_id uuid, client_id uuid, sent_user_ids uuid[])
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
begin
    perform private.client_assistant_service_guard();
    if p_limit is null or p_limit not between 1 and 100 or p_lease_seconds is null or p_lease_seconds not between 10 and 600 then
        raise exception using errcode = '22023', message = 'CLIENT_CHAT_ARGUMENT_INVALID';
    end if;
    update public.client_chat_notices n
       set status = 'skipped', finished_at = now(), lease_token = null, lease_expires_at = null
      from public.client_chat_threads t
     where t.id = n.thread_id
       and ((n.status = 'pending' and n.due_at <= now()) or (n.status = 'processing' and n.lease_expires_at < now()))
       and case n.audience when 'client' then t.client_seen_at >= t.last_staff_at
                else t.status = 'closed' or t.last_staff_at >= t.last_client_at end;
    return query
    with due as (
        select c.id from public.client_chat_notices c
         where (c.status = 'pending' and c.due_at <= now()) or (c.status = 'processing' and c.lease_expires_at < now())
         order by c.due_at, c.id limit p_limit for update skip locked),
    claimed as (
        update public.client_chat_notices n
           set status = 'processing', lease_token = gen_random_uuid(),
               lease_expires_at = now() + make_interval(secs => p_lease_seconds), attempts = n.attempts + 1
         where n.id in (select due.id from due)
        returning n.*)
    select c.id, c.lease_token, c.audience, c.thread_id, t.biz_id, t.client_id, c.sent_user_ids
      from claimed c join public.client_chat_threads t on t.id = c.thread_id;
end;
$$;

-- p_outcome 'retry' puts the notice back: at p_due_at (the quiet hours, not an attempt) or after a growing pause.
create function public.client_chat_finish_notice(p_id uuid, p_lease_token uuid, p_outcome text,
    p_sent_user_ids uuid[] default '{}', p_error text default null, p_due_at timestamptz default null)
returns text
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_row public.client_chat_notices;
    v_status text;
begin
    perform private.client_assistant_service_guard();
    if p_outcome is null or p_outcome not in ('sent', 'skipped', 'retry', 'failed') then
        raise exception using errcode = '22023', message = 'CLIENT_CHAT_ARGUMENT_INVALID';
    end if;
    select * into v_row from public.client_chat_notices n where n.id = p_id for update;
    if not found or v_row.status <> 'processing' or v_row.lease_token is distinct from p_lease_token then
        return 'lost';
    end if;
    v_status := case when p_outcome <> 'retry' then p_outcome
                     when p_due_at is null and v_row.attempts >= 6 then 'failed'
                     -- A newer notice already waits for the same people.
                     when exists (select 1 from public.client_chat_notices n
                                   where n.thread_id = v_row.thread_id and n.audience = v_row.audience and n.status = 'pending')
                         then 'skipped'
                     else 'pending' end;
    update public.client_chat_notices
       set status = v_status,
           sent_user_ids = (select coalesce(array_agg(distinct u), '{}')
                              from unnest(v_row.sent_user_ids || coalesce(p_sent_user_ids, '{}')) u),
           attempts = case when p_due_at is not null then greatest(0, v_row.attempts - 1) else v_row.attempts end,
           due_at = case when v_status = 'pending'
                         then coalesce(p_due_at, now() + interval '2 minutes' * power(2, v_row.attempts - 1)) else v_row.due_at end,
           lease_token = null, lease_expires_at = null, last_error = left(p_error, 200),
           finished_at = case when v_status = 'pending' then null else now() end
     where id = p_id;
    return v_status;
end;
$$;

create function public.client_chat_sweep(p_limit integer default 500)
returns integer
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_total integer := 0;
    v_count integer;
begin
    perform private.client_assistant_service_guard();
    if p_limit is null or p_limit not between 1 and 5000 then
        raise exception using errcode = '22023', message = 'CLIENT_CHAT_ARGUMENT_INVALID';
    end if;
    update public.client_chat_threads set status = 'closed', closed_at = now(), closed_by = 'auto'
     where id in (select t.id from public.client_chat_threads t
                   where t.status = 'open' and greatest(t.last_client_at, t.last_staff_at) < now() - interval '3 days'
                   limit p_limit for update skip locked);
    get diagnostics v_total = row_count;
    delete from public.client_chat_threads
     where id in (select t.id from public.client_chat_threads t
                   where t.status = 'closed' and t.closed_at < now() - interval '30 days'
                   limit p_limit for update skip locked);
    get diagnostics v_count = row_count;
    return v_total + v_count;
end;
$$;

do $$
declare
    v_name text;
begin
    foreach v_name in array array[
        'client_chat_status(uuid, uuid)', 'client_chat_start(uuid, uuid, text, jsonb)', 'client_chat_read_own(uuid, uuid)',
        'client_chat_client_send(uuid, uuid, text)', 'client_chat_client_close(uuid, uuid)', 'client_chat_inbox(uuid, uuid)',
        'client_chat_read(uuid, uuid)', 'client_chat_staff_send(uuid, uuid, text)', 'client_chat_staff_close(uuid, uuid)',
        'client_chat_settings(uuid, uuid)', 'client_chat_set_enabled(uuid, uuid, boolean)',
        'client_chat_claim_notices(integer, integer)',
        'client_chat_finish_notice(uuid, uuid, text, uuid[], text, timestamptz)', 'client_chat_sweep(integer)'] loop
        execute format('revoke all on function public.%s from public, anon, authenticated', v_name);
        execute format('grant execute on function public.%s to service_role', v_name);
        execute format('comment on function public.%s is %L', v_name,
            'Client chat answered by the team (docs/assistant/ASSISTANT.md §v7). Service role. 20261231390000.');
    end loop;
end;
$$;

commit;
