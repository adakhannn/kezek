-- The administrator of a salon (step 2 of docs/design/ADMIN_AND_RECEPTION.md). The right itself is a row of branch_admins, as before:
-- private.booking_team_access and _internal_booking_actor_allowed admitted it before this file, by the branch. finance_can_manage_business does not,
-- and is not changed: money, pay, reports, settings and billing stay closed without being listed here.
--
-- 1. business_admins: who is an administrator of a business, of all its branches or of the listed ones (the list is branch_admins).
--    business_admin_invitations: one-time links, 7 days. Only the sha256 of the token is stored. Nobody becomes an administrator without
--    accepting, a person of the team included (their link is bound to their account). business_admin_log: what the owner changed and which
--    booking's phone an administrator opened. All three: RLS on, no grants at all, read and written only through the functions below.
-- 2. Commands for the owner (businesses.owner_id or the role owner; not admin, manager or the platform), and the invited person's
--    preview and accept. Service role only, the actor comes from the verified session of the site.
-- 3. Triggers: a new branch joins an administrator of all branches; a closed staff card takes the rows of 1 too (body of
--    20261231270000 + three statements).
-- 4. mark_booking_attendance_command (body of 20261231250000): an administrator of the booking's branch marks «Пришёл» and «Не пришёл».
--    They are told nothing about sums: promotion_info is null for them.
-- 5. One rule of access: a row of branch_admins in an open branch (private.branch_administrator). booking_team_access,
--    _internal_booking_actor_allowed and has_branch_admin follow it; online_hidden_staff shows an administrator the free times of every master. The policy of branch_admins
--    shows a person their own rows only.
-- 6. An administrator who is also a master: moving or making a booking onto their own card opens its number to them, so it is written to the log and
--    counted in the same 50 a day (move_booking_by_business, create_internal_booking_request). An administrator never attaches an account
--    to a booking by its id; a master only one that was already booked in this business.
-- 7. grant_branch_admin and revoke_branch_admin go: they gave a branch to anyone by id, without their consent. Only the hidden panel of the
--    branch page called them, and it goes with the new site.
--
-- No data changes. On production (17 December 2026) branch_admins was empty. A row made by hand stays valid and is listed, so the owner can remove it.
--
-- ORDER: after 20261231290000 (section 8 re-creates its command); this file first, then the site. The old site on this database works: it has no button for any of it. The new site on
-- the old database: the block «Администраторы» says it could not load, the rest works.
-- Locks, until commit: ACCESS EXCLUSIVE on branch_admins (its policy; read on every booking command, for milliseconds), 
-- SHARE ROW EXCLUSIVE on branches (create trigger) and on auth.users, businesses and bookings (foreign keys of empty tables: nothing is scanned). lock_timeout 800 ms (supabase/APPLY_MIGRATIONS.md): if busy, the file rolls back whole, run it again.
--
-- Rollback. BEFORE the site goes back, park the rights: the old site sends whoever holds a branch the messages of the team with the
-- client's number and the price, and knows nothing of the phone log. In one transaction:
--   create table private.parked_branch_admins as table public.branch_admins; create table private.parked_business_admins as table public.business_admins;
--   delete from public.business_admins; delete from public.branch_admins;
-- (a person comes back by the two inserts from there; without a later return drop both tables). Messages already prepared are
-- sent as they were written. Then the site, then
--   re-run move_booking_by_business of 20261231220000 and create_internal_booking_request of 20261231290000 (create or replace);
--   re-run booking_team_access of 20261231200000, _internal_booking_actor_allowed of 20261110133000, has_branch_admin of 20261009110000 and
--     online_hidden_staff of 20261207090000 (create or replace);
--   drop policy branch_admins_select_own on public.branch_admins; create policy branch_admins_manage_by_branch on public.branch_admins
--     to authenticated using (public.has_branch_admin(branch_id)) with check (public.has_branch_admin(branch_id));
--   drop trigger business_admins_new_branch on public.branches; drop function private.business_admins_new_branch();
--   re-run private.staff_rights_follow_card of 20261231270000 and public.mark_booking_attendance_command of 20261231250000 (create or replace);
--   drop function public.business_administrators(uuid, uuid), public.create_administrator_invitation(uuid, uuid, text, boolean, uuid[], uuid),
--     public.cancel_administrator_invitation(uuid, uuid, uuid), public.administrator_invitation(text, uuid), public.accept_administrator_invitation(text, uuid),
--     public.set_business_administrator(uuid, uuid, uuid, boolean, uuid[]), public.remove_business_administrator(uuid, uuid, uuid),
--     public.administrator_client_phone(uuid, uuid), private.business_owner(uuid, uuid), private.administrator_branches(uuid, boolean, uuid[]),
--     private.administrators_lock(uuid), private.administrator_phone_opened(uuid, uuid, uuid), private.branch_administrator(uuid, uuid);
--   drop table public.business_admin_log, public.business_admin_invitations, public.business_admins;
--   re-run grant_branch_admin and revoke_branch_admin of 20261231270000 with their grants;
--   then supabase migration repair --status reverted 20261231300000.
--
-- Probe after applying: scripts/sql/probe-administrators.sql (synthetic rows only, always rolled back).
begin;
set local lock_timeout = '800ms'; -- below deadlock_timeout: the migration gives way first, not a user's command
set local statement_timeout = '30s';

