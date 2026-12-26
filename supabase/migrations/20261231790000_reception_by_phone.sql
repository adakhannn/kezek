-- The reception on a tablet, opened from one's own phone (decided with the owner on 25 December 2026; docs/design/RECEPTION_BY_QR.md).
--
-- The tablet of a branch shows a QR. A phone that has read it has seen this tablet lately, nothing more: whoever holds the phone is signed in there,
-- presses «Продолжить на планшете», and the tablet opens under that name. A client joins the live queue on the tablet; a person of the team opens
-- the work screen of 20261231320000 without the PIN.
--
-- 1. Tables, RLS on, no policies, no grants, used only by the functions below:
--      desk_codes    keyed hashes of the codes a tablet has shown. Not one-time: the tablet does not wait for a new client who signs up first.
--      desk_visits   a client at the tablet: who, where, since when. Kept for a day.
--    New columns: desk_unlocks.offered_at, .locale (pin_set_at may be null: opened from a phone); desk_devices.door_page, .door_seen_at;
--    walk_in_queue_entries.desk_device_id (the place was taken at that tablet), .client_here_at («Я у мастера»).
-- 2. A press on the phone offers a screen to the tablet for 30 seconds; the tablet asks «has anybody opened me?» and says what it shows. Only the page that
--    shows the newest code gets the offer (door_page: the hash of a secret in the memory of the page): a copied key of the device is not enough.
-- 3. The work screen asks the phone which number stands on the tablet. The number is not in the link, so a link that somebody sent opens nothing by itself.
-- 4. Two doors that never cross. The work screen is known by kezek.desk_unlock, as before; a client's screen by kezek.desk_visit. The checks of access
--    (private.desk_actor, desk_free_times) and public.desk_command look at the first only, so a client at the tablet gets no right of the team. The
--    setting alone gives nothing either: private.desk_visit_device reads the row every time (this tablet, this person, still open).
-- 5. At the tablet the queue asks no location, works also in the mode «ведёт салон», and does not refuse somebody who missed two calls, has joined three
--    times today or chose a master whose shift is not open yet: they stand in the salon, and the system has to take them. «Любой мастер» is first of all
--    one whose shift is open. Everything else is refused as before. Places taken at the tablet are not counted against joining from afar.
-- 6. public.desk_day: the day of a branch for the owner and its administrator, master by master: who is with a client now, how the clients came, who was
--    not received, and how long the master worked without a client. No money.
-- 7. public.walk_in_client_here: a client marked «не подошёл» or taken out of the queue says «Я у мастера». The queue does not change; the owner and the
--    master are told.
--
-- Bodies changed: walk_in_join, walk_in_preview, walk_in_entry_view, walk_in_pick (of 20261231690000), walk_in_evaluate, walk_in_master_refusal
-- (of 20261231740000), walk_in_client_refusal (of 20261214090000), walk_in_client_entries (of 20261213090000: a closed place is shown for 60 minutes, as
-- long as the master can bring the client back), walk_in_queue_skip_reason (of 20261213090100), claim_booking_notification (of 20261231220000),
-- desk_overview, private.desk_person (the owner needs no mark), private.desk_event, private.desk_rights_follow (of 20261231320000).
-- walk_in_join answers notify_event_id as well: the master hears of a new place at once, not with the next run of the cron.
--
-- ORDER: after 20261231780000; this file first, then the site. The site before it works on this database: the PIN and its functions stay and go with a
-- later migration. The new site on the old database: the reception says that it could not load.
-- Locks, until commit: ACCESS EXCLUSIVE on desk_unlocks, desk_devices, walk_in_queue_entries (columns), booking_notification_outbox (a check that scans its
-- rows); SHARE ROW EXCLUSIVE on auth.users (foreign key of an empty table). lock_timeout 800 ms (supabase/APPLY_MIGRATIONS.md): if busy, the file rolls
-- back whole, run it again.
--
-- Rollback: the site first, then in one transaction
--   delete from public.booking_notification_outbox where event_type = 'queue_here'; the check without it;
--   re-run the bodies named above from the files named there;
--   drop function public.desk_door_code(text, text, text, integer), public.desk_door(text, text, uuid, boolean), public.desk_code_state(text, uuid),
--     public.desk_code_use(text, uuid, text, integer, text, text, text), public.desk_close_mine(uuid), public.desk_visit_context(text, uuid),
--     public.desk_visit_preview(text, uuid, uuid, uuid[]), public.desk_visit_join(text, uuid, uuid, uuid, uuid[]), public.desk_visit_close(text, uuid),
--     public.desk_day(uuid, uuid, date, uuid), public.walk_in_client_here(uuid, uuid);
--   drop function private.desk_visit_begin(text, uuid), private.desk_visit_device(uuid, uuid), private.desk_visit_open(public.desk_visits),
--     private.desk_unlock_busy(public.desk_unlocks), private.desk_code_numbers(public.desk_codes), private.desk_device_refusal(public.desk_devices),
--     private.desk_first_name(uuid), private.desk_account_works(uuid), private.walk_in_client_queued(uuid, uuid),
--     private.walk_in_can_say_here(public.walk_in_queue_entries), private.range_minutes(tstzmultirange);
--   delete from public.desk_unlocks where pin_set_at is null; alter table public.desk_unlocks drop column offered_at, drop column locale, alter column pin_set_at set not null;
--   alter table public.desk_devices drop column door_page, drop column door_seen_at;
--   alter table public.walk_in_queue_entries drop column desk_device_id, drop column client_here_at;
--   drop table public.desk_visits, public.desk_codes;
--   then supabase migration repair --status reverted 20261231790000. The places in the queue stay; which of them were taken at the tablet is lost.
--
-- Probe after applying: scripts/sql/probe-reception-by-phone.sql (synthetic rows only, always rolled back).
begin;
set local lock_timeout = '800ms'; -- below deadlock_timeout: the migration gives way first, not a user's command
set local statement_timeout = '30s';

-- ---------------------------------------------------------------- 1. tables
create table public.desk_codes (
    code_hash text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
    device_id uuid not null references public.desk_devices(id) on delete cascade,
    number smallint not null check (number between 10 and 99),
    created_at timestamptz not null default clock_timestamp(),
    refused_at timestamptz
);
comment on table public.desk_codes is
    'Keyed hashes of the codes a tablet of the reception has shown in its QR. A code says one thing: this phone has seen this tablet lately. number: shown next to the QR, asked from the team; refused_at: another one was chosen. Gone after 30 minutes. 20261231790000.';
create index desk_codes_device on public.desk_codes(device_id, created_at desc);

