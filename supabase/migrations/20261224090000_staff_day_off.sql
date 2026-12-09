-- Staff day off, package P1b part 1 of 2: tables, private helpers, triggers and the notification outbox
-- (day-off contract §3.1, §3.2, §5; architecture review §10). The RPCs are in 20261224090100.
--
-- Masters of a business pick a weekly day off themselves («кто успел — тот забрал»), at most one person off
-- per day in a group of linked branches. Nothing changes for a business until the owner turns the setting on
-- (day_off_settings.enabled, default false); the website also keeps every route behind DAY_OFF_PICKS_ENABLED.
--
-- Data
--   staff_time_off.kind         'absence' (today's rows) | 'day_off' (one day, written only by claim_day_off).
--                               Slots, bookings, shifts and «Моё расписание» keep treating any active row as
--                               an absence, so a picked day closes online booking with no other change.
--   day_off_settings            per business: enabled, opens_at (10:00, read-only in v1), default mode/quota.
--   staff_day_off_profile       per master: mode 'fixed' | 'pick' and weekly quota; null = business default.
--   day_off_branch_locks        one lock row per branch; nothing references it, so bookings (which take KEY
--                               SHARE on branches through bookings.branch_id) never wait on it.
--   staff_day_off_claims        a picked or assigned day; active claims own their staff_time_off row.
--   day_off_places              one row per branch of the group at pick time, unique (branch_id, day): the
--                               backstop of «one off per group and day». Forced claims have no place rows.
--   staff_day_off_log           append-only journal (service role: select, insert).
--   day_off_notification_outbox the shift outbox's shape and worker protocol (claim/finish in 20261224090100).
--
-- Groups (evaluated, never stored): for the week of a day, a master links his home branch and every branch
-- where his planned day (schedule_planned_day, absences ignored) has hours; groups are the connected
-- components of that branch graph. Occupants of a group on a day: active claims of its masters (forced
-- included) or a place row in its branches, absences of its masters, and regular days off of its masters
-- (planned day week/day/legacy without hours while the home branch is open) — in every mode (owner, D1).
--
-- LOCK ORDER (every writer): day_off_branch_locks rows in ascending branch_id -> the staff row -> claim,
-- place and log rows. Releasing a day takes no branch lock (staff -> claim). Never take a lock row after a
-- staff row: bookings, publish, transfer and deactivation hold staff rows and never touch the lock rows.
--
-- Clock: private.day_off_now() is now(); the window (today, week W, Monday opens_at, freeze) is computed from
-- it in businesses.tz. The isolated SQL suite replaces it in its disposable database to walk the window.
-- System actor: automatic cancellations write cancelled_by = 00000000-0000-0000-0000-000000000000.
-- staff_time_off.cancelled_by has no foreign key or check; guard_staff_absence_booking only needs it non-null.
--
-- Rollback (nothing else depends on these objects; picked days stay as ordinary absences):
--   drop trigger staff_day_off_on_deactivate on public.staff;
--   drop trigger staff_time_off_day_off_sync on public.staff_time_off;
--   then 20261224090100's functions, then drop table public.day_off_notification_outbox,
--   public.staff_day_off_log, public.day_off_places, public.staff_day_off_claims, public.day_off_branch_locks,
--   public.staff_day_off_profile, public.day_off_settings; drop the private.day_off_* functions and the type
--   private.day_off_link; alter table public.staff_time_off drop constraint staff_time_off_day_off_single_day,
--   drop constraint staff_time_off_kind_check, drop column kind.
begin;

create schema if not exists private;

-- ---------------------------------------------------------------- tables
alter table public.staff_time_off add column if not exists kind text not null default 'absence';
alter table public.staff_time_off drop constraint if exists staff_time_off_kind_check;
alter table public.staff_time_off add constraint staff_time_off_kind_check check (kind in ('absence', 'day_off'));
alter table public.staff_time_off drop constraint if exists staff_time_off_day_off_single_day;
alter table public.staff_time_off add constraint staff_time_off_day_off_single_day check (kind <> 'day_off' or date_from = date_to);
comment on column public.staff_time_off.kind is 'absence: vacation, sick day or other (managers); day_off: a day picked or assigned through claim_day_off, one day, linked to staff_day_off_claims.';

create table public.day_off_settings (
    biz_id        uuid primary key references public.businesses(id) on delete cascade,
    enabled       boolean     not null default false,
    opens_at      time        not null default '10:00',
    default_mode  text        not null default 'fixed' check (default_mode in ('fixed', 'pick')),
    default_quota smallint    not null default 1 check (default_quota between 0 and 7),
    updated_by    uuid,
    updated_at    timestamptz not null default now()
);
comment on table public.day_off_settings is 'Day-off picks per business: on/off, the Monday opening time of next week (read-only in v1), default mode and weekly quota. Service role only.';

create table public.staff_day_off_profile (
    staff_id       uuid primary key references public.staff(id) on delete cascade,
    biz_id         uuid not null references public.businesses(id) on delete cascade,
    mode           text check (mode in ('fixed', 'pick')),
    quota_per_week smallint check (quota_per_week between 0 and 7),
    updated_by     uuid not null,
    updated_at     timestamptz not null default now()
);
comment on table public.staff_day_off_profile is 'Day-off mode and weekly quota of a master; null = the business default (day_off_settings). Service role only.';

create table public.day_off_branch_locks (
    branch_id uuid primary key references public.branches(id) on delete cascade,
    biz_id    uuid not null references public.businesses(id) on delete cascade
);
comment on table public.day_off_branch_locks is 'Lock rows of the day-off writers (one per branch, locked in branch_id order before any staff row). No table references them. Service role only.';

create table public.staff_day_off_claims (
    id           uuid primary key default gen_random_uuid(),
    biz_id       uuid not null references public.businesses(id) on delete cascade,
    staff_id     uuid not null references public.staff(id) on delete cascade,
    day          date not null,
    status       text not null check (status in ('active', 'released')),
    source       text not null check (source in ('self', 'manager')),
    forced       boolean not null default false,
    time_off_id  uuid unique references public.staff_time_off(id) on delete cascade,
    created_by   uuid not null,
    created_at   timestamptz not null default now(),
    closed_by    uuid,
    closed_at    timestamptz,
    close_reason text check (close_reason in ('self', 'manager', 'time_off_cancelled', 'staff_inactive')),
    constraint staff_day_off_claims_active_time_off check (status <> 'active' or time_off_id is not null),
    constraint staff_day_off_claims_closed check ((status = 'released') = (closed_at is not null))
);
create unique index staff_day_off_claims_staff_day on public.staff_day_off_claims (staff_id, day) where status = 'active';
create index staff_day_off_claims_biz_day on public.staff_day_off_claims (biz_id, day) where status = 'active';
comment on table public.staff_day_off_claims is 'Picked (source self) or assigned (source manager) days off; forced = placed over the group rule or the quota by a manager. Service role only.';

create table public.day_off_places (
    claim_id  uuid not null references public.staff_day_off_claims(id) on delete cascade,
    biz_id    uuid not null references public.businesses(id) on delete cascade,
    branch_id uuid not null references public.branches(id) on delete cascade,
    day       date not null,
    primary key (claim_id, branch_id)
);
create unique index day_off_places_branch_day on public.day_off_places (branch_id, day);
comment on table public.day_off_places is 'The place a non-forced claim holds: one row per branch of its group at pick time, unique per branch and day; deleted when the claim is released or kept over the rule. Service role only.';

create table public.staff_day_off_log (
    id               bigint generated always as identity primary key,
    biz_id           uuid not null references public.businesses(id) on delete cascade,
    claim_id         uuid references public.staff_day_off_claims(id) on delete set null,
    staff_id         uuid references public.staff(id) on delete set null,
    day              date,
    action           text not null check (action in ('picked', 'assigned', 'cancelled', 'released', 'auto_released',
                         'kept_over_rule', 'absence_over_rule', 'mode_changed', 'quota_changed', 'settings_changed')),
    actor            uuid,
    actor_is_manager boolean not null,
    frozen           boolean not null default false,
    forced           boolean not null default false,
    details          jsonb not null default '{}'::jsonb check (octet_length(details::text) <= 2048),
    at               timestamptz not null default now()
);
create index staff_day_off_log_biz_at on public.staff_day_off_log (biz_id, at desc);
create index staff_day_off_log_claim on public.staff_day_off_log (claim_id) where claim_id is not null;
create index staff_day_off_log_staff on public.staff_day_off_log (staff_id) where staff_id is not null;
comment on table public.staff_day_off_log is 'Append-only journal of day-off changes (actor null = system; frozen = the day was in the current, closed week). Service role: select and insert only.';

create table public.day_off_notification_outbox (
    id                 uuid primary key default gen_random_uuid(),
    biz_id             uuid not null references public.businesses(id) on delete cascade,
    claim_id           uuid references public.staff_day_off_claims(id) on delete set null,
    event              text not null check (event in ('day_freed', 'assigned_by_manager', 'released_by_manager',
                           'frozen_week_changed', 'weekly_summary')),
    dedupe_key         text not null unique check (length(dedupe_key) <= 200),
    payload            jsonb not null default '{}'::jsonb,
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
create index day_off_notification_outbox_due on public.day_off_notification_outbox (next_attempt_at)
    where status in ('pending', 'processing');
create index day_off_notification_outbox_claim on public.day_off_notification_outbox (claim_id) where claim_id is not null;
comment on table public.day_off_notification_outbox is 'Day-off push/Telegram notifications to send, one row per dedupe key; same worker protocol as shift_notification_outbox. Service role only.';

-- RLS on, no policies; service role only (closed default privileges, granted explicitly).
do $$
declare t text;
begin
    foreach t in array array['day_off_settings', 'staff_day_off_profile', 'day_off_branch_locks', 'staff_day_off_claims',
                             'day_off_places', 'staff_day_off_log', 'day_off_notification_outbox'] loop
        execute format('alter table public.%I enable row level security', t);
        execute format('revoke all on table public.%I from public, anon, authenticated', t);
        if t = 'staff_day_off_log' then
            execute format('revoke all on table public.%I from service_role', t);
            execute format('grant select, insert on table public.%I to service_role', t);
        else
            execute format('grant select, insert, update, delete on table public.%I to service_role', t);
        end if;
    end loop;
end;
$$;

-- Every reference must belong to the row's business (20261118110000).
create trigger tenant_reference_guard before insert or update on public.staff_day_off_profile
    for each row execute function private.tenant_reference_guard('staff_id:staff');
create trigger tenant_reference_guard before insert or update on public.day_off_branch_locks
    for each row execute function private.tenant_reference_guard('branch_id:branches');
create trigger tenant_reference_guard before insert or update on public.staff_day_off_claims
    for each row execute function private.tenant_reference_guard('staff_id:staff');
create trigger tenant_reference_guard before insert or update on public.day_off_places
    for each row execute function private.tenant_reference_guard('branch_id:branches');

-- Lock rows for the branches that exist now; writers upsert the rest in branch_id order.
insert into public.day_off_branch_locks (branch_id, biz_id)
select b.id, b.biz_id from public.branches b order by b.id
on conflict (branch_id) do nothing;

-- ---------------------------------------------------------------- private helpers (no grants)
create type private.day_off_link as (staff_id uuid, home_branch_id uuid, day date, branch_id uuid, source text, has_hours boolean);

create function private.day_off_now() returns timestamptz
    language sql stable set search_path = pg_catalog as $$ select now() $$;

create function private.day_off_system_actor() returns uuid
    language sql immutable set search_path = pg_catalog as $$ select '00000000-0000-0000-0000-000000000000'::uuid $$;

-- The ISO week (Monday) of a day.
create function private.day_off_week_start(p_day date) returns date
    language sql immutable set search_path = pg_catalog as $$ select p_day - (extract(isodow from p_day)::int - 1) $$;

-- {now, time_zone, today, current_week_start, next_week_start, opens_at, is_open, freezes_at} in businesses.tz.
create function private.day_off_window(p_biz uuid) returns jsonb
    language plpgsql stable set search_path = pg_catalog, public
as $$
declare v_tz text; v_opens time; v_now timestamptz := private.day_off_now(); v_local timestamp; v_mon date; v_open timestamptz;
begin
    select coalesce(b.tz, 'Asia/Bishkek') into v_tz from public.businesses b where b.id = p_biz;
    v_tz := coalesce(v_tz, 'Asia/Bishkek');
    select s.opens_at into v_opens from public.day_off_settings s where s.biz_id = p_biz;
    v_opens := coalesce(v_opens, time '10:00');
    v_local := v_now at time zone v_tz;
    v_mon := private.day_off_week_start(v_local::date);
    v_open := (v_mon + v_opens) at time zone v_tz;
    return jsonb_build_object('now', v_now, 'time_zone', v_tz, 'today', v_local::date, 'current_week_start', v_mon,
        'next_week_start', v_mon + 7, 'opens_at', v_open, 'is_open', v_now >= v_open,
        'freezes_at', (v_mon + 7)::timestamp at time zone v_tz);
end;
$$;

-- One row per active master x day of the week: the planned day (schedule_planned_day, absences ignored).
create function private.day_off_week_links(p_biz uuid, p_week_start date)
returns table(staff_id uuid, home_branch_id uuid, day date, branch_id uuid, source text, has_hours boolean)
    language sql stable set search_path = pg_catalog, public
as $$
    select s.id, s.branch_id, g.d, coalesce((p.v ->> 'branch_id')::uuid, s.branch_id), p.v ->> 'source',
           coalesce(jsonb_typeof(p.v -> 'intervals') = 'array' and jsonb_array_length(p.v -> 'intervals') > 0, false)
    from public.staff s
    cross join lateral (select p_week_start + i as d from generate_series(0, 6) i) g
    cross join lateral (select public.schedule_planned_day(s.id, g.d) as v) p
    where s.biz_id = p_biz and s.is_active
$$;

create function private.day_off_links(p_biz uuid, p_week_start date) returns private.day_off_link[]
    language sql stable set search_path = pg_catalog, public
as $$
    select coalesce(array_agg(row(l.staff_id, l.home_branch_id, l.day, l.branch_id, l.source, l.has_hours)::private.day_off_link
                              order by l.staff_id, l.day), '{}'::private.day_off_link[])
    from private.day_off_week_links(p_biz, p_week_start) l
$$;

-- Connected components of the branch graph of one week's links: a master joins his home branch and every
-- branch where he has hours. group_key = the component's branch ids, sorted, joined by ','.
create function private.day_off_link_groups(p_links private.day_off_link[])
returns table(group_key text, branch_id uuid)
    language sql immutable set search_path = pg_catalog
as $$
    with recursive vertex as (
        select l.staff_id, l.branch_id as b from unnest(p_links) l where l.has_hours
        union
        select l.staff_id, l.home_branch_id from unnest(p_links) l
    ), edge as (
        select distinct x.b as a, y.b as b from vertex x join vertex y on y.staff_id = x.staff_id
    ), reach(a, b) as (
        select e.a, e.b from edge e
        union
        select r.a, e.b from reach r join edge e on e.a = r.b
    )
    select string_agg(r.b::text, ',' order by r.b), r.a from reach r group by r.a
$$;

create function private.day_off_groups(p_biz uuid, p_week_start date) returns table(group_key text, branch_id uuid)
    language sql stable set search_path = pg_catalog, public
as $$ select g.group_key, g.branch_id from private.day_off_link_groups(private.day_off_links(p_biz, p_week_start)) g $$;

-- The group (sorted branch ids) of a branch; a branch no active master links is a group of its own.
create function private.day_off_group_of(p_links private.day_off_link[], p_branch uuid) returns uuid[]
    language sql immutable set search_path = pg_catalog
as $$
    select coalesce((select string_to_array(g.group_key, ',')::uuid[] from private.day_off_link_groups(p_links) g
                      where g.branch_id = p_branch), array[p_branch])
$$;

-- Occupants of the group p_branches on [p_from, p_to] (SPEC 2.3, ARCH 10.4), one row per (day, master):
-- an active claim of a master of the group or one holding a place in its branches (picked | assigned), an
-- absence of a master of the group, a regular day off (planned day week/day/legacy without hours while the
-- home branch is open; every mode). Masters of the group = active masters whose home branch is in it.
-- p_full = false keeps claims and places only (days whose week has no links computed).
create function private.day_off_link_occupants(p_biz uuid, p_links private.day_off_link[], p_branches uuid[],
                                               p_from date, p_to date, p_full boolean default true)
returns table(day date, staff_id uuid, kind text, claim_id uuid, forced boolean, branch_id uuid)
    language sql stable set search_path = pg_catalog, public
as $$
    with member as (
        select distinct l.staff_id from unnest(p_links) l where l.home_branch_id = any(p_branches)
    ), raw as (
        select c.day, c.staff_id, case c.source when 'self' then 'picked' else 'assigned' end as kind, c.id as claim_id,
               c.forced, 1 as rank
        from public.staff_day_off_claims c
        where c.biz_id = p_biz and c.status = 'active' and c.day between p_from and p_to
          and (c.staff_id in (select m.staff_id from member m)
               or exists (select 1 from public.day_off_places p
                          where p.claim_id = c.id and p.day = c.day and p.branch_id = any(p_branches)))
        union all
        select d.d::date, t.staff_id, 'absence', null::uuid, false, 2
        from public.staff_time_off t
        join member m on m.staff_id = t.staff_id
        cross join lateral generate_series(greatest(t.date_from, p_from)::timestamp, least(t.date_to, p_to)::timestamp, interval '1 day') d(d)
        where p_full and t.biz_id = p_biz and t.kind = 'absence' and t.cancelled_at is null
          and t.date_from <= p_to and t.date_to >= p_from
        union all
        select l.day, l.staff_id, 'fixed', null::uuid, false, 3
        from unnest(p_links) l
        join public.branches b on b.id = l.home_branch_id and b.biz_id = p_biz and b.is_active
        join public.branch_working_hours wh on wh.biz_id = p_biz and wh.branch_id = l.home_branch_id
             and wh.day_of_week = extract(dow from l.day)::int
        where p_full and l.home_branch_id = any(p_branches) and l.day between p_from and p_to
          and l.source in ('week', 'day', 'legacy') and not l.has_hours
          and jsonb_typeof(wh.intervals) = 'array' and jsonb_array_length(wh.intervals) > 0
    )
    select distinct on (r.day, r.staff_id) r.day, r.staff_id, r.kind, r.claim_id, r.forced, st.branch_id
    from raw r join public.staff st on st.id = r.staff_id
    order by r.day, r.staff_id, r.rank
$$;

-- The contract's per-day helper (§3.2) on top of the links of one week.
create function private.day_off_occupants(p_biz uuid, p_week_start date, p_group_key text, p_day date)
returns table(staff_id uuid, kind text, claim_id uuid, forced boolean, branch_id uuid)
    language sql stable set search_path = pg_catalog, public
as $$
    select o.staff_id, o.kind, o.claim_id, o.forced, o.branch_id
    from private.day_off_link_occupants(p_biz, private.day_off_links(p_biz, p_week_start),
                                        string_to_array(p_group_key, ',')::uuid[], p_day, p_day) o
$$;

-- Occupants per day as the RPCs return them: [{staff_id, name, kind, branch_id, branch_name, forced[, claim_id]}],
-- with the number of occupants and of those not forced (a conflict is two or more not forced).
create function private.day_off_occupancy(p_biz uuid, p_links private.day_off_link[], p_branches uuid[], p_from date, p_to date,
                                          p_exclude uuid default null, p_with_claim boolean default false, p_full boolean default true)
returns table(day date, occupants jsonb, total integer, unforced integer)
    language sql stable set search_path = pg_catalog, public
as $$
    select o.day,
           jsonb_agg(jsonb_build_object('staff_id', o.staff_id, 'name', st.full_name, 'kind', o.kind, 'branch_id', o.branch_id,
                         'branch_name', b.name, 'forced', o.forced)
                     || case when p_with_claim then jsonb_build_object('claim_id', o.claim_id) else '{}'::jsonb end
                     order by case o.kind when 'picked' then 1 when 'assigned' then 1 when 'absence' then 2 else 3 end, st.full_name, o.staff_id),
           count(*)::integer, (count(*) filter (where not o.forced))::integer
    from private.day_off_link_occupants(p_biz, p_links, p_branches, p_from, p_to, p_full) o
    join public.staff st on st.id = o.staff_id
    left join public.branches b on b.id = o.branch_id
    where p_exclude is null or o.staff_id <> p_exclude
    group by o.day
$$;

-- Owner and owner/admin/manager accounts of the business (as listBusinessManagerUserIds).
create function private.day_off_manager_ids(p_biz uuid) returns uuid[]
    language sql stable set search_path = pg_catalog, public
as $$
    select coalesce(array_agg(distinct x.u order by x.u) filter (where x.u is not null), '{}')
    from (select b.owner_id as u from public.businesses b where b.id = p_biz
          union all
          select ur.user_id from public.user_roles ur join public.roles r on r.id = ur.role_id
          where ur.biz_id = p_biz and r.key in ('owner', 'admin', 'manager')) x
$$;

-- Upserts the lock rows of p_branches (the business's own) and locks them in ascending branch_id order.
create function private.day_off_lock_branches(p_biz uuid, p_branches uuid[]) returns void
    language plpgsql volatile set search_path = pg_catalog, public
as $$
begin
    insert into public.day_off_branch_locks (branch_id, biz_id)
    select b.id, b.biz_id from public.branches b where b.id = any(p_branches) and b.biz_id = p_biz order by b.id
    on conflict (branch_id) do nothing;
    perform 1 from public.day_off_branch_locks l where l.branch_id = any(p_branches) and l.biz_id = p_biz
        order by l.branch_id for update;
end;
$$;

-- Queues one notification. Recipients are deduplicated and capped at 200; none -> nothing is queued. Local
-- [22:00, 09:00) waits until 09:00 local. A repeated dedupe key is ignored.
create function private.day_off_enqueue(p_biz uuid, p_event text, p_claim uuid, p_payload jsonb, p_recipients uuid[], p_dedupe text)
returns void
    language plpgsql volatile set search_path = pg_catalog, public
as $$
declare v_ids uuid[]; v_tz text; v_local timestamp; v_target timestamp;
begin
    select coalesce(array_agg(distinct u order by u), '{}') into v_ids from unnest(coalesce(p_recipients, '{}')) u where u is not null;
    if cardinality(v_ids) = 0 then return; end if;
    select coalesce(b.tz, 'Asia/Bishkek') into v_tz from public.businesses b where b.id = p_biz;
    v_local := private.day_off_now() at time zone coalesce(v_tz, 'Asia/Bishkek');
    v_target := case when v_local::time >= time '22:00' then (v_local::date + 1) + time '09:00'
                     when v_local::time < time '09:00' then v_local::date + time '09:00'
                     else v_local end;
    insert into public.day_off_notification_outbox (biz_id, claim_id, event, dedupe_key, payload, recipient_user_ids, next_attempt_at)
    values (p_biz, p_claim, p_event, p_dedupe, coalesce(p_payload, '{}'::jsonb), v_ids[1:200], now() + (v_target - v_local))
    on conflict (dedupe_key) do nothing;
end;
$$;

-- day_freed: active masters of the releaser's group in the day's week with mode pick, quota left that week,
-- working that day (planned hours, no absence), not the releaser. Only while the day is in an open W+1 and
-- the business has the feature on.
create function private.day_off_notify_freed(p_biz uuid, p_claim uuid, p_staff uuid, p_day date, p_window jsonb) returns void
    language plpgsql volatile set search_path = pg_catalog, public
as $$
declare v_week date := private.day_off_week_start(p_day); v_links private.day_off_link[]; v_group uuid[]; v_home uuid;
        v_ids uuid[]; v_mode text; v_quota smallint;
begin
    if v_week <> (p_window ->> 'next_week_start')::date or not (p_window ->> 'is_open')::boolean then return; end if;
    select s.default_mode, s.default_quota into v_mode, v_quota from public.day_off_settings s where s.biz_id = p_biz and s.enabled;
    if not found then return; end if;
    select st.branch_id into v_home from public.staff st where st.id = p_staff;
    v_links := private.day_off_links(p_biz, v_week);
    v_group := private.day_off_group_of(v_links, v_home);
    select coalesce(array_agg(distinct st.user_id), '{}') into v_ids
    from public.staff st
    left join public.staff_day_off_profile pr on pr.staff_id = st.id
    where st.biz_id = p_biz and st.is_active and st.id <> p_staff and st.user_id is not null and st.branch_id = any(v_group)
      and coalesce(pr.mode, v_mode) = 'pick'
      and coalesce(pr.quota_per_week, v_quota) > (select count(*) from public.staff_day_off_claims c
                                                   where c.staff_id = st.id and c.status = 'active' and c.day between v_week and v_week + 6)
      and exists (select 1 from unnest(v_links) l where l.staff_id = st.id and l.day = p_day and l.has_hours
                  and l.source in ('week', 'day', 'legacy'))
      and not exists (select 1 from public.staff_time_off t where t.staff_id = st.id and t.cancelled_at is null
                      and p_day between t.date_from and t.date_to);
    perform private.day_off_enqueue(p_biz, 'day_freed', p_claim,
        jsonb_build_object('day', p_day, 'weekStart', v_week, 'staffId', p_staff), v_ids, 'day_freed:' || p_claim);
end;
$$;

-- Releases an active claim (already locked by the caller): status, its place rows, then its time-off row
-- (the sync trigger then finds the claim released and does nothing).
create function private.day_off_close_claim(p_claim uuid, p_actor uuid, p_reason text) returns void
    language plpgsql volatile set search_path = pg_catalog, public
as $$
declare v_time_off uuid;
begin
    update public.staff_day_off_claims set status = 'released', closed_by = p_actor, closed_at = now(), close_reason = p_reason
    where id = p_claim and status = 'active' returning time_off_id into v_time_off;
    delete from public.day_off_places where claim_id = p_claim;
    update public.staff_time_off set cancelled_at = now(), cancelled_by = coalesce(p_actor, private.day_off_system_actor())
    where id = v_time_off and cancelled_at is null;
end;
$$;

revoke all on function private.day_off_now(), private.day_off_system_actor(), private.day_off_week_start(date),
    private.day_off_window(uuid), private.day_off_week_links(uuid, date), private.day_off_links(uuid, date),
    private.day_off_link_groups(private.day_off_link[]), private.day_off_groups(uuid, date),
    private.day_off_group_of(private.day_off_link[], uuid),
    private.day_off_link_occupants(uuid, private.day_off_link[], uuid[], date, date, boolean),
    private.day_off_occupants(uuid, date, text, date),
    private.day_off_occupancy(uuid, private.day_off_link[], uuid[], date, date, uuid, boolean, boolean),
    private.day_off_manager_ids(uuid), private.day_off_lock_branches(uuid, uuid[]),
    private.day_off_enqueue(uuid, text, uuid, jsonb, uuid[], text),
    private.day_off_notify_freed(uuid, uuid, uuid, date, jsonb), private.day_off_close_claim(uuid, uuid, text)
    from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- triggers
-- R4 backstop: a day_off time-off row cancelled by any path (the old manager PATCH, the deactivation below)
-- closes its claim, frees its places, logs and tells the group. Lock order staff (taken by
-- guard_staff_absence_booking) -> claim; no branch lock.
create function private.day_off_on_time_off_cancelled() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_claim public.staff_day_off_claims%rowtype; v_system boolean; v_actor uuid; v_window jsonb;
begin
    select * into v_claim from public.staff_day_off_claims where time_off_id = new.id and status = 'active' for update;
    if not found then return null; end if;
    v_system := new.cancelled_by = private.day_off_system_actor();
    v_actor := case when v_system then null else new.cancelled_by end;
    update public.staff_day_off_claims set status = 'released', closed_by = v_actor, closed_at = now(),
        close_reason = case when v_system then 'staff_inactive' else 'time_off_cancelled' end
    where id = v_claim.id;
    delete from public.day_off_places where claim_id = v_claim.id;
    v_window := private.day_off_window(new.biz_id);
    insert into public.staff_day_off_log (biz_id, claim_id, staff_id, day, action, actor, actor_is_manager, frozen, forced)
    values (new.biz_id, v_claim.id, v_claim.staff_id, v_claim.day, case when v_system then 'auto_released' else 'released' end,
            v_actor, coalesce(v_actor is not null and public.schedule_actor_can_manage(v_actor, new.biz_id), false),
            v_claim.day < (v_window ->> 'next_week_start')::date, v_claim.forced);
    perform private.day_off_notify_freed(new.biz_id, v_claim.id, v_claim.staff_id, v_claim.day, v_window);
    return null;
end;
$$;
revoke all on function private.day_off_on_time_off_cancelled() from public, anon, authenticated, service_role;

create trigger staff_time_off_day_off_sync
    after update of cancelled_at on public.staff_time_off
    for each row when (new.kind = 'day_off' and old.cancelled_at is null and new.cancelled_at is not null)
    execute function private.day_off_on_time_off_cancelled();

-- A deactivated master's day_off rows from today on are cancelled by the system actor; the sync trigger
-- closes the claims (staff_inactive, logged auto_released). The staff row is already locked; no branch lock.
create function private.day_off_on_staff_deactivated() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_today date;
begin
    v_today := (private.day_off_window(new.biz_id) ->> 'today')::date;
    update public.staff_time_off set cancelled_at = now(), cancelled_by = private.day_off_system_actor()
    where staff_id = new.id and biz_id = new.biz_id and kind = 'day_off' and cancelled_at is null and date_from >= v_today;
    return null;
end;
$$;
revoke all on function private.day_off_on_staff_deactivated() from public, anon, authenticated, service_role;

create trigger staff_day_off_on_deactivate
    after update of is_active on public.staff
    for each row when (old.is_active is true and new.is_active is not true)
    execute function private.day_off_on_staff_deactivated();

commit;
