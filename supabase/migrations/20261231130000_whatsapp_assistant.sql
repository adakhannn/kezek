-- «Запись через WhatsApp» (AI assistant v4, docs/assistant/WHATSAPP_ASSISTANT.md): a client writes to Kezek's own
-- WhatsApp Business number and books a salon through the client booking chat engine of 20261231100000 (same tools,
-- prompt, quota and cost guard). v1 uses the one platform number (WHATSAPP_PHONE_NUMBER_ID); per-salon numbers are v2.
--
-- 1. businesses.whatsapp_assistant_enabled (default false): the salon's opt-in, owner or platform admin only;
--    businesses.whatsapp_code: the salon's short code in the «#k-<code>» of its wa.me link, set the first time it is
--    turned on, never changed.
--    billing_settings.whatsapp_assistant_enabled (default false): the platform kill switch (super-admin, through
--    update_billing_settings, recreated below with this one key added; the env WHATSAPP_ASSISTANT_ENABLED gates the
--    deployment on top).
-- 2. client_assistant_usage gains channel ('web' default | 'whatsapp') and phone_hash: WhatsApp messages count against
--    the same monthly quota and cost cap as the salon page chat (private.client_assistant_quota_state counts every row
--    of the business). A WhatsApp row has no client_id; its per-person limits go by phone_hash.
-- 3. Tables, RLS on, service role only, no client grants (20261119030000 closed default privileges):
--      whatsapp_assistant_inbox          the queue of accepted inbound messages (webhook -> worker). The sender's
--                                        number and the text stay only until the message is handled, then they are
--                                        scrubbed (the row keeps message_id for idempotency, deleted after 30 days);
--      whatsapp_assistant_contacts       per phone hash: the bound salon, STOP (opted_out_at), the reply language,
--                                        the last message the assistant handled (the 24-hour window of a live
--                                        conversation); deleted 180 days after the last message;
--      whatsapp_assistant_conversations  the bounded history per (phone hash, salon): at most 16 turns, 16 KB;
--                                        deleted 7 days after the last message;
--      whatsapp_assistant_drafts         booking drafts of WhatsApp clients (30 minutes, as the client drafts):
--                                        client_id = the Kezek account that owns the number by verified data, or
--                                        null (a phone-identified guest booking); contact = the guest's number, name
--                                        and the booking command's guest secret, removed once the draft is finished.
-- 4. Service-role functions (SECURITY DEFINER, search_path pinned, the web API decides everything else):
--      whatsapp_assistant_receive(p_messages)          stores the messages the assistant takes and answers their ids:
--                                                      only a valid salon code (the wa.me link) or a live assistant
--                                                      conversation (a bare «да»/«отмена» too, there only); numbered
--                                                      inbox commands, «помощь» and media never; the rest stays with the
--                                                      existing inbox (20261110124000) exactly as before;
--      whatsapp_assistant_claim(p_limit)               leases due messages, one per phone at a time, oldest first;
--      whatsapp_assistant_begin_reply(p_id, p_token, p_replies)
--                                                      stores the replies once, only inside the 24-hour window;
--      whatsapp_assistant_finish(p_id, p_token, p_status, p_outcome, p_retry_after)
--      whatsapp_assistant_salon_by_code(p_code) / whatsapp_assistant_salon(p_biz)   (no search by name in v1)
--      whatsapp_assistant_status(p_biz)                {enabled, available, code, global}: visibility only;
--      whatsapp_assistant_settings(p_biz, p_actor) / whatsapp_assistant_set_enabled(p_biz, p_actor, p_enabled)
--                                                      owner or platform admin; turning on needs the client chat in
--                                                      the tariff (quota and cost cap above 0): WHATSAPP_ASSISTANT_NOT_IN_PLAN;
--      whatsapp_assistant_reserve_message(p_biz, p_phone_hash)
--                                                      phone lock, then business lock; the client chat's rules by
--                                                      phone hash plus 20 messages a phone a day (client_day);
--      whatsapp_assistant_create_draft / _claim_draft / _finish_draft / _cancel_draft / _cancel_open_drafts
--      whatsapp_assistant_forget(p_phone_hashes)       account deletion: everything of these numbers (STOP itself
--                                                      only cancels open drafts and drops the history, web API);
--      whatsapp_assistant_sweep(p_limit)               the daily data-retention cron;
--      client_assistant_channel_usage(p_biz)           this month's chat messages by channel (super-admin card).
--    Coded errors: 42501 WHATSAPP_ASSISTANT_FORBIDDEN, 22023 WHATSAPP_ASSISTANT_ARGUMENT_INVALID,
--    55000 WHATSAPP_ASSISTANT_DISABLED, P0001 WHATSAPP_ASSISTANT_NOT_IN_PLAN.
-- 5. pg_cron (where installed): the worker endpoint every 2 minutes as the backstop of the webhook's own run.
--
-- Rollback (nothing else depends on these objects; conversations are short-lived and hold no booking):
--   select cron.unschedule('kezek_whatsapp_assistant');            -- where pg_cron is installed
--   re-run the update_billing_settings statement of 20261231120000_weekly_digest.sql;
--   drop function public.client_assistant_channel_usage(uuid);
--   drop function public.whatsapp_assistant_sweep(integer);
--   drop function public.whatsapp_assistant_forget(text[]);
--   drop function private.whatsapp_assistant_global();
--   drop function public.whatsapp_assistant_cancel_open_drafts(text, uuid);
--   drop function public.whatsapp_assistant_cancel_draft(uuid, text);
--   drop function public.whatsapp_assistant_finish_draft(uuid, text, uuid);
--   drop function public.whatsapp_assistant_claim_draft(uuid, text);
--   drop function public.whatsapp_assistant_create_draft(uuid, text, uuid, jsonb, jsonb, jsonb);
--   drop function public.whatsapp_assistant_reserve_message(uuid, text);
--   drop function public.whatsapp_assistant_set_enabled(uuid, uuid, boolean);
--   drop function public.whatsapp_assistant_settings(uuid, uuid);
--   drop function public.whatsapp_assistant_status(uuid);
--   drop function public.whatsapp_assistant_salon(uuid);
--   drop function public.whatsapp_assistant_salon_by_code(text);
--   drop function public.whatsapp_assistant_finish(uuid, uuid, text, text, integer);
--   drop function public.whatsapp_assistant_begin_reply(uuid, uuid, jsonb);
--   drop function public.whatsapp_assistant_claim(integer);
--   drop function public.whatsapp_assistant_receive(jsonb);
--   drop function private.whatsapp_assistant_draft_settle_stale(uuid);
--   drop function private.whatsapp_assistant_state(uuid);
--   drop function private.whatsapp_assistant_service_guard();
--   drop table public.whatsapp_assistant_drafts, public.whatsapp_assistant_conversations,
--       public.whatsapp_assistant_contacts, public.whatsapp_assistant_inbox;
--   delete from public.client_assistant_usage where channel = 'whatsapp';
--   alter table public.client_assistant_usage drop column phone_hash, drop column channel;
--   alter table public.billing_settings drop column whatsapp_assistant_enabled;
--   alter table public.businesses drop column whatsapp_code, drop column whatsapp_assistant_enabled;
begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Switches and the salon code
-- ---------------------------------------------------------------------------------------------------------------

