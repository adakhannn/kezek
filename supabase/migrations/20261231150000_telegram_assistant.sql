-- «Запись через Telegram» (docs/assistant/TELEGRAM_ASSISTANT.md): the booking assistant of 20261231130000 in the Kezek
-- Telegram bot. The same tables, the same monthly quota and the same functions, with a channel; nothing is copied.
--
-- The live WhatsApp code never passes p_channel, and every default is 'whatsapp':
--   old code on this database      WhatsApp unchanged, Telegram does not exist;
--   new code on the old database   WhatsApp unchanged, the Telegram calls find no function (PGRST202) and stay off.
-- whatsapp_assistant_receive, _begin_reply, _finish, _finish_draft, _cancel_draft, _cancel_open_drafts, _forget and _sweep are
-- not touched: they work by id or by the sender's hash, which never collides between channels (a different HMAC label).
--
-- 1. Switches, both off: billing_settings.telegram_assistant_enabled (platform, super-admin) and
--    businesses.telegram_assistant_enabled (owner or platform admin). No client grants: businesses is column-granted, so the
--    new column is readable by the service role only.
-- 2. whatsapp_assistant_inbox: channel, provider_seq (Telegram's update_id, orders one person's queue); the checks of sender,
--    button_id, kind and route admit Telegram's values for Telegram rows only.
--    whatsapp_assistant_drafts: channel, contact_requested_at (a guest pressed «Записаться» and was asked for the number),
--    contact_message_id (the inbox message that brought the number: a retry finds its own draft).
--    client_assistant_usage.channel admits 'telegram'.
-- 3. private.booking_chat_global(p_channel) / private.booking_chat_state(p_biz, p_channel); the private.whatsapp_assistant_*
--    versions become wrappers.
-- 4. p_channel text default 'whatsapp' at the end of claim, salon_by_code, salon, status, settings, set_enabled,
--    reserve_message, create_draft and choose_salons. claim filters by it in all its parts, so a worker never leases the other
--    channel's messages and one platform switch never closes the other's queue.
-- 5. In place: claim_draft (contact_required), client_assistant_channel_usage (+ telegram), update_billing_settings
--    (+ telegram_assistant_enabled), private.salon_name_words (more generic words).
--    reserve_message also limits what Telegram strangers may spend of a business's quota in a day (new_chats).
-- 6. telegram_assistant_receive(p_message) and telegram_assistant_share_contact(p_phone_hash, p_contact, p_message).
--
-- Rollback. Normally only the switches: platform switch off, then TELEGRAM_ASSISTANT_ENABLED off, then the code; the schema may
-- stay. The full one, after that, in one transaction:
--   delete from public.whatsapp_assistant_inbox where channel = 'telegram';
--   delete from public.whatsapp_assistant_drafts where channel = 'telegram';
--   delete from public.client_assistant_usage where channel = 'telegram';   -- or: set channel = 'whatsapp' to keep the count
--   drop function public.telegram_assistant_receive(jsonb);
--   drop function public.telegram_assistant_share_contact(text, jsonb, uuid);
--   drop the nine functions of section 4 with their trailing text argument;
--   re-run from 20261231130000: those functions, claim_draft, client_assistant_channel_usage, update_billing_settings,
--       private.whatsapp_assistant_global and private.whatsapp_assistant_state (create or replace), and from
--       20261231140000: choose_salons and private.salon_name_words; then the revoke / grant / comment blocks of both files;
--   drop function private.booking_chat_state(uuid, text);
--   drop function private.booking_chat_global(text);
--   alter table public.whatsapp_assistant_inbox drop constraint whatsapp_assistant_inbox_sender_check,
--       drop constraint whatsapp_assistant_inbox_button_id_check, drop constraint whatsapp_assistant_inbox_kind_check,
--       drop constraint whatsapp_assistant_inbox_route_check;      -- then add the four checks of 20261231130000 back
--   alter table public.whatsapp_assistant_inbox drop column channel, drop column provider_seq;
--   alter table public.whatsapp_assistant_drafts drop column channel, drop column contact_requested_at,
--       drop column contact_message_id;
--   alter table public.client_assistant_usage drop constraint client_assistant_usage_channel_check,
--       add constraint client_assistant_usage_channel_check check (channel in ('web', 'whatsapp'));
--   alter table public.billing_settings drop column telegram_assistant_enabled;
--   alter table public.businesses drop column telegram_assistant_enabled;
begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Switches
-- ---------------------------------------------------------------------------------------------------------------

alter table public.businesses add column telegram_assistant_enabled boolean not null default false;
comment on column public.businesses.telegram_assistant_enabled is
    '«Запись через Telegram»: clients book this business by writing to the Kezek Telegram bot; owner or platform admin (20261231150000).';
comment on column public.businesses.whatsapp_code is
    'The business''s code in its messenger links: «#k-<code>» of the wa.me link and kb1_<code>_<language> of the t.me link; set when the first messenger is turned on, never changed (20261231130000, 20261231150000).';

