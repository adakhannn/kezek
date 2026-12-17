-- Who may hold and take the rights of an administrator (step 0 of docs/design/ADMIN_AND_RECEPTION.md). Nobody gets a new right.
--
-- 1. staff_rights_follow_card (trigger of staff): when a card stops tying an account to the business (switched off, unlinked,
--    moved, deleted), the rows of branch_admins of that account in that business go, and so do its roles 'staff', 'admin' and 'manager'. Before, a
--    dismissed branch admin kept creating, cancelling and moving bookings. A trigger, not the dismissal command: cards are also
--    switched off by the card form, by a manager's own session (PostgREST), by delete_staff_without_history and by the account
--    deletion, and each of them would have to remember: the card form and the deletion of a card left a person with the cabinet.
--    An owner (businesses.owner_id or the role owner) loses only 'staff'; the role owner and owner_id are never touched. Blocking
--    an account does not close the card, so it takes nothing here.
--    A card that was already off takes nothing: a right given after the dismissal is the owner's separate decision.
-- 2. staff_removal_guard (trigger of staff): a client session (anon, authenticated) may not switch off, unlink or move the card of a
--    person who holds owner, admin, manager or a branch, unless it is the owner of the business or the platform admin. Without it
--    1 would let a manager take a branch from an administrator. (staff_guard_client_write already refuses a new biz_id; no page or
--    app screen writes it. The guard names it too, so that 1 and 2 cover the same columns.) Service role commands check the same rule in
--    apps/web/src/lib/staffRemovalPolicy.ts: the database does not know who is behind the service role.
-- 3. grant_branch_admin, revoke_branch_admin: the owner (businesses.owner_id or role owner) and the platform admin. Before, also
--    every admin and manager. Bodies of 20261110132000, nothing else in them changes.
-- 4. Policies and grants of client sessions:
--    - staff: manage_staff_by_branch goes. A branch admin could rename and re-skill the masters of the branch by a direct request.
--      No page or app screen relies on it: owner, admin and manager have "manage staff by role" and "Business owners can manage own
--      staff"; reads have "Members can view staff of own business" (owner_id included) and "Public can view active staff".
--    - whatsapp_messages: a branch admin no longer reads the messages of the whole business. The client and the owner still do.
--    - branches: no INSERT. The site creates branches with the service role after checking for the owner
--      (branchCreateHttpService.ts); the app has no such screen.
--
-- No data changes. On production (17 December 2026) there were no rows in branch_admins and no owner_id without the role owner, so
-- there is nothing to repair; an owner who dismisses their own card before the new site is live would be one. Read-only check, after
-- the new site is live (the probe prints the same number):
--   select count(*) from businesses b where b.owner_id is not null and not exists (select 1 from user_roles u join roles r
--     on r.id = u.role_id where u.biz_id = b.id and u.user_id = b.owner_id and r.key = 'owner');
--
-- Locks: ACCESS EXCLUSIVE on staff (drop policy) and whatsapp_messages (alter policy), for the length of this short transaction; no
-- table is scanned or rewritten. lock_timeout 800 ms (supabase/APPLY_MIGRATIONS.md): if busy, the file rolls back whole, run it again.
-- Order: any; this file first, then the site, soon after. The old site on this database: a dismissal works, 1 is already done, but it
-- still takes the role owner from an owner who dismisses their own card, and still lets a manager close the card of an
-- administrator, who now loses the role in the form too. The new site on the old database: branch_admins of a
-- dismissed person stay, the form and the deletion leave admin and manager, the rest works.
--
-- Rollback (the site may stay):
--   drop trigger staff_rights_follow_card on public.staff; drop function private.staff_rights_follow_card();
--   drop trigger staff_removal_guard on public.staff; drop function private.staff_removal_guard();
--   re-run grant_branch_admin and revoke_branch_admin of 20261110132000_privileged_maintenance_acl.sql (create or replace);
--   create policy manage_staff_by_branch on public.staff to authenticated
--     using (public.has_branch_admin(branch_id)) with check (public.has_branch_admin(branch_id));
--   alter policy "Users can view their own messages" on public.whatsapp_messages with the condition of 20261009110000;
--   grant insert on public.branches to anon, authenticated;
--   then supabase migration repair --status reverted 20261231270000. Rights taken by 1 do not come back: the owner gives them again.
--
-- Probe after applying: scripts/sql/probe-management-rights.sql (synthetic rows only, always rolled back).
begin;
set local lock_timeout = '800ms'; -- below deadlock_timeout: the migration gives way first, not a user's command
set local statement_timeout = '30s';