alter table public.businesses
    add column whatsapp_assistant_enabled boolean not null default false,
    add column whatsapp_code text unique check (whatsapp_code is null or whatsapp_code ~ '^[a-z2-9]{6}$');
comment on column public.businesses.whatsapp_assistant_enabled is
    '«Запись через WhatsApp»: clients book this salon by writing to the Kezek WhatsApp number; owner or platform admin (20261231130000).';
comment on column public.businesses.whatsapp_code is
    'The salon''s code in «#k-<code>» of its wa.me link; set when WhatsApp booking is first turned on, never changed (20261231130000).';

alter table public.billing_settings add column whatsapp_assistant_enabled boolean not null default false;
comment on column public.billing_settings.whatsapp_assistant_enabled is
    'Platform kill switch of «Запись через WhatsApp»: off = no salon answers on WhatsApp, the inbox keeps its old commands (20261231130000).';

-- ---------------------------------------------------------------------------------------------------------------
-- 2. The ledger: one quota for the site and WhatsApp
-- ---------------------------------------------------------------------------------------------------------------

alter table public.client_assistant_usage
    add column channel text not null default 'web' check (channel in ('web', 'whatsapp')),
    add column phone_hash text check (phone_hash is null or phone_hash ~ '^[0-9a-f]{64}$');
create index client_assistant_usage_phone on public.client_assistant_usage (phone_hash, created_at) where phone_hash is not null;
comment on column public.client_assistant_usage.channel is 'web: the salon page chat; whatsapp: «Запись через WhatsApp» (20261231130000).';
comment on column public.client_assistant_usage.phone_hash is
    'WhatsApp messages: HMAC-SHA256 of the sender''s number (never the number); null for the site (20261231130000).';

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Tables
-- ---------------------------------------------------------------------------------------------------------------

create table public.whatsapp_assistant_inbox (
    id uuid primary key default gen_random_uuid(),
    message_id text not null unique check (char_length(message_id) between 1 and 512),
    phone_hash text not null check (phone_hash ~ '^[0-9a-f]{64}$'),
    -- The sender (E.164) and what they sent: only until the message is handled.
    sender text check (sender is null or sender ~ '^\+[0-9]{7,15}$'),
    kind text not null check (kind in ('text', 'button', 'other')),
    message_text text check (message_text is null or char_length(message_text) <= 4096),
    button_id text check (button_id is null or button_id ~ '^wa1:[a-z]:[0-9a-z-]{1,40}$'),
    profile_name text check (profile_name is null or char_length(profile_name) <= 120),
    -- Why the assistant took it (whatsapp_assistant_receive); a code row in the queue makes the number live at once.
    route text not null default 'conversation' check (route in ('code', 'conversation', 'start', 'button', 'reply')),
    provider_timestamp timestamptz not null,
    status text not null default 'pending'
        check (status in ('pending', 'processing', 'done', 'failed', 'ambiguous', 'ignored', 'expired')),
    attempts integer not null default 0 check (attempts between 0 and 5),
    available_at timestamptz not null default now(),
    lease_token uuid,
    lease_until timestamptz,
    -- The replies worked out for this message (sent as they are on a retry, never computed twice); scrubbed at the end.
    replies jsonb check (replies is null or (jsonb_typeof(replies) = 'array' and jsonb_array_length(replies) between 1 and 5
                                             and octet_length(replies::text) <= 32768)),
    reply_started_at timestamptz,
    outcome text check (outcome is null or outcome ~ '^[a-z0-9_]{1,60}$'),
    created_at timestamptz not null default now(),
    completed_at timestamptz
);
create index whatsapp_assistant_inbox_due on public.whatsapp_assistant_inbox (available_at, created_at) where status in ('pending', 'processing');
create index whatsapp_assistant_inbox_phone on public.whatsapp_assistant_inbox (phone_hash, created_at);
create index whatsapp_assistant_inbox_completed on public.whatsapp_assistant_inbox (completed_at) where completed_at is not null;
comment on table public.whatsapp_assistant_inbox is
    'Inbound WhatsApp messages taken by «Запись через WhatsApp»; number and text scrubbed once handled, rows deleted after 30 days. Service role only (20261231130000).';

create table public.whatsapp_assistant_contacts (
    phone_hash text primary key check (phone_hash ~ '^[0-9a-f]{64}$'),
    biz_id uuid references public.businesses(id) on delete set null,
    locale text not null default 'ru' check (locale in ('ru', 'ky', 'en')),
    opted_out_at timestamptz,
    last_inbound_at timestamptz not null default now(),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index whatsapp_assistant_contacts_last on public.whatsapp_assistant_contacts (last_inbound_at);
comment on table public.whatsapp_assistant_contacts is
    'Per WhatsApp number (hash only): the salon the conversation is bound to, STOP, reply language, last inbound time. Deleted 180 days after the last message. Service role only (20261231130000).';

create table public.whatsapp_assistant_conversations (
    phone_hash text not null check (phone_hash ~ '^[0-9a-f]{64}$'),
    biz_id uuid not null references public.businesses(id) on delete cascade,
    messages jsonb not null default '[]'::jsonb
        check (jsonb_typeof(messages) = 'array' and jsonb_array_length(messages) <= 16 and octet_length(messages::text) <= 16384),
    updated_at timestamptz not null default now(),
    primary key (phone_hash, biz_id)
);
create index whatsapp_assistant_conversations_updated on public.whatsapp_assistant_conversations (updated_at);
comment on table public.whatsapp_assistant_conversations is
    'Bounded chat history per WhatsApp number (hash) and salon, so the model keeps the thread; deleted 7 days after the last message. Service role only (20261231130000).';

create table public.whatsapp_assistant_drafts (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null references public.businesses(id) on delete cascade,
    phone_hash text not null check (phone_hash ~ '^[0-9a-f]{64}$'),
    -- The Kezek account that owns the number by verified data at proposal time; null = a guest booking by phone.
    client_id uuid references auth.users(id) on delete cascade,
    payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 8192),
    summary jsonb not null check (jsonb_typeof(summary) = 'object' and octet_length(summary::text) <= 8192),
    -- Guests only: {phone, name, secret}; removed when the draft is finished.
    contact jsonb check (contact is null or (jsonb_typeof(contact) = 'object' and octet_length(contact::text) <= 512)),
    status text not null default 'proposed' check (status in ('proposed', 'confirming', 'confirmed', 'cancelled', 'expired')),
    created_at timestamptz not null default now(),
    expires_at timestamptz not null default now() + interval '30 minutes',
    claimed_at timestamptz,
    finished_at timestamptz,
    booking_id uuid references public.bookings(id) on delete set null
);
create index whatsapp_assistant_drafts_phone on public.whatsapp_assistant_drafts (phone_hash, biz_id, status);
create index whatsapp_assistant_drafts_status on public.whatsapp_assistant_drafts (status, expires_at);
create index whatsapp_assistant_drafts_client on public.whatsapp_assistant_drafts (client_id) where client_id is not null;
create index whatsapp_assistant_drafts_booking on public.whatsapp_assistant_drafts (booking_id) where booking_id is not null;
comment on table public.whatsapp_assistant_drafts is
    'Booking drafts of «Запись через WhatsApp»: proposed by the model, booked only by the client''s «Записаться» button. Service role only (20261231130000).';

