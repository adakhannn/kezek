-- The shared laptop of a salon, «Ресепшен» (step 4 of docs/design/ADMIN_AND_RECEPTION.md, rules in docs/RECEPTION_DESK.md).
-- The laptop is not an account: it holds a random key in a cookie, the database holds sha256 of it. A person opens the screen with their own PIN.
--
-- 1. Tables, all RLS on, no policies, no grants, used only by the functions below:
--      desk_businesses   the businesses that have the desk at all. Empty after this file: nobody is affected until a platform admin adds one.
--      desk_devices, desk_device_keys   laptops of a branch and the hashes of their keys (the current one, the next one, the replaced ones).
--      desk_pairings     a code shown on a new laptop, 10 minutes, once.
--      desk_people       who works at the desk of a branch by the owner's choice. Administrators of the branch are there without a row.
--      desk_pins         one PIN of a person in a business: a slow hash peppered by the server (DESK_PIN_SECRET), and the wrong attempts.
--      desk_unlocks      every attempt and every open screen: who, where, from when to when. The wrong PINs of a person in a day are counted here.
--      desk_log          what was changed, and the letters to the owner about it: written in the same transaction, sent and repeated by the site.
-- 2. public.desk_command: the one door to the booking commands. It checks the device, the branch, the person and the open screen, takes the
--    business, the branch and the author from there and never from the request, calls the existing command, and checks everything again before
--    the commit under the locks of the device and of the unlock. The second check is the binding one: whatever was revoked while the command
--    waited for a master's row refuses it, and nothing of it stays. It comes last because every booking command and a dismissal lock the
--    master's card first; taking the desk rows before that would make a dismissal and a booking wait for each other in a circle.
-- 3. private.desk_actor: the number of the unlock is put into the transaction, and the checks of access (booking_team_access,
--    _internal_booking_actor_allowed, «Пришёл», the free times) look it up in desk_unlocks. A number that is not there gives nothing.
-- 4. booking_events: via 'desk' and desk_device_id, filled by a trigger from the same verified unlock. business_admin_log is used as it is
--    for an opened number: one log and one limit with the administrators.
-- 5. Triggers: a closed staff card takes the PIN, the place at the desk and the open screen; so does a removed administrator.
--
-- Bodies changed: booking_team_access, _internal_booking_actor_allowed, online_hidden_staff (of 20261231300000) + one condition each;
-- mark_booking_attendance_command (of 20261231300000) + the desk next to the administrator. Nothing else of the existing schema changes.
--
-- ORDER: after 20261231300000 and 20261231310000; this file first, then the site. The old site on this database works and does not see any of it.
-- The new site on the old database: without DESK_PIN_SECRET the feature is off; with it the owner's block says it could not load.
-- Locks, until commit: ACCESS EXCLUSIVE on booking_events (a column, a check that scans its rows, a trigger; milliseconds), SHARE ROW EXCLUSIVE
-- on staff and branch_admins (create trigger), on auth.users, businesses, branches (foreign keys of empty tables). lock_timeout 800 ms
-- (supabase/APPLY_MIGRATIONS.md): if busy, the file rolls back whole, run it again.
--
-- To switch everything off without a rollback: delete from public.desk_businesses; (every device is refused on its next request), or remove
-- DESK_PIN_SECRET from the site.
-- Rollback: the site first, then in one transaction
--   re-run booking_team_access, _internal_booking_actor_allowed, online_hidden_staff and mark_booking_attendance_command of 20261231300000;
--   drop trigger staff_rights_follow_desk on public.staff; drop trigger desk_rights_follow_admin on public.branch_admins;
--   drop trigger desk_rights_follow_person on public.desk_people;
--   drop trigger booking_events_desk on public.booking_events;
--   drop function public.desk_session(text, text, text), public.desk_notices_claim(integer), public.desk_notice_sent(uuid), public.desk_context(text, uuid), public.desk_activity(text, uuid), public.desk_lock(text, uuid),
--     public.desk_locked_day(text, date), public.desk_command(text, uuid, text, jsonb), public.desk_pair_start(text, text), public.desk_pair_claim(text, text),
--     public.desk_pair_preview(uuid, uuid, text), public.desk_pair_approve(uuid, uuid, text, uuid, text), public.desk_overview(uuid, uuid, text),
--     public.desk_device_change(uuid, uuid, uuid, text, text), public.set_desk_people(uuid, uuid, uuid, uuid[], boolean), public.reset_desk_pin(uuid, uuid, uuid),
--     public.set_desk_pin(uuid, uuid, text, text), public.desk_pin_places(uuid, text), public.desk_pin_attempt(text, uuid, text), public.desk_pin_result(text, uuid, boolean),
--     public.set_desk_enabled(uuid, uuid, boolean), public.desk_enabled(uuid);
--   update public.booking_events set via = 'cabinet' where via = 'desk'; alter table public.booking_events drop column desk_device_id,
--     drop constraint booking_events_via_check, add constraint booking_events_via_check check (via in ('client', 'cabinet', 'whatsapp', 'queue', 'shift', 'job'));
--   drop function private.desk_event(), private.staff_rights_follow_desk(), private.desk_rights_follow(), private.desk_end(text, uuid, boolean),
--     private.desk_begin(text, uuid), private.desk_device(text), private.desk_unlock_open(public.desk_unlocks), private.desk_actor(uuid, uuid),
--     private.desk_free_times(uuid), private.desk_block(uuid, uuid), private.desk_wrong_today(public.desk_pins, uuid), private.desk_person(uuid, uuid), private.desk_pin_state(uuid, uuid, text), private.desk_owner(uuid, uuid);
--   drop table public.desk_log, public.desk_unlocks, public.desk_pins, public.desk_people, public.desk_pairings, public.desk_device_keys, public.desk_devices,
--     public.desk_businesses; (after the functions, which return their rows)
--   then supabase migration repair --status reverted 20261231320000. Who worked «у стойки» is lost; the authors themselves stay.
--
-- Probe after applying: scripts/sql/probe-reception-desk.sql (synthetic rows only, always rolled back).
begin;
set local lock_timeout = '800ms'; -- below deadlock_timeout: the migration gives way first, not a user's command
set local statement_timeout = '30s';

-- ---------------------------------------------------------------- 1. tables
create table public.desk_businesses (
    biz_id uuid primary key references public.businesses(id) on delete cascade,
    enabled_by uuid references auth.users(id) on delete set null,
    enabled_at timestamptz not null default now()
);
comment on table public.desk_businesses is
    'Businesses that have the reception desk (docs/RECEPTION_DESK.md). A row is the flag; set by a platform admin (set_desk_enabled) or by SQL. 20261231320000.';
create index desk_businesses_enabled_by on public.desk_businesses(enabled_by) where enabled_by is not null;

create table public.desk_devices (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null references public.businesses(id) on delete cascade,
    branch_id uuid not null references public.branches(id) on delete cascade,
    name text not null check (length(btrim(name)) between 1 and 60),
    connected_by uuid references auth.users(id) on delete set null,
    connected_at timestamptz not null default now(),
    last_seen_at timestamptz not null default now(),
    revoked_at timestamptz,
    revoked_by uuid references auth.users(id) on delete set null,
    revoke_reason text check (revoke_reason in ('owner', 'key_copied', 'expired')),
    blocked_at timestamptz,
    wrong_day date,
    wrong_count integer not null default 0,
    check ((revoked_at is null) = (revoke_reason is null))
);
comment on table public.desk_devices is
    'Laptops of the reception desk. Not accounts: a device has only the rights of private.desk_device. blocked_at: too many wrong PINs, until the owner allows it. 20261231320000.';
create index desk_devices_branch on public.desk_devices(branch_id) where revoked_at is null;
create index desk_devices_biz on public.desk_devices(biz_id, connected_at desc);
create index desk_devices_connected_by on public.desk_devices(connected_by) where connected_by is not null;
create index desk_devices_revoked_by on public.desk_devices(revoked_by) where revoked_by is not null;

create table public.desk_device_keys (
    key_hash text primary key check (key_hash ~ '^[0-9a-f]{64}$'),
    device_id uuid not null references public.desk_devices(id) on delete cascade,
    issued_at timestamptz not null default now(),
    used_at timestamptz,
    replaced_at timestamptz
);
comment on table public.desk_device_keys is
    'sha256 of the keys of a device: the current one, the next one until it is first used, and the replaced ones, so that a copied old key is recognised. 20261231320000.';
create index desk_device_keys_device on public.desk_device_keys(device_id);

create table public.desk_pairings (
    claim_hash text primary key check (claim_hash ~ '^[0-9a-f]{64}$'),
    code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
    created_at timestamptz not null default now(),
    asked_at timestamptz not null default now(),
    expires_at timestamptz not null default now() + interval '10 minutes',
    biz_id uuid references public.businesses(id) on delete cascade,
    branch_id uuid references public.branches(id) on delete cascade,
    name text,
    approved_by uuid references auth.users(id) on delete cascade,
    approved_at timestamptz,
    device_id uuid references public.desk_devices(id) on delete cascade
);
comment on table public.desk_pairings is
    'A new laptop waits for the owner: keyed hashes of the code on its screen and of the secret it keeps. Lives for an hour at most. 20261231320000.';
