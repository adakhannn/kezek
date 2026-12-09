-- Return reminders («Пора вернуться»; owner-facing «Напоминания о повторном визите»), part 1 of 2: columns,
-- tables and indexes (return reminders CONTRACT §2B, SPEC B, owner decision of 10 December 2026). The functions
-- are in 20261226090200.
--
-- When the term since a client's last completed visit (`paid`) in a business has passed, the client gets one
-- message at 11:00 business time (push, else Telegram, else WhatsApp) with a link /rr/<token>: «Записаться» and
-- «Больше не напоминать». Nothing is sent until the website sets RETURN_REMINDERS_ENABLED.
--
-- Data
--   businesses.return_reminders_enabled       the owner's switch (default on);
--   businesses.return_reminders_default_days  the business term, 7..365 or NULL = «Только по срокам услуг» (30);
--   businesses.return_reminders_enabled_at    launch anchor: only due dates from this moment on are sent (existing
--                                             rows get the migration time; re-enabling resets it). All three are
--                                             server-only (private.guard_server_only_columns).
--   services.return_reminder_mode / return_after_days  per service group ('business' | 'days' + 7..365 | 'off');
--                                             a new copy of a group inherits the group's setting (BEFORE INSERT
--                                             trigger private.services_inherit_return_reminder).
--   return_reminder_opt_outs                  by account (client_id) or guest E.164 phone, per business or all
--                                             (biz_id NULL). The profile switch is the (client_id, NULL) row.
--   return_reminder_tokens                    SHA-256 of the /rr/<token> links, bound to the cycle's anchor visit.
--   booking_notification_outbox               event_type 'return_reminder'; at most one per anchor booking (one
--                                             reminder per cycle, partial unique index).
--   private.return_reminder_scan_state        the 10-minute guard of the due scan.
-- The opt-out and token tables are service-role only (RLS on, no policies, no client grants).
--
-- Rollback (after 20261226090200's rollback):
--   delete from public.booking_notification_outbox where event_type = 'return_reminder' (deliveries cascade);
--   restore booking_notification_outbox_event_type_check of 20261213090100 (without 'return_reminder');
--   drop index public.booking_notification_outbox_return_cycle_uq, public.booking_notification_outbox_return_sent_idx,
--   public.bookings_paid_guest_phone_idx, public.bookings_paid_client_biz_idx;
--   drop table public.return_reminder_tokens, public.return_reminder_opt_outs, private.return_reminder_scan_state;
--   drop trigger services_inherit_return_reminder on public.services; drop function
--   private.services_inherit_return_reminder(); alter table public.services drop constraint
--   services_return_reminder_days_check, drop column return_reminder_mode, drop column return_after_days;
--   drop trigger businesses_guard_return_reminder_columns on public.businesses; alter table public.businesses drop
--   column return_reminders_enabled, drop column return_reminders_default_days, drop column return_reminders_enabled_at;
--   then `supabase migration repair --status reverted 20261226090200 20261226090100`, regenerate
--   apps/web/src/types/supabase.ts and the function catalog. Re-running this file changes nothing.
begin;
set local lock_timeout = '5s';

create schema if not exists private;

-- ---------------------------------------------------------------- businesses
alter table public.businesses
    add column if not exists return_reminders_enabled boolean not null default true,
    add column if not exists return_reminders_default_days integer default 30
        check (return_reminders_default_days is null or return_reminders_default_days between 7 and 365),
    add column if not exists return_reminders_enabled_at timestamptz default now();
comment on column public.businesses.return_reminders_enabled is
    'Return reminders («Напоминания о повторном визите», docs/RETURN_REMINDERS.md). Written only by update_return_reminder_settings.';
comment on column public.businesses.return_reminders_default_days is
    'The business term of return reminders in days (7..365); NULL = only service terms. Written only by update_return_reminder_settings.';
comment on column public.businesses.return_reminders_enabled_at is
    'When return reminders were (re)enabled: only due dates from then on are sent. Written only by update_return_reminder_settings.';
drop trigger if exists businesses_guard_return_reminder_columns on public.businesses;
create trigger businesses_guard_return_reminder_columns before insert or update on public.businesses
    for each row execute function private.guard_server_only_columns(
        'return_reminders_enabled=true', 'return_reminders_default_days=30', 'return_reminders_enabled_at');

-- ---------------------------------------------------------------- services
alter table public.services
    add column if not exists return_reminder_mode text not null default 'business'
        check (return_reminder_mode in ('business', 'days', 'off')),
    add column if not exists return_after_days integer
        check (return_after_days is null or return_after_days between 7 and 365);
do $$
begin
    if not exists (select 1 from pg_constraint where conrelid = 'public.services'::regclass
                    and conname = 'services_return_reminder_days_check') then
        alter table public.services add constraint services_return_reminder_days_check
            check ((return_reminder_mode = 'days') = (return_after_days is not null));
    end if;
end $$;
comment on column public.services.return_reminder_mode is
    'Return reminder of the service group: business = the business term, days = return_after_days, off = never. Same in every copy (set_service_group_return_reminder).';

-- A new copy of a service group (a branch added in the editor, or a new service with an existing name) gets the
-- group's setting, so the group stays uniform without changing update_service_group.
create or replace function private.services_inherit_return_reminder()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_mode text;
    v_days integer;
begin
    if new.return_reminder_mode = 'business' and new.return_after_days is null then
        select s.return_reminder_mode, s.return_after_days into v_mode, v_days
          from public.services s
         where s.biz_id = new.biz_id and s.name_ru = new.name_ru and s.id <> new.id
         order by s.id
         limit 1;
        if found then
            new.return_reminder_mode := v_mode;
            new.return_after_days := v_days;
        end if;
    end if;
    return new;
end;
$$;
revoke all on function private.services_inherit_return_reminder() from public, anon, authenticated;
drop trigger if exists services_inherit_return_reminder on public.services;
create trigger services_inherit_return_reminder before insert on public.services
    for each row execute function private.services_inherit_return_reminder();

-- ---------------------------------------------------------------- opt-outs and links
create table if not exists public.return_reminder_opt_outs (
    id         uuid primary key default gen_random_uuid(),
    client_id  uuid references auth.users(id) on delete cascade,
    phone      text check (phone ~ '^\+[1-9][0-9]{7,14}$'),
    biz_id     uuid references public.businesses(id) on delete cascade,
    created_at timestamptz not null default now(),
    check (num_nonnulls(client_id, phone) = 1)
);
create unique index if not exists return_reminder_opt_outs_client_uq on public.return_reminder_opt_outs
    (client_id, coalesce(biz_id, '00000000-0000-0000-0000-000000000000'::uuid)) where client_id is not null;
create unique index if not exists return_reminder_opt_outs_phone_uq on public.return_reminder_opt_outs
    (phone, coalesce(biz_id, '00000000-0000-0000-0000-000000000000'::uuid)) where phone is not null;
create index if not exists return_reminder_opt_outs_biz_idx on public.return_reminder_opt_outs (biz_id) where biz_id is not null;
alter table public.return_reminder_opt_outs enable row level security;
comment on table public.return_reminder_opt_outs is
    '«Больше не напоминать» of return reminders: an account or guest E.164 phone, one business or all (biz_id NULL; the profile switch). Definer functions only.';

create table if not exists public.return_reminder_tokens (
    token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
    booking_id uuid not null references public.bookings(id) on delete cascade,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null,
    check (expires_at > created_at)
);
create index if not exists return_reminder_tokens_booking_idx on public.return_reminder_tokens (booking_id);
create index if not exists return_reminder_tokens_expires_idx on public.return_reminder_tokens (expires_at);
alter table public.return_reminder_tokens enable row level security;
comment on table public.return_reminder_tokens is
    'Return reminder links /rr/<token> (docs/RETURN_REMINDERS.md): SHA-256 of the token, the anchor visit, 30 days. Definer functions only.';

revoke all on table public.return_reminder_opt_outs, public.return_reminder_tokens from public, anon, authenticated, service_role;
grant select on table public.return_reminder_opt_outs, public.return_reminder_tokens to service_role;

-- ---------------------------------------------------------------- outbox
alter table public.booking_notification_outbox drop constraint if exists booking_notification_outbox_event_type_check;
alter table public.booking_notification_outbox add constraint booking_notification_outbox_event_type_check
    check (event_type in ('hold','confirm','cancel','reminder_24h','reminder_2h','review_request','review_reminder',
                          'queue_joined','queue_next','queue_called','queue_closed','return_reminder'));
-- One reminder per cycle (the anchor visit), whatever its revision.
create unique index if not exists booking_notification_outbox_return_cycle_uq
    on public.booking_notification_outbox (booking_id) where event_type = 'return_reminder';
-- The throttles and the owner's numbers read sent reminders by time.
create index if not exists booking_notification_outbox_return_sent_idx
    on public.booking_notification_outbox (completed_at) where event_type = 'return_reminder' and status = 'sent';

-- ---------------------------------------------------------------- bookings: the cycle lookups
-- Guests (no account): the latest paid visit and the rhythm by business and E.164 phone.
create index if not exists bookings_paid_guest_phone_idx on public.bookings
    (biz_id, public.normalize_booking_phone(client_phone), start_at desc) where status = 'paid' and client_id is null;
-- Accounts: the latest paid visit and the rhythm by business and client.
create index if not exists bookings_paid_client_biz_idx on public.bookings
    (client_id, biz_id, start_at desc) where status = 'paid' and client_id is not null;

-- ---------------------------------------------------------------- the scan guard
create table if not exists private.return_reminder_scan_state (
    id integer primary key check (id = 1),
    last_scan_at timestamptz not null
);
insert into private.return_reminder_scan_state values (1, '-infinity') on conflict do nothing;
revoke all on table private.return_reminder_scan_state from public, anon, authenticated, service_role;

commit;
