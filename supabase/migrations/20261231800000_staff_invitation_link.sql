-- The link a business sends to its master (path of a new salon, finding 30; docs/api/STAFF_AND_FINANCE.md).
--
-- A card added by name belongs to nobody until its master signs in. Until now the owner had to find the master's account first (staff_invitations): a
-- master who has never been in Kezek could not be invited at all. Now the owner makes a one-time link on the card and sends it themselves. Whoever opens
-- it signs in, sees which business and which card it is about, and accepts: the card is linked to their account. API-06 stays: nobody is linked without
-- their own consent.
--
-- 1. public.staff_invitation_links: 7 days, one use, one live link per card. Only the sha256 of the token is stored. The site reads when a link was made
--    and until when it works; the hash is readable for nobody.
-- 2. Commands, service role only, the actor comes from the verified session of the site:
--      create_staff_invitation_link   whoever manages the business; the previous link of the card stops working;
--      cancel_staff_invitation_link   the same people;
--      staff_invitation_link          what the link offers to this person, or why not; changes nothing;
--      accept_staff_invitation_link   links the card; a second press of the same person answers the same.
--    The owner is refused as a guest of their own link: a press «to look what is there» would give them the card of their master. For themselves they
--    have «Я сам работаю мастером». A person with a card here, a closed one too, is refused as in accept_staff_invitation.
-- 3. Trigger staff_links_follow_card: a card that got an account, was closed or moved to another business has no live link.
--
-- No data and no function in use changes.
--
-- ORDER: after 20261231790000; this file first, then the site. The old site on this database works and knows nothing of links. The new site on the old
-- database: a card says that the link could not be made, the rest works.
-- Locks, until commit: SHARE ROW EXCLUSIVE on staff (trigger), businesses and auth.users (foreign keys of an empty table). lock_timeout 800 ms
-- (supabase/APPLY_MIGRATIONS.md): if busy, the file rolls back whole, run it again.
--
-- Rollback: the site first, then in one transaction
--   drop trigger staff_links_follow_card on public.staff; drop function private.staff_links_follow_card();
--   drop function public.create_staff_invitation_link(uuid, uuid, uuid, text), public.cancel_staff_invitation_link(uuid, uuid, uuid),
--     public.accept_staff_invitation_link(text, uuid), public.staff_invitation_link(text, uuid);
--   drop table public.staff_invitation_links;
--   then supabase migration repair --status reverted 20261231800000. Cards linked by a link stay linked.
--
-- Probe after applying: scripts/sql/probe-staff-invitation-link.sql (synthetic rows only, always rolled back).
begin;
set local lock_timeout = '800ms'; -- below deadlock_timeout: the migration gives way first, not a user's command
set local statement_timeout = '30s';

-- ---------------------------------------------------------------- 1. table
create table public.staff_invitation_links (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null references public.businesses(id) on delete cascade,
    staff_id uuid not null references public.staff(id) on delete cascade,
    token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
    status text not null default 'pending' check (status in ('pending', 'accepted', 'cancelled')),
    expires_at timestamptz not null default now() + interval '7 days',
    created_by uuid references auth.users(id) on delete set null,
    created_at timestamptz not null default now(),
    accepted_by uuid references auth.users(id) on delete set null,
    accepted_at timestamptz
);
comment on table public.staff_invitation_links is
    'One-time links by which a master takes their card. token_hash is the sha256 of the token; the token itself is stored nowhere. Written by service functions only. 20261231800000.';
create unique index staff_invitation_links_one_live on public.staff_invitation_links(staff_id) where status = 'pending';
create index staff_invitation_links_staff on public.staff_invitation_links(staff_id);
create index staff_invitation_links_biz on public.staff_invitation_links(biz_id, status);
create index staff_invitation_links_created_by on public.staff_invitation_links(created_by) where created_by is not null;
create index staff_invitation_links_accepted_by on public.staff_invitation_links(accepted_by) where accepted_by is not null;