-- ---------------------------------------------------------------- 1. the rights of a card go with the card
create function private.staff_rights_follow_card() returns trigger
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

create trigger staff_rights_follow_card
    after delete or update of user_id, biz_id, is_active on public.staff
    for each row execute function private.staff_rights_follow_card();

-- ---------------------------------------------------------------- 2. a client session does not remove a person who holds rights
create function private.staff_removal_guard() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public
as $$
begin
    if (exists (select 1 from public.businesses b where b.id = old.biz_id and b.owner_id = old.user_id)
        or exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                    where ur.user_id = old.user_id and ur.biz_id = old.biz_id and r.key in ('owner', 'admin', 'manager'))
        or exists (select 1 from public.branch_admins ba join public.branches b on b.id = ba.branch_id
                    where ba.user_id = old.user_id and b.biz_id = old.biz_id))
       and not (public.is_super_admin()
        or exists (select 1 from public.businesses b where b.id = old.biz_id and b.owner_id = auth.uid())
        or public.has_role('owner', old.biz_id)) then
        raise exception using errcode = '42501', message = 'STAFF_REMOVAL_OWNER_ONLY';
    end if;
    return new;
end;
$$;
revoke all on function private.staff_removal_guard() from public, anon, authenticated, service_role;

-- current_user is the client role only for a direct request; inside a SECURITY DEFINER command it is the owner of the function.
create trigger staff_removal_guard
    before update of user_id, biz_id, is_active on public.staff
    for each row
    when (current_user in ('anon', 'authenticated') and old.user_id is not null and coalesce(old.is_active, false)
          and (new.user_id is distinct from old.user_id or new.biz_id is distinct from old.biz_id or not coalesce(new.is_active, false)))
    execute function private.staff_removal_guard();

-- ---------------------------------------------------------------- 3. only the owner gives and takes a branch
create or replace function public.grant_branch_admin(p_branch_id uuid,p_user_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_biz uuid; v_actor uuid:=auth.uid();
begin
 select biz_id into v_biz from public.branches where id=p_branch_id for update;
 if v_biz is null or p_user_id is null or v_actor is null or not (
  public.is_super_admin() or public.has_role('owner',v_biz)
  or exists(select 1 from public.businesses where id=v_biz and owner_id=v_actor)
 ) then raise exception using errcode='42501',message='BRANCH_ADMIN_FORBIDDEN'; end if;
 insert into public.branch_admins(branch_id,user_id) values(p_branch_id,p_user_id)
 on conflict(branch_id,user_id) do nothing;
end $$;
create or replace function public.revoke_branch_admin(p_branch_id uuid,p_user_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_biz uuid; v_actor uuid:=auth.uid();
begin
 select biz_id into v_biz from public.branches where id=p_branch_id for update;
 if v_biz is null or p_user_id is null or v_actor is null or not (
  public.is_super_admin() or public.has_role('owner',v_biz)
  or exists(select 1 from public.businesses where id=v_biz and owner_id=v_actor)
 ) then raise exception using errcode='42501',message='BRANCH_ADMIN_FORBIDDEN'; end if;
 delete from public.branch_admins where branch_id=p_branch_id and user_id=p_user_id;
end $$;
revoke all on function public.grant_branch_admin(uuid,uuid),public.revoke_branch_admin(uuid,uuid) from public,anon;
grant execute on function public.grant_branch_admin(uuid,uuid),public.revoke_branch_admin(uuid,uuid) to authenticated;

-- ---------------------------------------------------------------- 4. policies and grants of client sessions
drop policy if exists manage_staff_by_branch on public.staff;

alter policy "Users can view their own messages" on public.whatsapp_messages
    using (client_id = (select auth.uid())
        or exists (select 1 from public.businesses b where b.id = whatsapp_messages.biz_id and b.owner_id = (select auth.uid())));

revoke insert on table public.branches from public, anon, authenticated;

commit;
