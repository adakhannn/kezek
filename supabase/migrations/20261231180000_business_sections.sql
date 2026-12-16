-- «Настройки → Разделы»: the owner hides the sections the salon does not need (docs/BUSINESS_SECTIONS.md,
-- docs/design/CANCELLATION_AND_SECTIONS_DESIGN.md part B, step B1). Off = hidden, and nothing new can be created there. No
-- data is deleted: turned on again, everything is back. A MISSING ROW MEANS ON, so this migration changes nothing for an
-- existing business. The tariff and its price are not touched.
--
-- 1. public.business_sections (biz_id, section, is_on, changed_by, changed_at): the last state of a section and who set it.
--    RLS on, no policies, no client grants; service_role reads, only the function below writes. The check lists all six
--    sections of the design; set_business_section accepts the three built so far (supplies, assistant, reports).
--    Features with their own switch (live queue, days off, client chat, WhatsApp, Telegram, review requests, return
--    reminders, weekly digest, rankings) are NOT here: their own columns stay the only source.
-- 2. private.business_section_on(biz, section): the one check for SQL, coalesce(is_on, true).
-- 3. public.set_business_section(biz, section, on, actor): the owner or a platform admin (42501 SECTION_FORBIDDEN; 22023
--    SECTION_INVALID). Service role only; the web API checks the session first.
-- 4. public.business_sections_for_member(actor, biz, staff): the rows for anybody on the team (owner, admin, manager, branch
--    admin, master) with can_edit; 42501 SECTION_FORBIDDEN for anybody else. Service role only. The app's menus read it.
-- 5. enqueue_supply_reminders (20261225090100) with one more condition: no reminder is queued while «Закупки» is off. The
--    rest of the body is unchanged; the worker also skips rows queued before the switch.
--
-- Locks: a new table; its two foreign keys take SHARE ROW EXCLUSIVE on businesses and auth.users for the moment of the
-- create (no scan: the new table is empty; reads go on, writes wait). lock_timeout 3 s: if busy, it fails whole, retry.
-- Deploy order: this migration, then the web build. The old site on this database: nothing changes (no rows, so every
-- section is on). The new site on the old database: the table is unknown, so every section reads as on and the settings
-- screen answers 503.
--
-- Rollback: first the web build, then in one transaction
--   re-run the enqueue_supply_reminders statement of 20261225090100_supplies_rpcs.sql as create or replace;
--   drop function public.business_sections_for_member(uuid, uuid, uuid);
--   drop function public.set_business_section(uuid, text, boolean, uuid);
--   drop function private.business_section_can_edit(uuid, uuid);
--   drop function private.business_section_on(uuid, text);
--   drop table public.business_sections;   -- every hidden section is shown again
--   then supabase migration repair --status reverted 20261231180000 and regenerate the types.
--
-- Probe after applying: scripts/sql/probe-business-sections.sql (synthetic rows only, always rolled back).
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';

-- ---------------------------------------------------------------- table
create table public.business_sections (
    biz_id uuid not null references public.businesses(id) on delete cascade,
    section text not null
        check (section in ('supplies', 'visit_packages', 'promotions', 'assistant', 'reports', 'finance')),
    is_on boolean not null,
    changed_by uuid references auth.users(id) on delete set null,
    changed_at timestamptz not null default now(),
    primary key (biz_id, section)
);
create index business_sections_changed_by_idx on public.business_sections (changed_by) where changed_by is not null;
comment on table public.business_sections is
    'Sections the owner switched («Настройки → Разделы»): the last state, who and when. A missing row means on. Service role only (20261231180000).';

alter table public.business_sections enable row level security;
revoke all on table public.business_sections from public, anon, authenticated, service_role;
grant select on table public.business_sections to service_role;

-- ---------------------------------------------------------------- the one check
create function private.business_section_on(p_biz uuid, p_section text) returns boolean
    language sql stable set search_path = pg_catalog, public