alter table public.whatsapp_assistant_inbox enable row level security;
alter table public.whatsapp_assistant_contacts enable row level security;
alter table public.whatsapp_assistant_conversations enable row level security;
alter table public.whatsapp_assistant_drafts enable row level security;
revoke all on table public.whatsapp_assistant_inbox, public.whatsapp_assistant_contacts,
    public.whatsapp_assistant_conversations, public.whatsapp_assistant_drafts from public, anon, authenticated;
grant select, insert, update, delete on table public.whatsapp_assistant_inbox, public.whatsapp_assistant_contacts,
    public.whatsapp_assistant_conversations, public.whatsapp_assistant_drafts to service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Functions
-- ---------------------------------------------------------------------------------------------------------------

create function private.whatsapp_assistant_service_guard()
returns void
language plpgsql
stable
set search_path = pg_catalog
as $$
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'WHATSAPP_ASSISTANT_FORBIDDEN';
    end if;
end;
$$;
revoke all on function private.whatsapp_assistant_service_guard() from public, anon, authenticated;

-- The platform kill switch (billing_settings.whatsapp_assistant_enabled, super-admin).
create function private.whatsapp_assistant_global()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select coalesce((select s.whatsapp_assistant_enabled from public.billing_settings s where s.id), false);
$$;
revoke all on function private.whatsapp_assistant_global() from public, anon, authenticated;

-- The salon side: the platform switch, the salon's toggle, its code, and the client chat quota (shared with the site).
create function private.whatsapp_assistant_state(p_biz uuid)
returns table (global boolean, enabled boolean, approved boolean, code text, in_plan boolean, available boolean)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_quota record;
begin
    select coalesce(s.whatsapp_assistant_enabled, false) into global from public.billing_settings s where s.id;
    global := coalesce(global, false);
    select coalesce(b.whatsapp_assistant_enabled, false), coalesce(b.is_approved, false), b.whatsapp_code
      into enabled, approved, code
      from public.businesses b where b.id = p_biz;
    enabled := coalesce(enabled, false);
    approved := coalesce(approved, false);
    select * into v_quota from private.client_assistant_quota_state(p_biz);
    in_plan := coalesce(v_quota.quota, 0) > 0 and coalesce(v_quota.cost_cap, 0) > 0;
    available := global and enabled and approved and in_plan
        and v_quota.used < v_quota.quota and v_quota.spent < v_quota.cost_cap;
    return next;
end;
$$;
revoke all on function private.whatsapp_assistant_state(uuid) from public, anon, authenticated;