alter table public.billing_settings add column telegram_assistant_enabled boolean not null default false;
comment on column public.billing_settings.telegram_assistant_enabled is
    'Platform kill switch of «Запись через Telegram»: off = the bot only signs in and links profiles, as before (20261231150000).';

-- ---------------------------------------------------------------------------------------------------------------
-- 2. The channel of a message, a draft and a quota row
-- ---------------------------------------------------------------------------------------------------------------

alter table public.whatsapp_assistant_inbox
    add column channel text not null default 'whatsapp' check (channel in ('whatsapp', 'telegram')),
    add column provider_seq bigint,
    drop constraint whatsapp_assistant_inbox_sender_check,
    drop constraint whatsapp_assistant_inbox_button_id_check,
    drop constraint whatsapp_assistant_inbox_kind_check,
    drop constraint whatsapp_assistant_inbox_route_check,
    add constraint whatsapp_assistant_inbox_sender_check check (sender is null
        or (channel = 'whatsapp' and sender ~ '^\+[0-9]{7,15}$')
        or (channel = 'telegram' and sender ~ '^tg:[0-9]{1,20}$')),
    add constraint whatsapp_assistant_inbox_button_id_check check (button_id is null
        or (channel = 'whatsapp' and button_id ~ '^wa1:[a-z]:[0-9a-z-]{1,40}$')
        or (channel = 'telegram' and button_id ~ '^kb1:[a-z]:[0-9a-z-]{1,40}$')),
    add constraint whatsapp_assistant_inbox_kind_check check (kind in ('text', 'button', 'other')
        or (channel = 'telegram' and kind = 'contact')),
    add constraint whatsapp_assistant_inbox_route_check check (route in ('code', 'conversation', 'start', 'button', 'reply')
        or (channel = 'telegram' and route in ('command', 'contact', 'media')));
comment on column public.whatsapp_assistant_inbox.channel is 'The messenger the message came from; its worker handles only its own (20261231150000).';
comment on column public.whatsapp_assistant_inbox.provider_seq is
    'Telegram''s update_id: the order of one person''s queued messages. Never compared with handled rows: the ids may restart (20261231150000).';
comment on table public.whatsapp_assistant_inbox is
    'Inbound messages taken by the booking assistant (WhatsApp and Telegram); sender, text and a shared number scrubbed once handled, rows deleted after 30 days. Service role only (20261231130000, 20261231150000).';

alter table public.whatsapp_assistant_drafts
    add column channel text not null default 'whatsapp' check (channel in ('whatsapp', 'telegram')),
    add column contact_requested_at timestamptz,
    add column contact_message_id uuid;
comment on column public.whatsapp_assistant_drafts.channel is 'The messenger the draft was proposed in (20261231150000).';
comment on column public.whatsapp_assistant_drafts.contact_requested_at is
    'Telegram guests: «Записаться» was pressed and the number asked for; only such a draft takes a shared number (20261231150000).';
comment on column public.whatsapp_assistant_drafts.contact_message_id is
    'Telegram guests: the inbox message whose number this draft took; the same message handled again finds this draft and no other (20261231150000).';

alter table public.client_assistant_usage
    drop constraint client_assistant_usage_channel_check,
    add constraint client_assistant_usage_channel_check check (channel in ('web', 'whatsapp', 'telegram'));
comment on column public.client_assistant_usage.channel is
    'web: the salon page chat; whatsapp, telegram: the booking assistant in the messenger (20261231130000, 20261231150000).';
comment on column public.client_assistant_usage.phone_hash is
    'Messengers: HMAC-SHA256 of the sender''s number or Telegram id (never the value); null for the site (20261231130000, 20261231150000).';

-- ---------------------------------------------------------------------------------------------------------------
-- 3. The platform switch and the state of a business, by channel
-- ---------------------------------------------------------------------------------------------------------------