as $$
    select coalesce((select s.is_on from public.business_sections s where s.biz_id = p_biz and s.section = p_section), true)
$$;
revoke all on function private.business_section_on(uuid, text) from public, anon, authenticated, service_role;
comment on function private.business_section_on(uuid, text) is
    'Whether a section is on for a business: coalesce(is_on, true), a missing row means on (20261231180000).';

-- ---------------------------------------------------------------- who may change sections
create function private.business_section_can_edit(p_biz uuid, p_actor uuid) returns boolean
    language sql stable set search_path = pg_catalog, public
as $$
    select p_biz is not null and p_actor is not null and exists (select 1 from public.businesses b where b.id = p_biz) and (
           exists (select 1 from public.businesses b where b.id = p_biz and b.owner_id = p_actor)
        or exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                    where ur.user_id = p_actor and ur.biz_id = p_biz and r.key = 'owner')
        or coalesce(public.finance_is_platform_admin(p_actor), false))
$$;
revoke all on function private.business_section_can_edit(uuid, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- change
create function public.set_business_section(p_biz uuid, p_section text, p_on boolean, p_actor uuid) returns jsonb
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare v_row public.business_sections;
begin
    if not private.business_section_can_edit(p_biz, p_actor) then
        raise exception using errcode = '42501', message = 'SECTION_FORBIDDEN';
    end if;
    -- The sections built so far; the next steps of the design extend this list together with their obligations.
    if p_on is null or p_section is null or p_section not in ('supplies', 'assistant', 'reports') then
        raise exception using errcode = '22023', message = 'SECTION_INVALID';
    end if;
    -- A repeated press keeps who changed the section and when.
    insert into public.business_sections as s (biz_id, section, is_on, changed_by, changed_at)
    values (p_biz, p_section, p_on, p_actor, now())
    on conflict (biz_id, section) do update
        set is_on = excluded.is_on, changed_by = excluded.changed_by, changed_at = excluded.changed_at
        where s.is_on is distinct from excluded.is_on;
    select * into v_row from public.business_sections s where s.biz_id = p_biz and s.section = p_section;
    return jsonb_build_object('section', v_row.section, 'is_on', v_row.is_on, 'changed_at', v_row.changed_at);
end;
$$;
revoke all on function public.set_business_section(uuid, text, boolean, uuid) from public, anon, authenticated;
grant execute on function public.set_business_section(uuid, text, boolean, uuid) to service_role;
comment on function public.set_business_section(uuid, text, boolean, uuid) is
    'Switches a section of a business on or off; the owner or a platform admin. Service role only (20261231180000).';

-- ---------------------------------------------------------------- read for the team
-- p_biz, or p_staff = a card of the actor (an app push names the card, not the business).
create function public.business_sections_for_member(p_actor uuid, p_biz uuid default null, p_staff uuid default null) returns jsonb
    language plpgsql stable security definer set search_path = pg_catalog, public
as $$
declare v_biz uuid := p_biz; v_edit boolean;
begin
    if p_staff is not null then
        select st.biz_id into v_biz from public.staff st
         where st.id = p_staff and st.user_id = p_actor and st.is_active and (p_biz is null or st.biz_id = p_biz);
    end if;
    if p_actor is null or v_biz is null then
        raise exception using errcode = '42501', message = 'SECTION_FORBIDDEN';
    end if;
    v_edit := private.business_section_can_edit(v_biz, p_actor);
    if not v_edit
       and not exists (select 1 from public.staff st where st.biz_id = v_biz and st.user_id = p_actor and st.is_active)
       and not exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                        where ur.user_id = p_actor and ur.biz_id = v_biz and r.key in ('owner', 'admin', 'manager'))
       and not exists (select 1 from public.branch_admins ba join public.branches b on b.id = ba.branch_id
                        where ba.user_id = p_actor and b.biz_id = v_biz) then
        raise exception using errcode = '42501', message = 'SECTION_FORBIDDEN';
    end if;
    return jsonb_build_object('biz_id', v_biz, 'can_edit', v_edit, 'rows', coalesce((
        select jsonb_agg(jsonb_build_object('section', s.section, 'is_on', s.is_on) order by s.section)
          from public.business_sections s where s.biz_id = v_biz), '[]'::jsonb));