-- ---------------------------------------------------------------- 1. tables
create table public.business_admins (
    biz_id uuid not null references public.businesses(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    all_branches boolean not null default false,
    granted_by uuid references auth.users(id) on delete set null,
    granted_at timestamptz not null default now(),
    primary key (biz_id, user_id)
);
comment on table public.business_admins is
    'Administrators of a business. The branches are rows of branch_admins; all_branches keeps them complete. Service functions only. 20261231300000.';
create index business_admins_user on public.business_admins(user_id);
create index business_admins_granted_by on public.business_admins(granted_by) where granted_by is not null;

create table public.business_admin_invitations (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null references public.businesses(id) on delete cascade,
    token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
    target_user_id uuid references auth.users(id) on delete cascade,
    all_branches boolean not null,
    branch_ids uuid[] not null default '{}',
    status text not null default 'pending' check (status in ('pending', 'accepted', 'cancelled')),
    expires_at timestamptz not null default now() + interval '7 days',
    created_by uuid references auth.users(id) on delete cascade,
    created_at timestamptz not null default now(),
    accepted_by uuid references auth.users(id) on delete set null,
    accepted_at timestamptz,
    check (all_branches or cardinality(branch_ids) between 1 and 100)
);
comment on table public.business_admin_invitations is
    'One-time links to become an administrator. token_hash is the sha256 of the token; the token itself is stored nowhere. Service functions only. 20261231300000.';
create unique index business_admin_invitations_target on public.business_admin_invitations(biz_id, target_user_id)
    where status = 'pending' and target_user_id is not null;
create index business_admin_invitations_biz on public.business_admin_invitations(biz_id, status);
create index business_admin_invitations_target_user on public.business_admin_invitations(target_user_id) where target_user_id is not null;
create index business_admin_invitations_created_by on public.business_admin_invitations(created_by);
create index business_admin_invitations_accepted_by on public.business_admin_invitations(accepted_by) where accepted_by is not null;

create table public.business_admin_log (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null references public.businesses(id) on delete cascade,
    action text not null check (action in ('invited', 'invitation_cancelled', 'accepted', 'changed', 'removed', 'left', 'phone')),
    actor_id uuid references auth.users(id) on delete set null,
    target_user_id uuid references auth.users(id) on delete set null,
    booking_id uuid references public.bookings(id) on delete cascade,
    created_at timestamptz not null default now()
);
comment on table public.business_admin_log is
    'What was changed about administrators and which booking''s phone an administrator opened: ids only, never the number. Service functions only. 20261231300000.';
create index business_admin_log_biz on public.business_admin_log(biz_id, created_at desc);
create index business_admin_log_actor on public.business_admin_log(actor_id, created_at desc) where actor_id is not null;
create index business_admin_log_target on public.business_admin_log(target_user_id) where target_user_id is not null;
create index business_admin_log_booking on public.business_admin_log(booking_id) where booking_id is not null;

alter table public.business_admins enable row level security;
alter table public.business_admin_invitations enable row level security;
alter table public.business_admin_log enable row level security;
revoke all on public.business_admins, public.business_admin_invitations, public.business_admin_log from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 2. rules shared by the commands
create function private.business_owner(p_actor uuid, p_biz uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select p_actor is not null and (
        exists (select 1 from public.businesses b where b.id = p_biz and b.owner_id = p_actor)
        or exists (select 1 from public.user_roles u join public.roles r on r.id = u.role_id
                    where u.user_id = p_actor and u.biz_id = p_biz and r.key = 'owner'));
$$;
revoke all on function private.business_owner(uuid, uuid) from public, anon, authenticated, service_role;

-- One change of a business's administrators at a time. The lifecycle lock first: guard_user_lifecycle_assignment takes it on every row
-- of branch_admins, and the deletion of an account holds it while the trigger of staff asks for the second one.
create function private.administrators_lock(p_biz uuid)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
begin
    perform pg_advisory_xact_lock(184207, 1);
    perform pg_advisory_xact_lock(hashtextextended('administrators:' || p_biz::text, 0));
end;
$$;
revoke all on function private.administrators_lock(uuid) from public, anon, authenticated, service_role;

-- The branches the choice means now: all of the business, or the listed ones that are still its own.
create function private.administrator_branches(p_biz uuid, p_all boolean, p_branches uuid[])
returns setof uuid
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select b.id from public.branches b where b.biz_id = p_biz and (p_all or b.id = any(coalesce(p_branches, '{}')));
$$;
revoke all on function private.administrator_branches(uuid, boolean, uuid[]) from public, anon, authenticated, service_role;

-- One rule of access to a branch, the same as on the site (administrator/access.ts): a deactivated branch is closed to its administrators.
-- Their rows stay, and work again when it is opened.
create function private.branch_administrator(p_actor uuid, p_branch uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select p_actor is not null and exists (select 1 from public.branch_admins a join public.branches b on b.id = a.branch_id
        where a.branch_id = p_branch and a.user_id = p_actor and b.is_active);
$$;
revoke all on function private.branch_administrator(uuid, uuid) from public, anon, authenticated, service_role;

-- The checks of before, now by that one rule; has_branch_admin, the free times and «Пришёл» below spell it out. create or replace keeps the owner and the grants.
create or replace function private.booking_team_access(p_actor uuid, p_biz uuid, p_branch uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select p_actor is not null and (public.finance_can_manage_business(p_actor, p_biz) or private.branch_administrator(p_actor, p_branch));
$$;

create or replace function public._internal_booking_actor_allowed(p_actor uuid,p_biz uuid,p_branch uuid,p_staff uuid)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select p_actor is not null and (
    public.finance_can_manage_business(p_actor,p_biz)
    or exists(select 1 from public.branches b where b.id=p_branch and b.biz_id=p_biz and private.branch_administrator(p_actor,b.id))
    or exists(select 1 from public.staff where id=p_staff and biz_id=p_biz and user_id=p_actor and is_active)
    or exists(select 1 from public.user_global_roles u join public.roles r on r.id=u.role_id
      where u.user_id=p_actor and r.scope='platform' and r.key='super_admin')
    or exists(select 1 from public.user_roles u join public.roles r on r.id=u.role_id
      where u.user_id=p_actor and u.biz_id is null and r.key='super_admin')
    or exists(select 1 from public.super_admins_legacy where user_id=p_actor));
$$;

create or replace function public.has_branch_admin(p_branch_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (select 1 from public.businesses bb join public.branches br on br.biz_id = bb.id where br.id = p_branch_id and bb.owner_id = auth.uid())
        or exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id join public.branches br on br.id = p_branch_id
                    where ur.user_id = auth.uid() and r.key = 'admin' and ur.biz_id = br.biz_id)
        or exists (select 1 from public.branch_admins ba join public.branches br on br.id = ba.branch_id
                    where ba.branch_id = p_branch_id and ba.user_id = auth.uid() and br.is_active);
$$;

-- The policy let who holds a branch see everybody of it, and named a right to write. The site reads only one's own rows with the person's
-- session (the sign-in page and the profile); the installed app reads none; writes were revoked by 20261110132000.
drop policy branch_admins_manage_by_branch on public.branch_admins;
create policy branch_admins_select_own on public.branch_admins for select to authenticated using (user_id = (select auth.uid()));

-- Free times: masters above the limit of the plan are hidden from clients only (body of 20261207090000 + one condition).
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

-- ---------------------------------------------------------------- 3. the owner
-- Administrators, waiting links, the team to choose from and the last changes. A contact is shown to the owner only: the accept page says so.
create function public.business_administrators(p_biz uuid, p_actor uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    if not private.business_owner(p_actor, p_biz) then raise exception using errcode = '42501', message = 'ADMINISTRATOR_FORBIDDEN'; end if;
    return jsonb_build_object(
        'administrators', coalesce((
            select jsonb_agg(jsonb_build_object('user_id', p.user_id, 'name', private.booking_actor_name(p.user_id, p_biz),
                       'contact', (select coalesce('+' || nullif(ltrim(u.phone, '+'), ''), u.email) from auth.users u where u.id = p.user_id),
                       'all_branches', coalesce(a.all_branches, false), 'since', a.granted_at,
                       'branch_ids', coalesce((select jsonb_agg(b.id order by b.name, b.id) from public.branch_admins ba
                           join public.branches b on b.id = ba.branch_id where b.biz_id = p_biz and ba.user_id = p.user_id), '[]'::jsonb),
                       'is_master', exists (select 1 from public.staff s where s.biz_id = p_biz and s.user_id = p.user_id and s.is_active),
                       'phones_30d', (select count(distinct l.booking_id) from public.business_admin_log l where l.biz_id = p_biz and l.actor_id = p.user_id
                           and l.action = 'phone' and l.created_at > now() - interval '30 days')) order by a.granted_at nulls first, p.user_id)
              from (select x.user_id from public.business_admins x where x.biz_id = p_biz
                    union select ba.user_id from public.branch_admins ba join public.branches b on b.id = ba.branch_id where b.biz_id = p_biz) p
              left join public.business_admins a on a.biz_id = p_biz and a.user_id = p.user_id), '[]'::jsonb),
        'invitations', coalesce((
            select jsonb_agg(jsonb_build_object('id', i.id, 'all_branches', i.all_branches, 'branch_ids', to_jsonb(i.branch_ids), 'expires_at', i.expires_at,
                       'for_team', i.target_user_id is not null,
                       'target_name', case when i.target_user_id is not null then private.booking_actor_name(i.target_user_id, p_biz) end) order by i.created_at, i.id)
              from public.business_admin_invitations i where i.biz_id = p_biz and i.status = 'pending' and i.expires_at > now()), '[]'::jsonb),
        'team', coalesce((
            select jsonb_agg(jsonb_build_object('user_id', s.user_id, 'name', s.full_name, 'dismissed', not s.active) order by s.active desc, s.full_name, s.user_id)
              from (select distinct on (x.user_id) x.user_id, x.full_name, x.is_active is true as active from public.staff x
                     where x.biz_id = p_biz and x.user_id is not null order by x.user_id, x.is_active is true desc, x.id) s
             where not public.finance_can_manage_business(s.user_id, p_biz)
               and not exists (select 1 from public.business_admins a where a.biz_id = p_biz and a.user_id = s.user_id)), '[]'::jsonb),
        'log', coalesce((
            select jsonb_agg(jsonb_build_object('action', l.action, 'at', l.created_at, 'actor_name', private.booking_actor_name(l.actor_id, p_biz),
                       'target_name', private.booking_actor_name(l.target_user_id, p_biz)) order by l.created_at desc, l.id)
              from (select * from public.business_admin_log x where x.biz_id = p_biz and x.action <> 'phone' order by x.created_at desc, x.id limit 20) l), '[]'::jsonb));
end;
$$;

-- A link. For a person of the team it opens only under their account; a new link to the same person replaces the waiting one.
create function public.create_administrator_invitation(p_biz uuid, p_actor uuid, p_token_hash text, p_all_branches boolean, p_branch_ids uuid[], p_target uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_branches uuid[];
    v_row public.business_admin_invitations;
begin
    if not private.business_owner(p_actor, p_biz) then raise exception using errcode = '42501', message = 'ADMINISTRATOR_FORBIDDEN'; end if;
    perform private.administrators_lock(p_biz);
    select coalesce(array_agg(b order by b), '{}') into v_branches from private.administrator_branches(p_biz, coalesce(p_all_branches, false), p_branch_ids) b;
    if cardinality(v_branches) = 0 or (p_all_branches is not true and cardinality(v_branches) <> (select count(distinct x) from unnest(p_branch_ids) x)) then
        raise exception using errcode = '22023', message = 'ADMINISTRATOR_BRANCHES_INVALID';
    end if;
    if p_target is not null then
        if public.finance_can_manage_business(p_target, p_biz) then raise exception using errcode = 'PT409', message = 'ADMINISTRATOR_ALREADY_MANAGES'; end if;
        if exists (select 1 from public.business_admins a where a.biz_id = p_biz and a.user_id = p_target) then
            raise exception using errcode = 'PT409', message = 'ADMINISTRATOR_ALREADY';
        end if;
        -- A closed card too: after a dismissal the owner may ask the person back, by name.
        if not exists (select 1 from public.staff s where s.biz_id = p_biz and s.user_id = p_target) then
            raise exception using errcode = '22023', message = 'ADMINISTRATOR_TARGET_INVALID';
        end if;
        update public.business_admin_invitations set status = 'cancelled' where biz_id = p_biz and target_user_id = p_target and status = 'pending';
    end if;
    if (select count(*) from public.business_admin_invitations i where i.biz_id = p_biz and i.status = 'pending' and i.expires_at > now()) >= 20 then
        raise exception using errcode = 'PT409', message = 'ADMINISTRATOR_INVITATIONS_LIMIT';
    end if;
    insert into public.business_admin_invitations(biz_id, token_hash, target_user_id, all_branches, branch_ids, created_by)
        values (p_biz, p_token_hash, p_target, coalesce(p_all_branches, false), case when p_all_branches then '{}'::uuid[] else v_branches end, p_actor)
        returning * into v_row;
    insert into public.business_admin_log(biz_id, action, actor_id, target_user_id) values (p_biz, 'invited', p_actor, p_target);
    return jsonb_build_object('id', v_row.id, 'expires_at', v_row.expires_at);
end;
$$;

-- true: cancelled now; false: there was nothing waiting (used or cancelled before).
create function public.cancel_administrator_invitation(p_biz uuid, p_actor uuid, p_invitation uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_target uuid;
begin
    if not private.business_owner(p_actor, p_biz) then raise exception using errcode = '42501', message = 'ADMINISTRATOR_FORBIDDEN'; end if;
    perform private.administrators_lock(p_biz);
    update public.business_admin_invitations set status = 'cancelled' where id = p_invitation and biz_id = p_biz and status = 'pending'
        returning target_user_id into v_target;
    if not found then return false; end if;
    insert into public.business_admin_log(biz_id, action, actor_id, target_user_id) values (p_biz, 'invitation_cancelled', p_actor, v_target);
    return true;
end;
$$;

create function public.set_business_administrator(p_biz uuid, p_actor uuid, p_user uuid, p_all_branches boolean, p_branch_ids uuid[])
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_branches uuid[];
begin
    if not private.business_owner(p_actor, p_biz) then raise exception using errcode = '42501', message = 'ADMINISTRATOR_FORBIDDEN'; end if;
    perform private.administrators_lock(p_biz);
    -- Only who accepted, or holds a branch from before this file: the command never makes an administrator.
    if not exists (select 1 from public.business_admins a where a.biz_id = p_biz and a.user_id = p_user)
        and not exists (select 1 from public.branch_admins ba join public.branches b on b.id = ba.branch_id where b.biz_id = p_biz and ba.user_id = p_user) then
        raise exception using errcode = 'P0002', message = 'ADMINISTRATOR_NOT_FOUND';
    end if;
    select coalesce(array_agg(b), '{}') into v_branches from private.administrator_branches(p_biz, coalesce(p_all_branches, false), p_branch_ids) b;
    if cardinality(v_branches) = 0 or (p_all_branches is not true and cardinality(v_branches) <> (select count(distinct x) from unnest(p_branch_ids) x)) then
        raise exception using errcode = '22023', message = 'ADMINISTRATOR_BRANCHES_INVALID';
    end if;
    insert into public.business_admins(biz_id, user_id, all_branches, granted_by) values (p_biz, p_user, coalesce(p_all_branches, false), p_actor)
        on conflict (biz_id, user_id) do update set all_branches = excluded.all_branches;
    delete from public.branch_admins ba using public.branches b
     where b.id = ba.branch_id and b.biz_id = p_biz and ba.user_id = p_user and not (b.id = any(v_branches));
    insert into public.branch_admins(branch_id, user_id) select b, p_user from unnest(v_branches) b on conflict do nothing;
    insert into public.business_admin_log(biz_id, action, actor_id, target_user_id) values (p_biz, 'changed', p_actor, p_user);
end;
$$;

-- The owner removes, or the administrator leaves. true: there was something to take. Waiting links of that person go too.
create function public.remove_business_administrator(p_biz uuid, p_actor uuid, p_user uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_rows integer;
    v_total integer;
begin
    if p_actor is null or not (p_actor = p_user or private.business_owner(p_actor, p_biz)) then
        raise exception using errcode = '42501', message = 'ADMINISTRATOR_FORBIDDEN';
    end if;
    perform private.administrators_lock(p_biz);
    update public.business_admin_invitations set status = 'cancelled' where biz_id = p_biz and target_user_id = p_user and status = 'pending';
    delete from public.business_admins where biz_id = p_biz and user_id = p_user;
    get diagnostics v_total = row_count;
    delete from public.branch_admins ba using public.branches b where b.id = ba.branch_id and b.biz_id = p_biz and ba.user_id = p_user;
    get diagnostics v_rows = row_count;
    if v_total + v_rows = 0 then return false; end if;
    insert into public.business_admin_log(biz_id, action, actor_id, target_user_id)
        values (p_biz, case when p_actor = p_user then 'left' else 'removed' end, p_actor, p_user);
    return true;
end;
$$;

-- ---------------------------------------------------------------- 4. the invited person
-- What the link offers, before accepting. The same refusals as accepting.
create function public.administrator_invitation(p_token_hash text, p_actor uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_row public.business_admin_invitations;
begin
    if p_actor is null then raise exception using errcode = '42501', message = 'ADMINISTRATOR_FORBIDDEN'; end if;
    select * into v_row from public.business_admin_invitations where token_hash = p_token_hash;
    if not found then raise exception using errcode = 'P0002', message = 'ADMINISTRATOR_LINK_INVALID'; end if;
    if v_row.status = 'accepted' then
        -- The person who used the link may open it again while they are still an administrator; nobody else, and not after a removal.
        if v_row.accepted_by = p_actor and exists (select 1 from public.business_admins a where a.biz_id = v_row.biz_id and a.user_id = p_actor) then
            return jsonb_build_object('accepted', true, 'business_name', (select z.name from public.businesses z where z.id = v_row.biz_id));
        end if;
        raise exception using errcode = 'PT409', message = 'ADMINISTRATOR_LINK_USED';
    end if;
    if v_row.status <> 'pending' or not private.business_owner(v_row.created_by, v_row.biz_id) then
        raise exception using errcode = 'PT409', message = 'ADMINISTRATOR_LINK_CANCELLED';
    end if;
    if v_row.expires_at <= now() then raise exception using errcode = 'PT409', message = 'ADMINISTRATOR_LINK_EXPIRED'; end if;
    if v_row.target_user_id is not null and v_row.target_user_id <> p_actor then
        raise exception using errcode = '42501', message = 'ADMINISTRATOR_LINK_FOREIGN';
    end if;
    if public.finance_can_manage_business(p_actor, v_row.biz_id) then raise exception using errcode = 'PT409', message = 'ADMINISTRATOR_ALREADY_MANAGES'; end if;
    if exists (select 1 from public.business_admins a where a.biz_id = v_row.biz_id and a.user_id = p_actor) then
        raise exception using errcode = 'PT409', message = 'ADMINISTRATOR_ALREADY';
    end if;
    -- A link for «a new person» is no way back for who was dismissed: the owner names them.
    if v_row.target_user_id is null and exists (select 1 from public.staff s where s.biz_id = v_row.biz_id and s.user_id = p_actor)
        and not exists (select 1 from public.staff s where s.biz_id = v_row.biz_id and s.user_id = p_actor and s.is_active) then
        raise exception using errcode = '42501', message = 'ADMINISTRATOR_LINK_DISMISSED';
    end if;
    if not exists (select 1 from private.administrator_branches(v_row.biz_id, v_row.all_branches, v_row.branch_ids)) then
        raise exception using errcode = 'PT409', message = 'ADMINISTRATOR_LINK_CANCELLED';
    end if;
    -- commit_user_lifecycle refuses to delete a person who holds a branch: they would wait for a deletion that does not come.
    if exists (select 1 from public.account_deletion_requests d where d.user_id = p_actor and d.status = 'pending') then
        raise exception using errcode = 'PT409', message = 'ADMINISTRATOR_ACCOUNT_CLOSING';
    end if;
    return jsonb_build_object('accepted', false, 'all_branches', v_row.all_branches,
        'business_name', (select z.name from public.businesses z where z.id = v_row.biz_id),
        'branches', (select jsonb_agg(b.name order by b.name, b.id) from public.branches b
            where b.id in (select x from private.administrator_branches(v_row.biz_id, v_row.all_branches, v_row.branch_ids) x)));
end;
$$;

-- Accepts. A second press answers {already: true} and writes nothing; after a removal the old link gives nothing back.
create function public.accept_administrator_invitation(p_token_hash text, p_actor uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_biz uuid;
    v_offer jsonb;
    v_row public.business_admin_invitations;
begin
    select i.biz_id into v_biz from public.business_admin_invitations i where i.token_hash = p_token_hash;
    if not found then raise exception using errcode = 'P0002', message = 'ADMINISTRATOR_LINK_INVALID'; end if;
    perform private.administrators_lock(v_biz);
    -- Under the lock: every refusal is checked again, against what is committed now.
    v_offer := public.administrator_invitation(p_token_hash, p_actor);
    if (v_offer ->> 'accepted')::boolean then return jsonb_build_object('already', true, 'business_name', v_offer -> 'business_name'); end if;
    update public.business_admin_invitations set status = 'accepted', accepted_by = p_actor, accepted_at = now()
        where token_hash = p_token_hash and status = 'pending' returning * into v_row;
    if not found then raise exception using errcode = 'PT409', message = 'ADMINISTRATOR_LINK_USED'; end if;
    insert into public.business_admins(biz_id, user_id, all_branches, granted_by) values (v_biz, p_actor, v_row.all_branches, v_row.created_by);
    insert into public.branch_admins(branch_id, user_id)
        select b, p_actor from private.administrator_branches(v_biz, v_row.all_branches, v_row.branch_ids) b on conflict do nothing;
    insert into public.business_admin_log(biz_id, action, actor_id, target_user_id) values (v_biz, 'accepted', p_actor, p_actor);
    return jsonb_build_object('already', false, 'business_name', v_offer -> 'business_name');
end;
$$;

-- ---------------------------------------------------------------- 5. one client's number at a time
-- Remembered (who, which booking, when; not the number), 50 different bookings in 24 hours. The limit refuses the whole command it is called from.
create function private.administrator_phone_opened(p_actor uuid, p_booking uuid, p_biz uuid)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
begin
    perform pg_advisory_xact_lock(hashtextextended('administrator_phone:' || p_actor::text, 0));
    if exists (select 1 from public.business_admin_log l where l.actor_id = p_actor and l.action = 'phone' and l.booking_id = p_booking
                and l.created_at > now() - interval '24 hours') then return; end if;
    if (select count(distinct l.booking_id) from public.business_admin_log l where l.actor_id = p_actor and l.action = 'phone'
            and l.created_at > now() - interval '24 hours') >= 50 then
        raise exception using errcode = 'PT429', message = 'ADMINISTRATOR_PHONE_LIMIT';
    end if;
    insert into public.business_admin_log(biz_id, action, actor_id, booking_id) values (p_biz, 'phone', p_actor, p_booking);
    delete from public.business_admin_log l where l.biz_id = p_biz and l.action = 'phone' and l.created_at < now() - interval '1 year';
end;
$$;
revoke all on function private.administrator_phone_opened(uuid, uuid, uuid) from public, anon, authenticated, service_role;

-- For an administrator of the booking's branch.
create function public.administrator_client_phone(p_booking uuid, p_actor uuid)
returns text
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_booking public.bookings;
begin
    select b.* into v_booking from public.bookings b
     where b.id = p_booking and private.branch_administrator(p_actor, b.branch_id)
       for key share of b; -- before the lock of the log, in the order of move_booking_by_business
    if not found then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
    perform private.administrator_phone_opened(p_actor, p_booking, v_booking.biz_id);
    return coalesce(nullif(btrim(v_booking.client_phone), ''), (select nullif(btrim(p.phone), '') from public.profiles p where p.id = v_booking.client_id));
end;
$$;

do $grants$
declare
    v_function regprocedure;
begin
    foreach v_function in array array['public.business_administrators(uuid,uuid)', 'public.create_administrator_invitation(uuid,uuid,text,boolean,uuid[],uuid)',
        'public.cancel_administrator_invitation(uuid,uuid,uuid)', 'public.set_business_administrator(uuid,uuid,uuid,boolean,uuid[])',
        'public.remove_business_administrator(uuid,uuid,uuid)', 'public.administrator_invitation(text,uuid)',
        'public.accept_administrator_invitation(text,uuid)', 'public.administrator_client_phone(uuid,uuid)']::regprocedure[] loop
        execute format('revoke all on function %s from public, anon, authenticated', v_function);
        execute format('grant execute on function %s to service_role', v_function);
        execute format('comment on function %s is %L', v_function, 'Administrators of a business (docs/ADMINISTRATOR.md). Service role only. 20261231300000.');
    end loop;
end;
$grants$;

-- ---------------------------------------------------------------- 6. triggers
create function private.business_admins_new_branch() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public
as $$
begin
    perform private.administrators_lock(new.biz_id);
    insert into public.branch_admins(branch_id, user_id)
        select new.id, a.user_id from public.business_admins a where a.biz_id = new.biz_id and a.all_branches
        on conflict do nothing;
    return null;
end;
$$;
revoke all on function private.business_admins_new_branch() from public, anon, authenticated, service_role;
create trigger business_admins_new_branch after insert on public.branches
    for each row execute function private.business_admins_new_branch();

create or replace function private.staff_rights_follow_card() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public
as $$
begin
    if old.user_id is null or not coalesce(old.is_active, false) then
        return null;
    end if;
    if tg_op = 'UPDATE' and new.user_id is not distinct from old.user_id
       and new.biz_id is not distinct from old.biz_id and coalesce(new.is_active, false) then
        return null;
    end if;
    -- 20261231300000: and the administrator, with the links that still wait for them. Only the second lock of
    -- private.administrators_lock: the deletion of an account holds the first one while it closes the cards.
    perform pg_advisory_xact_lock(hashtextextended('administrators:' || old.biz_id::text, 0));
    update public.business_admin_invitations set status = 'cancelled' where biz_id = old.biz_id and target_user_id = old.user_id and status = 'pending';
    delete from public.business_admins where biz_id = old.biz_id and user_id = old.user_id;
    delete from public.branch_admins ba using public.branches b
     where b.id = ba.branch_id and b.biz_id = old.biz_id and ba.user_id = old.user_id;
    delete from public.user_roles ur using public.roles r
     where r.id = ur.role_id and ur.user_id = old.user_id and ur.biz_id = old.biz_id
       and (r.key = 'staff' or r.key in ('admin', 'manager')
            and not exists (select 1 from public.businesses b where b.id = old.biz_id and b.owner_id = old.user_id)
            and not exists (select 1 from public.user_roles o join public.roles k on k.id = o.role_id
                             where o.user_id = old.user_id and o.biz_id = old.biz_id and k.key = 'owner'));
    return null;
end;
$$;
revoke all on function private.staff_rights_follow_card() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- 7. «Пришёл» and «Не пришёл»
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

-- ---------------------------------------------------------------- 8. a booking on the administrator's own card, and whose account it names
-- Body of 20261231220000 + one check before the change.
create or replace function public.move_booking_by_business(
    p_request_id uuid, p_booking_id uuid, p_biz_id uuid, p_actor_id uuid, p_new_staff uuid, p_new_start timestamptz,
    p_reason_code text, p_reason_text text default null, p_cancel_request_id uuid default null,
    p_client_told boolean default false, p_client_reachable boolean default true)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public set lock_timeout = '5s'
as $$
declare
    v_caller_hash text;
    v_payload_hash text;
    v_receipt public.booking_creation_requests;
    v_seen public.bookings;
    v_booking public.bookings;
    v_reason text;
    v_refusal text;
    v_end timestamptz;
    v_before numeric;
    v_response jsonb;
begin
    if coalesce(nullif(current_setting('role', true), 'none'), session_user) not in ('service_role', 'postgres', 'supabase_admin') then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    if p_request_id is null or p_new_staff is null or p_new_start is null or not isfinite(p_new_start) then
        raise exception using errcode = '22023', message = 'INVALID_RESCHEDULE_REQUEST';
    end if;
    select * into v_seen from public.bookings where id = p_booking_id and biz_id = p_biz_id;
    if not found then raise exception using errcode = 'P0002', message = 'BOOKING_NOT_FOUND'; end if;
    if not private.booking_team_access(p_actor_id, p_biz_id, v_seen.branch_id) then
        raise exception using errcode = '42501', message = 'BOOKING_FORBIDDEN';
    end if;
    if p_reason_code is null then raise exception using errcode = '22023', message = 'BOOKING_REASON_INVALID'; end if;
    v_reason := private.booking_reason_setting(p_booking_id, p_reason_code, p_reason_text);

    -- A repeat of the same request answers what the first one did. p_client_reachable is the server's, not the request's.
    v_caller_hash := encode(sha256(convert_to('move:' || p_actor_id::text, 'UTF8')), 'hex');
    v_payload_hash := encode(sha256(convert_to(jsonb_build_object('kind', 'move', 'booking_id', p_booking_id, 'staff_id', p_new_staff,
        'start_at', extract(epoch from p_new_start), 'reason', v_reason, 'cancel_request', p_cancel_request_id,
        'client_told', coalesce(p_client_told, false))::text, 'UTF8')), 'hex');
    insert into public.booking_creation_requests (request_id, caller_hash, payload_hash)
    values (p_request_id, v_caller_hash, v_payload_hash) on conflict (request_id) do nothing;
    select * into strict v_receipt from public.booking_creation_requests where request_id = p_request_id for update;
    if v_receipt.caller_hash <> v_caller_hash or v_receipt.payload_hash <> v_payload_hash then
        raise exception using errcode = 'P0001', message = 'BOOKING_REQUEST_CONFLICT';
    end if;
    if v_receipt.response is not null then return v_receipt.response; end if;

    -- Staff before the booking, as every booking command; both masters in one order, so two moves never wait in a circle.
    perform s.id from public.staff s where s.id in (v_seen.staff_id, p_new_staff) order by s.id for update;
    select * into v_booking from public.bookings where id = p_booking_id for update;
    if not found or row(v_booking.client_id, v_booking.biz_id, v_booking.branch_id, v_booking.staff_id, v_booking.start_at)
        is distinct from row(v_seen.client_id, v_seen.biz_id, v_seen.branch_id, v_seen.staff_id, v_seen.start_at) then
        raise exception using errcode = 'PT409', message = 'BOOKING_CHANGED';
    end if;
    v_refusal := private.booking_move_refusal(v_booking);
    if v_refusal is not null then raise exception using errcode = 'P0001', message = v_refusal; end if;
    if p_cancel_request_id is not null and not exists (select 1 from public.booking_cancel_requests r
        where r.id = p_cancel_request_id and r.booking_id = p_booking_id and r.status = 'open') then
        raise exception using errcode = 'PT409', message = 'CANCEL_REQUEST_CLOSED';
    end if;

    if p_new_start = v_booking.start_at and p_new_staff = v_booking.staff_id then
        raise exception using errcode = '22023', message = 'RESCHEDULE_SAME_TIME';
    end if;
    if p_new_start <= now() then raise exception using errcode = '22023', message = 'SLOT_IN_PAST'; end if;
    perform public.assert_booking_within_horizon(p_biz_id, p_new_start);
    if not exists (select 1 from public.branches where id = v_booking.branch_id and is_active) then
        raise exception using errcode = '22023', message = 'branch not found or inactive';
    end if;
    if not exists (select 1 from public.staff where id = p_new_staff and biz_id = p_biz_id and is_active) then
        raise exception using errcode = '22023', message = 'staff not found or inactive';
    end if;
    if p_new_staff is distinct from v_booking.staff_id and not private.booking_staff_fits(p_booking_id, p_new_staff) then
        raise exception using errcode = '22023', message = 'STAFF_DOES_NOT_PERFORM_SERVICE';
    end if;
    v_end := p_new_start + (v_booking.end_at - v_booking.start_at);
    if not public.schedule_contains_booking(p_new_staff, v_booking.branch_id, p_new_start, v_end) then
        raise exception using errcode = '22023', message = 'SCHEDULE_OUTSIDE_WORKING_HOURS';
    end if;
    if exists (select 1 from public.bookings b where b.staff_id = p_new_staff and b.id <> p_booking_id
        and (b.status in ('confirmed', 'paid') or (b.status = 'hold' and b.expires_at > now()))
        and tstzrange(b.start_at, b.end_at, '[)') && tstzrange(p_new_start, v_end, '[)')) then
        raise exception 'time slot is already booked';
    end if;

    -- Nobody comes at the wrong time without knowing: the salon tells the client itself when a message cannot, or may be too late.
    if not coalesce(p_client_told, false) then
        if not coalesce(p_client_reachable, false) then
            raise exception using errcode = 'PT409', message = 'BOOKING_MOVE_CLIENT_UNREACHABLE';
        end if;
        if p_new_start <> v_booking.start_at and least(p_new_start, v_booking.start_at) < now() + interval '2 hours' then
            raise exception using errcode = 'PT409', message = 'BOOKING_MOVE_CLIENT_SOON';
        end if;
    end if;

    -- 20261231300000: on their own card an administrator reads the client's number as its master, so the move counts as opening it.
    if not public.finance_can_manage_business(p_actor_id, p_biz_id) and private.booking_own_master(p_actor_id, p_biz_id, p_new_staff)
        and not private.booking_own_master(p_actor_id, p_biz_id, v_booking.staff_id) then
        perform private.administrator_phone_opened(p_actor_id, p_booking_id, p_biz_id);
    end if;

    v_before := private.booking_expected_amount(p_booking_id);
    perform set_config('kezek.booking_actor', p_actor_id::text, true);
    perform set_config('kezek.booking_reason', (v_reason::jsonb || jsonb_build_object('client_told', coalesce(p_client_told, false)))::text, true);
    update public.bookings set staff_id = p_new_staff, start_at = p_new_start, end_at = v_end where id = p_booking_id returning * into v_booking;
    perform set_config('kezek.booking_reason', '', true);
    perform set_config('kezek.booking_actor', '', true);
    if private.booking_expected_amount(p_booking_id) > v_before then
        raise exception using errcode = 'PT409', message = 'BOOKING_MOVE_PRICE_RISES';
    end if;
    -- Closed by booking_cancel_requests_follow in the update above; here is who settled it.
    update public.booking_cancel_requests set decided_by = p_actor_id
     where booking_id = p_booking_id and status = 'closed' and decided_by is null and decided_at = now();

    v_response := jsonb_build_object('booking_id', p_booking_id, 'moved', true, 'start_at', v_booking.start_at, 'end_at', v_booking.end_at,
        'staff_id', v_booking.staff_id, 'event_id', public.enqueue_booking_notification(p_booking_id, 'confirm'));
    update public.booking_creation_requests set booking_id = p_booking_id, response = v_response where request_id = p_request_id;
    return v_response;
end;
$$;

-- Body of 20261231290000 + the account and the own card.
create or replace function public.create_internal_booking_request(p_request_id uuid,p_payload jsonb,p_actor_id uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp set lock_timeout='5s' as $$
declare
  v_biz uuid; v_branch uuid; v_staff uuid; v_service uuid; v_client uuid; v_start timestamptz;
  v_mode text; v_minutes integer; v_services jsonb; v_payload jsonb;
  v_caller_hash text; v_payload_hash text; v_receipt public.booking_creation_requests;
  v_booking uuid; v_response jsonb; v_manager boolean; v_desk boolean;
begin
  if p_actor_id is null then raise exception using errcode='42501',message='BOOKING_AUTH_REQUIRED'; end if;
  if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>32768 then
    raise exception using errcode='22023',message='INVALID_BOOKING_REQUEST';
  end if;
  v_biz:=(p_payload->>'biz_id')::uuid;v_branch:=(p_payload->>'branch_id')::uuid;v_staff:=(p_payload->>'staff_id')::uuid;
  v_client:=(p_payload->>'client_id')::uuid;v_start:=(p_payload->>'start_at')::timestamptz;v_mode:=p_payload->>'mode';
  if v_biz is null or v_branch is null or v_staff is null or v_start is null or not isfinite(v_start)
    or v_mode is null or v_mode not in ('simple','complex') then
    raise exception using errcode='22023',message='INVALID_BOOKING_REQUEST';
  end if;
  if not public._internal_booking_actor_allowed(p_actor_id,v_biz,v_branch,v_staff) then
    raise exception using errcode='42501',message='BOOKING_FORBIDDEN';
  end if;
  -- 20261231300000: an account is not attached by its id. An administrator writes the client down; a master may name only who was booked here.
  v_manager:=public.finance_can_manage_business(p_actor_id,v_biz);
  v_desk:=not v_manager and private.branch_administrator(p_actor_id,v_branch);
  if v_client is not null and not v_manager and (v_desk or private.booking_own_master(p_actor_id,v_biz,v_staff)
      and not exists(select 1 from public.bookings b where b.biz_id=v_biz and b.client_id=v_client)) then
    raise exception using errcode='22023',message='BOOKING_CLIENT_NOT_ALLOWED';
  end if;
  if length(coalesce(p_payload->>'client_name',''))>100 or length(coalesce(p_payload->>'client_phone',''))>32
    or length(coalesce(p_payload->>'client_email',''))>254 then raise exception 'INVALID_BOOKING_REQUEST'; end if;
  if v_mode='simple' then
    v_service:=(p_payload->>'service_id')::uuid;v_minutes:=(p_payload->>'duration_min')::integer;
    if v_service is null or v_minutes is null or v_minutes not between 1 and 1440 then raise exception 'INVALID_BOOKING_REQUEST'; end if;
  else
    v_services:=p_payload->'services';
    if v_services is null or jsonb_typeof(v_services)<>'array' or jsonb_array_length(v_services) not between 1 and 20 then raise exception 'INVALID_BOOKING_REQUEST'; end if;
    select jsonb_agg(jsonb_build_object('service_id',(s.value->>'service_id')::uuid,'duration_min',(s.value->>'duration_min')::integer,
      'order_index',coalesce((s.value->>'order_index')::integer,s.ordinality::integer-1)) order by s.ordinality)
      into v_services from jsonb_array_elements(v_services) with ordinality s;
  end if;
  v_payload:=jsonb_build_object('kind','internal','mode',v_mode,'biz_id',v_biz,'branch_id',v_branch,'staff_id',v_staff,
    'start_at',extract(epoch from v_start),'service_id',v_service,'duration_min',v_minutes,'services',v_services,'client_id',v_client,
    'client_name',nullif(trim(p_payload->>'client_name'),''),'client_phone',nullif(trim(p_payload->>'client_phone'),''),'client_email',nullif(trim(p_payload->>'client_email'),''));
  v_caller_hash:=encode(sha256(convert_to('internal:'||p_actor_id::text,'UTF8')),'hex');
  v_payload_hash:=encode(sha256(convert_to(v_payload::text,'UTF8')),'hex');
  insert into public.booking_creation_requests(request_id,caller_hash,payload_hash) values(p_request_id,v_caller_hash,v_payload_hash)
    on conflict(request_id) do nothing;
  select * into strict v_receipt from public.booking_creation_requests where request_id=p_request_id for update;
  if v_receipt.caller_hash<>v_caller_hash or v_receipt.payload_hash<>v_payload_hash then raise exception 'BOOKING_REQUEST_CONFLICT'; end if;
  if v_receipt.response is not null then return v_receipt.response; end if;
  -- The checked legacy implementation owns entity/schedule/overlap validation
  -- and staff locking. Only its owner may call it after this migration.
  if v_mode='simple' then
    v_booking:=public.create_internal_booking(v_biz,v_branch,v_service,v_staff,v_start,v_minutes,v_client,
      v_payload->>'client_name',v_payload->>'client_phone');
  else
    v_booking:=public.create_internal_complex_booking(v_biz,v_branch,v_staff,v_start,v_services,v_client,
      v_payload->>'client_name',v_payload->>'client_phone',v_payload->>'client_email');
  end if;
  -- 20261231290000: who of the team booked.
  perform private.booking_created_event(v_booking,p_actor_id,'cabinet',false);
  -- 20261231300000: on their own card an administrator reads the number as its master: it is counted like an opened one.
  if v_desk and private.booking_own_master(p_actor_id,v_biz,v_staff) then
    perform private.administrator_phone_opened(p_actor_id,v_booking,v_biz);
  end if;
  v_response:=jsonb_build_object('booking_id',v_booking,'confirmed',true);
  update public.booking_creation_requests set booking_id=v_booking,response=v_response where request_id=p_request_id;
  return v_response;
end;
$$;

-- ---------------------------------------------------------------- 9. rights without consent
drop function public.grant_branch_admin(uuid, uuid);
drop function public.revoke_branch_admin(uuid, uuid);

commit;