create function private.booking_chat_global(p_channel text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select coalesce((select case p_channel when 'whatsapp' then s.whatsapp_assistant_enabled
                                           when 'telegram' then s.telegram_assistant_enabled end
                       from public.billing_settings s where s.id), false);
$$;
revoke all on function private.booking_chat_global(text) from public, anon, authenticated;

-- The platform switch, the business's toggle and code, and the client chat quota (one for the site and the messengers).
create function private.booking_chat_state(p_biz uuid, p_channel text)
returns table (global boolean, enabled boolean, approved boolean, code text, in_plan boolean, available boolean)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_quota record;
begin
    global := private.booking_chat_global(p_channel);
    select coalesce(case p_channel when 'whatsapp' then b.whatsapp_assistant_enabled
                                   when 'telegram' then b.telegram_assistant_enabled end, false),
           coalesce(b.is_approved, false), b.whatsapp_code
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
revoke all on function private.booking_chat_state(uuid, text) from public, anon, authenticated;

create or replace function private.whatsapp_assistant_global()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select private.booking_chat_global('whatsapp');
$$;
revoke all on function private.whatsapp_assistant_global() from public, anon, authenticated;

create or replace function private.whatsapp_assistant_state(p_biz uuid)
returns table (global boolean, enabled boolean, approved boolean, code text, in_plan boolean, available boolean)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    return query select * from private.booking_chat_state(p_biz, 'whatsapp');
end;
$$;
revoke all on function private.whatsapp_assistant_state(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. The functions that gain p_channel. Dropped first: a plain create would leave two overloads and make the old calls
--    ambiguous. A drop loses the grants and the comment: section 7 restores both for every one.
-- ---------------------------------------------------------------------------------------------------------------

drop function public.whatsapp_assistant_claim(integer);
drop function public.whatsapp_assistant_salon_by_code(text);
drop function public.whatsapp_assistant_salon(uuid);
drop function public.whatsapp_assistant_status(uuid);
drop function public.whatsapp_assistant_settings(uuid, uuid);
drop function public.whatsapp_assistant_set_enabled(uuid, uuid, boolean);
drop function public.whatsapp_assistant_reserve_message(uuid, text);
drop function public.whatsapp_assistant_create_draft(uuid, text, uuid, jsonb, jsonb, jsonb);
drop function public.whatsapp_assistant_choose_salons(text, uuid, uuid, text);

create function public.whatsapp_assistant_claim(p_limit integer default 4, p_channel text default 'whatsapp')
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
    if p_channel is null or p_channel not in ('whatsapp', 'telegram') then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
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
     where i.channel = p_channel and i.status in ('pending', 'processing')
       and (i.status = 'pending' or i.lease_until <= now())
       and (i.reply_started_at is not null or i.attempts >= 5 or i.provider_timestamp < now() - interval '23 hours 50 minutes');
    -- The channel's platform switch is off: queued messages are closed unanswered (their number and text scrubbed), none leased.
    if not private.booking_chat_global(p_channel) then
        update public.whatsapp_assistant_inbox i
           set status = 'ignored', outcome = 'disabled', completed_at = now(), lease_token = null, lease_until = null,
               sender = null, message_text = null, profile_name = null, replies = null
         where i.channel = p_channel
           and (i.status = 'pending' or (i.status = 'processing' and i.lease_until <= now() and i.reply_started_at is null));
        return;
    end if;
    return query
    with busy as (
        select distinct b.phone_hash from public.whatsapp_assistant_inbox b
         where b.channel = p_channel and b.status = 'processing' and b.lease_until > now()
    ), firsts as (
        select distinct on (c.phone_hash) c.id
          from public.whatsapp_assistant_inbox c
         where c.channel = p_channel and c.status in ('pending', 'processing') and (c.status = 'pending' or c.lease_until <= now())
           and c.phone_hash not in (select busy.phone_hash from busy)
         order by c.phone_hash, c.provider_seq nulls first, c.provider_timestamp, c.created_at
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

create function public.whatsapp_assistant_salon_by_code(p_code text, p_channel text default 'whatsapp')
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
    if p_channel is null or p_channel not in ('whatsapp', 'telegram') then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    if p_code is null or p_code !~ '^[a-z2-9]{6}$' then
        return null;
    end if;
    select b.id, b.slug, b.name into v_biz from public.businesses b
     where b.whatsapp_code = p_code and case p_channel when 'telegram' then b.telegram_assistant_enabled else b.whatsapp_assistant_enabled end and coalesce(b.is_approved, false)
       and private.booking_chat_global(p_channel);
    if not found then
        return null;
    end if;
    return jsonb_build_object('biz_id', v_biz.id, 'slug', v_biz.slug, 'name', v_biz.name, 'code', p_code);
end;
$$;

create function public.whatsapp_assistant_salon(p_biz uuid, p_channel text default 'whatsapp')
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
    if p_channel is null or p_channel not in ('whatsapp', 'telegram') then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    select b.id, b.slug, b.name, b.whatsapp_code into v_biz from public.businesses b
     where b.id = p_biz and case p_channel when 'telegram' then b.telegram_assistant_enabled else b.whatsapp_assistant_enabled end and coalesce(b.is_approved, false)
       and private.booking_chat_global(p_channel);
    if not found then
        return null;
    end if;
    return jsonb_build_object('biz_id', v_biz.id, 'slug', v_biz.slug, 'name', v_biz.name, 'code', v_biz.whatsapp_code);
end;
$$;

create function public.whatsapp_assistant_status(p_biz uuid, p_channel text default 'whatsapp')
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
    if p_channel is null or p_channel not in ('whatsapp', 'telegram') then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    if p_biz is null then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    select * into v_state from private.booking_chat_state(p_biz, p_channel);
    return jsonb_build_object('global', v_state.global, 'enabled', v_state.global and v_state.enabled and v_state.approved,
                              'available', v_state.available, 'code', v_state.code);
end;
$$;

create function public.whatsapp_assistant_settings(p_biz uuid, p_actor uuid, p_channel text default 'whatsapp')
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
    if p_channel is null or p_channel not in ('whatsapp', 'telegram') then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    select * into v_state from private.booking_chat_state(p_biz, p_channel);
    return jsonb_build_object('global', v_state.global, 'enabled', v_state.enabled, 'in_plan', v_state.in_plan,
                              'available', v_state.available, 'code', v_state.code);
end;
$$;

create function public.whatsapp_assistant_set_enabled(p_biz uuid, p_actor uuid, p_enabled boolean, p_channel text default 'whatsapp')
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
    if p_enabled is null or p_channel is null or p_channel not in ('whatsapp', 'telegram') then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    if p_enabled then
        select * into v_state from private.booking_chat_state(p_biz, p_channel);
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
    if p_channel = 'telegram' then
        update public.businesses set telegram_assistant_enabled = p_enabled where id = p_biz;
    else
        update public.businesses set whatsapp_assistant_enabled = p_enabled where id = p_biz;
    end if;
    return public.whatsapp_assistant_settings(p_biz, p_actor, p_channel);
end;
$$;

create function public.whatsapp_assistant_reserve_message(p_biz uuid, p_phone_hash text, p_channel text default 'whatsapp')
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
    c_new_chats_floor constant integer := 20;
    c_new_chats_share constant numeric := 0.2;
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
    if p_channel is null or p_channel not in ('whatsapp', 'telegram') then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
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

    select * into v_wa from private.booking_chat_state(p_biz, p_channel);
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
    -- A Telegram account costs nothing to make, unlike a WhatsApp number: people who have not booked this business from the chat
    -- may spend a fifth of its monthly quota in 24 hours together (20 messages at least). Those who have booked are not limited.
    if v_reason is null and p_channel = 'telegram'
       and not exists (select 1 from public.whatsapp_assistant_drafts d
                        where d.phone_hash = p_phone_hash and d.biz_id = p_biz and d.status = 'confirmed')
       and (select count(*) from public.client_assistant_usage u
             where u.biz_id = p_biz and u.channel = 'telegram' and u.created_at > now() - interval '24 hours'
               and u.status in ('reserved', 'answered')
               and not exists (select 1 from public.whatsapp_assistant_drafts d
                                where d.phone_hash = u.phone_hash and d.biz_id = p_biz and d.status = 'confirmed'))
           >= greatest(c_new_chats_floor, ceil(v_state.quota * c_new_chats_share)) then
        v_reason := 'new_chats';
    end if;
    if v_reason is not null then
        return jsonb_build_object('allowed', false, 'reason', v_reason);
    end if;
    insert into public.client_assistant_usage (biz_id, client_id, channel, phone_hash)
    values (p_biz, null, p_channel, p_phone_hash) returning id into v_id;
    return jsonb_build_object('allowed', true, 'usage_id', v_id);
end;
$$;

create function public.whatsapp_assistant_create_draft(p_biz uuid, p_phone_hash text, p_client uuid, p_payload jsonb,
                                                       p_summary jsonb, p_contact jsonb,
                                                       p_channel text default 'whatsapp')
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
    if p_channel is null or p_channel not in ('whatsapp', 'telegram') then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    if p_biz is null or p_phone_hash is null or p_phone_hash !~ '^[0-9a-f]{64}$'
       or p_payload is null or jsonb_typeof(p_payload) <> 'object' or octet_length(p_payload::text) > 8192
       or p_summary is null or jsonb_typeof(p_summary) <> 'object' or octet_length(p_summary::text) > 8192
       -- Telegram gives no number: a guest draft may wait for it (claim_draft answers contact_required).
       or (p_client is not null and p_contact is not null)
       or (p_client is null and p_contact is null and p_channel <> 'telegram')
       or (p_contact is not null and (jsonb_typeof(p_contact) <> 'object' or octet_length(p_contact::text) > 512
            or coalesce(p_contact ->> 'phone', '') !~ '^\+[0-9]{7,15}$'
            or coalesce(p_contact ->> 'secret', '') !~ '^[0-9a-f]{64}$'
            or char_length(coalesce(p_contact ->> 'name', '')) not between 1 and 60))
       or (p_client is not null and not exists (select 1 from auth.users u where u.id = p_client)) then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    select * into v_state from private.booking_chat_state(p_biz, p_channel);
    if not (v_state.global and v_state.enabled and v_state.approved) then
        raise exception using errcode = '55000', message = 'WHATSAPP_ASSISTANT_DISABLED';
    end if;
    -- Lazy sweep of this number's drafts in this business.
    update public.whatsapp_assistant_drafts
       set status = 'expired', finished_at = now(), contact = null, summary = summary - 'client'
     where biz_id = p_biz and phone_hash = p_phone_hash and status = 'proposed' and expires_at <= now();
    insert into public.whatsapp_assistant_drafts (biz_id, phone_hash, client_id, payload, summary, contact, channel)
    values (p_biz, p_phone_hash, p_client, p_payload, p_summary, p_contact, p_channel)
    returning * into v_row;
    return jsonb_build_object('id', v_row.id, 'expires_at', v_row.expires_at);
end;
$$;

create function public.whatsapp_assistant_choose_salons(p_phone_hash text, p_client uuid, p_exclude uuid, p_query text,
                                                        p_channel text default 'whatsapp')
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
set statement_timeout = '4s'
as $$
declare
    c_per_hour constant integer := 20;
    c_rows constant integer := 10;
    v_count integer;
    v_query text[];
    v_salons jsonb := '[]'::jsonb;
    v_biz record;
begin
    perform private.whatsapp_assistant_service_guard();
    if p_channel is null or p_channel not in ('whatsapp', 'telegram') then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    if p_phone_hash is null or p_phone_hash !~ '^[0-9a-f]{64}$' or char_length(coalesce(p_query, '')) > 4096 then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    insert into public.whatsapp_assistant_contacts as c (phone_hash, choice_window_at, choice_count)
    values (p_phone_hash, now(), 1)
    on conflict (phone_hash) do update set
        choice_count = case when c.choice_window_at > now() - interval '1 hour' then least(c.choice_count + 1, c_per_hour + 1) else 1 end,
        choice_window_at = case when c.choice_window_at > now() - interval '1 hour' then c.choice_window_at else now() end
    returning c.choice_count into v_count;
    if v_count > c_per_hour then
        return jsonb_build_object('limited', true, 'salons', v_salons);
    end if;
    if not private.booking_chat_global(p_channel) then
        return jsonb_build_object('limited', false, 'salons', v_salons);
    end if;
    if p_query is not null then
        v_query := private.salon_name_words(left(p_query, 100));
        if char_length(array_to_string(v_query, '')) < 2 then
            return jsonb_build_object('limited', false, 'salons', v_salons);
        end if;
    end if;
    for v_biz in
        with past as (
            select k.biz_id, max(k.start_at) as last_at
              from public.bookings k
             where k.client_id = p_client and k.status <> 'cancelled'
             group by k.biz_id
        )
        select b.id, b.name, p.last_at is not null as past,
               coalesce(nullif(btrim(b.address), ''),
                        (select btrim(r.address) from public.branches r
                          where r.biz_id = b.id and r.is_active and btrim(r.address) <> ''
                          order by r.created_at nulls last, r.id limit 1)) as address
          from public.businesses b
          left join past p on p.biz_id = b.id
         cross join lateral (select private.salon_name_words(b.name) as words) n
         where case p_channel when 'telegram' then b.telegram_assistant_enabled else b.whatsapp_assistant_enabled end and coalesce(b.is_approved, false) and b.id is distinct from p_exclude
           and b.name ~ '[^[:space:]]'
           and (v_query is null
                or starts_with(array_to_string(n.words, ''), array_to_string(v_query, ''))
                or not exists (select 1 from unnest(v_query) q
                                where not exists (select 1 from unnest(n.words) w where starts_with(w, q))))
         order by p.last_at desc nulls last, lower(b.name), b.id
    loop
        -- The one availability rule of the channel (the business page button uses it too).
        if (select s.available from private.booking_chat_state(v_biz.id, p_channel) s) then
            v_salons := v_salons || jsonb_build_object('biz_id', v_biz.id, 'name', v_biz.name, 'address', v_biz.address, 'past', v_biz.past);
            exit when jsonb_array_length(v_salons) >= c_rows;
        end if;
    end loop;
    return jsonb_build_object('limited', false, 'salons', v_salons);
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Replaced in place (same signature, the grants stay)
-- ---------------------------------------------------------------------------------------------------------------

-- «Записаться»: a Telegram guest without a number gets contact_required and the draft waits for the number.
create or replace function public.whatsapp_assistant_claim_draft(p_id uuid, p_phone_hash text)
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
    if not private.booking_chat_global(v_row.channel) then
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
    -- A Telegram guest without a number: the press asks for it, the draft stays proposed.
    if v_row.channel = 'telegram' and v_row.client_id is null and v_row.contact is null then
        update public.whatsapp_assistant_drafts set contact_requested_at = now() where id = v_row.id;
        return jsonb_build_object('outcome', 'contact_required', 'biz_id', v_row.biz_id);
    end if;
    update public.whatsapp_assistant_drafts set status = 'confirming', claimed_at = now() where id = v_row.id;
    return jsonb_build_object('outcome', 'claimed', 'retry', false, 'biz_id', v_row.biz_id, 'client_id', v_row.client_id,
                              'payload', v_row.payload, 'summary', v_row.summary, 'contact', v_row.contact);
end;
$$;

-- The super-admin business card: this month's client chat messages by channel.
create or replace function public.client_assistant_channel_usage(p_biz uuid)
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
                'whatsapp', count(*) filter (where u.channel = 'whatsapp'),
                'telegram', count(*) filter (where u.channel = 'telegram'))
              from public.client_assistant_usage u
             where u.biz_id = p_biz and u.created_at >= v_state.month_start and u.status in ('reserved', 'answered'));
end;
$$;

-- The 20261231130000 body with telegram_assistant_enabled.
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
            'weekly_digest_monthly_cost_cap_micro_usd', 'whatsapp_assistant_enabled', 'telegram_assistant_enabled') then
            raise exception using errcode = 'P0001', message = format('BILLING_INVALID_INPUT:%s', v_key);
        end if;
    end loop;
    if p_patch ? 'whatsapp_assistant_enabled' and jsonb_typeof(p_patch -> 'whatsapp_assistant_enabled') <> 'boolean' then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:whatsapp_assistant_enabled';
    end if;
    if p_patch ? 'telegram_assistant_enabled' and jsonb_typeof(p_patch -> 'telegram_assistant_enabled') <> 'boolean' then
        raise exception using errcode = 'P0001', message = 'BILLING_INVALID_INPUT:telegram_assistant_enabled';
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
        telegram_assistant_enabled = coalesce((p_patch ->> 'telegram_assistant_enabled')::boolean, s.telegram_assistant_enabled),
        updated_at = now(),
        updated_by = p_actor
     where s.id
    returning * into v_after;
    perform private.billing_event(null, p_actor, 'settings.updated', jsonb_build_object(
        'before', to_jsonb(v_before), 'after', to_jsonb(v_after)));
    return to_jsonb(v_after);