alter table public.staff_invitation_links enable row level security;
revoke all on public.staff_invitation_links from public, anon, authenticated, service_role;
-- The list and the card show that a link waits and until when. Without token_hash.
grant select (id, biz_id, staff_id, status, expires_at, created_at) on public.staff_invitation_links to service_role;

-- ---------------------------------------------------------------- 2. the business
create function public.create_staff_invitation_link(p_biz uuid, p_actor uuid, p_staff uuid, p_token_hash text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_card public.staff;
    v_expires timestamptz;
begin
    if not coalesce(public.finance_can_manage_business(p_actor, p_biz), false) then
        raise exception using errcode = '42501', message = 'STAFF_LINK_FORBIDDEN';
    end if;
    -- The card first, then its links: the order of every command here and of the trigger.
    select * into v_card from public.staff s where s.id = p_staff and s.biz_id = p_biz for no key update;
    if not found then raise exception using errcode = 'P0002', message = 'STAFF_LINK_CARD_NOT_FOUND'; end if;
    if v_card.user_id is not null then raise exception using errcode = 'PT409', message = 'STAFF_LINK_CARD_LINKED'; end if;
    if not coalesce(v_card.is_active, false) then raise exception using errcode = 'PT409', message = 'STAFF_LINK_CARD_CLOSED'; end if;
    update public.staff_invitation_links set status = 'cancelled' where staff_id = p_staff and status = 'pending';
    insert into public.staff_invitation_links(biz_id, staff_id, token_hash, created_by) values (p_biz, p_staff, p_token_hash, p_actor)
        returning expires_at into v_expires;
    return jsonb_build_object('expires_at', v_expires);
end;
$$;

create function public.cancel_staff_invitation_link(p_biz uuid, p_actor uuid, p_staff uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
begin
    if not coalesce(public.finance_can_manage_business(p_actor, p_biz), false) then
        raise exception using errcode = '42501', message = 'STAFF_LINK_FORBIDDEN';
    end if;
    update public.staff_invitation_links set status = 'cancelled' where biz_id = p_biz and staff_id = p_staff and status = 'pending';
    return found;
end;
$$;

-- ---------------------------------------------------------------- 3. the invited person
create function public.staff_invitation_link(p_token_hash text, p_actor uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_link public.staff_invitation_links;
    v_card public.staff;
    v_names jsonb;
begin
    if p_actor is null then raise exception using errcode = '42501', message = 'STAFF_LINK_FORBIDDEN'; end if;
    select * into v_link from public.staff_invitation_links l where l.token_hash = p_token_hash;
    if not found then raise exception using errcode = 'P0002', message = 'STAFF_LINK_INVALID'; end if;
    select * into v_card from public.staff s where s.id = v_link.staff_id and s.biz_id = v_link.biz_id;
    v_names := jsonb_build_object(
        'business_name', (select z.name from public.businesses z where z.id = v_link.biz_id),
        'branch_name', (select b.name from public.branches b where b.id = v_card.branch_id),
        'staff_name', v_card.full_name);
    if v_link.status = 'accepted' then
        -- The person who used the link may open it again while the card is theirs and open; nobody else.
        if v_link.accepted_by = p_actor and v_card.user_id = p_actor and v_card.is_active then
            return v_names || jsonb_build_object('accepted', true);
        end if;
        raise exception using errcode = 'PT409', message = 'STAFF_LINK_USED';
    end if;
    -- The right of whoever made the link is read now, not on the day they made it.
    if v_link.status <> 'pending' or v_card.id is null or v_card.user_id is not null or not coalesce(v_card.is_active, false)
       or not coalesce(public.finance_can_manage_business(v_link.created_by, v_link.biz_id), false) then
        raise exception using errcode = 'PT409', message = 'STAFF_LINK_CANCELLED';
    end if;
    if v_link.expires_at <= now() then raise exception using errcode = 'PT409', message = 'STAFF_LINK_EXPIRED'; end if;
    if private.business_owner(p_actor, v_link.biz_id) then raise exception using errcode = 'PT409', message = 'STAFF_LINK_OWN_BUSINESS'; end if;
    if exists (select 1 from public.staff s where s.biz_id = v_link.biz_id and s.user_id = p_actor) then
        raise exception using errcode = 'PT409', message = 'STAFF_LINK_ALREADY_STAFF';
    end if;
    -- An account with a card is not deleted: the person would wait for a deletion that does not come.
    if exists (select 1 from public.account_deletion_requests d where d.user_id = p_actor and d.status = 'pending') then
        raise exception using errcode = 'PT409', message = 'STAFF_LINK_ACCOUNT_CLOSING';
    end if;
    return v_names || jsonb_build_object('accepted', false);
end;
$$;

create function public.accept_staff_invitation_link(p_token_hash text, p_actor uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
    v_staff uuid;
    v_offer jsonb;
begin
    select l.staff_id into v_staff from public.staff_invitation_links l where l.token_hash = p_token_hash;
    if not found then raise exception using errcode = 'P0002', message = 'STAFF_LINK_INVALID'; end if;
    -- The order of accept_staff_invitation: the invitation of the card, then the card.
    perform 1 from public.staff_invitations i where i.staff_id = v_staff and i.status = 'pending' for update;
    perform 1 from public.staff s where s.id = v_staff for no key update;
    -- Under the locks: every refusal is checked again, against what is committed now.
    v_offer := public.staff_invitation_link(p_token_hash, p_actor);
    if (v_offer ->> 'accepted')::boolean then return v_offer; end if;
    -- Before the card: the trigger takes back only the links that still wait.
    update public.staff_invitation_links set status = 'accepted', accepted_by = p_actor, accepted_at = now()
        where token_hash = p_token_hash and status = 'pending';
    if not found then raise exception using errcode = 'PT409', message = 'STAFF_LINK_USED'; end if;
    begin
        update public.staff set user_id = p_actor where id = v_staff;
    exception when unique_violation then
        -- Another card of this business became theirs at the same moment.
        raise exception using errcode = 'PT409', message = 'STAFF_LINK_ALREADY_STAFF';
    end;
    -- An account found by the owner was invited to the same card: the card is taken.
    update public.staff_invitations set status = 'cancelled', decided_at = now() where staff_id = v_staff and status = 'pending';
    return v_offer || jsonb_build_object('accepted', true);
end;
$$;

do $grants$
declare
    v_function regprocedure;
begin
    foreach v_function in array array['public.create_staff_invitation_link(uuid,uuid,uuid,text)', 'public.cancel_staff_invitation_link(uuid,uuid,uuid)',
        'public.staff_invitation_link(text,uuid)', 'public.accept_staff_invitation_link(text,uuid)']::regprocedure[] loop
        execute format('revoke all on function %s from public, anon, authenticated', v_function);
        execute format('grant execute on function %s to service_role', v_function);
        execute format('comment on function %s is %L', v_function, 'The link by which a master takes their card (docs/api/STAFF_AND_FINANCE.md). Service role only. 20261231800000.');
    end loop;
end;
$grants$;

-- ---------------------------------------------------------------- 4. the card decides
create function private.staff_links_follow_card() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public
as $$
begin
    if new.user_id is not null or not coalesce(new.is_active, false) or new.biz_id is distinct from old.biz_id then
        update public.staff_invitation_links set status = 'cancelled' where staff_id = new.id and status = 'pending';
    end if;
    return null;
end;
$$;
revoke all on function private.staff_links_follow_card() from public, anon, authenticated, service_role;
create trigger staff_links_follow_card after update of user_id, is_active, biz_id on public.staff
    for each row execute function private.staff_links_follow_card();

commit;