create table public.desk_visits (
    id uuid primary key default gen_random_uuid(),
    device_id uuid not null references public.desk_devices(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    locale text not null check (locale in ('ru', 'ky', 'en')),
    opened_at timestamptz not null default clock_timestamp(),
    offered_at timestamptz default clock_timestamp(),
    last_action_at timestamptz not null default clock_timestamp(),
    ended_at timestamptz,
    end_reason text check (end_reason in ('joined', 'closed', 'replaced', 'idle')),
    check ((ended_at is null) = (end_reason is null))
);
comment on table public.desk_visits is
    'Clients at the tablet of the reception, opened from their own phones. offered_at: pressed on the phone, the tablet has not shown it yet. Kept for a day. 20261231790000.';
create unique index desk_visits_one_open on public.desk_visits(device_id) where ended_at is null;
create index desk_visits_user on public.desk_visits(user_id);
create index desk_visits_opened on public.desk_visits(opened_at);

alter table public.desk_codes enable row level security;
alter table public.desk_visits enable row level security;
revoke all on public.desk_codes, public.desk_visits from public, anon, authenticated, service_role;

alter table public.desk_unlocks alter column pin_set_at drop not null;
alter table public.desk_unlocks add column offered_at timestamptz;
alter table public.desk_unlocks add column locale text check (locale in ('ru', 'ky', 'en'));
comment on column public.desk_unlocks.pin_set_at is 'Which PIN it was opened with; null: from the person''s own phone (20261231790000).';
comment on column public.desk_unlocks.offered_at is 'Pressed on the phone, the tablet has not shown it yet. 20261231790000.';
alter table public.desk_devices add column door_page text check (door_page ~ '^[0-9a-f]{64}$');
alter table public.desk_devices add column door_seen_at timestamptz;
comment on column public.desk_devices.door_page is 'Hash of the secret of the page that shows the QR now. Only that page gets what a phone opens. 20261231790000.';
comment on column public.desk_devices.door_seen_at is 'Somebody has just opened the code of this tablet on a phone: it asks more often for a while. 20261231790000.';

alter table public.walk_in_queue_entries add column desk_device_id uuid references public.desk_devices(id) on delete set null;
alter table public.walk_in_queue_entries add column client_here_at timestamptz;
comment on column public.walk_in_queue_entries.desk_device_id is 'The client took this place at the tablet of the reception. A place added by the team has no device here. 20261231790000.';
comment on column public.walk_in_queue_entries.client_here_at is 'Closed as «не подошёл» or taken out, and the client says «Я у мастера». The place itself does not change. 20261231790000.';
create index walk_in_queue_entries_desk_device on public.walk_in_queue_entries(desk_device_id) where desk_device_id is not null;
create index walk_in_queue_entries_branch_day on public.walk_in_queue_entries(branch_id, queue_day);

alter table public.booking_notification_outbox drop constraint booking_notification_outbox_event_type_check;
alter table public.booking_notification_outbox add constraint booking_notification_outbox_event_type_check
    check (event_type in ('hold','confirm','cancel','reminder_24h','reminder_2h','review_request','review_reminder',
                          'queue_joined','queue_next','queue_called','queue_closed','queue_here','return_reminder',
                          'cancel_request','cancel_request_declined'));

-- ---------------------------------------------------------------- 2. the tablet, the person, the screens
-- Why a tablet cannot be used now; null: it can. For the functions that find it by a code; private.desk_device says the same about a key.
create function private.desk_device_refusal(p_device public.desk_devices)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select case
        when p_device.id is null or p_device.revoked_at is not null or p_device.last_seen_at < now() - interval '14 days' or p_device.connected_at < now() - interval '90 days' then 'DESK_DEVICE'
        when p_device.blocked_at is not null then 'DESK_BLOCKED'
        when not exists (select 1 from public.desk_businesses f where f.biz_id = p_device.biz_id)
          or not exists (select 1 from public.branches b where b.id = p_device.branch_id and b.biz_id = p_device.biz_id and b.is_active) then 'DESK_OFF' end;
$$;

-- What a person is called on a screen in the hall: the first word of the name. Null when there is none: a profile without a name may hold the e-mail.
create function private.desk_first_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select case when w.word <> '' and w.word !~ '[@0-9]' and w.word <> 'Пользователь' then left(w.word, 40) end
      from (select split_part(btrim(regexp_replace(coalesce(p.full_name, ''), '[[:cntrl:][:space:]]+', ' ', 'g')), ' ', 1) as word
              from public.profiles p where p.id = p_user) w;
$$;

create function private.desk_account_works(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select exists (select 1 from auth.users u where u.id = p_user and (u.banned_until is null or u.banned_until <= now()))
       and not exists (select 1 from public.user_suspensions x where x.user_id = p_user)
       and not exists (select 1 from public.user_lifecycle_commands c where c.user_id = p_user and not c.completed);
$$;

-- The owner opens the work screen of every branch without a mark (20261231320000 asked for one: there it also gave the place on the list of the PIN).
create or replace function private.desk_person(p_branch uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select p_user is not null
       and exists (select 1 from public.branches b where b.id = p_branch and b.is_active
                and (exists (select 1 from public.branch_admins a where a.branch_id = b.id and a.user_id = p_user)
                     or private.business_owner(p_user, b.biz_id)
                     or exists (select 1 from public.desk_people d where d.branch_id = b.id and d.user_id = p_user)
                        and exists (select 1 from public.staff s where s.biz_id = b.biz_id and s.user_id = p_user and s.is_active)))
       and private.desk_account_works(p_user);
$$;

-- The numbers the phone asks a person of the team to choose from: one of them stands on the tablet. One from each third of 10..99 and always the same for
-- one code, so neither the order nor asking again tells which. The hash is keyed: who knows the code cannot work the others out.
create function private.desk_code_numbers(p_code public.desk_codes)
returns integer[]
language sql
immutable
set search_path = pg_catalog, public
as $$
    select array_agg(case when (p_code.number - 10) / 30 = t then p_code.number
                          else 10 + 30 * t + ('x' || substr(p_code.code_hash, 1 + 6 * t, 6))::bit(24)::integer % 30 end order by t)
      from generate_series(0, 2) t;
$$;

-- The term of a client's screen by the clock of the moment. Pressed on the phone, but not shown yet: half a minute, then the tablet is free again.
create function private.desk_visit_open(p_visit public.desk_visits)
returns boolean
language sql
volatile
set search_path = pg_catalog, public
as $$
    select p_visit.id is not null and p_visit.ended_at is null
       and clock_timestamp() < least(p_visit.last_action_at + interval '90 seconds', p_visit.opened_at + interval '10 minutes', p_visit.offered_at + interval '30 seconds');
$$;

-- Whether the work screen keeps the tablet from others. One that was offered and never shown does not, after the same half a minute.
create function private.desk_unlock_busy(p_unlock public.desk_unlocks)
returns boolean
language sql
volatile
set search_path = pg_catalog, public
as $$
    select private.desk_unlock_open(p_unlock)
       and (p_unlock.offered_at is null or p_unlock.last_action_at > p_unlock.offered_at or clock_timestamp() < p_unlock.offered_at + interval '30 seconds');
$$;

-- The tablet at which this person stands in this transaction, or null. The setting is only a pointer: the row says who, where and whether it is open.
create function private.desk_visit_device(p_biz uuid, p_user uuid)
returns uuid
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select d.id from public.desk_visits v join public.desk_devices d on d.id = v.device_id
     where p_user is not null and v.id = nullif(current_setting('kezek.desk_visit', true), '')::uuid and v.user_id = p_user and d.biz_id = p_biz
       and v.offered_at is null and d.revoked_at is null and private.desk_visit_open(v);
$$;

-- Every step of a client at the tablet starts here. The step itself says that the tablet shows the screen and that somebody stands there; the row stays locked
-- until the end of the transaction, so nobody closes or replaces the screen while the place is being taken.
create function private.desk_visit_begin(p_key_hash text, p_visit uuid)
returns public.desk_visits
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_device public.desk_devices;
    v_visit public.desk_visits;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'DESK_FORBIDDEN';
    end if;
    v_device := private.desk_device(p_key_hash);
    update public.desk_visits v set offered_at = null, last_action_at = clock_timestamp()
     where v.id = p_visit and v.device_id = v_device.id and private.desk_visit_open(v) and private.desk_account_works(v.user_id)
    returning v.* into v_visit;
    if not found then raise exception using errcode = 'PT423', message = 'DESK_VISIT_OVER'; end if;
    perform set_config('kezek.desk_visit', v_visit.id::text, true);
    return v_visit;
end;
$$;

-- ---------------------------------------------------------------- 3. the queue knows the tablet
-- Whether the person already holds a place that keeps them from another: their own anywhere, or anybody's in this business.
create function private.walk_in_client_queued(p_biz uuid, p_client uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select exists (select 1 from public.walk_in_queue_entries e
                    where e.client_id = p_client and e.status in ('waiting', 'called', 'serving')
                      and (e.origin in ('client_app', 'client_web') or e.biz_id = p_biz));
$$;

-- «Я у мастера»: for the hour in which the master can bring the place back, once for every time it was closed.
create function private.walk_in_can_say_here(p_entry public.walk_in_queue_entries)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select p_entry.status in ('skipped', 'removed') and p_entry.closed_at > now() - interval '60 minutes'
       and p_entry.queue_day = private.walk_in_business_day(p_entry.biz_id)
       and (p_entry.client_here_at is null or p_entry.client_here_at < p_entry.closed_at);
$$;

CREATE OR REPLACE FUNCTION private.walk_in_client_refusal(p_biz uuid, p_client uuid, p_day date)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
    if private.walk_in_client_queued(p_biz, p_client) then return 'already_queued'; end if;
    -- 20261231790000: the limits below are for joining from afar. Whoever stands at the tablet of the salon is taken, and a place taken there is not
    -- counted; nor is one closed as «не подошёл» while its client says that they are here.
    if private.desk_visit_device(p_biz, p_client) is not null then return null; end if;
    if (select count(*) from public.walk_in_queue_entries e
         where e.client_id = p_client and e.origin in ('client_app', 'client_web') and e.desk_device_id is null and e.client_here_at is null
           and e.status = 'skipped' and e.closed_at > now() - interval '30 days') >= 2
       and exists (select 1 from public.walk_in_queue_entries e
                    where e.client_id = p_client and e.origin in ('client_app', 'client_web') and e.desk_device_id is null and e.client_here_at is null
                      and e.status = 'skipped' and e.closed_at > now() - interval '7 days') then
        return 'blocked';
    end if;
    if (select count(*) from public.walk_in_queue_entries e
         where e.client_id = p_client and e.origin in ('client_app', 'client_web') and e.desk_device_id is null and e.queue_day = p_day) >= 3 then
        return 'daily_limit';
    end if;
    return null;
end;
$function$;

CREATE OR REPLACE FUNCTION private.walk_in_master_refusal(p_biz uuid, p_branch uuid, p_staff uuid, p_as text, p_day date)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
    if not exists (select 1 from public.staff s where s.id = p_staff and s.biz_id = p_biz and s.is_active and s.walk_in_enabled)
        or (p_as in ('client', 'tablet') and p_staff = any(private.online_hidden_staff(p_biz, null))) then
        return 'staff_unavailable';
    end if;
    if not exists (select 1 from public.resolve_staff_day(p_staff, p_day) d
                    where d.branch_id = p_branch and jsonb_array_length(coalesce(d.intervals, '[]'::jsonb)) > 0) then
        return 'not_working_today';
    end if;
    -- 20261231790000: 'tablet' is a client who stands in the salon.
    if p_as not in ('client', 'tablet') then return null; end if;
    -- A closed shift ends the day for clients, whether the salon asks for an open one or not.
    if private.online_day_over(p_biz, p_staff, p_day, null) then return 'shift_closed'; end if;
    -- 20261231250000: while «Финансы» are off there are no shifts, so the rule is not asked; the setting itself stays.
    -- Somebody at the tablet is taken before the shift is opened: a master who forgets it would keep clients out of the system.
    if p_as = 'client' and (select b.walk_in_requires_shift from public.businesses b where b.id = p_biz) and private.business_section_on(p_biz, 'finance')
        and not exists (select 1 from public.staff_shifts sh where sh.staff_id = p_staff and sh.shift_date = p_day and sh.status = 'open') then
        return 'shift_not_open';
    end if;
    return null;
end;
$function$;

CREATE OR REPLACE FUNCTION private.walk_in_evaluate(p_biz uuid, p_branch uuid, p_staff uuid, p_services jsonb, p_as text, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_biz public.businesses;
    v_now timestamptz := date_trunc('minute', now());
    v_minutes integer;
    v_waiting integer;
    v_ahead integer;
    v_booked integer;
    v_from timestamptz;
    v_start timestamptz;
    -- 20261231740000: whether this master takes people today is asked by the salon page too, so the rule stands in a function of its own.
    v_reason text := private.walk_in_master_refusal(p_biz, p_branch, p_staff, p_as, p_day);
begin
    select * into v_biz from public.businesses where id = p_biz;
    if v_reason is null and exists (select 1 from jsonb_array_elements(p_services) s
                                     where not public._staff_performs_service(p_staff, (s->>'service_id')::uuid, p_branch)) then
        v_reason := 'service_not_performed';
    end if;
    select count(*) filter (where e.status = 'waiting'), count(*) filter (where e.status = 'called' or (e.status = 'waiting' and e.fits_today))
      into v_waiting, v_ahead
      from public.walk_in_queue_entries e
     where e.staff_id = p_staff and e.queue_day = p_day and e.status in ('waiting', 'called', 'serving');
    if v_reason is null and v_waiting >= v_biz.walk_in_max_waiting then
        v_reason := 'full';
    end if;
    if v_reason is null then
        select sum((s->>'duration_min')::integer) into v_minutes from jsonb_array_elements(p_services) s;
        -- After everybody in the queue whose visit still fits today.
        select greatest(v_now, max(b.end_at)) into v_from
          from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
         where e.staff_id = p_staff and e.queue_day = p_day and e.fits_today and e.status in ('waiting', 'called', 'serving');
        v_start := private.walk_in_fit(private.walk_in_windows(p_staff, p_day, v_now), coalesce(v_from, v_now), v_minutes);
        if v_start is null then
            v_reason := 'no_time_today';
        elsif v_start > now() + make_interval(mins => v_biz.walk_in_max_wait_min) then
            v_reason := 'wait_too_long';
        end if;
        select count(*) into v_booked from public.bookings b
         where b.staff_id = p_staff and b.source is distinct from 'walk_in' and b.start_at >= v_now and b.start_at < v_start
           and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()));
    end if;
    return jsonb_build_object('staff_id', p_staff, 'available', v_reason is null, 'reason', v_reason,
        'eta_start', v_start, 'position', coalesce(v_ahead, 0) + 1, 'waiting_count', coalesce(v_waiting, 0),
        'booked_ahead', coalesce(v_booked, 0), 'delay_min', private.walk_in_delay(p_staff, p_day))
        -- 20261231790000: at the tablet a master may be chosen whose shift is not open yet; the screen says so.
        || case when p_as = 'tablet' then jsonb_build_object('shift_open',
               private.walk_in_master_refusal(p_biz, p_branch, p_staff, 'client', p_day) is distinct from 'shift_not_open') else '{}'::jsonb end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.walk_in_pick(p_biz uuid, p_options jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select coalesce(
        (select o from jsonb_array_elements(p_options) o join public.staff st on st.id = (o->>'staff_id')::uuid
          cross join (select (now() at time zone private.walk_in_business_tz(p_biz))::date as day) today
          where (o->>'available')::boolean
          -- A master whose visit should have ended already is not free yet, whatever the plan says.
          -- 20261231790000: at the tablet, first of all one who is already at work.
          order by coalesce((o->>'shift_open')::boolean, true) desc, (o->>'eta_start')::timestamptz, (o->>'delay_min')::integer, (o->>'waiting_count')::integer,
                   private.staff_day_minutes(st.id, today.day), md5(st.id::text || today.day::text)
          limit 1),
        (select jsonb_build_object('staff_id', null, 'available', false, 'reason', r.reason, 'eta_start', null, 'position', null, 'waiting_count', null)
           from (select coalesce(
                    (select o->>'reason' from jsonb_array_elements(p_options) o
                      where o->>'reason' in ('wait_too_long', 'full', 'no_time_today', 'shift_not_open', 'shift_closed', 'service_not_performed')
                      order by array_position(array['wait_too_long', 'full', 'no_time_today', 'shift_not_open', 'shift_closed', 'service_not_performed'], o->>'reason')
                      limit 1),
                    'no_staff_available') as reason) r));
$function$;

CREATE OR REPLACE FUNCTION public.walk_in_join(p_request_id uuid, p_payload jsonb, p_actor uuid, p_origin text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET lock_timeout TO '5s'
AS $function$
declare
    v_as text := case when p_origin in ('client_app', 'client_web') then 'client' else p_origin end;
    v_existing public.walk_in_queue_entries;
    v_biz public.businesses;
    v_biz_id uuid;
    v_branch uuid;
    v_staff uuid;
    v_service_ids uuid[];
    v_services jsonb;
    v_client uuid;
    v_name text;
    v_phone text;
    v_email text;
    v_phone_e164 text;
    v_hash text;
    v_day date;
    v_candidates uuid[];
    v_options jsonb;
    v_best jsonb;
    v_reason text;
    v_start timestamptz;
    v_minutes integer;
    v_booking uuid;
    v_entry uuid;
    v_lat double precision;
    v_lon double precision;
    v_accuracy double precision;
    v_branch_lat double precision;
    v_branch_lon double precision;
    v_distance double precision;
    v_own_phone text;
    v_desk uuid;
    v_event uuid;
begin
    if p_request_id is null or p_actor is null or p_payload is null or jsonb_typeof(p_payload) <> 'object'
        or octet_length(p_payload::text) > 8192 or p_origin is null or v_as not in ('client', 'reception', 'staff') then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    begin
        v_biz_id := (p_payload->>'biz_id')::uuid;
        v_branch := (p_payload->>'branch_id')::uuid;
        v_staff := nullif(p_payload->>'staff_id', '')::uuid;
        if jsonb_typeof(p_payload->'service_ids') <> 'array' then raise exception 'INVALID_WALK_IN_REQUEST'; end if;
        select array_agg(x::uuid order by o) into v_service_ids from jsonb_array_elements_text(p_payload->'service_ids') with ordinality s(x, o);
        if v_as <> 'client' then
            v_client := nullif(p_payload->>'client_id', '')::uuid;
            v_name := nullif(btrim(p_payload->>'client_name'), '');
            v_phone := nullif(btrim(p_payload->>'client_phone'), '');
            v_email := nullif(btrim(p_payload->>'client_email'), '');
        else
            v_lat := (p_payload->>'lat')::double precision;
            v_lon := (p_payload->>'lon')::double precision;
            v_accuracy := (p_payload->>'accuracy_m')::double precision;
            v_phone := nullif(btrim(p_payload->>'client_phone'), '');
        end if;
    exception when others then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end;
    v_hash := private.walk_in_request_hash(p_origin, p_payload, case when v_as = 'client' then p_actor else v_client end);

    -- One request at a time per key; a repeat answers what the first one did, another request is refused.
    perform pg_advisory_xact_lock(hashtextextended('walk_in_join:' || p_request_id::text, 0));
    select * into v_existing from public.walk_in_queue_entries where request_id = p_request_id;
    if found then
        if v_existing.created_by is distinct from p_actor
            or (v_existing.request_hash is not null and v_existing.request_hash is distinct from v_hash) then
            raise exception using errcode = 'P0001', message = 'WALK_IN_REQUEST_CONFLICT';
        end if;
        return jsonb_build_object('entry', private.walk_in_entry_view(v_existing.id, v_as = 'client'), 'replayed', true);
    end if;

    if v_biz_id is null or v_branch is null or (v_as = 'staff' and v_staff is null)
        or length(coalesce(v_name, '')) > 100 or length(coalesce(v_phone, '')) > 32 or length(coalesce(v_email, '')) > 254 then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    if not exists (select 1 from public.branches br where br.id = v_branch and br.biz_id = v_biz_id and br.is_active is true) then
        raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
    end if;
    if v_as = 'client' then
        v_client := p_actor;
        -- 20261231790000: the tablet of the salon at which the client stands, or null.
        v_desk := private.desk_visit_device(v_biz_id, p_actor);
    else
        perform private.walk_in_assert_actor(v_biz_id, v_branch, v_staff, p_actor, v_as);
        v_phone_e164 := public.normalize_booking_phone(v_phone);
        if v_client is not null then
            -- Only a client of this business, or the account whose confirmed contact was typed at the desk.
            if not exists (select 1 from public.bookings b where b.biz_id = v_biz_id and b.client_id = v_client)
               and not exists (select 1 from public.find_accounts_by_contact(v_email, ltrim(v_phone_e164, '+')) f
                                where f.id = v_client and (v_email is not null or v_phone_e164 is not null)) then
                raise exception using errcode = '22023', message = 'WALK_IN_CLIENT_UNKNOWN';
            end if;
            v_name := null;
            v_phone := null;
            v_phone_e164 := null;
        end if;
    end if;
    select * into v_biz from public.businesses where id = v_biz_id;
    if v_biz.is_approved is not true or v_biz.walk_in_queue_mode = 'off' or (v_as = 'client' and v_desk is null and v_biz.walk_in_queue_mode <> 'clients') then
        raise exception using errcode = 'P0001', message = 'WALK_IN_DISABLED';
    end if;
    v_services := private.walk_in_services(v_biz_id, v_branch, v_service_ids);
    v_day := private.walk_in_business_day(v_biz_id);

    if v_as = 'client' then
        -- Near the branch (the formula and accuracy allowance of opening a shift, 20261208090000).
        select br.lat, br.lon into v_branch_lat, v_branch_lon from public.branches br where br.id = v_branch;
        if v_desk is null and v_biz.walk_in_join_radius_m is not null and v_branch_lat is not null and v_branch_lon is not null then
            if v_lat is null or v_lon is null or v_lat not between -90 and 90 or v_lon not between -180 and 180 then
                raise exception using errcode = 'P0001', message = 'WALK_IN_LOCATION_REQUIRED';
            end if;
            if v_accuracy is not null and (v_accuracy < 0 or v_accuracy > 1000) then
                raise exception using errcode = 'P0001', message = 'WALK_IN_LOCATION_IMPRECISE';
            end if;
            v_distance := 2 * 6371000 * asin(sqrt(
                power(sin(radians(v_lat - v_branch_lat) / 2), 2)
                + cos(radians(v_branch_lat)) * cos(radians(v_lat)) * power(sin(radians(v_lon - v_branch_lon) / 2), 2)));
            if v_distance - least(coalesce(v_accuracy, 0), 150) > v_biz.walk_in_join_radius_m then
                raise exception using errcode = 'P0001',
                    message = format('WALK_IN_TOO_FAR:%s:%s', (round(v_distance / 50) * 50)::integer, v_biz.walk_in_join_radius_m);
            end if;
        end if;
        v_reason := private.walk_in_client_refusal(v_biz_id, v_client, v_day);
        if v_reason is not null then
            raise exception using errcode = 'P0001', message = 'WALK_IN_' || upper(v_reason);
        end if;
        -- 20261231690000: a number to call, by the rule of create_confirmed_booking (20261231670000): the one just typed, else the account's.
        if v_phone is not null then
            v_own_phone := public.normalize_booking_phone(v_phone);
            if v_own_phone is null then
                raise exception using errcode = 'P0001', message = 'WALK_IN_PHONE_INVALID';
            end if;
        end if;
        v_phone_e164 := coalesce(v_own_phone, private.client_contact_phone(v_client));
        if v_phone_e164 is null then
            raise exception using errcode = 'P0001', message = 'WALK_IN_PHONE_REQUIRED';
        end if;
        v_phone := v_phone_e164;
    elsif (v_client is not null and exists (select 1 from public.walk_in_queue_entries e
                                              where e.biz_id = v_biz_id and e.client_id = v_client
                                                and e.status in ('waiting', 'called', 'serving')))
       or (v_phone_e164 is not null and exists (select 1 from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id
                                                  where e.biz_id = v_biz_id and v_phone_e164 in (e.client_phone_e164, b.client_phone)
                                                    and e.status in ('waiting', 'called', 'serving'))) then
        raise exception using errcode = 'P0001', message = 'WALK_IN_ALREADY_QUEUED';
    end if;

    -- The masters of this branch (home branch or working here today), locked in id order (the staff row is
    -- the lock of every booking command).
    select array_agg(st.id order by st.id) into v_candidates
      from public.staff st
     where st.biz_id = v_biz_id and st.is_active is true
       and (st.id = v_staff
            or (v_staff is null and (st.branch_id = v_branch or private.walk_in_staff_branch(st.id, v_day) = v_branch)));
    if v_candidates is null then
        raise exception using errcode = 'P0001', message = case when v_staff is null then 'WALK_IN_NO_STAFF_AVAILABLE' else 'WALK_IN_STAFF_UNAVAILABLE' end;
    end if;
    perform 1 from public.staff st where st.id = any(v_candidates) order by st.id for update;
    -- The places as they are this minute, not as the last run of the cron left them.
    perform private.walk_in_replan(c, v_day) from unnest(v_candidates) c;
    select coalesce(jsonb_agg(private.walk_in_evaluate(v_biz_id, v_branch, c, v_services, case when v_desk is null then v_as else 'tablet' end, v_day) order by c), '[]'::jsonb)
      into v_options from unnest(v_candidates) c;
    if v_staff is not null then
        v_best := v_options->0;
    else
        select coalesce(jsonb_agg(o), '[]'::jsonb) into v_options
          from jsonb_array_elements(v_options) o where o->>'reason' is distinct from 'not_working_today' and o->>'reason' is distinct from 'staff_unavailable';
        v_best := private.walk_in_pick(v_biz_id, v_options);
    end if;
    if not (v_best->>'available')::boolean then
        raise exception using errcode = 'P0001', message = 'WALK_IN_' || upper(v_best->>'reason');
    end if;
    v_staff := (v_best->>'staff_id')::uuid;
    v_start := (v_best->>'eta_start')::timestamptz;
    select sum((s->>'duration_min')::integer) into v_minutes from jsonb_array_elements(v_services) s;

    insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source,
                                client_id, client_name, client_phone)
    values (v_biz_id, v_branch, (v_services->0->>'service_id')::uuid, v_staff, v_start, v_start + make_interval(mins => v_minutes),
            'confirmed', 'walk_in', v_client, case when v_client is null then v_name end, case when v_client is null or v_as = 'client' then v_phone end)
    returning id into v_booking;
    if jsonb_array_length(v_services) > 1 then
        insert into public.booking_services(booking_id, service_id, duration_min, order_index)
            select v_booking, (s->>'service_id')::uuid, (s->>'duration_min')::integer, (s->>'order_index')::integer
              from jsonb_array_elements(v_services) s;
    end if;
    begin
        insert into public.walk_in_queue_entries(biz_id, branch_id, staff_id, booking_id, queue_day, client_id, client_phone_e164,
                                                 origin, created_by, request_id, request_hash, duration_min, desk_device_id)
        -- The number of a guest the desk added is one person in one queue. A client who joined is known by the account: a number somebody
        -- else typed must not keep them out, nor tell them who waits here.
        values (v_biz_id, v_branch, v_staff, v_booking, v_day, v_client, case when v_as <> 'client' then v_phone_e164 end,
                p_origin, p_actor, p_request_id, v_hash, v_minutes, v_desk)
        returning id into v_entry;
    exception when unique_violation then
        raise exception using errcode = 'P0001', message = 'WALK_IN_ALREADY_QUEUED';
    end;
    if v_own_phone is not null then
        -- Kept for the next time, as after a booking: a profile that has a working number keeps its own.
        insert into public.profiles as p (id, full_name, phone)
            select u.id, coalesce(u.raw_user_meta_data->>'full_name', u.email, 'Пользователь'), v_own_phone from auth.users u where u.id = v_client
            on conflict (id) do update set phone = excluded.phone where public.normalize_booking_phone(p.phone) is null;
    end if;
    perform private.walk_in_replan(v_staff, v_day);
    -- 20261231290000: who joined or was added, by whom.
    perform private.booking_created_event(v_booking, p_actor, 'queue', v_as = 'client');
    if v_as = 'client' then
        v_event := private.walk_in_enqueue(v_booking, 'queue_joined');
    end if;
    return jsonb_build_object('entry', private.walk_in_entry_view(v_entry, v_as = 'client'), 'replayed', false, 'notify_event_id', v_event);
end;
$function$;

CREATE OR REPLACE FUNCTION public.walk_in_preview(p_biz uuid, p_branch uuid, p_staff uuid, p_service_ids uuid[], p_actor uuid, p_origin text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_as text := case when p_origin in ('client_app', 'client_web') then 'client' else p_origin end;
    v_biz public.businesses;
    v_day date;
    v_services jsonb;
    v_options jsonb;
    v_reason text;
    v_best jsonb;
    v_starts jsonb := '{}'::jsonb;
    v_more jsonb := '{}'::jsonb;
    v_desk uuid;
begin
    if p_biz is null or p_branch is null or p_actor is null or v_as not in ('client', 'reception', 'staff')
        or (v_as = 'staff' and p_staff is null) then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_REQUEST';
    end if;
    if not exists (select 1 from public.branches br where br.id = p_branch and br.biz_id = p_biz and br.is_active is true) then
        raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND';
    end if;
    if v_as <> 'client' then
        perform private.walk_in_assert_actor(p_biz, p_branch, p_staff, p_actor, v_as);
    end if;
    v_services := private.walk_in_services(p_biz, p_branch, p_service_ids);
    select * into v_biz from public.businesses where id = p_biz;
    -- 20261231790000: the tablet of the salon at which the client stands, or null.
    if v_as = 'client' then v_desk := private.desk_visit_device(p_biz, p_actor); end if;
    v_day := private.walk_in_business_day(p_biz);
    if v_biz.is_approved is not true or v_biz.walk_in_queue_mode = 'off' or (v_as = 'client' and v_desk is null and v_biz.walk_in_queue_mode <> 'clients') then
        v_reason := 'disabled';
    elsif v_as = 'client' then
        v_reason := private.walk_in_client_refusal(p_biz, p_actor, v_day);
    end if;
    if v_reason is not null then
        return jsonb_build_object('staff_id', p_staff, 'available', false, 'reason', v_reason, 'eta_start', null,
            'position', null, 'waiting_count', null, 'options', '[]'::jsonb);
    end if;
    if v_as = 'client' and v_desk is null then
        -- 20261231690000: what a client weighs before joining: the first time that can be booked today for the same visit (with each
        -- master, and the earliest of them), and their own booking here later today (the queue does not replace it).
        select coalesce(jsonb_object_agg(f.staff_id, f.first_start), '{}'::jsonb) into v_starts
          from (select s.staff_id, min(s.start_at) as first_start
                  from public.get_public_branch_starts_v1(p_branch, v_day, 1, p_service_ids, null, null, p_staff, true) s
                 where s.staff_id is not null and s.start_at is not null group by s.staff_id) f;
        v_more := jsonb_build_object(
            'online_start', (select min(x.value::timestamptz) from jsonb_each_text(v_starts) x),
            'own_booking', (select jsonb_build_object('id', b.id, 'start_at', b.start_at, 'staff_name', st.full_name)
                              from public.bookings b left join public.staff st on st.id = b.staff_id
                             where b.biz_id = p_biz and b.client_id = p_actor and b.source is distinct from 'walk_in' and b.status = 'confirmed'
                               and b.for_other is not true and b.start_at > now()
                               and (b.start_at at time zone private.walk_in_business_tz(p_biz))::date = v_day
                             order by b.start_at limit 1));
    end if;
    select coalesce(jsonb_agg(private.walk_in_evaluate(p_biz, p_branch, st.id, v_services, case when v_desk is null then v_as else 'tablet' end, v_day) order by st.id), '[]'::jsonb)
      into v_options
      from public.staff st
     where st.biz_id = p_biz and st.is_active is true
       and (st.id = p_staff
            or (p_staff is null and (st.branch_id = p_branch or private.walk_in_staff_branch(st.id, v_day) = p_branch)));
    if p_staff is not null then
        v_best := coalesce(v_options->0, jsonb_build_object('staff_id', p_staff, 'available', false, 'reason', 'staff_unavailable',
            'eta_start', null, 'position', null, 'waiting_count', null));
        return v_best || v_more || jsonb_build_object('options', '[]'::jsonb);
    end if;
    -- Only masters who work in this branch today are options of «any master».
    select coalesce(jsonb_agg(case when v_as = 'client' and v_desk is null then o || jsonb_build_object('online_start', v_starts->(o->>'staff_id')) else o end), '[]'::jsonb)
      into v_options
      from jsonb_array_elements(v_options) o where o->>'reason' is distinct from 'not_working_today' and o->>'reason' is distinct from 'staff_unavailable';
    return private.walk_in_pick(p_biz, v_options) || v_more || jsonb_build_object('options', v_options);
end;
$function$;

CREATE OR REPLACE FUNCTION private.walk_in_entry_view(p_entry_id uuid, p_client boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_entry public.walk_in_queue_entries;
    v_booking public.bookings;
    v_ahead integer;
    v_booked integer;
    v_tz text;
    v_services jsonb;
    v_view jsonb;
    v_told_by text;
begin
    select * into v_entry from public.walk_in_queue_entries where id = p_entry_id;
    if not found then return null; end if;
    select * into v_booking from public.bookings where id = v_entry.booking_id;
    if v_entry.status in ('waiting', 'called') then
        v_told_by := private.walk_in_told_by(v_entry.client_id);
        -- Called tickets are ahead of the waiting ones; inside each group the order of the call and of joining. Nobody waits for a
        -- visit that no longer fits today, so it is ahead of nobody who does.
        select count(*) into v_ahead
          from public.walk_in_queue_entries e
         where e.staff_id = v_entry.staff_id and e.queue_day = v_entry.queue_day and e.id <> v_entry.id
           and ((e.status = 'called' and (v_entry.status = 'waiting' or (e.called_at, e.id) < (v_entry.called_at, v_entry.id)))
                or (e.status = 'waiting' and v_entry.status = 'waiting' and (e.fits_today or not v_entry.fits_today)
                    and (e.joined_at, e.id) < (v_entry.joined_at, v_entry.id)));
    end if;
    if v_entry.status = 'waiting' and v_entry.fits_today then
        -- People with a booking who come before: the queue does not pass them.
        select count(*) into v_booked from public.bookings b
         where b.staff_id = v_entry.staff_id and b.source is distinct from 'walk_in'
           and b.start_at >= date_trunc('minute', now()) and b.start_at < v_booking.start_at
           and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()));
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name_ru', s.name_ru, 'name_ky', s.name_ky, 'name_en', s.name_en,
                                                 'duration_min', x.duration_min) order by x.ord), '[]'::jsonb)
      into v_services
      from (select bs.service_id, bs.duration_min, bs.order_index as ord from public.booking_services bs where bs.booking_id = v_booking.id
            union all
            select v_booking.service_id, coalesce(v_entry.duration_min, extract(epoch from v_booking.end_at - v_booking.start_at) / 60)::integer, 0
             where not exists (select 1 from public.booking_services bs where bs.booking_id = v_booking.id)) x
      join public.services s on s.id = x.service_id;
    v_view := jsonb_build_object(
        'id', v_entry.id, 'status', v_entry.status, 'close_reason', v_entry.close_reason, 'booking_id', v_entry.booking_id,
        'biz_id', v_entry.biz_id, 'branch_id', v_entry.branch_id, 'staff_id', v_entry.staff_id, 'queue_day', v_entry.queue_day,
        'start_at', v_booking.start_at, 'end_at', v_booking.end_at,
        'eta_start', case when v_entry.status = 'waiting' then greatest(v_booking.start_at, now())
                          when v_entry.status = 'called' then now() else v_booking.start_at end,
        'position', case when v_entry.status in ('waiting', 'called') then coalesce(v_ahead, 0) + 1 end,
        'people_ahead', case when v_entry.status in ('waiting', 'called') then coalesce(v_ahead, 0) end,
        'joined_at', v_entry.joined_at, 'called_at', v_entry.called_at, 'serving_at', v_entry.serving_at, 'closed_at', v_entry.closed_at,
        'services', v_services)
        || jsonb_build_object(
        'booked_ahead', v_booked,
        'fits_today', v_entry.fits_today,
        'delay_min', case when v_entry.status = 'waiting' then private.walk_in_delay(v_entry.staff_id, v_entry.queue_day) end,
        'return_until', case when v_entry.status = 'skipped' and v_booking.status = 'no_show' and v_entry.closed_at > now() - interval '60 minutes'
                                  and v_entry.queue_day = private.walk_in_business_day(v_entry.biz_id) then v_entry.closed_at + interval '60 minutes' end,
        -- 20261231790000: «Я у мастера», said after this closing.
        'here_at', case when v_entry.client_here_at >= v_entry.closed_at then v_entry.client_here_at end);
    if p_client then
        return v_view || jsonb_build_object(
            'told_by', v_told_by,
            'here_until', case when private.walk_in_can_say_here(v_entry) then v_entry.closed_at + interval '60 minutes' end,
            'business', (select jsonb_build_object('name', z.name, 'slug', z.slug, 'tz', private.walk_in_business_tz(z.id)) from public.businesses z where z.id = v_entry.biz_id),
            'branch', (select jsonb_build_object('name', br.name, 'address', br.address) from public.branches br where br.id = v_entry.branch_id),
            'staff', (select jsonb_build_object('id', st.id, 'name', st.full_name) from public.staff st where st.id = v_entry.staff_id));
    end if;
    v_tz := private.walk_in_business_tz(v_entry.biz_id);
    return v_view || jsonb_build_object(
        'origin', v_entry.origin, 'call_count', v_entry.call_count, 'client_id', v_entry.client_id,
        'booking_status', v_booking.status, 'off_calendar', v_booking.off_calendar,
        -- Whether, not how: the salon has to know when to call aloud, not where the client reads messages.
        'gets_messages', v_told_by <> 'none',
        'client_name', coalesce(v_booking.client_name, (select p.full_name from public.profiles p where p.id = v_entry.client_id)),
        'client_phone', coalesce(v_booking.client_phone, (select p.phone from public.profiles p where p.id = v_entry.client_id)),
        -- The same person is booked here later today: after this visit somebody should ask whether that booking still stands.
        'later_booking', case when v_entry.status in ('waiting', 'called', 'serving') then (
            select jsonb_build_object('id', b.id, 'start_at', b.start_at, 'staff_name', st.full_name)
              from public.bookings b left join public.staff st on st.id = b.staff_id
             where b.biz_id = v_entry.biz_id and b.source is distinct from 'walk_in' and b.status = 'confirmed' and b.for_other is not true
               and (b.client_id = v_entry.client_id or b.client_phone = coalesce(v_entry.client_phone_e164, v_booking.client_phone))
               and b.start_at > now() and (b.start_at at time zone v_tz)::date = v_entry.queue_day
             order by b.start_at limit 1) end);
end;
$function$;

CREATE OR REPLACE FUNCTION public.walk_in_client_entries(p_client uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select coalesce(jsonb_agg(private.walk_in_entry_view(e.id, true) order by e.joined_at desc), '[]'::jsonb)
      from public.walk_in_queue_entries e
     where p_client is not null and e.client_id = p_client
       and (e.status in ('waiting', 'called', 'serving') or e.closed_at > now() - interval '60 minutes');
$function$;

-- ---------------------------------------------------------------- 4. the door: the code on the tablet and the press on the phone
-- A new code; those of the last half an hour still work. The site makes it and keeps only this hash. The page that shows it becomes the door of the tablet.
create function public.desk_door_code(p_key_hash text, p_page_hash text, p_code_hash text, p_number integer)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_device public.desk_devices := private.desk_device(p_key_hash);
begin
    update public.desk_devices set door_page = p_page_hash where id = v_device.id;
    update public.desk_visits v set ended_at = clock_timestamp(), end_reason = 'idle' where v.device_id = v_device.id and v.ended_at is null and not private.desk_visit_open(v);
    delete from public.desk_visits where id in (select v.id from public.desk_visits v where v.opened_at < now() - interval '1 day' for update skip locked);
    delete from public.desk_codes c where c.device_id = v_device.id and c.created_at < clock_timestamp() - interval '30 minutes';
    insert into public.desk_codes(code_hash, device_id, number) values (p_code_hash, v_device.id, p_number);
    return true;
end;
$$;

-- «Has anybody opened me?», every few seconds, with the screen the page shows now (null: the QR) and whether somebody has touched it since the last question.
-- An offer is answered until the page says that it shows it, so a lost answer loses nothing.
create function public.desk_door(p_key_hash text, p_page_hash text, p_showing uuid, p_active boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_device public.desk_devices := private.desk_device(p_key_hash);
    v_opened jsonb;
begin
    -- Another window of the same browser shows the QR now, or somebody has copied the key: this one stops and says so.
    if v_device.door_page is distinct from p_page_hash then return jsonb_build_object('moved', true); end if;
    -- «На связи» for the phone: written at most four times a minute.
    if v_device.last_seen_at < now() - interval '15 seconds' then update public.desk_devices set last_seen_at = now() where id = v_device.id; end if;
    if p_showing is not null then
        update public.desk_visits v set offered_at = null, last_action_at = clock_timestamp()
         where v.id = p_showing and v.device_id = v_device.id and (p_active or v.offered_at is not null) and private.desk_visit_open(v);
        update public.desk_unlocks u set offered_at = null where u.id = p_showing and u.device_id = v_device.id and u.offered_at is not null;
    end if;
    select o.opened into v_opened from (
        select jsonb_build_object('as', 'client', 'id', v.id, 'name', private.desk_first_name(v.user_id), 'locale', v.locale) as opened
          from public.desk_visits v where v.device_id = v_device.id and v.ended_at is null and v.offered_at is not null and v.id is distinct from p_showing and private.desk_visit_open(v)
        union all
        select jsonb_build_object('as', 'work', 'id', u.id, 'name', private.booking_actor_name(u.user_id, u.biz_id), 'locale', u.locale)
          from public.desk_unlocks u where u.device_id = v_device.id and u.opened_at is not null and u.ended_at is null
           and u.offered_at > clock_timestamp() - interval '30 seconds' and u.id is distinct from p_showing and private.desk_unlock_open(u)) o limit 1;
    return jsonb_build_object('moved', false, 'opened', v_opened,
        -- What the page shows has been closed: from the phone, by the next person, by its term.
        'over', p_showing is not null and not exists (select 1 from public.desk_visits v where v.id = p_showing and v.device_id = v_device.id and private.desk_visit_open(v))
                and not exists (select 1 from public.desk_unlocks u where u.id = p_showing and u.device_id = v_device.id and private.desk_unlock_open(u)),
        -- The code on the tablet is no good for the team any more (another number was chosen), or there is none: the page asks for a new one at once.
        'renew', coalesce((select c.refused_at is not null from public.desk_codes c where c.device_id = v_device.id order by c.created_at desc limit 1), true),
        -- How many seconds ago a phone looked at the code: the page asks more often after that, and does not change the code while somebody is pressing.
        'seen', extract(epoch from now() - v_device.door_seen_at)::integer);
end;
$$;

-- What the phone shows for a code: where this is, whether the tablet is free, and who the person is here. Reading it changes nothing but the pace of the tablet.
create function public.desk_code_state(p_code_hash text, p_user uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_code public.desk_codes;
    v_device public.desk_devices;
    v_biz public.businesses;
    v_branch public.branches;
    v_visit public.desk_visits;
    v_unlock public.desk_unlocks;
    v_day date;
    v_busy uuid;
begin
    select c.* into v_code from public.desk_codes c where c.code_hash = p_code_hash and c.created_at > clock_timestamp() - interval '30 minutes';
    if not found then return jsonb_build_object('status', 'old'); end if;
    select d.* into v_device from public.desk_devices d where d.id = v_code.device_id;
    if private.desk_device_refusal(v_device) is not null then return jsonb_build_object('status', 'off'); end if;
    if coalesce(v_device.door_seen_at, '-infinity') < now() - interval '1 minute' then
        update public.desk_devices set door_seen_at = now() where id = v_device.id;
    end if;
    select z.* into v_biz from public.businesses z where z.id = v_device.biz_id;
    select b.* into v_branch from public.branches b where b.id = v_device.branch_id;
    select v.* into v_visit from public.desk_visits v where v.device_id = v_device.id and v.ended_at is null;
    select u.* into v_unlock from public.desk_unlocks u where u.device_id = v_device.id and u.opened_at is not null and u.ended_at is null;
    v_busy := case when private.desk_visit_open(v_visit) then v_visit.user_id when private.desk_unlock_busy(v_unlock) then v_unlock.user_id end;
    v_day := private.walk_in_business_day(v_biz.id);
    return jsonb_build_object('status', 'ready', 'business_name', v_biz.name, 'business_slug', v_biz.slug, 'branch_name', v_branch.name,
        'device_name', v_device.name, 'time_zone', private.walk_in_business_tz(v_biz.id),
        -- Whether clients may join here now, and how many masters still take somebody today.
        'queue', v_biz.is_approved is true and v_biz.walk_in_queue_mode <> 'off',
        'masters', (select count(*) from public.staff s where s.biz_id = v_biz.id and s.is_active and private.walk_in_day_end(s.id, v_day) > now()
                       and private.walk_in_master_refusal(v_biz.id, v_branch.id, s.id, 'tablet', v_day) is null),
        'busy', v_busy is not null and v_busy is distinct from p_user,
        -- The work screen does not ask the door: silent and busy is not asleep.
        'asleep', v_busy is null and v_device.last_seen_at < clock_timestamp() - interval '75 seconds',
        'person', case when p_user is not null then jsonb_build_object(
            'name', private.desk_first_name(p_user), 'phone', private.client_contact_phone(p_user) is not null,
            -- The team chooses the number that stands on the tablet, so only the code it shows now is good for them.
            'team', private.desk_person(v_branch.id, p_user),
            'numbers', case when private.desk_person(v_branch.id, p_user) and v_code.refused_at is null and v_code.created_at > clock_timestamp() - interval '10 minutes'
                                 and not exists (select 1 from public.desk_codes n where n.device_id = v_device.id and n.created_at > v_code.created_at)
                            then to_jsonb(private.desk_code_numbers(v_code)) end,
            -- The screen this person has opened, and whether the tablet shows it already.
            'opened', case when v_busy = p_user then case when private.desk_visit_open(v_visit) then jsonb_build_object('as', 'client', 'shown', v_visit.offered_at is null)
                                                          else jsonb_build_object('as', 'work', 'shown', v_unlock.offered_at is null) end end,
            'queued', (select jsonb_build_object('entry_id', e.id, 'status', e.status, 'business_name', z.name, 'staff_name', s.full_name, 'here', e.branch_id = v_branch.id)
                         from public.walk_in_queue_entries e join public.businesses z on z.id = e.biz_id join public.staff s on s.id = e.staff_id
                        where e.client_id = p_user and e.status in ('waiting', 'called', 'serving') and (e.origin in ('client_app', 'client_web') or e.biz_id = v_biz.id)
                        order by e.biz_id = v_biz.id desc, e.joined_at limit 1),
            -- Booked for today, also when the time has just come: there is nothing to do at the tablet.
            'booking', (select jsonb_build_object('start_at', b.start_at, 'staff_name', s.full_name)
                          from public.bookings b left join public.staff s on s.id = b.staff_id
                         where b.client_id = p_user and b.biz_id = v_biz.id and b.source is distinct from 'walk_in' and b.status = 'confirmed' and b.for_other is not true
                           and b.end_at > now() and (b.start_at at time zone private.walk_in_business_tz(v_biz.id))::date = v_day
                         order by b.start_at limit 1)) end);
end;
$$;

-- «Продолжить на планшете», and the number of the tablet for the work screen. The only thing that opens a tablet, and always by the press of the person who is
-- signed in on the phone. A name and a number are asked from whoever has none, like before every booking; what a profile already has stays.
create function public.desk_code_use(p_code_hash text, p_user uuid, p_as text, p_number integer, p_name text, p_phone text, p_locale text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_code public.desk_codes;
    v_device public.desk_devices;
    v_visit public.desk_visits;
    v_unlock public.desk_unlocks;
    v_now timestamptz := clock_timestamp();
    v_locale text := case when p_locale in ('ru', 'ky', 'en') then p_locale else 'ru' end;
    v_name text := nullif(btrim(left(btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:][:space:]]+', ' ', 'g')), 100)), '');
    v_phone text;
    v_id uuid;
begin
    if p_user is null or p_as is null or p_as not in ('client', 'work') then raise exception using errcode = '22023', message = 'DESK_COMMAND'; end if;
    -- One opening at a time: the tablet, then its screens.
    select d.* into v_device from public.desk_codes c join public.desk_devices d on d.id = c.device_id where c.code_hash = p_code_hash for no key update of d;
    select c.* into v_code from public.desk_codes c where c.code_hash = p_code_hash and c.created_at > v_now - interval '30 minutes';
    if not found or p_as = 'work' and (v_code.refused_at is not null or v_code.created_at < v_now - interval '10 minutes'
            or exists (select 1 from public.desk_codes n where n.device_id = v_code.device_id and n.created_at > v_code.created_at)) then
        raise exception using errcode = 'P0002', message = 'DESK_QR_OLD';
    end if;
    if private.desk_device_refusal(v_device) is not null then raise exception using errcode = 'PT403', message = 'DESK_OFF'; end if;

    if p_as = 'work' then
        if not private.desk_person(v_device.branch_id, p_user) then raise exception using errcode = '42501', message = 'DESK_NOT_TEAM'; end if;
        if v_code.number is distinct from p_number then
            -- An answer, not an error: the refusal has to stay. The code is no good for the team any more, for clients it is.
            update public.desk_codes set refused_at = v_now where code_hash = p_code_hash;
            return jsonb_build_object('status', 'wrong_number');
        end if;
    else
        if not private.desk_account_works(p_user) then raise exception using errcode = '42501', message = 'DESK_FORBIDDEN'; end if;
        if not exists (select 1 from public.businesses z where z.id = v_device.biz_id and z.is_approved is true and z.walk_in_queue_mode <> 'off') then
            raise exception using errcode = 'P0001', message = 'WALK_IN_DISABLED';
        end if;
        if private.walk_in_client_queued(v_device.biz_id, p_user) then raise exception using errcode = 'P0001', message = 'WALK_IN_ALREADY_QUEUED'; end if;
        if nullif(btrim(p_phone), '') is not null then
            v_phone := public.normalize_booking_phone(left(p_phone, 40));
            if v_phone is null then raise exception using errcode = 'P0001', message = 'WALK_IN_PHONE_INVALID'; end if;
        elsif private.client_contact_phone(p_user) is null then
            raise exception using errcode = 'P0001', message = 'WALK_IN_PHONE_REQUIRED';
        end if;
        if private.desk_first_name(p_user) is null and (v_name is null or split_part(v_name, ' ', 1) ~ '[@0-9]') then
            raise exception using errcode = 'P0001', message = 'DESK_NAME_REQUIRED';
        end if;
    end if;

    -- Somebody else is at the tablet. One's own screen, of either kind, gives way.
    select v.* into v_visit from public.desk_visits v where v.device_id = v_device.id and v.ended_at is null for update;
    select u.* into v_unlock from public.desk_unlocks u where u.device_id = v_device.id and u.opened_at is not null and u.ended_at is null for update;
    if v_visit.user_id <> p_user and private.desk_visit_open(v_visit) or v_unlock.user_id <> p_user and private.desk_unlock_busy(v_unlock) then
        raise exception using errcode = 'P0001', message = 'DESK_TAKEN';
    end if;
    if v_device.last_seen_at < v_now - interval '75 seconds' and not coalesce(private.desk_unlock_busy(v_unlock), false) then
        raise exception using errcode = 'P0001', message = 'DESK_ASLEEP';
    end if;

    if p_as = 'client' then
        if v_name is not null or v_phone is not null then
            insert into public.profiles as p (id, full_name, phone)
                select u.id, coalesce(v_name, u.raw_user_meta_data->>'full_name', u.email, 'Пользователь'), v_phone from auth.users u where u.id = p_user
                on conflict (id) do update set
                    full_name = case when v_name is not null and private.desk_first_name(p.id) is null then excluded.full_name else p.full_name end,
                    phone = case when v_phone is not null and public.normalize_booking_phone(p.phone) is null then excluded.phone else p.phone end;
        end if;
        update public.desk_unlocks set ended_at = v_now, end_reason = 'replaced' where id = v_unlock.id;
        -- Pressed again: the same screen, with what is chosen on it. A page that has lost it gets it back.
        update public.desk_visits set offered_at = v_now, last_action_at = v_now, locale = v_locale
         where id = v_visit.id and user_id = p_user and private.desk_visit_open(v_visit) returning id into v_id;
        if v_id is null then
            update public.desk_visits set ended_at = v_now, end_reason = 'replaced' where id = v_visit.id;
            insert into public.desk_visits(device_id, user_id, locale, opened_at, offered_at, last_action_at) values (v_device.id, p_user, v_locale, v_now, v_now, v_now);
        end if;
    else
        update public.desk_visits set ended_at = v_now, end_reason = 'replaced' where id = v_visit.id;
        update public.desk_unlocks set offered_at = v_now, locale = v_locale
         where id = v_unlock.id and user_id = p_user and pin_set_at is null and private.desk_unlock_open(v_unlock) returning id into v_id;
        if v_id is null then
            update public.desk_unlocks set ended_at = v_now, end_reason = 'replaced' where id = v_unlock.id;
            delete from public.desk_unlocks u where u.biz_id = v_device.biz_id and u.requested_at < now() - interval '180 days';
            insert into public.desk_unlocks(device_id, biz_id, branch_id, user_id, requested_at, opened_at, last_action_at, offered_at, locale)
                values (v_device.id, v_device.biz_id, v_device.branch_id, p_user, v_now, v_now, v_now, v_now, v_locale);
        end if;
    end if;
    -- The tablet asks every two seconds from now on, if it did not yet.
    update public.desk_devices set door_seen_at = now() where id = v_device.id;
    return jsonb_build_object('status', 'open');
end;
$$;

-- «Закрыть» on the phone: whatever this person has open on any tablet.
create function public.desk_close_mine(p_user uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_visits integer;
    v_unlocks integer;
begin
    update public.desk_visits set ended_at = clock_timestamp(), end_reason = 'closed' where user_id = p_user and ended_at is null;
    get diagnostics v_visits = row_count;
    update public.desk_unlocks set ended_at = clock_timestamp(), end_reason = 'closed' where user_id = p_user and opened_at is not null and ended_at is null;
    get diagnostics v_unlocks = row_count;
    return v_visits + v_unlocks > 0;
end;
$$;

-- ---------------------------------------------------------------- 5. the client's screen on the tablet
-- Who and where, for the server to read the services and the masters with, and what the person had here last time.
create function public.desk_visit_context(p_key_hash text, p_visit uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_visit public.desk_visits := private.desk_visit_begin(p_key_hash, p_visit);
begin
    perform set_config('kezek.desk_visit', '', true);
    return (select jsonb_build_object('biz_id', z.id, 'branch_id', b.id, 'business_name', z.name, 'branch_name', b.name, 'time_zone', private.walk_in_business_tz(z.id),
                'name', private.desk_first_name(v_visit.user_id), 'locale', v_visit.locale,
                'last_service_ids', coalesce((select jsonb_agg(s.id order by i.ord) from (
                        select l.id, l.service_id from public.bookings l where l.client_id = v_visit.user_id and l.biz_id = z.id and l.branch_id = b.id and l.status in ('confirmed', 'paid')
                           and l.for_other is not true and l.start_at <= now() order by l.start_at desc limit 1) last
                    cross join lateral (select x.service_id, x.order_index as ord from public.booking_services x where x.booking_id = last.id
                                        union all select last.service_id, 0 where not exists (select 1 from public.booking_services x where x.booking_id = last.id)) i
                    join public.services s on s.id = i.service_id and s.active is true and s.branch_id = b.id), '[]'::jsonb))
              from public.desk_devices d join public.businesses z on z.id = d.biz_id join public.branches b on b.id = d.branch_id where d.id = v_visit.device_id);
end;
$$;

-- The masters and their waiting times.
create function public.desk_visit_preview(p_key_hash text, p_visit uuid, p_staff uuid, p_service_ids uuid[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_visit public.desk_visits := private.desk_visit_begin(p_key_hash, p_visit);
    v_device public.desk_devices;
    v_result jsonb;
begin
    select d.* into strict v_device from public.desk_devices d where d.id = v_visit.device_id;
    v_result := public.walk_in_preview(v_device.biz_id, v_device.branch_id, p_staff, p_service_ids, v_visit.user_id, 'client_web');
    perform set_config('kezek.desk_visit', '', true);
    return v_result;
end;
$$;

-- The place in the queue. The business, the branch and the person are those of the screen, and the place closes it. Repeated after a lost answer it says the same place.
create function public.desk_visit_join(p_key_hash text, p_visit uuid, p_request_id uuid, p_staff uuid, p_service_ids uuid[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_device public.desk_devices := private.desk_device(p_key_hash);
    v_visit public.desk_visits;
    v_result jsonb;
begin
    -- The row first: a repeat that comes while the first request still runs waits here and then finds the place.
    perform 1 from public.desk_visits v where v.id = p_visit and v.device_id = v_device.id for update;
    select jsonb_build_object('entry', private.walk_in_entry_view(e.id, true), 'replayed', true) into v_result
      from public.desk_visits v join public.walk_in_queue_entries e on e.client_id = v.user_id and e.desk_device_id = v.device_id
     where v.id = p_visit and v.device_id = v_device.id and v.end_reason = 'joined' and e.request_id = p_request_id;
    if found then return v_result; end if;
    v_visit := private.desk_visit_begin(p_key_hash, p_visit);
    v_result := public.walk_in_join(p_request_id, jsonb_build_object('biz_id', v_device.biz_id, 'branch_id', v_device.branch_id, 'staff_id', p_staff, 'service_ids', to_jsonb(p_service_ids)),
        v_visit.user_id, 'client_web');
    update public.desk_visits set ended_at = clock_timestamp(), end_reason = 'joined' where id = p_visit;
    perform set_config('kezek.desk_visit', '', true);
    return v_result;
end;
$$;

create function public.desk_visit_close(p_key_hash text, p_visit uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
begin
    update public.desk_visits v set ended_at = clock_timestamp(), end_reason = 'closed'
      from public.desk_device_keys k where k.key_hash = p_key_hash and v.device_id = k.device_id and v.id = p_visit and v.ended_at is null;
    return found;
end;
$$;

-- ---------------------------------------------------------------- 6. the owner's day
CREATE OR REPLACE FUNCTION public.desk_overview(p_biz uuid, p_actor uuid, p_label text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
        -- 20261231790000: who opened the work screen, on which tablet, until when.
        'openings', coalesce((
            select jsonb_agg(jsonb_build_object('name', private.booking_actor_name(o.user_id, p_biz), 'device_name', (select d.name from public.desk_devices d where d.id = o.device_id),
                       'opened_at', o.opened_at, 'until', least(o.ended_at, o.last_action_at + interval '3 minutes', o.opened_at + interval '60 minutes')) order by o.opened_at desc, o.id)
              from (select * from public.desk_unlocks x where x.biz_id = p_biz and x.opened_at is not null order by x.requested_at desc, x.id limit 20) o), '[]'::jsonb),
        'log', coalesce((
            select jsonb_agg(jsonb_build_object('action', l.action, 'at', l.created_at, 'actor_name', private.booking_actor_name(l.actor_id, p_biz),
                       'target_name', private.booking_actor_name(l.target_user_id, p_biz), 'device_name', (select d.name from public.desk_devices d where d.id = l.device_id)) order by l.created_at desc, l.id)
              from (select * from public.desk_log x where x.biz_id = p_biz order by x.created_at desc, x.id limit 20) l), '[]'::jsonb));
end;
$function$;

create function private.range_minutes(p_ranges tstzmultirange)
returns integer
language sql
immutable
set search_path = pg_catalog
as $$
    -- Whole minutes that have passed, as the page counts them from the hours next to it.
    select coalesce(floor(sum(extract(epoch from upper(r) - lower(r))) / 60), 0)::integer from unnest(p_ranges) r;
$$;

-- How long a master worked is said roughly: the schedule without the breaks, from the moment the shift was opened to the moment it was closed (or now); on a day
-- without hours it is the shift itself. With a client: a visit of the queue from «Начать» (or «Позвать») to «Готово»; a visit by time as it was booked,
-- because nobody marks its beginning and its end, and also when nobody has marked whether the client came.
create function public.desk_day(p_biz uuid, p_branch uuid, p_day date, p_actor uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_tz text;
    v_today date;
    v_from timestamptz;
    v_to timestamptz;
    v_master record;
    v_work tstzmultirange;
    v_passed tstzmultirange;
    v_free tstzmultirange;
    v_visits jsonb;
    v_counts jsonb;
    v_now jsonb;
    v_staff jsonb := '[]'::jsonb;
begin
    if p_actor is null or not exists (select 1 from public.branches b where b.id = p_branch and b.biz_id = p_biz) or not private.booking_team_access(p_actor, p_biz, p_branch) then
        raise exception using errcode = '42501', message = 'DESK_FORBIDDEN';
    end if;
    v_tz := public.finance_business_timezone(p_biz);
    v_today := (now() at time zone v_tz)::date;
    -- Without a day it is today, as the salon has it.
    p_day := coalesce(p_day, v_today);
    if p_day not between v_today - 92 and v_today then raise exception using errcode = '22023', message = 'DESK_DAY'; end if;
    v_from := p_day::timestamp at time zone v_tz;
    v_to := (p_day + 1)::timestamp at time zone v_tz;

    for v_master in
        select s.id, s.full_name, coalesce(d.intervals, '[]'::jsonb) as intervals, coalesce(d.breaks, '[]'::jsonb) as breaks, coalesce(nullif(btrim(d.tz), ''), v_tz) as tz,
               sh.status as shift, sh.opened_at, case when sh.status = 'closed' then sh.closed_at end as closed_at
          from public.staff s
          left join lateral (select x.intervals, x.breaks, x.tz from public.resolve_staff_day(s.id, p_day) x where x.branch_id = p_branch limit 1) d on true
          left join public.staff_shifts sh on sh.staff_id = s.id and sh.shift_date = p_day and sh.branch_id = p_branch
         where s.biz_id = p_biz and (s.is_active and jsonb_array_length(coalesce(d.intervals, '[]'::jsonb)) > 0 or sh.id is not null
                or exists (select 1 from public.bookings b where b.staff_id = s.id and b.branch_id = p_branch and b.start_at >= v_from and b.start_at < v_to and b.status in ('confirmed', 'paid', 'no_show'))
                or exists (select 1 from public.walk_in_queue_entries e where e.staff_id = s.id and e.branch_id = p_branch and e.queue_day = p_day))
         order by s.full_name, s.id
    loop
        select coalesce(range_agg(tstzrange(w.a, w.z, '[)')) filter (where not w.pause and w.z > w.a), '{}'::tstzmultirange)
             - coalesce(range_agg(tstzrange(w.a, w.z, '[)')) filter (where w.pause and w.z > w.a), '{}'::tstzmultirange) into v_work
          from (select (p_day + (i.item->>'start')::time) at time zone v_master.tz as a, (p_day + (i.item->>'end')::time) at time zone v_master.tz as z, i.pause
                  from (select x as item, false as pause from jsonb_array_elements(v_master.intervals) x union all select x, true from jsonb_array_elements(v_master.breaks) x) i) w;
        if isempty(v_work) and v_master.opened_at is not null then v_work := tstzmultirange(tstzrange(v_master.opened_at, greatest(v_master.opened_at, coalesce(v_master.closed_at, v_to)), '[)')); end if;
        v_passed := case when v_master.opened_at > least(now(), v_master.closed_at) then '{}'::tstzmultirange
                         else v_work * tstzmultirange(tstzrange(v_master.opened_at, least(now(), v_master.closed_at), '[)')) end;

        select v_passed - coalesce(range_agg(tstzrange(v.a, v.z, '[)')), '{}'::tstzmultirange),
               coalesce(jsonb_agg(jsonb_build_object('start_at', v.a, 'end_at', v.z, 'queue', v.queue) order by v.a), '[]'::jsonb)
          into v_free, v_visits
          from (select case when e.id is null then b.start_at else coalesce(e.serving_at, e.called_at, b.start_at) end as a, e.id is not null as queue,
                       case when e.id is null then b.end_at when e.status = 'serving' then now()
                            -- «Готово» was not pressed: the queue closed it later, so the visit is taken as it was planned.
                            when e.close_reason in ('stale', 'day_ended') then b.end_at else e.closed_at end as z
                  from public.bookings b left join public.walk_in_queue_entries e on e.booking_id = b.id
                 where b.staff_id = v_master.id and b.start_at >= v_from - interval '1 day' and b.start_at < v_to and b.end_at > v_from
                   and b.status in ('confirmed', 'paid') and (e.id is null or e.status in ('serving', 'done') and e.queue_day = p_day)) v
         where v.z > v.a;

        select jsonb_build_object(
                   'served', count(*) filter (where v.place is null and v.status = 'paid' or v.place in ('serving', 'done')),
                   'unmarked', count(*) filter (where v.place is null and v.status = 'confirmed' and v.end_at <= now()),
                   'ahead', count(*) filter (where v.place is null and v.status = 'confirmed' and v.end_at > now()),
                   'waiting', count(*) filter (where v.place in ('waiting', 'called')),
                   'no_show', count(*) filter (where v.place is null and v.status = 'no_show' or v.place = 'skipped'),
                   'left', count(*) filter (where v.place = 'left'),
                   'removed', count(*) filter (where v.place = 'removed'),
                   'expired', count(*) filter (where v.place = 'expired'),
                   -- How those who were received, are booked or wait have come: together they make the first four.
                   'ways', jsonb_build_object(
                       'online', count(*) filter (where v.counted and v.way = 'online'), 'phone', count(*) filter (where v.counted and v.way = 'phone'),
                       'tablet', count(*) filter (where v.counted and v.way = 'tablet'), 'master', count(*) filter (where v.counted and v.way = 'master'),
                       'team', count(*) filter (where v.counted and v.way = 'team')))
          into v_counts
          from (select b.status::text as status, b.end_at, e.status as place, coalesce(e.status in ('waiting', 'called', 'serving', 'done'), b.status in ('confirmed', 'paid')) as counted,
                       -- Who made it: the history says since 20261231290000, before that the booking itself.
                       case when c.actor_role = 'client' or c.actor_role is null and (e.origin in ('client_app', 'client_web') or e.id is null and b.created_via = 'online')
                                then case when e.id is null then 'online' when e.desk_device_id is not null then 'tablet' else 'phone' end
                            when c.actor_role = 'master' or c.actor_role is null and e.origin = 'staff' then 'master'
                            else 'team' end as way
                  from public.bookings b left join public.walk_in_queue_entries e on e.booking_id = b.id
                  left join lateral (select x.actor_role from public.booking_events x where x.booking_id = b.id and x.kind = 'created' limit 1) c on true
                 where b.staff_id = v_master.id and b.branch_id = p_branch
                   and (e.queue_day = p_day or e.id is null and b.start_at >= v_from and b.start_at < v_to and b.status in ('confirmed', 'paid', 'no_show'))
                   and b.start_at >= v_from - interval '1 day' and b.start_at < v_to + interval '1 day') v;

        v_now := null;
        if p_day = v_today then
            select jsonb_build_object('state', case e.status when 'serving' then 'queue' else 'called' end, 'since', case e.status when 'serving' then e.serving_at else e.called_at end,
                       'client_name', coalesce(nullif(btrim(b.client_name), ''), nullif(btrim(p.full_name), '')))
              into v_now
              from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id left join public.profiles p on p.id = e.client_id
             where e.staff_id = v_master.id and e.branch_id = p_branch and e.queue_day = p_day and e.status in ('serving', 'called') order by e.status = 'serving' desc, e.called_at, e.id limit 1;
            if v_now is null and v_master.shift is distinct from 'closed' then
                select jsonb_build_object('state', 'booking', 'since', b.start_at, 'until', b.end_at, 'client_name', coalesce(nullif(btrim(b.client_name), ''), nullif(btrim(p.full_name), '')))
                  into v_now
                  from public.bookings b left join public.profiles p on p.id = b.client_id
                 where b.staff_id = v_master.id and b.branch_id = p_branch and b.source is distinct from 'walk_in' and b.status in ('confirmed', 'paid') and b.start_at <= now() and b.end_at > now()
                   and b.start_at > now() - interval '1 day' order by b.start_at, b.id limit 1;
            end if;
            v_now := coalesce(v_now, case
                when v_master.shift = 'closed' then jsonb_build_object('state', 'over', 'since', v_master.closed_at)
                when isempty(v_work) then jsonb_build_object('state', 'off')
                when now() < lower(v_work) then jsonb_build_object('state', 'before', 'until', lower(v_work))
                when now() >= upper(v_work) then jsonb_build_object('state', 'over', 'since', upper(v_work))
                when not v_work @> now() then jsonb_build_object('state', 'break', 'until', (select min(lower(r)) from unnest(v_work) r where lower(r) > now()))
                else jsonb_build_object('state', 'free', 'since', (select max(lower(r)) from unnest(v_free) r), 'until', (
                    select min(b.start_at) from public.bookings b where b.staff_id = v_master.id and b.source is distinct from 'walk_in' and b.status in ('confirmed', 'paid')
                       and b.start_at > now() and b.start_at < v_to)) end);
        end if;

        v_staff := v_staff || jsonb_build_array(jsonb_build_object('id', v_master.id, 'name', v_master.full_name,
            'shift', v_master.shift, 'shift_opened_at', v_master.opened_at, 'shift_closed_at', v_master.closed_at,
            'work', (select coalesce(jsonb_agg(jsonb_build_object('start_at', lower(r), 'end_at', upper(r)) order by lower(r)), '[]'::jsonb) from unnest(v_work) r),
            'visits', v_visits,
            'gaps', (select coalesce(jsonb_agg(jsonb_build_object('start_at', lower(r), 'end_at', upper(r)) order by lower(r)), '[]'::jsonb) from unnest(v_free) r where upper(r) - lower(r) >= interval '15 minutes'),
            'work_min', private.range_minutes(v_passed), 'free_min', private.range_minutes(v_free), 'now', v_now, 'counts', v_counts));
    end loop;

    return jsonb_build_object('day', p_day, 'today', v_today, 'time_zone', v_tz, 'at', now(),
        -- Whether this salon opens shifts at all: without «Финансы» there are none, and «смена не открыта» would be said to nobody.
        'shifts', private.business_section_on(p_biz, 'finance'),
        'queue', (select z.walk_in_queue_mode <> 'off' from public.businesses z where z.id = p_biz),
        'staff', v_staff,
        -- «Я у мастера» against a place that is still closed. One the master has brought back is not here.
        'claims', coalesce((select jsonb_agg(jsonb_build_object('entry_id', e.id, 'status', e.status, 'closed_at', e.closed_at, 'said_at', e.client_here_at, 'staff_name', s.full_name,
                       'tablet', e.desk_device_id is not null, 'called', e.call_count > 0,
                       'client_name', coalesce(nullif(btrim(b.client_name), ''), nullif(btrim(p.full_name), ''))) order by e.client_here_at desc, e.id)
              from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id join public.staff s on s.id = e.staff_id left join public.profiles p on p.id = e.client_id
             where e.branch_id = p_branch and e.queue_day = p_day and e.status in ('skipped', 'removed') and e.client_here_at >= e.closed_at), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------- 7. «Я у мастера»
-- The client was marked «не подошёл» or taken out of the queue, and stands at the master's place. Recorded, and told to the owner and to the master, who can
-- bring a skipped place back within the same hour; the queue itself does not change. Said twice, it is told once.
create function public.walk_in_client_here(p_entry_id uuid, p_client uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_entry public.walk_in_queue_entries;
    v_event uuid;
begin
    select e.* into v_entry from public.walk_in_queue_entries e where e.id = p_entry_id and p_client is not null and e.client_id = p_client for no key update;
    if not found then raise exception using errcode = 'P0002', message = 'WALK_IN_NOT_FOUND'; end if;
    if private.walk_in_can_say_here(v_entry) then
        update public.walk_in_queue_entries set client_here_at = now() where id = v_entry.id;
        v_event := private.walk_in_enqueue(v_entry.booking_id, 'queue_here');
    elsif coalesce(v_entry.client_here_at < v_entry.closed_at, true) then
        raise exception using errcode = 'P0001', message = 'WALK_IN_INVALID_TRANSITION';
    end if;
    return jsonb_build_object('entry', private.walk_in_entry_view(v_entry.id, true), 'notify_event_id', v_event);
end;
$$;

CREATE OR REPLACE FUNCTION public.walk_in_queue_skip_reason(p_event_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_type text;
    v_created timestamptz;
    v_status text;
begin
    select o.event_type, o.created_at, e.status into v_type, v_created, v_status
      from public.booking_notification_outbox o
      left join public.walk_in_queue_entries e on e.booking_id = o.booking_id
     where o.id = p_event_id;
    if not found then return 'queue_entry_removed'; end if;
    if v_type not in ('queue_joined', 'queue_next', 'queue_called', 'queue_closed', 'queue_here') then
        raise exception using errcode = '22023', message = 'INVALID_WALK_IN_EVENT';
    end if;
    if v_status is null then return 'queue_entry_removed'; end if;
    if not (case v_type
              when 'queue_joined' then v_status in ('waiting', 'called', 'serving')
              when 'queue_next' then v_status = 'waiting'
              when 'queue_called' then v_status = 'called'
              -- 20261231790000: brought back meanwhile, there is nothing to tell.
              when 'queue_here' then v_status in ('skipped', 'removed')
              else v_status in ('skipped', 'removed', 'expired') end) then
        return 'queue_state_changed';
    end if;
    if v_type in ('queue_next', 'queue_called', 'queue_here') and v_created < now() - interval '30 minutes' then
        return 'queue_message_stale';
    end if;
    return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.claim_booking_notification(p_event_id uuid, p_lease_seconds integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
    v_event public.booking_notification_outbox;
begin
    if p_event_id is null or p_lease_seconds is null or p_lease_seconds not between 30 and 300 then
        raise exception using errcode = '22023', message = 'INVALID_OUTBOX_CLAIM';
    end if;
    update public.booking_notification_outbox o
       set status = 'processing', attempts = o.attempts + 1, lease_token = gen_random_uuid(),
           lease_until = now() + make_interval(secs => p_lease_seconds)
     where o.id = (select c.id from public.booking_notification_outbox c
                    where c.id = p_event_id
                      and (c.event_type in ('queue_joined', 'queue_next', 'queue_called', 'queue_closed', 'queue_here',
                                            'cancel_request', 'cancel_request_declined')
                           -- 20261231220000: a booking the business moved is told at once; other confirmations wait for the cron.
                           or (c.event_type = 'confirm' and exists (select 1 from public.booking_events e
                                where e.booking_id = c.booking_id and e.notification_revision = c.booking_revision
                                  and e.kind in ('moved', 'staff_changed') and e.reason_code is not null)))
                      and c.created_at >= now() - interval '30 days' and c.attempts < 8 and c.available_at <= now()
                      and (c.status = 'pending' or (c.status = 'processing' and c.lease_until <= now()))
                    for update skip locked)
    returning o.* into v_event;
    if not found then return null; end if;
    return to_jsonb(v_event);
end;
$function$;

-- ---------------------------------------------------------------- 8. the triggers of 20261231320000
-- «У стойки» in the history: written by the person whose work screen is open in this transaction, or by the client at the tablet.
create or replace function private.desk_event() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
    v_device uuid;
begin
    if new.actor_id is null then return new; end if;
    if nullif(current_setting('kezek.desk_unlock', true), '') is not null then
        select u.device_id into v_device from public.desk_unlocks u where u.id = current_setting('kezek.desk_unlock', true)::uuid and u.user_id = new.actor_id and u.biz_id = new.biz_id;
    elsif nullif(current_setting('kezek.desk_visit', true), '') is not null then
        v_device := private.desk_visit_device(new.biz_id, new.actor_id);
    end if;
    if v_device is not null then
        new.via := 'desk';
        new.desk_device_id := v_device;
    end if;
    return new;
end;
$$;

-- As before, and the owner keeps the open screen: they need no mark for it.
create or replace function private.desk_rights_follow() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
    v_biz uuid;
begin
    select b.biz_id into v_biz from public.branches b where b.id = old.branch_id;
    if v_biz is null or private.business_owner(old.user_id, v_biz) then return null; end if;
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

-- ---------------------------------------------------------------- 9. who may call what
revoke all on function private.desk_account_works(uuid), private.desk_device_refusal(public.desk_devices), private.desk_first_name(uuid), private.desk_person(uuid, uuid),
    private.desk_code_numbers(public.desk_codes), private.desk_visit_open(public.desk_visits), private.desk_unlock_busy(public.desk_unlocks), private.desk_visit_device(uuid, uuid),
    private.desk_visit_begin(text, uuid), private.walk_in_client_queued(uuid, uuid), private.walk_in_can_say_here(public.walk_in_queue_entries),
    private.walk_in_client_refusal(uuid, uuid, date), private.walk_in_master_refusal(uuid, uuid, uuid, text, date), private.walk_in_evaluate(uuid, uuid, uuid, jsonb, text, date),
    private.walk_in_pick(uuid, jsonb), private.walk_in_entry_view(uuid, boolean), private.range_minutes(tstzmultirange), private.desk_event(), private.desk_rights_follow()
    from public, anon, authenticated, service_role;

do $grants$
declare
    v_function regprocedure;
begin
    foreach v_function in array array['public.desk_door_code(text,text,text,integer)', 'public.desk_door(text,text,uuid,boolean)', 'public.desk_code_state(text,uuid)',
        'public.desk_code_use(text,uuid,text,integer,text,text,text)', 'public.desk_close_mine(uuid)', 'public.desk_visit_context(text,uuid)',
        'public.desk_visit_preview(text,uuid,uuid,uuid[])', 'public.desk_visit_join(text,uuid,uuid,uuid,uuid[])', 'public.desk_visit_close(text,uuid)',
        'public.desk_day(uuid,uuid,date,uuid)', 'public.walk_in_client_here(uuid,uuid)']::regprocedure[] loop
        execute format('revoke all on function %s from public, anon, authenticated', v_function);
        execute format('grant execute on function %s to service_role', v_function);
        execute format('comment on function %s is %L', v_function, 'The reception by phone (docs/RECEPTION_DESK.md). Service role only. 20261231790000.');
    end loop;
    -- The bodies replaced above keep their grants; repeated for a database where one was missing.
    foreach v_function in array array['public.walk_in_join(uuid,jsonb,uuid,text)', 'public.walk_in_preview(uuid,uuid,uuid,uuid[],uuid,text)', 'public.walk_in_client_entries(uuid)',
        'public.walk_in_queue_skip_reason(uuid)', 'public.claim_booking_notification(uuid,integer)', 'public.desk_overview(uuid,uuid,text)']::regprocedure[] loop
        execute format('revoke all on function %s from public, anon, authenticated', v_function);
        execute format('grant execute on function %s to service_role', v_function);
    end loop;
end;
$grants$;

commit;