-- The webhook: store the messages the assistant takes. Each message is
--   {message_id, phone_hash, sender, kind: text|button, text, button_id, code, profile_name, provider_timestamp,
--    route: code|conversation|start|button|reply|command|other}
-- The assistant never starts on its own: it takes
--   code          a text with the #k-<code> of a salon taking WhatsApp bookings (or from a live conversation);
--   conversation  free text (not an inbox command) only from a live conversation;
--   reply         a bare «да» / «ок» / «отмена» / «cancel» (inbox grammar, no booking number) only from a live
--                 conversation: there it answers the assistant; the inbox would confirm or cancel a real booking;
--   start         START from a number that sent STOP (or from a live conversation);
--   button        a reply button of ours (wa1:…) from a number that has not sent STOP;
--   command/other never: numbered commands («подтвердить 1», «отмена 2»), «напомни» / «мои записи», «помощь» and
--                 media stay with the inbox even during a live conversation.
-- Live: a number bound to a salon, not STOP-ed, whose last message the assistant handled less than 24 hours ago; or a
-- number whose code message is still queued (pending/processing, under 5 minutes old: the worker has not bound it
-- yet, so the message right after the link is not lost to the inbox).
-- Free text from any other number (a reply to a reminder, a question to support) goes to the inbox exactly as before.
-- An item that does not validate is skipped (it stays with the inbox); a bad batch takes nothing; never an error.
-- A redelivery of a message already taken is answered as taken, also with the switch off, so the inbox never handles
-- it a second time.
create function public.whatsapp_assistant_receive(p_messages jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
set statement_timeout = '4s'
as $$
declare
    v_global boolean;
    v_message jsonb;
    v_taken jsonb := '[]'::jsonb;
    v_stamp timestamptz;
    v_route text;
    v_live boolean;
    v_take boolean;
    v_recent integer;
begin
    perform private.whatsapp_assistant_service_guard();
    if p_messages is null or jsonb_typeof(p_messages) <> 'array' or octet_length(p_messages::text) > 524288 then
        return v_taken;
    end if;
    v_global := private.whatsapp_assistant_global();
    for v_message in select value from jsonb_array_elements(p_messages) limit 100 loop
        if jsonb_typeof(v_message) <> 'object' or coalesce(char_length(v_message ->> 'message_id'), 0) not between 1 and 512 then
            continue;
        end if;
        if exists (select 1 from public.whatsapp_assistant_inbox i where i.message_id = v_message ->> 'message_id') then
            v_taken := v_taken || to_jsonb(v_message ->> 'message_id');
            continue;
        end if;
        if not v_global then
            continue;
        end if;
        v_route := coalesce(v_message ->> 'route', '');
        if v_route not in ('code', 'conversation', 'start', 'button', 'reply')
           or coalesce(v_message ->> 'phone_hash', '') !~ '^[0-9a-f]{64}$'
           or coalesce(v_message ->> 'sender', '') !~ '^\+[0-9]{7,15}$'
           or coalesce(v_message ->> 'kind', '') <> (case when v_route = 'button' then 'button' else 'text' end)
           or (v_route = 'button' and coalesce(v_message ->> 'button_id', '') !~ '^wa1:[a-z]:[0-9a-z-]{1,40}$')
           or (v_route <> 'button' and (v_message ->> 'button_id' is not null or char_length(coalesce(v_message ->> 'text', '')) not between 1 and 4096))
           or (v_route = 'code' and coalesce(v_message ->> 'code', '') !~ '^[a-z2-9]{6}$')
           or char_length(coalesce(v_message ->> 'profile_name', '')) > 120
           or coalesce(v_message ->> 'provider_timestamp', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+(Z|[+-][0-9:]+)$' then
            continue;
        end if;
        begin
            v_stamp := (v_message ->> 'provider_timestamp')::timestamptz;
        exception when others then
            continue;
        end;
        if v_stamp > now() + interval '5 minutes' then
            continue;
        end if;
        select exists (select 1 from public.whatsapp_assistant_contacts c
                        where c.phone_hash = v_message ->> 'phone_hash' and c.biz_id is not null and c.opted_out_at is null
                          and c.last_inbound_at > now() - interval '24 hours')
            or exists (select 1 from public.whatsapp_assistant_inbox i
                        where i.phone_hash = v_message ->> 'phone_hash' and i.route = 'code'
                          and i.status in ('pending', 'processing') and i.created_at > now() - interval '5 minutes')
          into v_live;
        v_take := case v_route
            when 'conversation' then v_live
            when 'reply' then v_live
            when 'code' then v_live or exists (select 1 from public.businesses b
                                                where b.whatsapp_code = v_message ->> 'code' and b.whatsapp_assistant_enabled
                                                  and coalesce(b.is_approved, false))
            when 'start' then v_live or exists (select 1 from public.whatsapp_assistant_contacts c
                                                 where c.phone_hash = v_message ->> 'phone_hash' and c.opted_out_at is not null)
            when 'button' then exists (select 1 from public.whatsapp_assistant_contacts c
                                        where c.phone_hash = v_message ->> 'phone_hash' and c.opted_out_at is null)
            else false end;
        if not v_take then
            continue;
        end if;
        -- A flood from one number: taken (so the old inbox does not answer either) but not handled.
        select count(*)::integer into v_recent from public.whatsapp_assistant_inbox i
         where i.phone_hash = v_message ->> 'phone_hash' and i.created_at > now() - interval '1 minute';
        insert into public.whatsapp_assistant_inbox (message_id, phone_hash, sender, kind, message_text, button_id, profile_name,
                                                     route, provider_timestamp, status, completed_at, outcome)
        values (v_message ->> 'message_id', v_message ->> 'phone_hash',
                case when v_recent < 10 and v_stamp >= now() - interval '24 hours' then v_message ->> 'sender' end,
                v_message ->> 'kind',
                case when v_recent < 10 and v_stamp >= now() - interval '24 hours' then nullif(v_message ->> 'text', '') end,
                v_message ->> 'button_id',
                case when v_recent < 10 and v_stamp >= now() - interval '24 hours' then nullif(v_message ->> 'profile_name', '') end,
                v_route,
                v_stamp,
                case when v_recent >= 10 then 'ignored' when v_stamp < now() - interval '24 hours' then 'expired' else 'pending' end,
                case when v_recent >= 10 or v_stamp < now() - interval '24 hours' then now() end,
                case when v_recent >= 10 then 'flood' when v_stamp < now() - interval '24 hours' then 'window_closed' end)
        on conflict (message_id) do nothing;
        v_taken := v_taken || to_jsonb(v_message ->> 'message_id');
    end loop;
    return v_taken;
end;
$$;

-- The worker: lease due messages, at most one per number at a time (a number's messages are answered in order), the
-- oldest first. Messages past the 24-hour window are closed here without a reply; a reply that may have gone out is
-- never repeated (ambiguous).
create function public.whatsapp_assistant_claim(p_limit integer default 4)
returns table (id uuid, lease_token uuid, attempts integer, phone_hash text, sender text, kind text, message_text text,
               button_id text, profile_name text, provider_timestamp timestamptz, replies jsonb)
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
set statement_timeout = '4s'
as $$
begin
    perform private.whatsapp_assistant_service_guard();
    if p_limit is null or p_limit not between 1 and 10 then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    update public.whatsapp_assistant_inbox i
       set status = case when i.reply_started_at is not null then 'ambiguous'
                         when i.attempts >= 5 then 'failed' else 'expired' end,
           outcome = case when i.reply_started_at is not null then 'reply_outcome_unknown'
                          when i.attempts >= 5 then 'attempts_exhausted' else 'window_closed' end,
           completed_at = now(), lease_token = null, lease_until = null,
           sender = null, message_text = null, profile_name = null, replies = null
     where i.status in ('pending', 'processing')
       and (i.status = 'pending' or i.lease_until <= now())
       and (i.reply_started_at is not null or i.attempts >= 5 or i.provider_timestamp < now() - interval '23 hours 50 minutes');
    -- The platform switch is off: queued messages are closed unanswered (their number and text scrubbed), none leased.
    if not private.whatsapp_assistant_global() then
        update public.whatsapp_assistant_inbox i
           set status = 'ignored', outcome = 'disabled', completed_at = now(), lease_token = null, lease_until = null,
               sender = null, message_text = null, profile_name = null, replies = null
         where i.status = 'pending' or (i.status = 'processing' and i.lease_until <= now() and i.reply_started_at is null);
        return;
    end if;
    return query
    with busy as (
        select distinct b.phone_hash from public.whatsapp_assistant_inbox b
         where b.status = 'processing' and b.lease_until > now()
    ), firsts as (
        select distinct on (c.phone_hash) c.id
          from public.whatsapp_assistant_inbox c
         where c.status in ('pending', 'processing') and (c.status = 'pending' or c.lease_until <= now())
           and c.phone_hash not in (select busy.phone_hash from busy)
         order by c.phone_hash, c.provider_timestamp, c.created_at
    ), candidates as (
        select c.id from public.whatsapp_assistant_inbox c
         where c.id in (select firsts.id from firsts) and c.available_at <= now()
         order by c.created_at
         for update skip locked
         limit p_limit
    )
    update public.whatsapp_assistant_inbox i
       set status = 'processing', attempts = i.attempts + 1, lease_token = gen_random_uuid(),
           lease_until = now() + interval '280 seconds'
      from candidates
     where i.id = candidates.id
    returning i.id, i.lease_token, i.attempts, i.phone_hash, i.sender, i.kind, i.message_text, i.button_id, i.profile_name,
              i.provider_timestamp, i.replies;
end;
$$;

-- Before the replies go out: under the lease and only inside the 24-hour customer-service window. The first call stores
-- the replies; a retry gets the stored ones back (the model is never asked twice). null = the window has closed.
create function public.whatsapp_assistant_begin_reply(p_id uuid, p_token uuid, p_replies jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
set statement_timeout = '4s'
as $$
declare
    v_row public.whatsapp_assistant_inbox;
begin
    perform private.whatsapp_assistant_service_guard();
    select * into v_row from public.whatsapp_assistant_inbox where id = p_id for update;
    if not found or v_row.status <> 'processing' or v_row.lease_token is distinct from p_token or v_row.lease_until <= now() then
        raise exception using errcode = 'P0001', message = 'WHATSAPP_ASSISTANT_LEASE_LOST';
    end if;
    if p_replies is null or jsonb_typeof(p_replies) <> 'array' or jsonb_array_length(p_replies) not between 1 and 5
       or octet_length(p_replies::text) > 32768 then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    if v_row.reply_started_at is not null then
        raise exception using errcode = 'P0001', message = 'WHATSAPP_ASSISTANT_REPLY_STARTED';
    end if;
    if v_row.provider_timestamp < now() - interval '23 hours 55 minutes' then
        return null;
    end if;
    update public.whatsapp_assistant_inbox set reply_started_at = now(), replies = coalesce(replies, p_replies)
     where id = p_id returning replies into v_row.replies;
    return v_row.replies;
end;
$$;

-- done / ignored / failed / ambiguous end the message (number, text, name and replies scrubbed); retry puts it back
-- after p_retry_after seconds unless a reply may already have gone out: after begin_reply only a provider answer that
-- certainly sent nothing (provider_rate_limited, provider_config_missing) may be retried.
create function public.whatsapp_assistant_finish(p_id uuid, p_token uuid, p_status text, p_outcome text, p_retry_after integer default 0)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
set statement_timeout = '4s'
as $$
declare
    v_row public.whatsapp_assistant_inbox;
    v_terminal boolean;
begin
    perform private.whatsapp_assistant_service_guard();
    if p_status is null or p_status not in ('done', 'ignored', 'failed', 'ambiguous', 'retry')
       or p_outcome is null or p_outcome !~ '^[a-z0-9_]{1,60}$'
       or p_retry_after is null or p_retry_after not between 0 and 3600 then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    select * into v_row from public.whatsapp_assistant_inbox where id = p_id for update;
    if not found or v_row.status <> 'processing' or v_row.lease_token is distinct from p_token then
        raise exception using errcode = 'P0001', message = 'WHATSAPP_ASSISTANT_LEASE_LOST';
    end if;
    v_terminal := p_status <> 'retry' or v_row.attempts >= 5
        or (v_row.reply_started_at is not null and p_outcome not in ('provider_rate_limited', 'provider_config_missing'));
    update public.whatsapp_assistant_inbox set
        status = case when not v_terminal then 'pending'
                      when p_status = 'retry' and v_row.reply_started_at is not null
                           and p_outcome not in ('provider_rate_limited', 'provider_config_missing') then 'ambiguous'
                      when p_status = 'retry' then 'failed'
                      else p_status end,
        outcome = case when p_status = 'retry' and v_terminal and v_row.reply_started_at is null then 'attempts_exhausted' else p_outcome end,
        available_at = case when v_terminal then available_at else now() + make_interval(secs => greatest(p_retry_after, 15)) end,
        completed_at = case when v_terminal then now() end,
        lease_token = null, lease_until = null,
        reply_started_at = case when v_terminal then reply_started_at end,
        replies = case when v_terminal then null else replies end,
        sender = case when v_terminal then null else sender end,
        message_text = case when v_terminal then null else message_text end,
        profile_name = case when v_terminal then null else profile_name end
     where id = p_id;
end;
$$;

-- A salon by the code of its link: only while it takes WhatsApp bookings.
create function public.whatsapp_assistant_salon_by_code(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_biz record;
begin
    perform private.whatsapp_assistant_service_guard();
    if p_code is null or p_code !~ '^[a-z2-9]{6}$' then
        return null;
    end if;
    select b.id, b.slug, b.name into v_biz from public.businesses b
     where b.whatsapp_code = p_code and b.whatsapp_assistant_enabled and coalesce(b.is_approved, false)
       and private.whatsapp_assistant_global();
    if not found then
        return null;
    end if;
    return jsonb_build_object('biz_id', v_biz.id, 'slug', v_biz.slug, 'name', v_biz.name, 'code', p_code);
end;
$$;

create function public.whatsapp_assistant_salon(p_biz uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_biz record;
begin
    perform private.whatsapp_assistant_service_guard();
    select b.id, b.slug, b.name, b.whatsapp_code into v_biz from public.businesses b
     where b.id = p_biz and b.whatsapp_assistant_enabled and coalesce(b.is_approved, false)
       and private.whatsapp_assistant_global();
    if not found then
        return null;
    end if;
    return jsonb_build_object('biz_id', v_biz.id, 'slug', v_biz.slug, 'name', v_biz.name, 'code', v_biz.whatsapp_code);
end;
$$;

-- The salon page's «Записаться через WhatsApp»: visibility only (no tariff data).
create function public.whatsapp_assistant_status(p_biz uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_state record;
begin
    perform private.whatsapp_assistant_service_guard();
    if p_biz is null then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    select * into v_state from private.whatsapp_assistant_state(p_biz);
    return jsonb_build_object('global', v_state.global, 'enabled', v_state.global and v_state.enabled and v_state.approved,
                              'available', v_state.available, 'code', v_state.code);
end;
$$;

create function public.whatsapp_assistant_settings(p_biz uuid, p_actor uuid)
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
    select * into v_state from private.whatsapp_assistant_state(p_biz);
    return jsonb_build_object('global', v_state.global, 'enabled', v_state.enabled, 'in_plan', v_state.in_plan,
                              'available', v_state.available, 'code', v_state.code);
end;
$$;

create function public.whatsapp_assistant_set_enabled(p_biz uuid, p_actor uuid, p_enabled boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_state record;
    v_code text;
    v_alphabet constant text := 'abcdefghijkmnpqrstuvwxyz23456789';
begin
    perform private.client_assistant_manager_guard(p_biz, p_actor);
    if p_enabled is null then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    if p_enabled then
        select * into v_state from private.whatsapp_assistant_state(p_biz);
        if not v_state.in_plan then
            raise exception using errcode = 'P0001', message = 'WHATSAPP_ASSISTANT_NOT_IN_PLAN';
        end if;
        perform 1 from public.businesses where id = p_biz for update;
        if v_state.code is null then
            for attempt in 1..20 loop
                select string_agg(substr(v_alphabet, 1 + floor(random() * char_length(v_alphabet))::integer, 1), '')
                  into v_code from generate_series(1, 6);
                exit when not exists (select 1 from public.businesses b where b.whatsapp_code = v_code);
                v_code := null;
            end loop;
            if v_code is null then
                raise exception using errcode = 'P0001', message = 'WHATSAPP_ASSISTANT_CODE_UNAVAILABLE';
            end if;
            update public.businesses set whatsapp_code = v_code where id = p_biz and whatsapp_code is null;
        end if;
    end if;
    update public.businesses set whatsapp_assistant_enabled = p_enabled where id = p_biz;
    return public.whatsapp_assistant_settings(p_biz, p_actor);
end;
$$;

-- One WhatsApp message to the model: the client chat's reservation, keyed by the number's hash instead of an account.
create function public.whatsapp_assistant_reserve_message(p_biz uuid, p_phone_hash text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    c_in_flight_micro_usd constant bigint := 300000;
    c_salon_in_flight constant integer := 3;
    c_client_month constant integer := 30;
    c_client_day constant integer := 20;
    v_wa record;
    v_state record;
    v_id uuid;
    v_reason text;
    v_salon_in_flight integer;
    v_client_busy boolean;
    v_client_month integer;
    v_client_day integer;
begin
    perform private.whatsapp_assistant_service_guard();
    if p_biz is null or p_phone_hash is null or p_phone_hash !~ '^[0-9a-f]{64}$' then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    -- The number first, then the business (the client chat's order: no deadlock).
    perform pg_advisory_xact_lock(hashtextextended('whatsapp_assistant_phone:' || p_phone_hash, 0));
    perform pg_advisory_xact_lock(hashtextextended('client_assistant_quota:' || p_biz::text, 0));

    update public.client_assistant_usage u
       set status = 'failed', settled_at = now(), error_code = 'stale_reservation'
     where u.status = 'reserved' and u.created_at < now() - interval '10 minutes'
       and (u.biz_id = p_biz or u.phone_hash = p_phone_hash);

    select * into v_wa from private.whatsapp_assistant_state(p_biz);
    select * into v_state from private.client_assistant_quota_state(p_biz);
    select count(*)::integer into v_salon_in_flight
      from public.client_assistant_usage u where u.biz_id = p_biz and u.status = 'reserved';
    select exists (select 1 from public.client_assistant_usage u where u.phone_hash = p_phone_hash and u.status = 'reserved')
      into v_client_busy;
    select count(*)::integer into v_client_month
      from public.client_assistant_usage u
     where u.phone_hash = p_phone_hash and u.biz_id = p_biz and u.created_at >= v_state.month_start
       and u.status in ('reserved', 'answered');
    select count(*)::integer into v_client_day
      from public.client_assistant_usage u
     where u.phone_hash = p_phone_hash and u.created_at > now() - interval '24 hours' and u.status in ('reserved', 'answered');
    v_reason := case when not (v_wa.global and v_wa.enabled and v_wa.approved) then 'disabled'
                     when v_client_busy then 'client_busy'
                     when v_state.used >= v_state.quota then 'quota'
                     when v_state.spent + v_salon_in_flight * c_in_flight_micro_usd >= v_state.cost_cap then 'cost_cap'
                     when v_salon_in_flight >= c_salon_in_flight then 'salon_busy'
                     when v_client_month >= c_client_month then 'client_month'
                     when v_client_day >= c_client_day then 'client_day' end;
    if v_reason is not null then
        return jsonb_build_object('allowed', false, 'reason', v_reason);
    end if;
    insert into public.client_assistant_usage (biz_id, client_id, channel, phone_hash)
    values (p_biz, null, 'whatsapp', p_phone_hash) returning id into v_id;
    return jsonb_build_object('allowed', true, 'usage_id', v_id);
end;
$$;

create function public.whatsapp_assistant_create_draft(p_biz uuid, p_phone_hash text, p_client uuid, p_payload jsonb,
                                                       p_summary jsonb, p_contact jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_row public.whatsapp_assistant_drafts;
    v_state record;
begin
    perform private.whatsapp_assistant_service_guard();
    if p_biz is null or p_phone_hash is null or p_phone_hash !~ '^[0-9a-f]{64}$'
       or p_payload is null or jsonb_typeof(p_payload) <> 'object' or octet_length(p_payload::text) > 8192
       or p_summary is null or jsonb_typeof(p_summary) <> 'object' or octet_length(p_summary::text) > 8192
       or (p_client is null) = (p_contact is null)
       or (p_contact is not null and (jsonb_typeof(p_contact) <> 'object' or octet_length(p_contact::text) > 512
            or coalesce(p_contact ->> 'phone', '') !~ '^\+[0-9]{7,15}$'
            or coalesce(p_contact ->> 'secret', '') !~ '^[0-9a-f]{64}$'
            or char_length(coalesce(p_contact ->> 'name', '')) not between 1 and 60))
       or (p_client is not null and not exists (select 1 from auth.users u where u.id = p_client)) then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    select * into v_state from private.whatsapp_assistant_state(p_biz);
    if not (v_state.global and v_state.enabled and v_state.approved) then
        raise exception using errcode = '55000', message = 'WHATSAPP_ASSISTANT_DISABLED';
    end if;
    -- Lazy sweep of this number's drafts in this business.
    update public.whatsapp_assistant_drafts
       set status = 'expired', finished_at = now(), contact = null, summary = summary - 'client'
     where biz_id = p_biz and phone_hash = p_phone_hash and status = 'proposed' and expires_at <= now();
    insert into public.whatsapp_assistant_drafts (biz_id, phone_hash, client_id, payload, summary, contact)
    values (p_biz, p_phone_hash, p_client, p_payload, p_summary, p_contact)
    returning * into v_row;
    return jsonb_build_object('id', v_row.id, 'expires_at', v_row.expires_at);
end;
$$;

-- A 'confirming' draft whose confirm never finished: the booking command's receipt (request id = draft id, the caller
-- hash of the account or of the guest secret) says whether it booked. Booked -> confirmed, else expired; contact gone.
create function private.whatsapp_assistant_draft_settle_stale(p_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_row public.whatsapp_assistant_drafts;
    v_booking uuid;
    v_caller text;
begin
    select * into v_row from public.whatsapp_assistant_drafts where id = p_id and status = 'confirming';
    if not found then
        return null;
    end if;
    v_caller := case when v_row.client_id is not null then 'user:' || v_row.client_id::text
                     when v_row.contact ->> 'secret' is not null then 'guest:' || (v_row.contact ->> 'secret') end;
    if v_caller is not null then
        select r.booking_id into v_booking
          from public.booking_creation_requests r
          join public.bookings b on b.id = r.booking_id
         where r.request_id = v_row.id and r.booking_id is not null
           and r.caller_hash = encode(sha256(convert_to(v_caller, 'UTF8')), 'hex');
    end if;
    update public.whatsapp_assistant_drafts
       set status = case when v_booking is null then 'expired' else 'confirmed' end,
           booking_id = v_booking, finished_at = now(), contact = null, summary = summary - 'client'
     where id = v_row.id;
    if v_booking is null then
        return jsonb_build_object('outcome', 'expired');
    end if;
    return jsonb_build_object('outcome', 'confirmed', 'booking_id', v_booking, 'biz_id', v_row.biz_id);
end;
$$;
revoke all on function private.whatsapp_assistant_draft_settle_stale(uuid) from public, anon, authenticated;

-- «Записаться»: the number's own draft, claimed for one confirm (row lock), as client_assistant_claim_booking_draft.
create function public.whatsapp_assistant_claim_draft(p_id uuid, p_phone_hash text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_row public.whatsapp_assistant_drafts;
    v_settled jsonb;
begin
    perform private.whatsapp_assistant_service_guard();
    if p_id is null or p_phone_hash is null or p_phone_hash !~ '^[0-9a-f]{64}$' then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    select * into v_row from public.whatsapp_assistant_drafts where id = p_id and phone_hash = p_phone_hash for update;
    if not found then
        return jsonb_build_object('outcome', 'not_found');
    end if;
    if v_row.status = 'confirmed' then
        return jsonb_build_object('outcome', 'confirmed', 'booking_id', v_row.booking_id, 'biz_id', v_row.biz_id,
                                  'client_id', v_row.client_id, 'summary', v_row.summary);
    end if;
    if v_row.status = 'cancelled' then
        return jsonb_build_object('outcome', 'cancelled');
    end if;
    if not private.whatsapp_assistant_global() then
        return jsonb_build_object('outcome', 'disabled');
    end if;
    if v_row.status = 'confirming' then
        if v_row.claimed_at > now() - interval '60 seconds' then
            return jsonb_build_object('outcome', 'busy');
        end if;
        if now() > v_row.expires_at + interval '10 minutes' then
            v_settled := private.whatsapp_assistant_draft_settle_stale(v_row.id);
            if v_settled ->> 'outcome' = 'confirmed' then
                return v_settled || jsonb_build_object('client_id', v_row.client_id, 'summary', v_row.summary);
            end if;
            return v_settled;
        end if;
        update public.whatsapp_assistant_drafts set claimed_at = now() where id = v_row.id;
        return jsonb_build_object('outcome', 'claimed', 'retry', true, 'biz_id', v_row.biz_id, 'client_id', v_row.client_id,
                                  'payload', v_row.payload, 'summary', v_row.summary, 'contact', v_row.contact);
    end if;
    if v_row.status = 'expired' or v_row.expires_at <= now() then
        update public.whatsapp_assistant_drafts
           set status = 'expired', finished_at = coalesce(finished_at, now()), contact = null, summary = summary - 'client'
         where id = v_row.id;
        return jsonb_build_object('outcome', 'expired');
    end if;
    update public.whatsapp_assistant_drafts set status = 'confirming', claimed_at = now() where id = v_row.id;
    return jsonb_build_object('outcome', 'claimed', 'retry', false, 'biz_id', v_row.biz_id, 'client_id', v_row.client_id,
                              'payload', v_row.payload, 'summary', v_row.summary, 'contact', v_row.contact);
end;
$$;

create function public.whatsapp_assistant_finish_draft(p_id uuid, p_phone_hash text, p_booking_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_count integer;
begin
    perform private.whatsapp_assistant_service_guard();
    if p_id is null or p_phone_hash is null or p_phone_hash !~ '^[0-9a-f]{64}$' then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    if p_booking_id is not null then
        update public.whatsapp_assistant_drafts
           set status = 'confirmed', booking_id = p_booking_id, finished_at = now(), contact = null, summary = summary - 'client'
         where id = p_id and phone_hash = p_phone_hash and status = 'confirming';
    else
        update public.whatsapp_assistant_drafts
           set status = 'proposed', claimed_at = null
         where id = p_id and phone_hash = p_phone_hash and status = 'confirming';
    end if;
    get diagnostics v_count = row_count;
    return jsonb_build_object('outcome', case when v_count = 1 then (case when p_booking_id is null then 'released' else 'confirmed' end)
                                              else 'not_claimed' end);
end;
$$;

create function public.whatsapp_assistant_cancel_draft(p_id uuid, p_phone_hash text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_row public.whatsapp_assistant_drafts;
begin
    perform private.whatsapp_assistant_service_guard();
    if p_id is null or p_phone_hash is null or p_phone_hash !~ '^[0-9a-f]{64}$' then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    select * into v_row from public.whatsapp_assistant_drafts where id = p_id and phone_hash = p_phone_hash for update;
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
    update public.whatsapp_assistant_drafts set status = 'cancelled', finished_at = now(), contact = null, summary = summary - 'client' where id = v_row.id;
    return jsonb_build_object('outcome', 'cancelled');
end;
$$;

-- A bare «нет», STOP or a salon switch: every open (proposed) draft of the number, in one salon or all.
create function public.whatsapp_assistant_cancel_open_drafts(p_phone_hash text, p_biz uuid default null)
returns integer
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_count integer;
begin
    perform private.whatsapp_assistant_service_guard();
    if p_phone_hash is null or p_phone_hash !~ '^[0-9a-f]{64}$' then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    update public.whatsapp_assistant_drafts
       set status = case when expires_at <= now() then 'expired' else 'cancelled' end, finished_at = now(), contact = null, summary = summary - 'client'
     where phone_hash = p_phone_hash and status = 'proposed' and (p_biz is null or biz_id = p_biz);
    get diagnostics v_count = row_count;
    return v_count;
end;
$$;

-- Account deletion (the account's verified numbers): conversations, the contact row, open drafts and queued texts of
-- these numbers go; finished drafts lose their contact; the ledger keeps the count without the hash.
create function public.whatsapp_assistant_forget(p_phone_hashes text[])
returns integer
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_count integer := 0;
    v_rows integer;
begin
    perform private.whatsapp_assistant_service_guard();
    if p_phone_hashes is null or cardinality(p_phone_hashes) > 20
       or exists (select 1 from unnest(p_phone_hashes) h where h is null or h !~ '^[0-9a-f]{64}$') then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    delete from public.whatsapp_assistant_conversations where phone_hash = any(p_phone_hashes);
    get diagnostics v_rows = row_count; v_count := v_count + v_rows;
    delete from public.whatsapp_assistant_contacts where phone_hash = any(p_phone_hashes);
    get diagnostics v_rows = row_count; v_count := v_count + v_rows;
    -- A draft being confirmed right now keeps what its confirm needs; the sweep finishes it.
    delete from public.whatsapp_assistant_drafts where phone_hash = any(p_phone_hashes) and status <> 'confirming';
    get diagnostics v_rows = row_count; v_count := v_count + v_rows;
    update public.whatsapp_assistant_inbox
       set sender = null, message_text = null, profile_name = null
     where phone_hash = any(p_phone_hashes) and status not in ('pending', 'processing')
       and (sender is not null or message_text is not null or profile_name is not null);
    update public.client_assistant_usage set phone_hash = null where phone_hash = any(p_phone_hashes) and status <> 'reserved';
    return v_count;
end;
$$;

-- Daily data-retention: drafts expire and are settled from the booking receipt, finished drafts go after 30 days,
-- conversations after 7 days without a message, contacts after 180, handled inbox rows after 30 (their text is gone
-- already). Returns the number of rows touched.
create function public.whatsapp_assistant_sweep(p_limit integer default 500)
returns integer
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_count integer := 0;
    v_rows integer;
    v_id uuid;
begin
    perform private.whatsapp_assistant_service_guard();
    if p_limit is null or p_limit not between 1 and 5000 then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    with due as (select id from public.whatsapp_assistant_drafts
                  where status = 'proposed' and expires_at <= now() order by expires_at limit p_limit for update skip locked)
    update public.whatsapp_assistant_drafts d set status = 'expired', finished_at = now(), contact = null, summary = summary - 'client'
      from due where d.id = due.id;
    get diagnostics v_rows = row_count; v_count := v_count + v_rows;
    for v_id in select id from public.whatsapp_assistant_drafts
                 where status = 'confirming' and claimed_at < now() - interval '10 minutes'
                 order by claimed_at limit p_limit for update skip locked loop
        perform private.whatsapp_assistant_draft_settle_stale(v_id);
        v_count := v_count + 1;
    end loop;
    with old as (select id from public.whatsapp_assistant_drafts
                  where status in ('confirmed', 'cancelled', 'expired') and created_at < now() - interval '30 days' limit p_limit)
    delete from public.whatsapp_assistant_drafts d using old where d.id = old.id;
    get diagnostics v_rows = row_count; v_count := v_count + v_rows;
    with old as (select phone_hash, biz_id from public.whatsapp_assistant_conversations
                  where updated_at < now() - interval '7 days' limit p_limit)
    delete from public.whatsapp_assistant_conversations c using old where c.phone_hash = old.phone_hash and c.biz_id = old.biz_id;
    get diagnostics v_rows = row_count; v_count := v_count + v_rows;
    with old as (select phone_hash from public.whatsapp_assistant_contacts
                  where last_inbound_at < now() - interval '180 days' limit p_limit)
    delete from public.whatsapp_assistant_contacts c using old where c.phone_hash = old.phone_hash;
    get diagnostics v_rows = row_count; v_count := v_count + v_rows;
    with old as (select id from public.whatsapp_assistant_inbox
                  where (completed_at < now() - interval '30 days')
                     or (created_at < now() - interval '30 days' and status in ('pending', 'processing')
                         and (lease_until is null or lease_until <= now()))
                  limit p_limit)
    delete from public.whatsapp_assistant_inbox i using old where i.id = old.id;
    get diagnostics v_rows = row_count; v_count := v_count + v_rows;
    return v_count;
end;
$$;

-- The super-admin business card: this month's client chat messages (reserved or answered) by channel.
create function public.client_assistant_channel_usage(p_biz uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_state record;
begin
    perform private.whatsapp_assistant_service_guard();
    if p_biz is null then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    select * into v_state from private.client_assistant_quota_state(p_biz);
    return (select jsonb_build_object(
                'web', count(*) filter (where u.channel = 'web'),
                'whatsapp', count(*) filter (where u.channel = 'whatsapp'))
              from public.client_assistant_usage u
             where u.biz_id = p_biz and u.created_at >= v_state.month_start and u.status in ('reserved', 'answered'));
end;
$$;

revoke all on function public.whatsapp_assistant_receive(jsonb), public.whatsapp_assistant_claim(integer),
    public.whatsapp_assistant_begin_reply(uuid, uuid, jsonb), public.whatsapp_assistant_finish(uuid, uuid, text, text, integer),
    public.whatsapp_assistant_salon_by_code(text), public.whatsapp_assistant_salon(uuid),
    public.whatsapp_assistant_status(uuid), public.whatsapp_assistant_settings(uuid, uuid),
    public.whatsapp_assistant_set_enabled(uuid, uuid, boolean), public.whatsapp_assistant_reserve_message(uuid, text),
    public.whatsapp_assistant_create_draft(uuid, text, uuid, jsonb, jsonb, jsonb), public.whatsapp_assistant_claim_draft(uuid, text),
    public.whatsapp_assistant_finish_draft(uuid, text, uuid), public.whatsapp_assistant_cancel_draft(uuid, text),
    public.whatsapp_assistant_cancel_open_drafts(text, uuid), public.whatsapp_assistant_forget(text[]),
    public.whatsapp_assistant_sweep(integer), public.client_assistant_channel_usage(uuid)
    from public, anon, authenticated;
grant execute on function public.whatsapp_assistant_receive(jsonb), public.whatsapp_assistant_claim(integer),
    public.whatsapp_assistant_begin_reply(uuid, uuid, jsonb), public.whatsapp_assistant_finish(uuid, uuid, text, text, integer),
    public.whatsapp_assistant_salon_by_code(text), public.whatsapp_assistant_salon(uuid),
    public.whatsapp_assistant_status(uuid), public.whatsapp_assistant_settings(uuid, uuid),
    public.whatsapp_assistant_set_enabled(uuid, uuid, boolean), public.whatsapp_assistant_reserve_message(uuid, text),
    public.whatsapp_assistant_create_draft(uuid, text, uuid, jsonb, jsonb, jsonb), public.whatsapp_assistant_claim_draft(uuid, text),
    public.whatsapp_assistant_finish_draft(uuid, text, uuid), public.whatsapp_assistant_cancel_draft(uuid, text),
    public.whatsapp_assistant_cancel_open_drafts(text, uuid), public.whatsapp_assistant_forget(text[]),
    public.whatsapp_assistant_sweep(integer), public.client_assistant_channel_usage(uuid)
    to service_role;

comment on function public.whatsapp_assistant_receive(jsonb) is
    'WhatsApp booking: store the inbound messages the assistant takes; answers their ids. Service role. 20261231130000.';
comment on function public.whatsapp_assistant_claim(integer) is
    'WhatsApp booking: lease due inbound messages, one per number, inside the 24-hour window. Service role. 20261231130000.';
comment on function public.whatsapp_assistant_begin_reply(uuid, uuid, jsonb) is
    'WhatsApp booking: mark the reply as started (once), only inside the 24-hour window. Service role. 20261231130000.';
comment on function public.whatsapp_assistant_finish(uuid, uuid, text, text, integer) is
    'WhatsApp booking: end or retry a leased message; the number and text are scrubbed when it ends. Service role. 20261231130000.';
comment on function public.whatsapp_assistant_salon_by_code(text) is
    'WhatsApp booking: the salon of a link code while it takes WhatsApp bookings. Service role. 20261231130000.';
comment on function public.whatsapp_assistant_salon(uuid) is
    'WhatsApp booking: a salon by id while it takes WhatsApp bookings. Service role. 20261231130000.';
comment on function public.whatsapp_assistant_status(uuid) is
    'WhatsApp booking: {global, enabled, available, code} of a salon, visibility only. Service role. 20261231130000.';
comment on function public.whatsapp_assistant_settings(uuid, uuid) is
    'WhatsApp booking: the salon''s toggle for the settings page. Service role; owner or platform admin. 20261231130000.';
comment on function public.whatsapp_assistant_set_enabled(uuid, uuid, boolean) is
    'WhatsApp booking: turn the salon''s WhatsApp booking on or off (on needs the client chat in the tariff). Service role; owner or platform admin. 20261231130000.';
comment on function public.whatsapp_assistant_reserve_message(uuid, text) is
    'WhatsApp booking: reserve one message of the salon''s client chat quota by phone hash. Service role. 20261231130000.';
comment on function public.whatsapp_assistant_create_draft(uuid, text, uuid, jsonb, jsonb, jsonb) is
    'WhatsApp booking: store a booking draft of a number (30 minutes). Service role. 20261231130000.';
comment on function public.whatsapp_assistant_claim_draft(uuid, text) is
    'WhatsApp booking: claim the number''s own draft for one confirm (row lock). Service role. 20261231130000.';
comment on function public.whatsapp_assistant_finish_draft(uuid, text, uuid) is
    'WhatsApp booking: a claimed draft becomes confirmed with its booking, or proposed again. Service role. 20261231130000.';
comment on function public.whatsapp_assistant_cancel_draft(uuid, text) is
    'WhatsApp booking: cancel the number''s own proposed draft. Service role. 20261231130000.';
comment on function public.whatsapp_assistant_cancel_open_drafts(text, uuid) is
    'WhatsApp booking: cancel every proposed draft of a number (one salon or all). Service role. 20261231130000.';
comment on function public.whatsapp_assistant_forget(text[]) is
    'WhatsApp booking: delete conversations, contacts and open drafts of these numbers (account deletion). Service role. 20261231130000.';
comment on function public.whatsapp_assistant_sweep(integer) is
    'WhatsApp booking: daily retention of drafts, conversations, contacts and inbox rows. Service role. 20261231130000.';
comment on function public.client_assistant_channel_usage(uuid) is
    'Client chat messages of this month by channel (web, whatsapp) for the super-admin card. Service role. 20261231130000.';

-- ---------------------------------------------------------------------------------------------------------------
-- 5. update_billing_settings: + whatsapp_assistant_enabled (the 20261231120000 body otherwise unchanged)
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
            'weekly_digest_monthly_cost_cap_micro_usd', 'whatsapp_assistant_enabled') then
            raise exception using errcode = 'P0001', message = format('BILLING_INVALID_INPUT:%s', v_key);
        end if;
    end loop;
    if p_patch ? 'whatsapp_assistant_enabled' and jsonb_typeof(p_patch -> 'whatsapp_assistant_enabled') <> 'boolean' then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:whatsapp_assistant_enabled';
    end if;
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
        whatsapp_assistant_enabled = coalesce((p_patch ->> 'whatsapp_assistant_enabled')::boolean, s.whatsapp_assistant_enabled),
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
-- 6. The worker every 2 minutes (pg_cron + pg_net, 20261117090000); skipped where pg_cron is not installed. The webhook
--    starts the worker itself after answering Meta; this is the backstop.
-- ---------------------------------------------------------------------------------------------------------------

do $$
begin
    if exists (select 1 from pg_namespace where nspname = 'cron') then
        perform cron.schedule('kezek_whatsapp_assistant', '*/2 * * * *',
            $job$select private.call_cron_endpoint('/api/cron/whatsapp-assistant')$job$);
    end if;
end;
$$;

commit;