end;
$$;
revoke all on function public.business_sections_for_member(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.business_sections_for_member(uuid, uuid, uuid) to service_role;
comment on function public.business_sections_for_member(uuid, uuid, uuid) is
    'The switched sections of a business for a member of its team, and whether they may change them. Service role only (20261231180000).';

-- ---------------------------------------------------------------- supplies reminders (20261225090100 + the section)
create or replace function public.enqueue_supply_reminders(p_limit integer default 500)
returns integer
    language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare r record; v_count integer := 0; v_managers uuid[]; v_masters uuid[]; v_n integer; v_payload jsonb;
begin
    if p_limit is null or p_limit not between 1 and 1000 then
        raise exception using errcode = '22023', message = 'SUPPLY_INVALID';
    end if;
    for r in
        select x.*, x.local_now::date as today
        from (select sr.id, sr.biz_id, sr.branch_id, sr.planned_date,
                     coalesce(s.staff_can_add, true) as staff_can_add,
                     private.supply_now() at time zone coalesce(bz.tz, 'Asia/Bishkek') as local_now
                from public.supply_rounds sr
                join public.branches br on br.id = sr.branch_id and br.is_active
                join public.businesses bz on bz.id = sr.biz_id
                left join public.supply_settings s on s.biz_id = sr.biz_id
               where sr.status <> 'done' and sr.planned_date is not null and coalesce(s.notify_reminders, true)
                 and private.business_section_on(sr.biz_id, 'supplies')) x
        where (x.planned_date = x.local_now::date + 1 and x.local_now::time >= time '18:00'
               and (not exists (select 1 from public.supply_notification_outbox o where o.dedupe_key = 'rm:' || x.id || ':' || x.planned_date)
                    or (x.staff_can_add and not exists (select 1 from public.supply_notification_outbox o
                                                        where o.dedupe_key = 'rs:' || x.id || ':' || x.planned_date))))
           or (x.planned_date < x.local_now::date and x.local_now::time >= time '10:00'
               and not exists (select 1 from public.supply_notification_outbox o where o.dedupe_key = 'od:' || x.id || ':' || x.planned_date))
        order by x.planned_date, x.id
        limit p_limit
    loop
        v_managers := private.day_off_manager_ids(r.biz_id);
        v_payload := jsonb_build_object('planned_date', r.planned_date);
        if r.planned_date = r.today + 1 then
            v_n := private.supply_enqueue(r.biz_id, r.branch_id, r.id, 'reminder_managers', v_payload, v_managers,
                                          'rm:' || r.id || ':' || r.planned_date, now());
            v_count := v_count + v_n;
            if r.staff_can_add then
                select coalesce(array_agg(distinct s.user_id), '{}') into v_masters
                  from public.staff s
                 where s.biz_id = r.biz_id and s.is_active and s.user_id is not null and not (s.user_id = any(v_managers))
                   and r.branch_id = any(private.supply_master_branches(r.biz_id, s.id, r.today));
                v_n := private.supply_enqueue(r.biz_id, r.branch_id, r.id, 'reminder_staff', v_payload, v_masters,
                                              'rs:' || r.id || ':' || r.planned_date, now());
                v_count := v_count + v_n;
            end if;
        else
            v_n := private.supply_enqueue(r.biz_id, r.branch_id, r.id, 'overdue', v_payload, v_managers,
                                          'od:' || r.id || ':' || r.planned_date, now());
            v_count := v_count + v_n;
        end if;
    end loop;
    return v_count;
end;
$$;

commit;