end;
$$;

-- Search by name: the generic words our texts now use for a business are dropped too, compared after the letter folding
-- («тейлөө» is «тейлоо»). A name or a query made only of such words keeps them, so it is still found.
create or replace function private.salon_name_words(p_text text)
returns text[]
language sql
immutable
set search_path = pg_catalog
as $$
    with words as (
        select w.word, w.n
          from regexp_split_to_table(translate(lower(coalesce(p_text, '')), 'ёңөү', 'еноу'), '[^a-z0-9а-я]+')
               with ordinality as w(word, n)
         where w.word <> ''
    )
    select coalesce(
        (select array_agg(word order by n) from words where word not in ('салон', 'салону', 'салонго', 'salon',
            'заведение', 'заведения', 'тейлоо', 'жайы', 'жер', 'жай', 'business', 'place')),
        (select array_agg(word order by n) from words),
        '{}'::text[]);
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Telegram's own calls
-- ---------------------------------------------------------------------------------------------------------------

-- The webhook: one update of a private chat with the bot, already told apart from the sign-in links and buttons:
--   {message_id: 'tg:<bot id>:<update_id>', provider_seq: update_id, phone_hash, sender: 'tg:<user id>',
--    kind: text|button|contact|other, text (for a contact: the shared number, only when it is the sender's own), button_id,
--    profile_name, provider_timestamp, route: code|command|conversation|button|contact|media}
-- Answers {outcome}:
--   taken       stored, the worker answers;
--   flood       more than 10 messages a minute: stored as handled, not answered;
--   duplicate   already stored (also with the switch off);
--   ignored     STOP (until START or a business link); media outside a live conversation; a contact from a stranger;
--   off         the platform switch is off: the webhook behaves as before this feature;
--   invalid     not such a message.
-- Unlike WhatsApp there is no other reader of the bot's free text, so free text is always taken (the conversation decides:
-- the model only inside 24 hours, otherwise a fixed answer).
create function public.telegram_assistant_receive(p_message jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
set statement_timeout = '4s'
as $$
declare
    v_route text;
    v_kind text;
    v_stamp timestamptz;
    v_recent integer;
    v_contact record;
    v_known boolean;
    v_live boolean;
    v_status text;
    v_rows integer;
begin
    perform private.whatsapp_assistant_service_guard();
    if p_message is null or jsonb_typeof(p_message) <> 'object' or octet_length(p_message::text) > 65536
       or coalesce(p_message ->> 'message_id', '') !~ '^tg:[0-9]{1,20}:[0-9]{1,20}$' then
        return jsonb_build_object('outcome', 'invalid');
    end if;
    if exists (select 1 from public.whatsapp_assistant_inbox i where i.message_id = p_message ->> 'message_id') then
        return jsonb_build_object('outcome', 'duplicate');
    end if;
    if not private.booking_chat_global('telegram') then
        return jsonb_build_object('outcome', 'off');
    end if;
    v_route := coalesce(p_message ->> 'route', '');
    v_kind := case v_route when 'button' then 'button' when 'contact' then 'contact' when 'media' then 'other' else 'text' end;
    if v_route not in ('code', 'command', 'conversation', 'button', 'contact', 'media')
       or coalesce(p_message ->> 'kind', '') <> v_kind
       or coalesce(p_message ->> 'phone_hash', '') !~ '^[0-9a-f]{64}$'
       or coalesce(p_message ->> 'sender', '') !~ '^tg:[0-9]{1,20}$'
       or coalesce(p_message ->> 'provider_seq', '') !~ '^[0-9]{1,18}$'
       or (v_kind = 'button') <> (coalesce(p_message ->> 'button_id', '') ~ '^kb1:[a-z]:[0-9a-z-]{1,40}$')
       or (v_kind <> 'button' and p_message ->> 'button_id' is not null)
       or (v_kind = 'text' and char_length(coalesce(p_message ->> 'text', '')) not between 1 and 4096)
       or (v_kind = 'contact' and p_message ->> 'text' is not null and p_message ->> 'text' !~ '^\+[0-9]{7,15}$')
       or (v_kind in ('button', 'other') and p_message ->> 'text' is not null)
       or char_length(coalesce(p_message ->> 'profile_name', '')) > 120
       or coalesce(p_message ->> 'provider_timestamp', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+(Z|[+-][0-9:]+)$' then
        return jsonb_build_object('outcome', 'invalid');
    end if;
    begin
        v_stamp := (p_message ->> 'provider_timestamp')::timestamptz;
    exception when others then
        return jsonb_build_object('outcome', 'invalid');
    end;
    if v_stamp > now() + interval '5 minutes' then
        return jsonb_build_object('outcome', 'invalid');
    end if;
    select c.biz_id, c.opted_out_at, c.last_inbound_at into v_contact
      from public.whatsapp_assistant_contacts c where c.phone_hash = p_message ->> 'phone_hash';
    v_known := found;
    v_live := v_known and v_contact.biz_id is not null and v_contact.last_inbound_at > now() - interval '24 hours';
    if (v_known and v_contact.opted_out_at is not null and v_route not in ('code', 'command'))
       or (v_route = 'media' and not v_live)
       or (v_route = 'contact' and not v_known) then
        return jsonb_build_object('outcome', 'ignored');
    end if;
    select count(*)::integer into v_recent from public.whatsapp_assistant_inbox i
     where i.phone_hash = p_message ->> 'phone_hash' and i.created_at > now() - interval '1 minute';
    v_status := case when v_recent >= 10 then 'ignored' when v_stamp < now() - interval '24 hours' then 'expired' else 'pending' end;
    insert into public.whatsapp_assistant_inbox (message_id, channel, provider_seq, phone_hash, sender, kind, message_text, button_id,
                                                 profile_name, route, provider_timestamp, status, completed_at, outcome)
    values (p_message ->> 'message_id', 'telegram', (p_message ->> 'provider_seq')::bigint, p_message ->> 'phone_hash',
            case when v_status = 'pending' then p_message ->> 'sender' end,
            v_kind,
            case when v_status = 'pending' then p_message ->> 'text' end,
            p_message ->> 'button_id',
            case when v_status = 'pending' then nullif(p_message ->> 'profile_name', '') end,
            v_route, v_stamp, v_status,
            case when v_status <> 'pending' then now() end,
            case v_status when 'ignored' then 'flood' when 'expired' then 'window_closed' end)
    on conflict (message_id) do nothing;
    get diagnostics v_rows = row_count;
    return jsonb_build_object('outcome', case when v_rows = 0 then 'duplicate' when v_status = 'pending' then 'taken'
                                              when v_status = 'ignored' then 'flood' else 'ignored' end);
end;
$$;

-- The sender's own number, shared with Telegram's button after «Записаться»: attached to the latest open draft that asked
-- for it; the caller then confirms that draft. Never looks for an account. {outcome: attached, id} | {outcome: expired | none}.
-- p_message: the inbox row of the contact. Handled again after a crash it finds the draft it was attached to, whatever became of
-- that draft (the confirm answers «already booked»), and only that one; not attached yet, it is handled as the first time. A draft
-- that has its number takes no other: a second contact never repeats a booking attempt. The latest question counts: when that
-- draft has run out, the number does not go to an older one.
create function public.telegram_assistant_share_contact(p_phone_hash text, p_contact jsonb, p_message uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_id uuid;
    v_open boolean;
begin
    perform private.whatsapp_assistant_service_guard();
    if p_phone_hash is null or p_phone_hash !~ '^[0-9a-f]{64}$' or p_message is null
       or p_contact is null or jsonb_typeof(p_contact) <> 'object' or octet_length(p_contact::text) > 512
       or coalesce(p_contact ->> 'phone', '') !~ '^\+[0-9]{7,15}$'
       or coalesce(p_contact ->> 'secret', '') !~ '^[0-9a-f]{64}$'
       or char_length(coalesce(p_contact ->> 'name', '')) not between 1 and 60 then
        raise exception using errcode = '22023', message = 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID';
    end if;
    select d.id into v_id from public.whatsapp_assistant_drafts d
     where d.phone_hash = p_phone_hash and d.channel = 'telegram' and d.contact_message_id = p_message;
    if found then
        return jsonb_build_object('outcome', 'attached', 'id', v_id);
    end if;
    select d.id, d.status = 'proposed' and d.expires_at > now() into v_id, v_open from public.whatsapp_assistant_drafts d
     where d.phone_hash = p_phone_hash and d.channel = 'telegram' and d.client_id is null and d.contact is null
       and d.contact_message_id is null and d.contact_requested_at > now() - interval '24 hours' and d.status in ('proposed', 'expired')
     order by d.contact_requested_at desc limit 1
     for update;
    if not found then
        return jsonb_build_object('outcome', 'none');
    end if;
    if not v_open then
        return jsonb_build_object('outcome', 'expired');
    end if;
    update public.whatsapp_assistant_drafts set contact = p_contact, contact_message_id = p_message where id = v_id;
    return jsonb_build_object('outcome', 'attached', 'id', v_id);
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- 7. Grants and comments of every function created above: the service role only
-- ---------------------------------------------------------------------------------------------------------------

revoke all on function public.whatsapp_assistant_claim(integer, text),
    public.whatsapp_assistant_salon_by_code(text, text),
    public.whatsapp_assistant_salon(uuid, text),
    public.whatsapp_assistant_status(uuid, text),
    public.whatsapp_assistant_settings(uuid, uuid, text),
    public.whatsapp_assistant_set_enabled(uuid, uuid, boolean, text),
    public.whatsapp_assistant_reserve_message(uuid, text, text),
    public.whatsapp_assistant_create_draft(uuid, text, uuid, jsonb, jsonb, jsonb, text),
    public.whatsapp_assistant_choose_salons(text, uuid, uuid, text, text),
    public.whatsapp_assistant_claim_draft(uuid, text),
    public.client_assistant_channel_usage(uuid),
    public.telegram_assistant_receive(jsonb),
    public.telegram_assistant_share_contact(text, jsonb, uuid)
    from public, anon, authenticated;
grant execute on function public.whatsapp_assistant_claim(integer, text),
    public.whatsapp_assistant_salon_by_code(text, text),
    public.whatsapp_assistant_salon(uuid, text),
    public.whatsapp_assistant_status(uuid, text),
    public.whatsapp_assistant_settings(uuid, uuid, text),
    public.whatsapp_assistant_set_enabled(uuid, uuid, boolean, text),
    public.whatsapp_assistant_reserve_message(uuid, text, text),
    public.whatsapp_assistant_create_draft(uuid, text, uuid, jsonb, jsonb, jsonb, text),
    public.whatsapp_assistant_choose_salons(text, uuid, uuid, text, text),
    public.whatsapp_assistant_claim_draft(uuid, text),
    public.client_assistant_channel_usage(uuid),
    public.telegram_assistant_receive(jsonb),
    public.telegram_assistant_share_contact(text, jsonb, uuid)
    to service_role;
revoke all on function private.salon_name_words(text) from public, anon, authenticated;

comment on function public.whatsapp_assistant_claim(integer, text) is
    'Booking assistant: lease due inbound messages of one channel, one per sender, inside the 24-hour window. Service role. 20261231150000.';
comment on function public.whatsapp_assistant_salon_by_code(text, text) is
    'Booking assistant: the business of a link code while it takes bookings in the channel. Service role. 20261231150000.';
comment on function public.whatsapp_assistant_salon(uuid, text) is
    'Booking assistant: a business by id while it takes bookings in the channel. Service role. 20261231150000.';
comment on function public.whatsapp_assistant_status(uuid, text) is
    'Booking assistant: {global, enabled, available, code} of a business in a channel, visibility only. Service role. 20261231150000.';
comment on function public.whatsapp_assistant_settings(uuid, uuid, text) is
    'Booking assistant: the business''s toggle of a channel for the settings page. Service role; owner or platform admin. 20261231150000.';
comment on function public.whatsapp_assistant_set_enabled(uuid, uuid, boolean, text) is
    'Booking assistant: turn a channel of the business on or off (on needs the client chat in the tariff). Service role; owner or platform admin. 20261231150000.';
comment on function public.whatsapp_assistant_reserve_message(uuid, text, text) is
    'Booking assistant: reserve one message of the business''s client chat quota by the sender''s hash. Service role. 20261231150000.';
comment on function public.whatsapp_assistant_create_draft(uuid, text, uuid, jsonb, jsonb, jsonb, text) is
    'Booking assistant: store a booking draft of a sender (30 minutes); only Telegram may have neither account nor number. Service role. 20261231150000.';
comment on function public.whatsapp_assistant_choose_salons(text, uuid, uuid, text, text) is
    'Booking assistant: up to 10 businesses that take bookings in the channel now, for a list or a search by name; 20 calls an hour per sender. Service role. 20261231150000.';
comment on function public.whatsapp_assistant_claim_draft(uuid, text) is
    'Booking assistant: claim the sender''s own draft for one confirm (row lock); contact_required = a Telegram guest must share the number first. Service role. 20261231150000.';
comment on function public.client_assistant_channel_usage(uuid) is
    'Client chat messages of this month by channel (web, whatsapp, telegram) for the super-admin card. Service role. 20261231150000.';
comment on function public.telegram_assistant_receive(jsonb) is
    'Telegram booking: store one update the assistant takes; answers {outcome}. Service role. 20261231150000.';
comment on function public.telegram_assistant_share_contact(text, jsonb, uuid) is
    'Telegram booking: attach the sender''s own shared number to their latest draft that asked for it. Service role. 20261231150000.';

notify pgrst, 'reload schema';

commit;