create index desk_pairings_expires on public.desk_pairings(expires_at);
create index desk_pairings_waiting on public.desk_pairings(asked_at) where approved_at is null;
create index desk_pairings_biz on public.desk_pairings(biz_id) where biz_id is not null;
create index desk_pairings_branch on public.desk_pairings(branch_id) where branch_id is not null;
create index desk_pairings_approved_by on public.desk_pairings(approved_by) where approved_by is not null;
create index desk_pairings_device on public.desk_pairings(device_id) where device_id is not null;

create table public.desk_people (
    branch_id uuid not null references public.branches(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    added_by uuid references auth.users(id) on delete set null,
    added_at timestamptz not null default now(),
    primary key (branch_id, user_id)
);
comment on table public.desk_people is
    'Who may work at the desk of a branch by the owner''s choice. An administrator of the branch needs no row. 20261231320000.';
create index desk_people_user on public.desk_people(user_id);
create index desk_people_added_by on public.desk_people(added_by) where added_by is not null;

create table public.desk_pins (
    biz_id uuid not null references public.businesses(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    pin_hash text not null check (length(pin_hash) between 40 and 300),
    secret_label text not null check (secret_label ~ '^[0-9a-f]{12}$'),
    set_at timestamptz not null default clock_timestamp(),
    failures integer not null default 0,
    paused_until timestamptz,
    closed_at timestamptz,
    primary key (biz_id, user_id)
);
comment on table public.desk_pins is
    'PIN of a person at the desks of one business: a slow hash peppered with the server''s DESK_PIN_SECRET, never the PIN. secret_label: which secret it was made with. failures grows before the check. 20261231320000.';
create index desk_pins_user on public.desk_pins(user_id);

create table public.desk_unlocks (
    id uuid primary key default gen_random_uuid(),
    device_id uuid not null references public.desk_devices(id) on delete cascade,
    biz_id uuid not null references public.businesses(id) on delete cascade,
    branch_id uuid not null references public.branches(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    pin_set_at timestamptz not null,
    requested_at timestamptz not null default clock_timestamp(),
    opened_at timestamptz,
    last_action_at timestamptz,
    ended_at timestamptz,
    end_reason text check (end_reason in ('wrong_pin', 'closed', 'replaced', 'rights', 'device')),
    check ((opened_at is null) = (last_action_at is null))
);
comment on table public.desk_unlocks is
    'Attempts and open screens of the desk. Open: opened_at is set, ended_at is not, less than 3 minutes since last_action_at and 60 since opened_at. Kept for 180 days. 20261231320000.';
create unique index desk_unlocks_one_open on public.desk_unlocks(device_id) where opened_at is not null and ended_at is null;
create index desk_unlocks_device on public.desk_unlocks(device_id, requested_at desc);
create index desk_unlocks_biz on public.desk_unlocks(biz_id, requested_at);
create index desk_unlocks_branch on public.desk_unlocks(branch_id);
create index desk_unlocks_user on public.desk_unlocks(user_id, biz_id);

create table public.desk_log (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null references public.businesses(id) on delete cascade,
    action text not null check (action in ('enabled', 'disabled', 'connected', 'disconnected', 'key_copied', 'blocked', 'unblocked', 'renamed',
                                           'person_added', 'person_removed', 'pin_reset')),
    actor_id uuid references auth.users(id) on delete set null,
    target_user_id uuid references auth.users(id) on delete set null,
    device_id uuid references public.desk_devices(id) on delete set null,
    created_at timestamptz not null default now(),
    tell_at timestamptz,
    tell_attempts integer not null default 0
);
comment on table public.desk_log is 'What was changed about the desk of a business: ids only. tell_at: when the site writes to the owner about it (again); null: nothing to write, or written. 20261231320000.';
create index desk_log_biz on public.desk_log(biz_id, created_at desc);
create index desk_log_tell on public.desk_log(tell_at) where tell_at is not null;
create index desk_log_actor on public.desk_log(actor_id) where actor_id is not null;
create index desk_log_target on public.desk_log(target_user_id) where target_user_id is not null;
create index desk_log_device on public.desk_log(device_id) where device_id is not null;

alter table public.desk_businesses enable row level security;
alter table public.desk_devices enable row level security;
alter table public.desk_device_keys enable row level security;
alter table public.desk_pairings enable row level security;
alter table public.desk_people enable row level security;
alter table public.desk_pins enable row level security;
alter table public.desk_unlocks enable row level security;
alter table public.desk_log enable row level security;
revoke all on public.desk_businesses, public.desk_devices, public.desk_device_keys, public.desk_pairings, public.desk_people, public.desk_pins,
    public.desk_unlocks, public.desk_log from public, anon, authenticated, service_role;

alter table public.booking_events add column desk_device_id uuid references public.desk_devices(id) on delete set null;
comment on column public.booking_events.desk_device_id is 'The laptop of the reception desk it was done on (via ''desk''). 20261231320000.';
create index booking_events_desk_device on public.booking_events(desk_device_id) where desk_device_id is not null;
alter table public.booking_events drop constraint booking_events_via_check;
alter table public.booking_events add constraint booking_events_via_check
    check (via in ('client', 'cabinet', 'whatsapp', 'queue', 'shift', 'job', 'desk'));

-- ---------------------------------------------------------------- 2. who, where and until when
-- Whether this person may work at the desk of this branch now. Asked live on every command: nothing about it is remembered in the unlock.
create function private.desk_person(p_branch uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select p_user is not null
       and exists (select 1 from public.branches b where b.id = p_branch and b.is_active
                and (exists (select 1 from public.branch_admins a where a.branch_id = b.id and a.user_id = p_user)
                     or exists (select 1 from public.desk_people d where d.branch_id = b.id and d.user_id = p_user)
                        and (exists (select 1 from public.staff s where s.biz_id = b.biz_id and s.user_id = p_user and s.is_active)
                             or private.business_owner(p_user, b.biz_id))))
       and exists (select 1 from auth.users u where u.id = p_user and (u.banned_until is null or u.banned_until <= now()))
       and not exists (select 1 from public.user_suspensions x where x.user_id = p_user)
       and not exists (select 1 from public.user_lifecycle_commands c where c.user_id = p_user and not c.completed);
$$;

-- The term of an open screen, by the clock of the moment and not of the beginning of the transaction: a command may have waited.
create function private.desk_unlock_open(p_unlock public.desk_unlocks)
returns boolean
language sql
volatile
set search_path = pg_catalog, public
as $$
    select p_unlock.opened_at is not null and p_unlock.ended_at is null
       and clock_timestamp() < p_unlock.last_action_at + interval '3 minutes'
       and clock_timestamp() < p_unlock.opened_at + interval '60 minutes';
$$;

-- The device of a key, or the refusal. Nothing is written here: a copied old key is dealt with by desk_session, whose changes must stay.
create function private.desk_device(p_key_hash text)
returns public.desk_devices
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_device public.desk_devices;
    v_replaced timestamptz;
begin
    select k.replaced_at into v_replaced from public.desk_device_keys k where k.key_hash = p_key_hash;
    if not found then raise exception using errcode = 'PT401', message = 'DESK_DEVICE'; end if;
    select d.* into strict v_device from public.desk_devices d join public.desk_device_keys k on k.device_id = d.id where k.key_hash = p_key_hash;
    if v_device.revoked_at is not null or v_device.last_seen_at < now() - interval '14 days' or v_device.connected_at < now() - interval '90 days' then
        raise exception using errcode = 'PT401', message = 'DESK_DEVICE';
    end if;
    if v_replaced < now() - interval '60 seconds' then raise exception using errcode = 'PT401', message = 'DESK_KEY_OLD'; end if;
    if v_device.blocked_at is not null then raise exception using errcode = 'PT403', message = 'DESK_BLOCKED'; end if;
    if not exists (select 1 from public.desk_businesses f where f.biz_id = v_device.biz_id)
       or not exists (select 1 from public.branches b where b.id = v_device.branch_id and b.biz_id = v_device.biz_id and b.is_active) then
        raise exception using errcode = 'PT403', message = 'DESK_OFF';
    end if;
    return v_device;
end;
$$;

-- The first check, without locks, and the number of the unlock for the checks of access below.
create function private.desk_begin(p_key_hash text, p_unlock uuid)
returns public.desk_unlocks
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_device public.desk_devices;
    v_unlock public.desk_unlocks;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'DESK_FORBIDDEN';
    end if;
    v_device := private.desk_device(p_key_hash);
    select u.* into v_unlock from public.desk_unlocks u where u.id = p_unlock and u.device_id = v_device.id;
    if not found or not private.desk_unlock_open(v_unlock) or v_unlock.branch_id <> v_device.branch_id
       or not private.desk_person(v_unlock.branch_id, v_unlock.user_id) then
        raise exception using errcode = 'PT423', message = 'DESK_LOCKED';
    end if;
    perform set_config('kezek.desk_unlock', v_unlock.id::text, true);
    return v_unlock;
end;
$$;

-- The binding check, the last step of every command. Each statement reads what is committed after the locks above it were given.
create function private.desk_end(p_key_hash text, p_unlock uuid, p_touch boolean)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_device public.desk_devices;
    v_unlock public.desk_unlocks;
begin
    perform 1 from public.desk_devices d join public.desk_device_keys k on k.device_id = d.id where k.key_hash = p_key_hash for share of d;
    v_device := private.desk_device(p_key_hash);
    select u.* into v_unlock from public.desk_unlocks u where u.id = p_unlock and u.device_id = v_device.id for update;
    if not found or not private.desk_unlock_open(v_unlock) then raise exception using errcode = 'PT423', message = 'DESK_LOCKED'; end if;
    if not private.desk_person(v_unlock.branch_id, v_unlock.user_id) then raise exception using errcode = 'PT423', message = 'DESK_LOCKED'; end if;
    if p_touch then update public.desk_unlocks set last_action_at = clock_timestamp() where id = p_unlock; end if;
    perform set_config('kezek.desk_unlock', '', true);
end;
$$;

-- The checks of access ask this one. The number is only a pointer: the row says who, at which branch and whether the screen is still open.
create function private.desk_actor(p_actor uuid, p_branch uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select p_actor is not null and nullif(current_setting('kezek.desk_unlock', true), '') is not null
       and exists (select 1 from public.desk_unlocks u join public.desk_devices d on d.id = u.device_id
                    where u.id = nullif(current_setting('kezek.desk_unlock', true), '')::uuid and u.user_id = p_actor and u.branch_id = p_branch
                      and d.branch_id = u.branch_id and d.revoked_at is null and private.desk_unlock_open(u) and private.desk_person(u.branch_id, u.user_id));
$$;

-- The same for the free times, which know only the business: at the desk every master is booked, like by a manager.
create function private.desk_free_times(p_biz uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select nullif(current_setting('kezek.desk_unlock', true), '') is not null
       and exists (select 1 from public.desk_unlocks u where u.id = nullif(current_setting('kezek.desk_unlock', true), '')::uuid
                      and u.biz_id = p_biz and private.desk_actor(u.user_id, u.branch_id));
$$;

-- What the screen and the owner are told about a PIN.
create function private.desk_pin_state(p_biz uuid, p_user uuid, p_label text)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select coalesce((select case when p.secret_label is distinct from p_label then 'renew' when p.closed_at is not null then 'closed' when p.paused_until > now() then 'paused' else 'ready' end
                       from public.desk_pins p where p.biz_id = p_biz and p.user_id = p_user), 'none');
$$;

-- The owner, of a business that has the desk. Returns under the lock of the flag: the owner's changes go one at a time.
create function private.desk_owner(p_biz uuid, p_actor uuid)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
begin
    if not private.business_owner(p_actor, p_biz) then raise exception using errcode = '42501', message = 'DESK_OWNER_ONLY'; end if;
    perform 1 from public.desk_businesses f where f.biz_id = p_biz for update;
    if not found then raise exception using errcode = 'PT403', message = 'DESK_OFF'; end if;
end;
$$;

revoke all on function private.desk_person(uuid, uuid), private.desk_unlock_open(public.desk_unlocks), private.desk_device(text), private.desk_begin(text, uuid),
    private.desk_end(text, uuid, boolean), private.desk_actor(uuid, uuid), private.desk_free_times(uuid), private.desk_pin_state(uuid, uuid, text),
    private.desk_owner(uuid, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 3. the checks of access know the desk (one condition each)
create or replace function private.booking_team_access(p_actor uuid, p_biz uuid, p_branch uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select p_actor is not null and (public.finance_can_manage_business(p_actor, p_biz) or private.branch_administrator(p_actor, p_branch)
        or private.desk_actor(p_actor, p_branch));
$$;

create or replace function public._internal_booking_actor_allowed(p_actor uuid,p_biz uuid,p_branch uuid,p_staff uuid)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select p_actor is not null and (
    public.finance_can_manage_business(p_actor,p_biz)
    or exists(select 1 from public.branches b where b.id=p_branch and b.biz_id=p_biz and (private.branch_administrator(p_actor,b.id) or private.desk_actor(p_actor,b.id)))
    or exists(select 1 from public.staff where id=p_staff and biz_id=p_biz and user_id=p_actor and is_active)
    or exists(select 1 from public.user_global_roles u join public.roles r on r.id=u.role_id
      where u.user_id=p_actor and r.scope='platform' and r.key='super_admin')
    or exists(select 1 from public.user_roles u join public.roles r on r.id=u.role_id
      where u.user_id=p_actor and u.biz_id is null and r.key='super_admin')
    or exists(select 1 from public.super_admins_legacy where user_id=p_actor));
$$;

CREATE OR REPLACE FUNCTION private.online_hidden_staff(p_biz uuid, p_viewer uuid)
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_limit integer;
begin
    if p_biz is null or not private.billing_launched() then
        return '{}'::uuid[];
    end if;
    if p_viewer is not null and (public.schedule_actor_can_manage(p_viewer, p_biz)
        or exists (select 1 from public.staff own where own.biz_id = p_biz and own.user_id = p_viewer and own.is_active is true)
        -- 20261231300000: the administrator books for every master, like a manager.
        or exists (select 1 from public.branch_admins ba join public.branches b on b.id = ba.branch_id
                    where b.biz_id = p_biz and b.is_active and ba.user_id = p_viewer)) then
        return '{}'::uuid[];
    end if;
    -- 20261231320000: the reception desk books for every master too.
    if private.desk_free_times(p_biz) then
        return '{}'::uuid[];
    end if;
    select e.max_active_staff into v_limit from private.business_effective_plan(p_biz) e;
    if v_limit is null then
        return '{}'::uuid[];
    end if;
    return coalesce((
        select array_agg(ranked.id)
          from (select st.id, row_number() over (order by st.online_pinned desc, st.created_at, st.id) as rank
                  from public.staff st
                 where st.biz_id = p_biz and st.is_active is true) ranked
         where ranked.rank > v_limit), '{}'::uuid[]);
end;
$function$;

CREATE OR REPLACE FUNCTION public.mark_booking_attendance_command(p_booking_id uuid, p_biz_id uuid, p_actor_id uuid, p_attended boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET lock_timeout TO '5s'
AS $function$
declare v_booking public.bookings%rowtype; v_target public.booking_status;
    v_role text:=coalesce(nullif(current_setting('role',true),'none'),session_user);
    v_benefit jsonb; v_package boolean; v_has_ledger boolean; v_has_benefit boolean; v_manager boolean; v_tz text; v_since date; v_desk boolean;
begin
    v_manager:=p_actor_id is not null and public.finance_can_manage_business(p_actor_id,p_biz_id);
    -- 20261231300000: an administrator of the booking's branch marks both, like a manager; asked again below, after the lock.
    v_desk:=not v_manager and exists(select 1 from public.bookings b join public.branch_admins ba on ba.branch_id=b.branch_id
        join public.branches br on br.id=b.branch_id and br.is_active where b.id=p_booking_id and b.biz_id=p_biz_id and ba.user_id=p_actor_id);
    -- 20261231320000: whoever has the desk of the booking's branch open marks as an administrator does.
    if not v_manager and not v_desk then
        v_desk:=exists(select 1 from public.bookings b where b.id=p_booking_id and b.biz_id=p_biz_id and private.desk_actor(p_actor_id,b.branch_id));
    end if;
    -- 20261231250000: a master may say only «Пришёл»; a visit that did not happen is not his to close (docs/BOOKING_CANCELLATION.md).
    if v_role not in ('service_role','postgres','supabase_admin') or p_actor_id is null
        or not (v_manager or v_desk or p_attended is not false) then
        raise exception using errcode='42501',message='BOOKING_FORBIDDEN';
    end if;
    if p_attended is null then raise exception using errcode='22023',message='ATTENDANCE_REQUIRED'; end if;
    -- Shared transition helper takes staff before booking, matching Save/Close.
    v_booking:=public._assert_booking_transition_access(p_booking_id);
    if v_booking.biz_id is distinct from p_biz_id then raise exception using errcode='42501',message='BOOKING_FORBIDDEN'; end if;
    -- Their own visit as a master follows the master's rules below: the shift writes its sum, and «Не пришёл» is said by somebody else.
    v_desk:=not v_manager and exists(select 1 from public.branch_admins ba join public.branches br on br.id=ba.branch_id
        where ba.branch_id=v_booking.branch_id and ba.user_id=p_actor_id and br.is_active);
    if not v_manager and not v_desk then v_desk:=private.desk_actor(p_actor_id,v_booking.branch_id); end if;
    if v_desk then v_desk:=not private.booking_own_master(p_actor_id,p_biz_id,v_booking.staff_id); end if;
    if not v_manager and not v_desk then
        -- The branch may have been taken while this waited: «Не пришёл» is never a master's.
        if not p_attended or not private.booking_own_master(p_actor_id,p_biz_id,v_booking.staff_id) then
            raise exception using errcode='42501',message='BOOKING_FORBIDDEN';
        end if;
        -- With finance on the master finishes visits in the shift, where the amount is written.
        perform pg_advisory_xact_lock_shared(hashtextextended('section:'||p_biz_id::text||':finance',0));
        if private.business_section_on(p_biz_id,'finance') then
            raise exception using errcode='PT409',message='ATTENDANCE_NEEDS_SHIFT';
        end if;
        -- A visit of an earlier day belongs to a day with sums: only a manager finishes it.
        v_tz:=public.finance_business_timezone(p_biz_id);
        select (o.off_from at time zone v_tz)::date into v_since from public.business_finance_off_periods o
            where o.biz_id=p_biz_id and o.off_to is null;
        if v_since is null or (v_booking.start_at at time zone v_tz)::date<v_since then
            raise exception using errcode='PT409',message='ATTENDANCE_BEFORE_FINANCE_OFF';
        end if;
    end if;
    v_target:=case when p_attended then 'paid'::public.booking_status else 'no_show'::public.booking_status end;
    v_has_ledger:=exists(select 1 from public.staff_shift_items where booking_id=p_booking_id);
    v_has_benefit:=v_booking.promotion_applied is not null or v_booking.subscription_applied is not null
        or exists(select 1 from public.client_visit_package_uses where booking_id=p_booking_id)
        or exists(select 1 from public.client_promotion_usage where booking_id=p_booking_id);
    if v_booking.status=v_target and (v_target='paid' or not (v_has_ledger or v_has_benefit)) then
        -- Exact replay is read-only; use the persisted benefit snapshot below.
        null;
    else
        if v_has_ledger or v_has_benefit or v_booking.status not in ('hold','confirmed') then
            raise exception using errcode='PT409',message='BOOKING_FINANCIAL_REVIEW_REQUIRED';
        end if;
        if v_booking.start_at is null or v_booking.start_at>=statement_timestamp() then
            raise exception using errcode='22023',message='BOOKING_NOT_IN_PAST';
        end if;
        -- The booking history names who marked the visit (20261231160000).
        perform set_config('kezek.booking_actor',p_actor_id::text,true);
        if v_target='paid' then
            perform public.update_booking_status_with_promotion(p_booking_id,v_target);
        else
            perform public.update_booking_status_no_check(p_booking_id,v_target);
        end if;
        select * into v_booking from public.bookings where id=p_booking_id;
        if v_booking.status<>v_target then raise exception using errcode='P0001',message='ATTENDANCE_UNCONFIRMED'; end if;
    end if;
    v_package:=v_booking.subscription_applied is not null;
    v_benefit:=coalesce(v_booking.subscription_applied,v_booking.promotion_applied);
    return jsonb_build_object('ok',true,'status',v_booking.status,
        'promotion_applied',v_booking.promotion_applied is not null and not v_package,
        'subscription_applied',v_package,
        'promotion_info',case when v_benefit is null or v_desk then null else jsonb_build_object(
            'title',coalesce(v_benefit->>'plan_name_ru',v_benefit->>'promotion_title',''),
            'discount_percent',coalesce((v_benefit->>'discount_percent')::numeric,0),
            'discount_amount',coalesce((v_benefit->>'discount_amount')::numeric,0),
            'final_amount',coalesce((v_benefit->>'final_amount')::numeric,0)) end);
end;
$function$;
revoke all on function public.mark_booking_attendance_command(uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.mark_booking_attendance_command(uuid, uuid, uuid, boolean) to service_role;

-- ---------------------------------------------------------------- 4. the laptop
create function public.desk_enabled(p_biz uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$ select exists (select 1 from public.desk_businesses f where f.biz_id = p_biz); $$;

-- A code on a new laptop. Nothing is connected yet: only an owner can give it a branch. Anybody may ask for a code, so the number of waiting ones is
-- limited, and a flood must not stop the others: the code nobody has asked about for the longest goes. A laptop asks every 4 seconds while its code is
-- on the screen, so a real one goes only when 5000 newer codes are made between two of its questions. An approved one never goes.
create function public.desk_pair_start(p_claim_hash text, p_code_hash text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_until timestamptz;
begin
    delete from public.desk_pairings where expires_at < now() - interval '50 minutes';
    delete from public.desk_pairings where claim_hash in (
        select w.claim_hash from public.desk_pairings w where w.approved_at is null order by w.asked_at
         limit greatest((select count(*) from public.desk_pairings c where c.approved_at is null) - 4999, 0) for update skip locked);
    insert into public.desk_pairings(claim_hash, code_hash) values (p_claim_hash, p_code_hash) returning expires_at into v_until;
    return jsonb_build_object('expires_at', v_until);
end;
$$;

-- What the owner is shown before «Подключить»: a new computer asks, and since when.
create function public.desk_pair_preview(p_biz uuid, p_actor uuid, p_code_hash text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_pair public.desk_pairings;
begin
    perform private.desk_owner(p_biz, p_actor);
    select * into v_pair from public.desk_pairings where code_hash = p_code_hash and approved_at is null and expires_at > now();
    if not found then raise exception using errcode = 'P0002', message = 'DESK_CODE'; end if;
    return jsonb_build_object('created_at', v_pair.created_at, 'expires_at', v_pair.expires_at);
end;
$$;

create function public.desk_pair_approve(p_biz uuid, p_actor uuid, p_code_hash text, p_branch uuid, p_name text)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
begin
    perform private.desk_owner(p_biz, p_actor);
    if not exists (select 1 from public.branches b where b.id = p_branch and b.biz_id = p_biz and b.is_active) then
        raise exception using errcode = '22023', message = 'DESK_BRANCH';
    end if;
    if length(btrim(coalesce(p_name, ''))) not between 1 and 60 then raise exception using errcode = '22023', message = 'DESK_NAME'; end if;
    if (select count(*) from public.desk_devices d where d.branch_id = p_branch and d.revoked_at is null
            and d.last_seen_at >= now() - interval '14 days' and d.connected_at >= now() - interval '90 days')
       + (select count(*) from public.desk_pairings p where p.branch_id = p_branch and p.device_id is null and p.approved_at > now() - interval '10 minutes') >= 2 then
        raise exception using errcode = 'PT409', message = 'DESK_DEVICES_LIMIT';
    end if;
    update public.desk_pairings set biz_id = p_biz, branch_id = p_branch, name = btrim(p_name), approved_by = p_actor, approved_at = now()
     where code_hash = p_code_hash and approved_at is null and expires_at > now();
    if not found then raise exception using errcode = 'P0002', message = 'DESK_CODE'; end if;
    return true;
end;
$$;

-- The laptop asks whether the owner has agreed. A repeat after a lost answer brings the same key, and gets the same «connected».
create function public.desk_pair_claim(p_claim_hash text, p_key_hash text)
returns text
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_pair public.desk_pairings;
    v_device uuid;
begin
    select * into v_pair from public.desk_pairings where claim_hash = p_claim_hash for update;
    if not found then return 'expired'; end if;
    if v_pair.device_id is not null then
        return case when exists (select 1 from public.desk_device_keys k where k.key_hash = p_key_hash and k.device_id = v_pair.device_id) then 'connected' else 'expired' end;
    end if;
    if v_pair.approved_at is null then
        if v_pair.expires_at <= now() then return 'expired'; end if;
        update public.desk_pairings set asked_at = clock_timestamp() where claim_hash = p_claim_hash;
        return 'waiting';
    end if;
    -- The consent holds while the one who gave it is still the owner and the business still has the desk.
    if v_pair.approved_at <= now() - interval '10 minutes' or not private.business_owner(v_pair.approved_by, v_pair.biz_id)
       or not public.desk_enabled(v_pair.biz_id) then return 'expired'; end if;
    insert into public.desk_devices(biz_id, branch_id, name, connected_by) values (v_pair.biz_id, v_pair.branch_id, v_pair.name, v_pair.approved_by) returning id into v_device;
    insert into public.desk_device_keys(key_hash, device_id, used_at) values (p_key_hash, v_device, now());
    update public.desk_pairings set device_id = v_device where claim_hash = p_claim_hash;
    insert into public.desk_log(biz_id, action, actor_id, device_id, tell_at) values (v_pair.biz_id, 'connected', v_pair.approved_by, v_device, now());
    return 'connected';
end;
$$;

-- What the laptop is and who may open it. The only place where a key is replaced: once a day the server offers a new one (p_next_hash), and it
-- becomes the key when it is first used; the old one works for 60 seconds more, for a second tab. A key replaced longer ago can only be a copy:
-- either the copy or the laptop has moved on without the other, so the device is disconnected. «rotate»: give the laptop the offered key.
create function public.desk_session(p_key_hash text, p_next_hash text, p_label text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_device public.desk_devices;
    v_key public.desk_device_keys;
    v_rotate boolean := false;
    v_tell boolean;
    v_status text := 'ready';
begin
    select d.* into v_device from public.desk_devices d where d.id = (select k.device_id from public.desk_device_keys k where k.key_hash = p_key_hash) for no key update; -- no key: the history of a running command refers to this row
    if not found then return jsonb_build_object('status', 'none'); end if;
    select * into v_key from public.desk_device_keys where key_hash = p_key_hash;
    if v_device.revoked_at is not null then return jsonb_build_object('status', 'disconnected', 'reason', v_device.revoke_reason); end if;
    if v_device.last_seen_at < now() - interval '14 days' or v_device.connected_at < now() - interval '90 days' then
        update public.desk_devices set revoked_at = now(), revoke_reason = 'expired' where id = v_device.id;
        update public.desk_unlocks set ended_at = clock_timestamp(), end_reason = 'device' where device_id = v_device.id and ended_at is null;
        return jsonb_build_object('status', 'disconnected', 'reason', 'expired');
    end if;
    if v_key.replaced_at < now() - interval '60 seconds' then
        update public.desk_devices set revoked_at = now(), revoke_reason = 'key_copied' where id = v_device.id;
        update public.desk_unlocks set ended_at = clock_timestamp(), end_reason = 'device' where device_id = v_device.id and ended_at is null;
        insert into public.desk_log(biz_id, action, device_id, tell_at) values (v_device.biz_id, 'key_copied', v_device.id, now());
        -- «tell»: a letter to the owner is due (desk_notices_claim).
        return jsonb_build_object('status', 'disconnected', 'reason', 'key_copied', 'tell', true);
    end if;
    if v_key.used_at is null then
        update public.desk_device_keys set replaced_at = now() where device_id = v_device.id and key_hash <> p_key_hash and replaced_at is null;
        update public.desk_device_keys set used_at = now() where key_hash = p_key_hash;
    elsif v_key.replaced_at is null and v_key.used_at < now() - interval '24 hours' and p_next_hash is not null
        and not exists (select 1 from public.desk_device_keys k where k.device_id = v_device.id and k.used_at is null and k.replaced_at is null
                           and k.issued_at > now() - interval '60 seconds') then
        -- An offered key that was not used for a minute never reached the laptop.
        update public.desk_device_keys set replaced_at = now() where device_id = v_device.id and used_at is null and replaced_at is null;
        insert into public.desk_device_keys(key_hash, device_id) values (p_next_hash, v_device.id);
        v_rotate := true;
    end if;
    if v_device.last_seen_at < now() - interval '1 minute' then update public.desk_devices set last_seen_at = now() where id = v_device.id; end if;
    if v_device.blocked_at is not null then v_status := 'blocked';
    elsif not public.desk_enabled(v_device.biz_id) or not exists (select 1 from public.branches b where b.id = v_device.branch_id and b.is_active) then v_status := 'off';
    end if;
    v_tell := exists (select 1 from public.desk_log l where l.biz_id = v_device.biz_id and l.tell_at <= now());
    if v_status <> 'ready' then return jsonb_build_object('status', v_status, 'rotate', v_rotate, 'tell', v_tell, 'device_name', v_device.name); end if;
    return jsonb_build_object('status', v_status, 'rotate', v_rotate, 'tell', v_tell, 'device_name', v_device.name) || (
        select jsonb_build_object('business_name', z.name, 'branch_name', b.name, 'time_zone', public.finance_business_timezone(z.id),
            'today', (now() at time zone public.finance_business_timezone(z.id))::date, 'queue', z.walk_in_queue_mode <> 'off',
            'people', coalesce((select jsonb_agg(jsonb_build_object('user_id', p.user_id, 'name', p.name, 'pin', private.desk_pin_state(z.id, p.user_id, p_label)) order by p.name, p.user_id)
                from (select x.user_id, private.booking_actor_name(x.user_id, z.id) as name
                        from (select a.user_id from public.branch_admins a where a.branch_id = b.id union select d.user_id from public.desk_people d where d.branch_id = b.id) x
                       where private.desk_person(b.id, x.user_id)) p), '[]'::jsonb))
          from public.businesses z join public.branches b on b.id = v_device.branch_id where z.id = v_device.biz_id);
end;
$$;

-- The closed screen, which the clients in the hall see: when every master works and is busy, and how many wait. No name of a client, no service,
-- no number, no id of a booking.
create function public.desk_locked_day(p_key_hash text, p_day date)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_device public.desk_devices := private.desk_device(p_key_hash);
    v_tz text := public.finance_business_timezone(v_device.biz_id);
    v_today date := (now() at time zone v_tz)::date;
begin
    if p_day is null or p_day not between v_today - 7 and v_today + 60 then raise exception using errcode = '22023', message = 'DESK_DAY'; end if;
    return jsonb_build_object('day', p_day,
        'closed', (select jsonb_build_object('from', c.date_from, 'to', c.date_to, 'note', c.public_note) from public.branch_closures c
                    where c.branch_id = v_device.branch_id and c.cancelled_at is null and p_day between c.date_from and c.date_to limit 1),
        'staff', coalesce((
            select jsonb_agg(jsonb_build_object('name', s.full_name, 'hours', coalesce(d.intervals, '[]'::jsonb), 'breaks', coalesce(d.breaks, '[]'::jsonb),
                       'busy', s.busy, 'waiting', s.waiting) order by s.full_name, s.id)
              from (select st.id, st.full_name,
                           coalesce((select jsonb_agg(jsonb_build_object('start_at', b.start_at, 'end_at', b.end_at) order by b.start_at)
                               from public.bookings b where b.staff_id = st.id and b.branch_id = v_device.branch_id
                                and b.start_at >= (p_day::timestamp at time zone v_tz) and b.start_at < ((p_day + 1)::timestamp at time zone v_tz)
                                and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()))), '[]'::jsonb) as busy,
                           case when p_day = v_today then (select count(*) from public.walk_in_queue_entries e
                               where e.staff_id = st.id and e.branch_id = v_device.branch_id and e.queue_day = p_day and e.status = 'waiting') else 0 end as waiting
                      from public.staff st where st.biz_id = v_device.biz_id and st.is_active) s
              left join lateral (select x.intervals, x.breaks from public.resolve_staff_day(s.id, p_day) x where x.branch_id = v_device.branch_id limit 1) d on true
             where jsonb_array_length(coalesce(d.intervals, '[]'::jsonb)) > 0 or s.busy <> '[]'::jsonb or s.waiting > 0), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------- 5. the PIN
-- Too many wrong PINs on one laptop: closed until the owner allows it. The letter to the owner is a row of the same transaction, one for each time.
create function private.desk_block(p_biz uuid, p_device uuid)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
begin
    update public.desk_devices set blocked_at = now() where id = p_device;
    update public.desk_unlocks set ended_at = clock_timestamp(), end_reason = 'device' where device_id = p_device and ended_at is null;
    insert into public.desk_log(biz_id, action, device_id, tell_at) values (p_biz, 'blocked', p_device, now());
end;
$$;

-- How many PINs of this person were not right today, on every laptop of the business, since the PIN was set. An attempt without an answer is one of
-- them. Unlike desk_pins.failures, a right PIN in between changes nothing here: otherwise a colleague could guess for ever, four at a time.
create function private.desk_wrong_today(p_pin public.desk_pins, p_except uuid)
returns integer
language sql
volatile
security definer
set search_path = pg_catalog, public
as $$
    select count(*)::integer from public.desk_unlocks u
     where u.user_id = p_pin.user_id and u.biz_id = p_pin.biz_id and u.opened_at is null and u.id is distinct from p_except
       and u.requested_at >= greatest(p_pin.set_at, date_trunc('day', clock_timestamp(), public.finance_business_timezone(p_pin.biz_id)));
$$;
revoke all on function private.desk_block(uuid, uuid), private.desk_wrong_today(public.desk_pins, uuid) from public, anon, authenticated, service_role;

-- An attempt is counted here, before the server compares anything; the comparison itself is slow and needs the server's secret. Every refusal is an
-- answer and not an error, because an error would take the count back.
create function public.desk_pin_attempt(p_key_hash text, p_user uuid, p_label text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_device public.desk_devices;
    v_pin public.desk_pins;
    v_today date;
    v_wrong integer;
    v_unlock uuid;
begin
    perform 1 from public.desk_devices d join public.desk_device_keys k on k.device_id = d.id where k.key_hash = p_key_hash for no key update of d;
    v_device := private.desk_device(p_key_hash);
    if not private.desk_person(v_device.branch_id, p_user) then return jsonb_build_object('status', 'person'); end if;
    v_today := (now() at time zone public.finance_business_timezone(v_device.biz_id))::date;
    v_wrong := case when v_device.wrong_day = v_today then v_device.wrong_count else 0 end;
    if v_wrong >= 20 then
        perform private.desk_block(v_device.biz_id, v_device.id);
        return jsonb_build_object('status', 'blocked');
    end if;
    select * into v_pin from public.desk_pins where biz_id = v_device.biz_id and user_id = p_user for update;
    if not found then return jsonb_build_object('status', 'none'); end if;
    -- Made with another DESK_PIN_SECRET: even the right PIN would look wrong, so nothing is compared and nothing is counted.
    if v_pin.secret_label is distinct from p_label then return jsonb_build_object('status', 'renew'); end if;
    if v_pin.closed_at is not null then return jsonb_build_object('status', 'closed'); end if;
    if v_pin.paused_until > clock_timestamp() then return jsonb_build_object('status', 'paused', 'until', v_pin.paused_until); end if;
    update public.desk_devices set wrong_day = v_today, wrong_count = v_wrong + 1 where id = v_device.id;
    -- The fifth attempt pauses and the tenth closes (in a row, or in a day) at once, before its answer is known: a right PIN takes it back.
    update public.desk_pins set failures = v_pin.failures + 1,
        paused_until = case when v_pin.failures + 1 = 5 then clock_timestamp() + interval '15 minutes' end,
        closed_at = case when v_pin.failures + 1 >= 10 or private.desk_wrong_today(v_pin, null) + 1 >= 10 then clock_timestamp() end
     where biz_id = v_device.biz_id and user_id = p_user;
    delete from public.desk_unlocks where biz_id = v_device.biz_id and requested_at < now() - interval '180 days';
    insert into public.desk_unlocks(device_id, biz_id, branch_id, user_id, pin_set_at) values (v_device.id, v_device.biz_id, v_device.branch_id, p_user, v_pin.set_at) returning id into v_unlock;
    return jsonb_build_object('status', 'check', 'unlock', v_unlock, 'biz_id', v_device.biz_id, 'pin_hash', v_pin.pin_hash);
end;
$$;

create function public.desk_pin_result(p_key_hash text, p_unlock uuid, p_ok boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_device public.desk_devices;
    v_pin public.desk_pins;
    v_unlock public.desk_unlocks;
    v_missed integer;
begin
    perform 1 from public.desk_devices d join public.desk_device_keys k on k.device_id = d.id where k.key_hash = p_key_hash for no key update of d;
    v_device := private.desk_device(p_key_hash);
    select * into v_unlock from public.desk_unlocks where id = p_unlock and device_id = v_device.id;
    if not found then raise exception using errcode = 'PT423', message = 'DESK_LOCKED'; end if;
    -- In the order of everything that takes rights away: the PIN, then the unlock.
    select * into v_pin from public.desk_pins where biz_id = v_unlock.biz_id and user_id = v_unlock.user_id for update;
    if not found or v_pin.set_at <> v_unlock.pin_set_at then return jsonb_build_object('status', 'none'); end if;
    select * into v_unlock from public.desk_unlocks where id = p_unlock for update;
    if v_unlock.opened_at is not null or v_unlock.ended_at is not null or v_unlock.requested_at < clock_timestamp() - interval '30 seconds' then
        raise exception using errcode = 'PT423', message = 'DESK_LOCKED';
    end if;
    if p_ok is not true then
        update public.desk_unlocks set ended_at = clock_timestamp(), end_reason = 'wrong_pin' where id = p_unlock;
        if v_device.wrong_count >= 20 then
            perform private.desk_block(v_device.biz_id, v_device.id);
            return jsonb_build_object('status', 'blocked');
        end if;
        if v_pin.closed_at is not null then return jsonb_build_object('status', 'closed'); end if;
        if v_pin.paused_until > clock_timestamp() then return jsonb_build_object('status', 'paused', 'until', v_pin.paused_until); end if;
        return jsonb_build_object('status', 'wrong', 'left', least(case when v_pin.failures < 5 then 5 else 10 end - v_pin.failures, 10 - private.desk_wrong_today(v_pin, null)));
    end if;
    if not private.desk_person(v_unlock.branch_id, v_unlock.user_id) then return jsonb_build_object('status', 'person'); end if;
    update public.desk_pins set failures = 0, paused_until = null, closed_at = case when private.desk_wrong_today(v_pin, p_unlock) >= 10 then closed_at end
     where biz_id = v_unlock.biz_id and user_id = v_unlock.user_id;
    -- Told to the person: somebody tried their PIN while they were away.
    select count(*) into v_missed from public.desk_unlocks u where u.user_id = v_unlock.user_id and u.biz_id = v_unlock.biz_id and u.end_reason = 'wrong_pin'
       and u.requested_at > coalesce((select max(o.opened_at) from public.desk_unlocks o where o.user_id = v_unlock.user_id and o.biz_id = v_unlock.biz_id), '-infinity');
    update public.desk_devices set wrong_count = greatest(wrong_count - 1, 0) where id = v_device.id;
    update public.desk_unlocks set ended_at = clock_timestamp(), end_reason = 'replaced' where device_id = v_device.id and opened_at is not null and ended_at is null;
    update public.desk_unlocks set opened_at = clock_timestamp(), last_action_at = clock_timestamp() where id = p_unlock;
    return jsonb_build_object('status', 'open', 'unlock', p_unlock, 'name', private.booking_actor_name(v_unlock.user_id, v_unlock.biz_id), 'missed', v_missed);
end;
$$;

-- The person sets it on their own account; the site has checked the four digits and made the hash.
create function public.set_desk_pin(p_biz uuid, p_actor uuid, p_pin_hash text, p_label text)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
begin
    if not public.desk_enabled(p_biz) or not exists (select 1 from public.branches b where b.biz_id = p_biz and private.desk_person(b.id, p_actor)) then
        raise exception using errcode = '42501', message = 'DESK_PIN_NOT_YOURS';
    end if;
    insert into public.desk_pins(biz_id, user_id, pin_hash, secret_label) values (p_biz, p_actor, p_pin_hash, p_label)
        on conflict (biz_id, user_id) do update set pin_hash = excluded.pin_hash, secret_label = excluded.secret_label, set_at = clock_timestamp(), failures = 0, paused_until = null, closed_at = null;
    update public.desk_unlocks set ended_at = clock_timestamp(), end_reason = 'rights' where biz_id = p_biz and user_id = p_actor and ended_at is null;
    return true;
end;
$$;

-- Where this account works at a desk, for the page of their PIN. Empty for everybody else.
create function public.desk_pin_places(p_actor uuid, p_label text)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select coalesce(jsonb_agg(jsonb_build_object('biz_id', z.id, 'business_name', z.name, 'branches', x.names, 'pin', private.desk_pin_state(z.id, p_actor, p_label)) order by z.name, z.id), '[]'::jsonb)
      from public.desk_businesses f join public.businesses z on z.id = f.biz_id
      join lateral (select jsonb_agg(b.name order by b.name, b.id) as names from public.branches b where b.biz_id = z.id and private.desk_person(b.id, p_actor)) x on x.names is not null;
$$;

-- ---------------------------------------------------------------- 6. the open screen
-- Who and where, for the server to read the day with. Changes nothing, so a poll does not keep the screen open.
create function public.desk_context(p_key_hash text, p_unlock uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_unlock public.desk_unlocks := private.desk_begin(p_key_hash, p_unlock);
begin
    perform set_config('kezek.desk_unlock', '', true);
    return (select jsonb_build_object('biz_id', z.id, 'branch_id', b.id, 'user_id', v_unlock.user_id, 'business_name', z.name, 'branch_name', b.name, 'tz', z.tz)
              from public.businesses z join public.branches b on b.biz_id = z.id where b.id = v_unlock.branch_id);
end;
$$;

-- The person is still here: the screen sends it while somebody types or taps.
create function public.desk_activity(p_key_hash text, p_unlock uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
begin
    perform private.desk_begin(p_key_hash, p_unlock);
    perform private.desk_end(p_key_hash, p_unlock, true);
    return true;
end;
$$;

create function public.desk_lock(p_key_hash text, p_unlock uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
begin
    update public.desk_unlocks u set ended_at = clock_timestamp(), end_reason = 'closed'
      from public.desk_device_keys k where k.key_hash = p_key_hash and u.device_id = k.device_id and u.id = p_unlock and u.ended_at is null;
    return found;
end;
$$;

-- A command at the desk. p_args are the arguments of the command as the site names them; the business, the branch and the author in them are not read.
create function public.desk_command(p_key_hash text, p_unlock uuid, p_command text, p_args jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_desk public.desk_unlocks := private.desk_begin(p_key_hash, p_unlock);
    v_tz text := public.finance_business_timezone(v_desk.biz_id);
    v_today date := (now() at time zone v_tz)::date;
    v_booking public.bookings;
    v_entry uuid;
    v_payload jsonb;
    v_result jsonb;
begin
    -- A booking is found by the branch of the laptop and the days of its screen; everything else answers as one that does not exist.
    if p_command in ('booking_history', 'booking_move_options', 'cancel_booking_by_business', 'move_booking_by_business', 'mark_booking_attendance_command', 'client_phone') then
        select b.* into v_booking from public.bookings b where b.id = (p_args ->> 'p_booking_id')::uuid and b.biz_id = v_desk.biz_id and b.branch_id = v_desk.branch_id
            and (b.start_at at time zone v_tz)::date between v_today - 7 and v_today + 60;
        if not found then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
    end if;

    case p_command
    when 'booking_history' then
        v_result := public.booking_history(v_booking.id, v_desk.user_id);
        -- The requests of the masters are decided by the owner and the administrators under their own accounts.
        v_result := jsonb_set(v_result, '{actions}', (v_result -> 'actions') || '{"can_decide": false, "can_withdraw": false, "can_request": false}'::jsonb);
    when 'booking_move_options' then
        v_result := public.booking_move_options(v_booking.id, v_desk.user_id, (p_args ->> 'p_day')::date);
    when 'cancel_booking_by_business' then
        if p_args ->> 'p_reason_code' is null then raise exception using errcode = '22023', message = 'BOOKING_REASON_INVALID'; end if;
        v_result := public.cancel_booking_by_business(v_booking.id, v_desk.biz_id, v_desk.user_id, p_args ->> 'p_reason_code', p_args ->> 'p_reason_text');
    when 'move_booking_by_business' then
        v_result := public.move_booking_by_business((p_args ->> 'p_request_id')::uuid, v_booking.id, v_desk.biz_id, v_desk.user_id, (p_args ->> 'p_new_staff')::uuid,
            (p_args ->> 'p_new_start')::timestamptz, p_args ->> 'p_reason_code', p_args ->> 'p_reason_text', null,
            coalesce((p_args ->> 'p_client_told')::boolean, false), coalesce((p_args ->> 'p_client_reachable')::boolean, false));
    when 'mark_booking_attendance_command' then
        -- Sums are said to a manager, also when a manager opened the desk: here nobody is told them.
        v_result := public.mark_booking_attendance_command(v_booking.id, v_desk.biz_id, v_desk.user_id, (p_args ->> 'p_attended')::boolean)
            || '{"promotion_applied": false, "subscription_applied": false, "promotion_info": null}'::jsonb;
    when 'client_phone' then
        select b.* into v_booking from public.bookings b where b.id = v_booking.id for key share; -- before the lock of the log, as administrator_client_phone
        perform private.administrator_phone_opened(v_desk.user_id, v_booking.id, v_desk.biz_id);
        v_result := jsonb_build_object('phone', coalesce(nullif(btrim(v_booking.client_phone), ''), (select nullif(btrim(p.phone), '') from public.profiles p where p.id = v_booking.client_id)));
    when 'create_internal_booking_request' then
        v_payload := p_args -> 'p_payload';
        if jsonb_typeof(v_payload) is distinct from 'object' then raise exception using errcode = '22023', message = 'INVALID_BOOKING_REQUEST'; end if;
        if v_payload ->> 'client_id' is not null then raise exception using errcode = '22023', message = 'BOOKING_CLIENT_NOT_ALLOWED'; end if;
        if ((v_payload ->> 'start_at')::timestamptz at time zone v_tz)::date > v_today + 60 then
            raise exception using errcode = '22023', message = 'BOOKING_TOO_FAR_AHEAD';
        end if;
        v_result := public.create_internal_booking_request((p_args ->> 'p_request_id')::uuid,
            v_payload || jsonb_build_object('biz_id', v_desk.biz_id, 'branch_id', v_desk.branch_id, 'client_email', null), v_desk.user_id);
        -- On their own card a master reads the number: counted like an opened one, as for an administrator (who is counted by the command itself).
        if not public.finance_can_manage_business(v_desk.user_id, v_desk.biz_id) and private.booking_own_master(v_desk.user_id, v_desk.biz_id, (v_payload ->> 'staff_id')::uuid) then
            perform private.administrator_phone_opened(v_desk.user_id, (v_result ->> 'booking_id')::uuid, v_desk.biz_id);
        end if;
    when 'get_free_slots_service_day_v2' then
        if p_args ->> 'p_staff_id' is null or (p_args ->> 'p_day')::date not between v_today and v_today + 60 then
            raise exception using errcode = '22023', message = 'DESK_DAY';
        end if;
        select coalesce(jsonb_agg(to_jsonb(s) order by s.start_at), '[]'::jsonb) into v_result
          from public.get_free_slots_service_day_v2(v_desk.biz_id, (p_args ->> 'p_service_id')::uuid, (p_args ->> 'p_day')::date, 400, 15, (p_args ->> 'p_staff_id')::uuid) s
         where s.branch_id = v_desk.branch_id;
    when 'walk_in_staff_queue' then
        v_result := public.walk_in_staff_queue(v_desk.biz_id, v_desk.branch_id, null, v_desk.user_id, 'reception');
    when 'walk_in_join' then
        v_payload := p_args -> 'p_payload';
        if v_payload ->> 'client_id' is not null then raise exception using errcode = '22023', message = 'WALK_IN_CLIENT_UNKNOWN'; end if;
        v_result := public.walk_in_join((p_args ->> 'p_request_id')::uuid,
            v_payload || jsonb_build_object('biz_id', v_desk.biz_id, 'branch_id', v_desk.branch_id, 'client_email', null), v_desk.user_id, 'reception');
    when 'walk_in_command_recorded' then
        select e.id into v_entry from public.walk_in_queue_entries e where e.id = (p_args ->> 'p_entry_id')::uuid and e.branch_id = v_desk.branch_id;
        if v_entry is null then raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND'; end if;
        if p_args ->> 'p_action' = 'remove' and p_args ->> 'p_reason_code' is null then raise exception using errcode = '22023', message = 'BOOKING_REASON_INVALID'; end if;
        v_result := public.walk_in_command_recorded(v_entry, p_args ->> 'p_action', v_desk.user_id, 'reception', p_args ->> 'p_reason_code', p_args ->> 'p_reason_text');
    when 'walk_in_call_next' then
        if not exists (select 1 from public.staff s where s.id = (p_args ->> 'p_staff_id')::uuid and s.biz_id = v_desk.biz_id
                          and private.walk_in_staff_branch(s.id, private.walk_in_business_day(v_desk.biz_id)) = v_desk.branch_id) then
            raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
        end if;
        v_result := public.walk_in_call_next((p_args ->> 'p_staff_id')::uuid, v_desk.user_id, 'reception');
        -- The first ticket of a master who moved today may belong to the other branch: an owner could call it, the desk does not.
        if not exists (select 1 from public.walk_in_queue_entries e where e.id = (v_result #>> '{entry,id}')::uuid and e.branch_id = v_desk.branch_id) then
            raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
        end if;
    else
        raise exception using errcode = '22023', message = 'DESK_COMMAND';
    end case;

    -- The board of the queue is read by a timer: it does not keep the screen open.
    perform private.desk_end(p_key_hash, p_unlock, p_command <> 'walk_in_staff_queue');
    return v_result;
end;
$$;

-- ---------------------------------------------------------------- 7. the owner
create function public.desk_overview(p_biz uuid, p_actor uuid, p_label text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    if not private.business_owner(p_actor, p_biz) then raise exception using errcode = '42501', message = 'DESK_OWNER_ONLY'; end if;
    if not public.desk_enabled(p_biz) then return jsonb_build_object('enabled', false); end if;
    return jsonb_build_object('enabled', true,
        'devices', coalesce((
            select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'branch_id', d.branch_id, 'connected_at', d.connected_at, 'last_seen_at', d.last_seen_at,
                       'expires_at', least(d.connected_at + interval '90 days', d.last_seen_at + interval '14 days'), 'blocked', d.blocked_at is not null,
                       -- A copied key stays in the list for a week: the owner has to see it.
                       'copied_at', case when d.revoke_reason = 'key_copied' then d.revoked_at end) order by d.revoked_at nulls first, d.connected_at, d.id)
              from public.desk_devices d where d.biz_id = p_biz and (d.revoked_at is null and d.last_seen_at >= now() - interval '14 days' and d.connected_at >= now() - interval '90 days'
                   or d.revoke_reason = 'key_copied' and d.revoked_at > now() - interval '7 days')), '[]'::jsonb),
        'branches', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'people', (
                select coalesce(jsonb_agg(jsonb_build_object('user_id', p.user_id, 'name', private.booking_actor_name(p.user_id, p_biz), 'automatic', p.automatic,
                           'pin', private.desk_pin_state(p_biz, p.user_id, p_label),
                           'last_open_at', (select max(u.opened_at) from public.desk_unlocks u where u.branch_id = b.id and u.user_id = p.user_id)) order by private.booking_actor_name(p.user_id, p_biz), p.user_id), '[]'::jsonb)
                  from (select x.user_id, bool_or(x.automatic) as automatic
                          from (select a.user_id, true as automatic from public.branch_admins a where a.branch_id = b.id
                                union all select d.user_id, false from public.desk_people d where d.branch_id = b.id) x group by x.user_id) p)) order by b.name, b.id)
              from public.branches b where b.biz_id = p_biz and b.is_active), '[]'::jsonb),
        -- Who can be marked: people with an account, so that the history names them. The owner too.
        'team', coalesce((
            select jsonb_agg(jsonb_build_object('user_id', t.user_id, 'name', private.booking_actor_name(t.user_id, p_biz), 'branch_id', t.branch_id, 'owner', t.owner) order by t.owner, private.booking_actor_name(t.user_id, p_biz), t.user_id)
              from (select distinct on (x.user_id) x.user_id, x.branch_id, private.business_owner(x.user_id, p_biz) as owner
                      from (select s.user_id, s.branch_id from public.staff s where s.biz_id = p_biz and s.is_active and s.user_id is not null
                            union all select p_actor, null) x order by x.user_id, x.branch_id nulls last) t), '[]'::jsonb),
        'without_account', (select count(*) from public.staff s where s.biz_id = p_biz and s.is_active and s.user_id is null),
        'log', coalesce((
            select jsonb_agg(jsonb_build_object('action', l.action, 'at', l.created_at, 'actor_name', private.booking_actor_name(l.actor_id, p_biz),
                       'target_name', private.booking_actor_name(l.target_user_id, p_biz), 'device_name', (select d.name from public.desk_devices d where d.id = l.device_id)) order by l.created_at desc, l.id)
              from (select * from public.desk_log x where x.biz_id = p_biz order by x.created_at desc, x.id limit 20) l), '[]'::jsonb));
end;
$$;

create function public.desk_device_change(p_biz uuid, p_actor uuid, p_device uuid, p_action text, p_name text default null)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_device public.desk_devices;
begin
    -- Without the flag too: a switched off desk still can be disconnected.
    if not private.business_owner(p_actor, p_biz) then raise exception using errcode = '42501', message = 'DESK_OWNER_ONLY'; end if;
    select * into v_device from public.desk_devices where id = p_device and biz_id = p_biz for no key update;
    if not found then raise exception using errcode = 'P0002', message = 'DESK_NOT_FOUND'; end if;
    if v_device.revoked_at is not null then return false; end if;
    if p_action = 'disconnect' then
        update public.desk_devices set revoked_at = now(), revoked_by = p_actor, revoke_reason = 'owner' where id = p_device;
        update public.desk_unlocks set ended_at = clock_timestamp(), end_reason = 'device' where device_id = p_device and ended_at is null;
    elsif p_action = 'unblock' then
        if v_device.blocked_at is null then return false; end if;
        update public.desk_devices set blocked_at = null, wrong_count = 0 where id = p_device;
    elsif p_action = 'rename' and length(btrim(coalesce(p_name, ''))) between 1 and 60 then
        update public.desk_devices set name = btrim(p_name) where id = p_device;
    else
        raise exception using errcode = '22023', message = 'DESK_NAME';
    end if;
    -- The owner is here: a letter that has not left yet would only ask for what is done.
    if p_action <> 'rename' then update public.desk_log set tell_at = null where biz_id = p_biz and device_id = p_device and action = 'blocked' and tell_at is not null; end if;
    insert into public.desk_log(biz_id, action, actor_id, device_id)
        values (p_biz, case p_action when 'disconnect' then 'disconnected' when 'unblock' then 'unblocked' else 'renamed' end, p_actor, p_device);
    return true;
end;
$$;

-- Marks or unmarks people for one branch. An administrator of the branch stays until they are no longer one.
create function public.set_desk_people(p_biz uuid, p_actor uuid, p_branch uuid, p_users uuid[], p_on boolean)
returns integer
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_users uuid[];
begin
    perform private.desk_owner(p_biz, p_actor);
    if not exists (select 1 from public.branches b where b.id = p_branch and b.biz_id = p_biz) then raise exception using errcode = '22023', message = 'DESK_BRANCH'; end if;
    if p_on then
        if exists (select 1 from unnest(p_users) u where u is null or not (private.business_owner(u, p_biz)
                or exists (select 1 from public.staff s where s.biz_id = p_biz and s.user_id = u and s.is_active))) then
            raise exception using errcode = '22023', message = 'DESK_PERSON';
        end if;
        with added as (insert into public.desk_people(branch_id, user_id, added_by) select distinct p_branch, u, p_actor from unnest(p_users) u on conflict do nothing returning user_id)
        select array_agg(user_id) into v_users from added;
    else
        with gone as (delete from public.desk_people where branch_id = p_branch and user_id = any(p_users) returning user_id)
        select array_agg(user_id) into v_users from gone;
    end if;
    insert into public.desk_log(biz_id, action, actor_id, target_user_id) select p_biz, case when p_on then 'person_added' else 'person_removed' end, p_actor, u from unnest(v_users) u;
    return coalesce(cardinality(v_users), 0);
end;
$$;

-- The owner never learns a PIN and never sets one: after this the person sets a new one on their own account.
create function public.reset_desk_pin(p_biz uuid, p_actor uuid, p_user uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
begin
    perform private.desk_owner(p_biz, p_actor);
    delete from public.desk_pins where biz_id = p_biz and user_id = p_user;
    if not found then return false; end if;
    update public.desk_unlocks set ended_at = clock_timestamp(), end_reason = 'rights' where biz_id = p_biz and user_id = p_user and ended_at is null;
    insert into public.desk_log(biz_id, action, actor_id, target_user_id) values (p_biz, 'pin_reset', p_actor, p_user);
    return true;
end;
$$;

-- The flag. A platform admin only; the devices and the people stay, and are refused while it is off.
create function public.set_desk_enabled(p_biz uuid, p_actor uuid, p_enabled boolean)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
begin
    if not public.finance_is_platform_admin(p_actor) then raise exception using errcode = '42501', message = 'DESK_FORBIDDEN'; end if;
    if p_enabled is not distinct from public.desk_enabled(p_biz) then return p_enabled; end if;
    if p_enabled then
        insert into public.desk_businesses(biz_id, enabled_by) select z.id, p_actor from public.businesses z where z.id = p_biz on conflict do nothing;
    else
        delete from public.desk_businesses where biz_id = p_biz;
        update public.desk_unlocks set ended_at = clock_timestamp(), end_reason = 'device' where biz_id = p_biz and ended_at is null;
    end if;
    insert into public.desk_log(biz_id, action, actor_id) select z.id, case when p_enabled then 'enabled' else 'disabled' end, p_actor from public.businesses z where z.id = p_biz;
    return public.desk_enabled(p_biz);
end;
$$;

-- The letters to the owner that are due. Taking one puts its next time off (5 minutes, then twice as long), so whoever takes it and dies does not
-- lose it; after 8 times it is left. The site says when it is sent.
create function public.desk_notices_claim(p_limit integer)
returns table (id uuid, biz_id uuid, action text, attempts integer)
language sql
volatile
security definer
set search_path = pg_catalog, public
as $$
    update public.desk_log l
       set tell_attempts = l.tell_attempts + 1, tell_at = case when l.tell_attempts < 7 then now() + interval '5 minutes' * power(2, l.tell_attempts) end
     where l.id in (select d.id from public.desk_log d where d.tell_at <= now() order by d.tell_at limit least(greatest(p_limit, 1), 100) for update skip locked)
    returning l.id, l.biz_id, l.action, l.tell_attempts;
$$;

create function public.desk_notice_sent(p_id uuid)
returns void
language sql
volatile
security definer
set search_path = pg_catalog, public
as $$ update public.desk_log set tell_at = null where id = p_id; $$;

do $grants$
declare
    v_function regprocedure;
begin
    foreach v_function in array array['public.desk_enabled(uuid)', 'public.desk_pair_start(text,text)', 'public.desk_pair_preview(uuid,uuid,text)',
        'public.desk_pair_approve(uuid,uuid,text,uuid,text)', 'public.desk_pair_claim(text,text)', 'public.desk_session(text,text,text)', 'public.desk_locked_day(text,date)',
        'public.desk_pin_attempt(text,uuid,text)', 'public.desk_pin_result(text,uuid,boolean)', 'public.set_desk_pin(uuid,uuid,text,text)', 'public.desk_pin_places(uuid,text)',
        'public.desk_context(text,uuid)', 'public.desk_activity(text,uuid)', 'public.desk_lock(text,uuid)', 'public.desk_command(text,uuid,text,jsonb)',
        'public.desk_notices_claim(integer)', 'public.desk_notice_sent(uuid)', 'public.desk_overview(uuid,uuid,text)', 'public.desk_device_change(uuid,uuid,uuid,text,text)', 'public.set_desk_people(uuid,uuid,uuid,uuid[],boolean)',
        'public.reset_desk_pin(uuid,uuid,uuid)', 'public.set_desk_enabled(uuid,uuid,boolean)']::regprocedure[] loop
        execute format('revoke all on function %s from public, anon, authenticated', v_function);
        execute format('grant execute on function %s to service_role', v_function);
        execute format('comment on function %s is %L', v_function, 'The reception desk (docs/RECEPTION_DESK.md). Service role only. 20261231320000.');
    end loop;
end;
$grants$;

-- ---------------------------------------------------------------- 8. triggers
-- «У стойки» in the history: an event written by the person whose desk is open in this transaction.
create function private.desk_event() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
    v_device uuid;
begin
    if new.actor_id is null or nullif(current_setting('kezek.desk_unlock', true), '') is null then return new; end if;
    select u.device_id into v_device from public.desk_unlocks u where u.id = current_setting('kezek.desk_unlock', true)::uuid and u.user_id = new.actor_id and u.biz_id = new.biz_id;
    if found then
        new.via := 'desk';
        new.desk_device_id := v_device;
    end if;
    return new;
end;
$$;
create trigger booking_events_desk before insert on public.booking_events for each row execute function private.desk_event();

-- A person who left a branch leaves its open screen, and the PIN when no desk of the business is theirs. The same for branch_admins and desk_people.
create function private.desk_rights_follow() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
    v_biz uuid;
begin
    select b.biz_id into v_biz from public.branches b where b.id = old.branch_id;
    if v_biz is null then return null; end if;
    if not exists (select 1 from public.branches b where b.biz_id = v_biz and (exists (select 1 from public.branch_admins a where a.branch_id = b.id and a.user_id = old.user_id)
            or exists (select 1 from public.desk_people d where d.branch_id = b.id and d.user_id = old.user_id))) then
        delete from public.desk_pins where biz_id = v_biz and user_id = old.user_id;
    end if;
    if not exists (select 1 from public.branch_admins a where a.branch_id = old.branch_id and a.user_id = old.user_id)
       and not exists (select 1 from public.desk_people d where d.branch_id = old.branch_id and d.user_id = old.user_id) then
        update public.desk_unlocks set ended_at = clock_timestamp(), end_reason = 'rights' where branch_id = old.branch_id and user_id = old.user_id and ended_at is null;
    end if;
    return null;
end;
$$;
create trigger desk_rights_follow_admin after delete on public.branch_admins for each row execute function private.desk_rights_follow();
create trigger desk_rights_follow_person after delete on public.desk_people for each row execute function private.desk_rights_follow();

-- After staff_rights_follow_card (triggers of one event run by name), so the locks of both are taken in one order. The owner keeps their desk.
create function private.staff_rights_follow_desk() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public
as $$
begin
    if old.user_id is null or not coalesce(old.is_active, false) then return null; end if;
    if tg_op = 'UPDATE' and new.user_id is not distinct from old.user_id and new.biz_id is not distinct from old.biz_id and coalesce(new.is_active, false) then return null; end if;
    if private.business_owner(old.user_id, old.biz_id) then return null; end if;
    delete from public.desk_people d using public.branches b where b.id = d.branch_id and b.biz_id = old.biz_id and d.user_id = old.user_id;
    delete from public.desk_pins where biz_id = old.biz_id and user_id = old.user_id;
    update public.desk_unlocks set ended_at = clock_timestamp(), end_reason = 'rights' where biz_id = old.biz_id and user_id = old.user_id and ended_at is null;
    return null;
end;
$$;
create trigger staff_rights_follow_desk after delete or update of user_id, biz_id, is_active on public.staff
    for each row execute function private.staff_rights_follow_desk();
revoke all on function private.desk_event(), private.desk_rights_follow(), private.staff_rights_follow_desk() from public, anon, authenticated, service_role;

commit;
