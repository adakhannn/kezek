-- Client card, step 2: notes about a client of a business («Заметки», the «Важно» pin), the master's access to the
-- card of their own clients and the audit journal of every note change. Owner decisions 12.12.2026, lead 13.12:
--   * health data is never stored (the form warns; the database only limits the length);
--   * a master opens the card only of a client with a booking to this master in this business (any status except
--     hold, past or future): the whole history of the business, notes, packages; money only of the master's own
--     visits (amount null on others', summary.spent null); no list, no search;
--   * a master writes notes, edits and deletes only their own; owner/admin/manager (finance_can_manage_business,
--     branch admins as for bookings) edit and delete any;
--   * an account deleting itself loses every note about it (the account's cards and the guest cards of its confirmed
--     phone): notes are deleted, the cards anonymised, the journal keeps only the fact (card_anonymized, no texts);
--   * guest cards whose phone is on no guest booking of the business any more (after the 7-year PII job) go the
--     same way, and so do the cards of an account removed by the platform admin (no account and no phone left).
--
-- Data (closed: RLS on without policies, no grants to anon/authenticated; only the definer functions below):
--   public.business_clients       the carrier of notes: one row per (business, account) or (business, guest phone),
--                                 created lazily by the first note. The client key rules are step 1's
--                                 (20261228090000): a guest key whose phone is the confirmed phone of an account that
--                                 is a client here belongs to the account, so its new notes go to the account row and
--                                 the account card also shows the notes of the guest row of its confirmed phone.
--   public.business_client_notes  body 1..1000 characters after trim, pinned, optional booking of this client, author,
--                                 soft delete (the body stays for the journal until the card is anonymised).
--   public.business_client_audit  append-only: note_created / note_edited / note_deleted (texts before and after) and
--                                 card_anonymized (no texts). Rows change only to erase their texts at anonymisation
--                                 and go only with their business.
--
-- Functions (SECURITY DEFINER, search_path pg_catalog, public; execute: authenticated and service_role):
--   business_client_card(biz, key, history_limit, history_offset, locale)   step 1's card + viewer, notes, money mask
--   business_client_note_create(biz, key, body, pinned, booking_id)          -> { note }
--   business_client_note_update(biz, note_id, body, pinned, expected_updated_at) -> { note }  (optimistic concurrency)
--   business_client_note_delete(biz, note_id)                                 -> { ok }
--   business_client_pinned(biz, booking_ids[])                               -> { items: [{ bookingId, notes[] }] }
--   business_client_audit_page(biz, key, limit, offset)                      -> { total, items } (managers only)
-- Errors: 42501 CLIENT_CARD_FORBIDDEN / CLIENT_NOTE_FORBIDDEN, P0002 CLIENT_CARD_NOT_FOUND / CLIENT_NOTE_NOT_FOUND,
-- 22023 CLIENT_CARD_BAD_KEY / CLIENT_CARD_BAD_BOOKINGS / CLIENT_NOTE_BAD_BODY / CLIENT_NOTE_BAD_BOOKING,
-- P0001 CLIENT_NOTE_CONFLICT. A master gets CLIENT_CARD_FORBIDDEN (never NOT_FOUND) for a key that is not theirs.
-- finalize_due_account_deletions and anonymize_old_bookings_pii are redefined from their current bodies
-- (20261009110000_prod_baseline.sql; ACLs from 20261110132000 are kept by create or replace) with one added call each.
--
-- Rollback (no data outside the three new tables is changed by this migration):
--   1. restore finalize_due_account_deletions(integer) and anonymize_old_bookings_pii(integer) from
--      20261009110000_prod_baseline.sql (create or replace with those bodies; the ACLs stay);
--   2. restore business_client_card(uuid, text, integer, integer, text) from 20261228090000_business_client_card.sql;
--   3. drop function public.business_client_note_create(uuid, text, text, boolean, uuid),
--      public.business_client_note_update(uuid, uuid, text, boolean, timestamptz),
--      public.business_client_note_delete(uuid, uuid), public.business_client_pinned(uuid, uuid[]),
--      public.business_client_audit_page(uuid, text, integer, integer),
--      private.client_card_note_json(public.business_client_notes, uuid, boolean),
--      private.client_card_access(uuid, text, boolean), private.client_card_resolve(uuid, text),
--      private.client_card_rows(uuid, uuid, text), private.client_card_staff_ids(uuid, uuid),
--      private.client_card_forget_account(uuid), private.client_card_forget_lapsed_guests(),
--      private.client_card_anonymize(uuid[]);
--   4. drop table public.business_client_audit, public.business_client_notes, public.business_clients
--      (this deletes every note: export them first if the rollback is not immediate), then
--      drop function private.client_card_audit_guard().
begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------------------------

create table public.business_clients (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null references public.businesses(id) on delete cascade,
    client_id uuid references auth.users(id) on delete set null,
    phone_e164 text check (phone_e164 is null or phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
    created_at timestamptz not null default now(),
    created_by uuid,
    anonymized_at timestamptz
);

create unique index business_clients_biz_account_key on public.business_clients (biz_id, client_id)
    where client_id is not null;
create unique index business_clients_biz_guest_phone_key on public.business_clients (biz_id, phone_e164)
    where client_id is null and phone_e164 is not null;
-- account deletion finds the cards of an account and of its confirmed phone in every business
create index business_clients_client_idx on public.business_clients (client_id) where client_id is not null;
create index business_clients_guest_phone_idx on public.business_clients (phone_e164)
    where client_id is null and phone_e164 is not null;

create table public.business_client_notes (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null references public.businesses(id) on delete cascade,
    business_client_id uuid not null references public.business_clients(id) on delete cascade,
    booking_id uuid references public.bookings(id) on delete set null,
    body text not null check (body = btrim(body) and char_length(body) between 1 and 1000),
    pinned boolean not null default false,
    author_user_id uuid not null,
    author_staff_id uuid references public.staff(id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    deleted_at timestamptz,
    deleted_by uuid
);

create index business_client_notes_card_idx on public.business_client_notes (business_client_id, created_at desc)
    where deleted_at is null;
-- the «Важно» badge of booking lists: pinned notes of the cards of a page of bookings
create index business_client_notes_pinned_idx on public.business_client_notes (biz_id, business_client_id)
    where deleted_at is null and pinned;
create index business_client_notes_booking_idx on public.business_client_notes (booking_id) where booking_id is not null;

create table public.business_client_audit (
    id uuid primary key default gen_random_uuid(),
    biz_id uuid not null references public.businesses(id) on delete cascade,
    business_client_id uuid not null references public.business_clients(id) on delete cascade,
    note_id uuid,
    actor_user_id uuid,
    action text not null check (action in ('note_created', 'note_edited', 'note_deleted', 'card_anonymized')),
    before_body text,
    after_body text,
    before_pinned boolean,
    after_pinned boolean,
    at timestamptz not null default now(),
    check (action <> 'card_anonymized' or (before_body is null and after_body is null))
);

create index business_client_audit_card_idx on public.business_client_audit (business_client_id, at desc);

-- Closed to clients: RLS without policies and no grants; the definer functions below are the only way in.
do $grants$
declare
    t text;
begin
    foreach t in array array['business_clients', 'business_client_notes', 'business_client_audit'] loop
        execute format('alter table public.%I enable row level security', t);
        execute format('revoke all on table public.%I from public, anon, authenticated', t);
    end loop;
end;
$grants$;

-- The journal is append-only. Two exceptions: anonymisation erases the texts of a card's rows (nothing else
-- changes), and the business's deletion removes its rows through the cascades.
create function private.client_card_audit_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
    if tg_op = 'UPDATE'
       and new.before_body is null and new.after_body is null
       and new.id = old.id and new.biz_id = old.biz_id and new.business_client_id = old.business_client_id
       and new.note_id is not distinct from old.note_id
       and new.actor_user_id is not distinct from old.actor_user_id
       and new.action = old.action
       and new.before_pinned is not distinct from old.before_pinned
       and new.after_pinned is not distinct from old.after_pinned
       and new.at = old.at then
        return new;
    end if;
    if tg_op = 'DELETE' and not exists (select 1 from public.businesses z where z.id = old.biz_id) then
        return old;
    end if;
    raise exception using errcode = 'P0001', message = 'CLIENT_CARD_AUDIT_IMMUTABLE';
end;
$$;

revoke all on function private.client_card_audit_guard() from public;

create trigger business_client_audit_append_only before update or delete on public.business_client_audit
    for each row execute function private.client_card_audit_guard();
create trigger business_client_audit_no_truncate before truncate on public.business_client_audit
    for each statement execute function private.client_card_audit_guard();

-- ---------------------------------------------------------------------------------------------------------------
-- Helpers (private: no client can call them; the public definer functions do)
-- ---------------------------------------------------------------------------------------------------------------

-- The actor's active staff cards in the business.
create function private.client_card_staff_ids(p_biz_id uuid, p_actor uuid)
returns uuid[]
language sql
stable
set search_path = pg_catalog, public
as $$
    select coalesce(array_agg(s.id order by s.id), '{}'::uuid[])
      from public.staff s
     where p_actor is not null and s.biz_id = p_biz_id and s.user_id = p_actor and coalesce(s.is_active, false);
$$;

-- Step 1's key rules (20261228090000 business_client_card): the account, the phone whose guest bookings belong to the
-- card (the confirmed phone of an account), the canonical key and the client's bookings in the business.
-- 22023 CLIENT_CARD_BAD_KEY for a malformed key; P0002 CLIENT_CARD_NOT_FOUND for a key that is not a client here or
-- belongs to the business's own team.
create function private.client_card_resolve(
    p_biz_id uuid,
    p_key text,
    out o_account uuid,
    out o_phone text,
    out o_canonical text,
    out o_ids uuid[]
)
language plpgsql
stable
set search_path = pg_catalog, public
as $$
declare
    v_key text := btrim(coalesce(p_key, ''));
begin
    if v_key ~* '^a:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        o_account := substr(v_key, 3)::uuid;
        if not exists (select 1 from public.bookings b where b.biz_id = p_biz_id and b.client_id = o_account)
           and not exists (select 1 from public.client_visit_packages cvp
                             join public.visit_package_plans pl on pl.id = cvp.plan_id
                            where cvp.client_id = o_account and pl.biz_id = p_biz_id) then
            raise exception 'CLIENT_CARD_NOT_FOUND' using errcode = 'P0002';
        end if;
    elsif v_key ~ '^p:\+[1-9][0-9]{7,14}$' and public.normalize_booking_phone(substr(v_key, 3)) = substr(v_key, 3) then
        o_phone := substr(v_key, 3);
        select u.id into o_account
          from auth.users u
         where u.phone in (substr(o_phone, 2), o_phone)
           and u.phone_confirmed_at is not null
           and u.deleted_at is null
           and (exists (select 1 from public.bookings b where b.biz_id = p_biz_id and b.client_id = u.id)
                or exists (select 1 from public.client_visit_packages cvp
                             join public.visit_package_plans pl on pl.id = cvp.plan_id
                            where cvp.client_id = u.id and pl.biz_id = p_biz_id))
         order by u.id
         limit 1;
    else
        raise exception 'CLIENT_CARD_BAD_KEY' using errcode = '22023';
    end if;

    if o_account is not null then
        select case when u.phone_confirmed_at is not null and u.deleted_at is null
                    then public.normalize_booking_phone(u.phone) end
          into o_phone
          from auth.users u
         where u.id = o_account;
        if not found then
            o_phone := null;
        end if;
        o_canonical := 'a:' || o_account::text;
    else
        o_canonical := 'p:' || o_phone;
    end if;

    select array_agg(x.id) into o_ids
      from (select b.id from public.bookings b
             where o_account is not null and b.biz_id = p_biz_id and b.client_id = o_account
            union all
            select b.id from public.bookings b
             where o_phone is not null and b.biz_id = p_biz_id and b.client_id is null
               and public.normalize_booking_phone(b.client_phone) = o_phone) x;

    if o_ids is null and o_account is null then
        raise exception 'CLIENT_CARD_NOT_FOUND' using errcode = 'P0002';
    end if;
    o_ids := coalesce(o_ids, '{}'::uuid[]);

    if exists (
        with team as (
            select z.owner_id as id from public.businesses z where z.id = p_biz_id and z.owner_id is not null
            union
            select s.user_id from public.staff s where s.biz_id = p_biz_id and s.user_id is not null
            union
            select ur.user_id from public.user_roles ur join public.roles ro on ro.id = ur.role_id
             where ur.biz_id = p_biz_id and ro.key in ('owner', 'admin', 'manager', 'staff')
        )
        select 1 from team t where o_account is not null and t.id = o_account
        union all
        select 1 from public.staff s
         where o_phone is not null and s.biz_id = p_biz_id and public.normalize_booking_phone(s.phone) = o_phone
        union all
        select 1 from team t join public.profiles pr on pr.id = t.id
         where o_phone is not null and public.normalize_booking_phone(pr.phone) = o_phone
    ) then
        raise exception 'CLIENT_CARD_NOT_FOUND' using errcode = 'P0002';
    end if;
end;
$$;

-- Who may open the card of a key, and the resolved client. Manager: the service role or
-- finance_can_manage_business (owner, admin, manager, platform admin); with p_manager_only nobody else. Staff: an
-- active staff card of the actor in the business AND a booking of this client with one of those cards, status not
-- hold. Anything else is 42501 CLIENT_CARD_FORBIDDEN; a master never learns whether a key is a client (NOT_FOUND
-- becomes FORBIDDEN for them).
create function private.client_card_access(
    p_biz_id uuid,
    p_key text,
    p_manager_only boolean,
    out o_role text,
    out o_staff_ids uuid[],
    out o_account uuid,
    out o_phone text,
    out o_canonical text,
    out o_ids uuid[]
)
language plpgsql
stable
set search_path = pg_catalog, public
as $$
declare
    v_actor uuid := auth.uid();
begin
    if p_biz_id is null then
        raise exception 'CLIENT_CARD_FORBIDDEN' using errcode = '42501';
    end if;
    o_staff_ids := private.client_card_staff_ids(p_biz_id, v_actor);
    if coalesce(auth.role(), '') = 'service_role' or coalesce(public.finance_can_manage_business(v_actor, p_biz_id), false) then
        o_role := 'manager';
    elsif not coalesce(p_manager_only, false) and cardinality(o_staff_ids) > 0 then
        o_role := 'staff';
    else
        raise exception 'CLIENT_CARD_FORBIDDEN' using errcode = '42501';
    end if;

    if o_role = 'manager' then
        select r.o_account, r.o_phone, r.o_canonical, r.o_ids
          into o_account, o_phone, o_canonical, o_ids
          from private.client_card_resolve(p_biz_id, p_key) r;
        return;
    end if;

    begin
        select r.o_account, r.o_phone, r.o_canonical, r.o_ids
          into o_account, o_phone, o_canonical, o_ids
          from private.client_card_resolve(p_biz_id, p_key) r;
    exception when sqlstate 'P0002' then
        raise exception 'CLIENT_CARD_FORBIDDEN' using errcode = '42501';
    end;
    if not exists (select 1 from public.bookings b
                    where b.id = any (o_ids) and b.staff_id = any (o_staff_ids) and b.status <> 'hold') then
        raise exception 'CLIENT_CARD_FORBIDDEN' using errcode = '42501';
    end if;
end;
$$;

-- The note-carrying rows of a client: the account's row and the guest row of the card's phone (for an account, its
-- confirmed phone: the auto-link of step 1). Anonymised rows never match (their account and phone are gone).
create function private.client_card_rows(p_biz_id uuid, p_account uuid, p_phone text)
returns uuid[]
language sql
stable
set search_path = pg_catalog, public
as $$
    select coalesce(array_agg(c.id order by c.created_at, c.id), '{}'::uuid[])
      from public.business_clients c
     where c.biz_id = p_biz_id
       and c.anonymized_at is null
       and ((p_account is not null and c.client_id = p_account)
            or (p_phone is not null and c.client_id is null and c.phone_e164 = p_phone));
$$;

-- One note as the API returns it; the author's name is their staff card here, else their profile.
create function private.client_card_note_json(p_note public.business_client_notes, p_actor uuid, p_manager boolean)
returns jsonb
language sql
stable
set search_path = pg_catalog, public
as $$
    select jsonb_build_object(
        'id', p_note.id,
        'body', p_note.body,
        'pinned', p_note.pinned,
        'bookingId', p_note.booking_id,
        'createdAt', p_note.created_at,
        'updatedAt', p_note.updated_at,
        'edited', p_note.updated_at > p_note.created_at,
        'author', jsonb_build_object(
            'name', coalesce((select nullif(btrim(s.full_name), '') from public.staff s where s.id = p_note.author_staff_id),
                             (select nullif(btrim(pr.full_name), '') from public.profiles pr where pr.id = p_note.author_user_id)),
            'isMe', p_actor is not null and p_note.author_user_id = p_actor),
        'canEdit', coalesce(p_manager, false) or (p_actor is not null and p_note.author_user_id = p_actor),
        'canDelete', coalesce(p_manager, false) or (p_actor is not null and p_note.author_user_id = p_actor));
$$;

-- Anonymises cards: their notes are deleted, the texts of their journal rows erased, the account and phone cleared,
-- and one card_anonymized row (no texts) is written per card.
create function private.client_card_anonymize(p_card_ids uuid[])
returns integer
language plpgsql
set search_path = pg_catalog, public
as $$
declare
    v_ids uuid[];
begin
    select array_agg(c.id) into v_ids
      from public.business_clients c
     where c.id = any (coalesce(p_card_ids, '{}'::uuid[])) and c.anonymized_at is null;
    if v_ids is null then
        return 0;
    end if;
    delete from public.business_client_notes n where n.business_client_id = any (v_ids);
    update public.business_client_audit a
       set before_body = null, after_body = null
     where a.business_client_id = any (v_ids) and (a.before_body is not null or a.after_body is not null);
    update public.business_clients c
       set anonymized_at = now(), client_id = null, phone_e164 = null
     where c.id = any (v_ids);
    insert into public.business_client_audit (biz_id, business_client_id, actor_user_id, action)
    select c.biz_id, c.id, null, 'card_anonymized'
      from public.business_clients c
     where c.id = any (v_ids);
    return cardinality(v_ids);
end;
$$;

-- Account deletion: the account's cards in every business and the guest cards of its confirmed phone. Runs before
-- finalize_due_account_deletions wipes the bookings' contacts and the auth user (the phone is read first).
create function private.client_card_forget_account(p_user_id uuid)
returns integer
language plpgsql
set search_path = pg_catalog, public
as $$
declare
    v_phone text;
begin
    select public.normalize_booking_phone(u.phone) into v_phone
      from auth.users u
     where u.id = p_user_id and u.phone_confirmed_at is not null;
    return private.client_card_anonymize(array(
        select c.id from public.business_clients c
         where c.anonymized_at is null
           and (c.client_id = p_user_id
                or (v_phone is not null and c.client_id is null and c.phone_e164 = v_phone))));
end;
$$;

-- After the 7-year PII job: a guest card whose phone is on no guest booking of its business any more, and an orphaned
-- account card: an account removed outside finalize_due_account_deletions (the platform admin's Auth delete) leaves its
-- card with neither account (FK on delete set null) nor phone, so no card shows its notes again: they go too.
create function private.client_card_forget_lapsed_guests()
returns integer
language sql
set search_path = pg_catalog, public
as $$
    select private.client_card_anonymize(array(
        select c.id from public.business_clients c
         where c.client_id is null
           and c.anonymized_at is null
           and (c.phone_e164 is null
                or not exists (select 1 from public.bookings b
                                where b.biz_id = c.biz_id and b.client_id is null
                                  and public.normalize_booking_phone(b.client_phone) = c.phone_e164))));
$$;

revoke all on function private.client_card_staff_ids(uuid, uuid) from public;
revoke all on function private.client_card_resolve(uuid, text) from public;
revoke all on function private.client_card_access(uuid, text, boolean) from public;
revoke all on function private.client_card_rows(uuid, uuid, text) from public;
revoke all on function private.client_card_note_json(public.business_client_notes, uuid, boolean) from public;
revoke all on function private.client_card_anonymize(uuid[]) from public;
revoke all on function private.client_card_forget_account(uuid) from public;
revoke all on function private.client_card_forget_lapsed_guests() from public;

-- ---------------------------------------------------------------------------------------------------------------
-- The card (step 1's answer + viewer, notes and the money mask for masters)
-- ---------------------------------------------------------------------------------------------------------------

create or replace function public.business_client_card(
    p_biz_id uuid,
    p_key text,
    p_history_limit integer default 50,
    p_history_offset integer default 0,
    p_locale text default 'ru'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_actor uuid := auth.uid();
    v_locale text := case when p_locale in ('ky', 'en') then p_locale else 'ru' end;
    v_limit integer := least(greatest(coalesce(p_history_limit, 50), 1), 100);
    v_offset integer := least(greatest(coalesce(p_history_offset, 0), 0), 100000);
    v_role text;
    v_manager boolean;
    v_staff_ids uuid[];
    v_tz text;
    v_today date;
    v_now timestamptz := now();
    v_account uuid;
    v_phone text;
    v_email text;
    v_profile_name text;
    v_package_name text;
    v_ids uuid[];
    v_canonical text;
    v_line_spent numeric;
    v_package_spent numeric;
    v_client jsonb;
    v_summary jsonb;
    v_upcoming jsonb;
    v_history jsonb;
    v_history_total integer;
    v_packages jsonb;
    v_notes jsonb;
begin
    select a.o_role, a.o_staff_ids, a.o_account, a.o_phone, a.o_canonical, a.o_ids
      into v_role, v_staff_ids, v_account, v_phone, v_canonical, v_ids
      from private.client_card_access(p_biz_id, p_key, false) a;
    v_manager := v_role = 'manager';

    if v_account is not null then
        select case when u.email_confirmed_at is not null and u.deleted_at is null
                    then nullif(btrim(u.email), '') end
          into v_email
          from auth.users u
         where u.id = v_account;
        if not found then
            v_email := null;
        end if;
        select nullif(btrim(pr.full_name), '') into v_profile_name from public.profiles pr where pr.id = v_account;
        select btrim(cvp.client_name) into v_package_name
          from public.client_visit_packages cvp
          join public.visit_package_plans pl on pl.id = cvp.plan_id
         where cvp.client_id = v_account and pl.biz_id = p_biz_id and nullif(btrim(cvp.client_name), '') is not null
         order by cvp.purchased_at desc, cvp.id desc
         limit 1;
    end if;

    v_tz := public.finance_business_timezone(p_biz_id);
    v_today := (v_now at time zone v_tz)::date;

    -- Header and summary.
    with b as (
        select b.* from public.bookings b where b.id = any (v_ids)
    ), latest as (
        select (array_agg(btrim(b.client_name) order by b.start_at desc, b.id desc)
                    filter (where nullif(btrim(b.client_name), '') is not null))[1] as name,
               (array_agg(btrim(b.client_phone) order by b.start_at desc, b.id desc)
                    filter (where nullif(btrim(b.client_phone), '') is not null))[1] as phone,
               (array_agg(btrim(b.client_email) order by b.start_at desc, b.id desc)
                    filter (where nullif(btrim(b.client_email), '') is not null))[1] as email,
               min(b.start_at) as first_visit_at,
               max(b.start_at) filter (where b.status = 'paid') as last_visit_at,
               count(*) filter (where b.status = 'paid') as visits,
               count(*) filter (where b.status = 'no_show') as no_shows,
               count(*) filter (where b.status = 'cancelled') as cancellations
          from b
    )
    select jsonb_build_object(
               'key', v_canonical,
               'kind', case when v_account is not null then 'account' else 'guest' end,
               'name', coalesce(v_profile_name, l.name, v_package_name),
               'phone', case when v_account is not null
                             then coalesce(v_phone, public.normalize_booking_phone(l.phone), l.phone)
                             else v_phone end,
               'email', coalesce(v_email, l.email),
               'firstVisitAt', l.first_visit_at),
           jsonb_build_object(
               'lastVisitAt', l.last_visit_at,
               'visits', l.visits,
               'noShows', l.no_shows,
               'cancellations', l.cancellations)
      into v_client, v_summary
      from latest l;

    if v_manager then
        select coalesce(sum(case when i.payment_method = 'package' then 0
                                 else greatest(coalesce(i.service_amount, 0)
                                               - least(coalesce(i.package_amount, 0), coalesce(i.service_amount, 0)), 0) end), 0)
          into v_line_spent
          from public.staff_shift_items i
         where i.booking_id = any (v_ids);

        select coalesce(sum(case when cvp.sale_price is null then 0
                                 else greatest(cvp.sale_price - coalesce(cvp.refund_amount, 0), 0) end), 0)
          into v_package_spent
          from public.client_visit_packages cvp
          join public.visit_package_plans pl on pl.id = cvp.plan_id
         where v_account is not null and cvp.client_id = v_account and pl.biz_id = p_biz_id;
    end if;

    v_summary := v_summary || jsonb_build_object(
        -- the business's money is the owner's: a master sees no total
        'spent', case when v_manager then v_line_spent + v_package_spent end,
        'favoriteStaffName', (
            select st.full_name
              from public.bookings b
              join public.staff st on st.id = b.staff_id
             where b.id = any (v_ids) and b.status = 'paid'
             group by st.id, st.full_name
             order by count(*) desc, max(b.start_at) desc, st.id
             limit 1),
        'favoriteServiceName', (
            select case v_locale when 'ky' then coalesce(nullif(btrim(s.name_ky), ''), s.name_ru)
                                 when 'en' then coalesce(nullif(btrim(s.name_en), ''), s.name_ru)
                                 else s.name_ru end
              from (select coalesce(bs.service_id, b.service_id) as service_id, b.start_at
                      from public.bookings b
                      left join public.booking_services bs on bs.booking_id = b.id
                     where b.id = any (v_ids) and b.status = 'paid') x
              join public.services s on s.id = x.service_id
             group by s.id, s.name_ru, s.name_ky, s.name_en
             order by count(*) desc, max(x.start_at) desc, s.id
             limit 1));

    -- Visits: upcoming (pending or confirmed, still ahead) and the history (everything else). A master sees the
    -- amount of their own visits only.
    with rows as (
        select b.id, b.start_at,
               (b.status in ('hold', 'confirmed') and b.start_at > v_now) as upcoming,
               jsonb_build_object(
                   'bookingId', b.id,
                   'startAt', b.start_at,
                   'endAt', b.end_at,
                   'status', b.status,
                   'branchName', br.name,
                   'staffName', st.full_name,
                   'services', coalesce(
                       (select jsonb_agg(case v_locale when 'ky' then coalesce(nullif(btrim(s.name_ky), ''), s.name_ru)
                                                       when 'en' then coalesce(nullif(btrim(s.name_en), ''), s.name_ru)
                                                       else s.name_ru end
                                         order by bs.order_index, bs.id)
                          from public.booking_services bs
                          join public.services s on s.id = bs.service_id
                         where bs.booking_id = b.id),
                       case when sv.id is null then '[]'::jsonb
                            else jsonb_build_array(case v_locale when 'ky' then coalesce(nullif(btrim(sv.name_ky), ''), sv.name_ru)
                                                                 when 'en' then coalesce(nullif(btrim(sv.name_en), ''), sv.name_ru)
                                                                 else sv.name_ru end) end),
                   'amount', case when v_manager or b.staff_id = any (v_staff_ids) then li.amount end,
                   'paidByPackage', coalesce(li.by_package, false)
                       or exists (select 1 from public.client_visit_package_uses u
                                   where u.booking_id = b.id and u.reverted_at is null),
                   'rating', (select rv.rating from public.reviews rv
                               where rv.booking_id = b.id
                               order by rv.created_at desc, rv.id desc
                               limit 1),
                   'shiftNote', li.note) as item
          from public.bookings b
          left join public.branches br on br.id = b.branch_id
          left join public.staff st on st.id = b.staff_id
          left join public.services sv on sv.id = b.service_id
          left join lateral (
              select sum(i.service_amount) as amount,
                     bool_or(i.payment_method = 'package' or coalesce(i.package_amount, 0) > 0) as by_package,
                     (array_agg(btrim(i.note) order by i.created_at, i.id)
                          filter (where nullif(btrim(i.note), '') is not null))[1] as note
                from public.staff_shift_items i
               where i.booking_id = b.id
          ) li on true
         where b.id = any (v_ids)
    )
    select coalesce((select jsonb_agg(r.item order by r.start_at, r.id) from rows r where r.upcoming), '[]'::jsonb),
           coalesce((select jsonb_agg(h.item order by h.start_at desc, h.id desc)
                       from (select r.* from rows r where not r.upcoming
                              order by r.start_at desc, r.id desc
                              limit v_limit offset v_offset) h), '[]'::jsonb),
           (select count(*) from rows r where not r.upcoming)::integer
      into v_upcoming, v_history, v_history_total;

    -- Active packages of this business (accounts only: a package is sold to an account). No prices.
    select coalesce(jsonb_agg(jsonb_build_object(
               'id', cvp.id,
               'planName', case v_locale
                               when 'ky' then coalesce(nullif(btrim(cvp.plan_name_ky), ''), nullif(btrim(pl.name_ky), ''), cvp.plan_name_ru, pl.name_ru)
                               when 'en' then coalesce(nullif(btrim(cvp.plan_name_en), ''), nullif(btrim(pl.name_en), ''), cvp.plan_name_ru, pl.name_ru)
                               else coalesce(cvp.plan_name_ru, pl.name_ru) end,
               'remaining', cvp.remaining_visits,
               'total', coalesce(cvp.visits_total, pl.visit_count),
               'validUntil', cvp.valid_until)
               order by cvp.valid_until, cvp.id), '[]'::jsonb)
      into v_packages
      from public.client_visit_packages cvp
      join public.visit_package_plans pl on pl.id = cvp.plan_id
     where v_account is not null
       and cvp.client_id = v_account
       and pl.biz_id = p_biz_id
       and cvp.cancelled_at is null
       and cvp.remaining_visits > 0
       and cvp.valid_until >= v_today;

    -- Notes: pinned first, then the newest; at most 200.
    select coalesce(jsonb_agg(private.client_card_note_json(n, v_actor, v_manager)
                              order by n.pinned desc, n.created_at desc, n.id), '[]'::jsonb)
      into v_notes
      from (select x.*
              from public.business_client_notes x
             where x.business_client_id = any (private.client_card_rows(p_biz_id, v_account, v_phone))
               and x.deleted_at is null
             order by x.pinned desc, x.created_at desc, x.id
             limit 200) n;

    return jsonb_build_object(
        'timezone', v_tz,
        'viewer', jsonb_build_object('role', v_role, 'canSeeMoney', v_manager, 'canManageAllNotes', v_manager),
        'client', v_client,
        'summary', v_summary,
        'upcoming', v_upcoming,
        'history', v_history,
        'historyTotal', v_history_total,
        'packages', v_packages,
        'notes', v_notes);
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Notes
-- ---------------------------------------------------------------------------------------------------------------

create function public.business_client_note_create(
    p_biz_id uuid,
    p_key text,
    p_body text,
    p_pinned boolean default false,
    p_booking_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_actor uuid := auth.uid();
    v_role text;
    v_staff_ids uuid[];
    v_account uuid;
    v_phone text;
    v_canonical text;
    v_ids uuid[];
    v_body text := btrim(coalesce(p_body, ''));
    v_card uuid;
    v_note public.business_client_notes;
begin
    select a.o_role, a.o_staff_ids, a.o_account, a.o_phone, a.o_canonical, a.o_ids
      into v_role, v_staff_ids, v_account, v_phone, v_canonical, v_ids
      from private.client_card_access(p_biz_id, p_key, false) a;
    -- a note has an author: the service role alone cannot write one
    if v_actor is null then
        raise exception 'CLIENT_NOTE_FORBIDDEN' using errcode = '42501';
    end if;
    if char_length(v_body) < 1 or char_length(v_body) > 1000 then
        raise exception 'CLIENT_NOTE_BAD_BODY' using errcode = '22023';
    end if;
    if p_booking_id is not null and not (p_booking_id = any (v_ids)) then
        raise exception 'CLIENT_NOTE_BAD_BOOKING' using errcode = '22023';
    end if;

    -- The carrier row: the account's (a guest key of an account's confirmed phone resolves to the account), else the
    -- guest phone's. Created by the first note.
    if v_account is not null then
        insert into public.business_clients (biz_id, client_id, created_by)
        values (p_biz_id, v_account, v_actor)
        on conflict (biz_id, client_id) where client_id is not null do nothing;
        select c.id into v_card from public.business_clients c where c.biz_id = p_biz_id and c.client_id = v_account;
    else
        insert into public.business_clients (biz_id, phone_e164, created_by)
        values (p_biz_id, v_phone, v_actor)
        on conflict (biz_id, phone_e164) where client_id is null and phone_e164 is not null do nothing;
        select c.id into v_card from public.business_clients c
         where c.biz_id = p_biz_id and c.client_id is null and c.phone_e164 = v_phone;
    end if;

    insert into public.business_client_notes (biz_id, business_client_id, booking_id, body, pinned, author_user_id, author_staff_id)
    values (p_biz_id, v_card, p_booking_id, v_body, coalesce(p_pinned, false), v_actor, v_staff_ids[1])
    returning * into v_note;

    insert into public.business_client_audit (biz_id, business_client_id, note_id, actor_user_id, action, after_body, after_pinned)
    values (p_biz_id, v_card, v_note.id, v_actor, 'note_created', v_note.body, v_note.pinned);

    return jsonb_build_object('note', private.client_card_note_json(v_note, v_actor, v_role = 'manager'));
end;
$$;

create function public.business_client_note_update(
    p_biz_id uuid,
    p_note_id uuid,
    p_body text,
    p_pinned boolean,
    p_expected_updated_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_actor uuid := auth.uid();
    v_manager boolean;
    v_body text := btrim(coalesce(p_body, ''));
    v_note public.business_client_notes;
    v_before public.business_client_notes;
begin
    if p_biz_id is null or v_actor is null then
        raise exception 'CLIENT_NOTE_FORBIDDEN' using errcode = '42501';
    end if;
    v_manager := coalesce(public.finance_can_manage_business(v_actor, p_biz_id), false);
    if not v_manager and cardinality(private.client_card_staff_ids(p_biz_id, v_actor)) = 0 then
        raise exception 'CLIENT_NOTE_FORBIDDEN' using errcode = '42501';
    end if;

    select n.* into v_before
      from public.business_client_notes n
     where n.id = p_note_id and n.biz_id = p_biz_id and n.deleted_at is null
     for update;
    if not found then
        raise exception 'CLIENT_NOTE_NOT_FOUND' using errcode = 'P0002';
    end if;
    -- a master changes only their own notes
    if not v_manager and v_before.author_user_id <> v_actor then
        raise exception 'CLIENT_NOTE_FORBIDDEN' using errcode = '42501';
    end if;
    if p_expected_updated_at is null or v_before.updated_at <> p_expected_updated_at then
        raise exception 'CLIENT_NOTE_CONFLICT' using errcode = 'P0001';
    end if;
    if char_length(v_body) < 1 or char_length(v_body) > 1000 or p_pinned is null then
        raise exception 'CLIENT_NOTE_BAD_BODY' using errcode = '22023';
    end if;

    if v_body = v_before.body and p_pinned = v_before.pinned then
        return jsonb_build_object('note', private.client_card_note_json(v_before, v_actor, v_manager));
    end if;

    -- strictly later than what the editor saw, even within one transaction: the next stale save is a conflict
    update public.business_client_notes n
       set body = v_body, pinned = p_pinned, updated_at = greatest(now(), v_before.updated_at + interval '1 microsecond')
     where n.id = v_before.id
    returning * into v_note;

    insert into public.business_client_audit (biz_id, business_client_id, note_id, actor_user_id, action,
                                              before_body, after_body, before_pinned, after_pinned)
    values (p_biz_id, v_note.business_client_id, v_note.id, v_actor, 'note_edited',
            v_before.body, v_note.body, v_before.pinned, v_note.pinned);

    return jsonb_build_object('note', private.client_card_note_json(v_note, v_actor, v_manager));
end;
$$;

create function public.business_client_note_delete(p_biz_id uuid, p_note_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_actor uuid := auth.uid();
    v_manager boolean;
    v_before public.business_client_notes;
begin
    if p_biz_id is null or v_actor is null then
        raise exception 'CLIENT_NOTE_FORBIDDEN' using errcode = '42501';
    end if;
    v_manager := coalesce(public.finance_can_manage_business(v_actor, p_biz_id), false);
    if not v_manager and cardinality(private.client_card_staff_ids(p_biz_id, v_actor)) = 0 then
        raise exception 'CLIENT_NOTE_FORBIDDEN' using errcode = '42501';
    end if;

    select n.* into v_before
      from public.business_client_notes n
     where n.id = p_note_id and n.biz_id = p_biz_id and n.deleted_at is null
     for update;
    if not found then
        raise exception 'CLIENT_NOTE_NOT_FOUND' using errcode = 'P0002';
    end if;
    if not v_manager and v_before.author_user_id <> v_actor then
        raise exception 'CLIENT_NOTE_FORBIDDEN' using errcode = '42501';
    end if;

    update public.business_client_notes n
       set deleted_at = now(), deleted_by = v_actor
     where n.id = v_before.id;

    insert into public.business_client_audit (biz_id, business_client_id, note_id, actor_user_id, action, before_body, before_pinned)
    values (p_biz_id, v_before.business_client_id, v_before.id, v_actor, 'note_deleted', v_before.body, v_before.pinned);

    return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- «Важно» for a page of bookings
-- ---------------------------------------------------------------------------------------------------------------

-- The pinned notes of each booking's client (the key resolved as in step 1, with the confirmed-phone auto-link).
-- Manager: any booking of the business; staff: only bookings with their own staff cards in a status other than hold
-- (others silently left out: a master never reads a pinned note of a client whose card they cannot open);
-- bookings of other businesses are left out. Only bookings with at least one pinned note are returned.
create function public.business_client_pinned(p_biz_id uuid, p_booking_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_actor uuid := auth.uid();
    v_manager boolean;
    v_staff_ids uuid[];
    v_result jsonb;
begin
    if p_biz_id is null then
        raise exception 'CLIENT_CARD_FORBIDDEN' using errcode = '42501';
    end if;
    v_staff_ids := private.client_card_staff_ids(p_biz_id, v_actor);
    v_manager := coalesce(auth.role(), '') = 'service_role' or coalesce(public.finance_can_manage_business(v_actor, p_biz_id), false);
    if not v_manager and cardinality(v_staff_ids) = 0 then
        raise exception 'CLIENT_CARD_FORBIDDEN' using errcode = '42501';
    end if;
    if p_booking_ids is null or cardinality(p_booking_ids) < 1 or cardinality(p_booking_ids) > 200 then
        raise exception 'CLIENT_CARD_BAD_BOOKINGS' using errcode = '22023';
    end if;

    with bk as (
        select b.id, b.client_id,
               case when b.client_id is null then public.normalize_booking_phone(b.client_phone) end as guest_phone
          from public.bookings b
         where b.id = any (p_booking_ids)
           and b.biz_id = p_biz_id
           -- a master: own bookings, not hold (the card's access rule: a hold alone opens nothing)
           and (v_manager or (b.staff_id = any (v_staff_ids) and b.status <> 'hold'))
    ), guest_owner as (
        -- a guest phone that is the confirmed phone of an account that is a client here belongs to that account
        select distinct on (g.phone) g.phone, u.id as account_id
          from (select distinct k.guest_phone as phone from bk k where k.guest_phone is not null) g
          join auth.users u on u.phone in (substr(g.phone, 2), g.phone)
                           and u.phone_confirmed_at is not null
                           and u.deleted_at is null
         where exists (select 1 from public.bookings b2 where b2.biz_id = p_biz_id and b2.client_id = u.id)
            or exists (select 1 from public.client_visit_packages cvp
                         join public.visit_package_plans pl on pl.id = cvp.plan_id
                        where cvp.client_id = u.id and pl.biz_id = p_biz_id)
         order by g.phone, u.id
    ), resolved as (
        select k.id as booking_id,
               coalesce(k.client_id, go.account_id) as account_id,
               k.guest_phone
          from bk k
          left join guest_owner go on go.phone = k.guest_phone
    ), keyed as (
        select r.booking_id, r.account_id,
               case when r.account_id is not null
                    then (select case when u.phone_confirmed_at is not null and u.deleted_at is null
                                      then public.normalize_booking_phone(u.phone) end
                            from auth.users u where u.id = r.account_id)
                    else r.guest_phone end as phone
          from resolved r
    ), cards as (
        select k.booking_id, c.id as card_id
          from keyed k
          join public.business_clients c
            on c.biz_id = p_biz_id
           and c.anonymized_at is null
           and ((k.account_id is not null and c.client_id = k.account_id)
                or (k.phone is not null and c.client_id is null and c.phone_e164 = k.phone))
    ), pinned as (
        select cd.booking_id,
               jsonb_agg(jsonb_build_object('id', n.id, 'body', n.body) order by n.created_at desc, n.id) as notes
          from cards cd
          join public.business_client_notes n
            on n.biz_id = p_biz_id and n.business_client_id = cd.card_id and n.deleted_at is null and n.pinned
         group by cd.booking_id
    )
    select coalesce(jsonb_agg(jsonb_build_object('bookingId', p.booking_id, 'notes', p.notes) order by p.booking_id), '[]'::jsonb)
      into v_result
      from pinned p;

    return jsonb_build_object('items', v_result);
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- The journal of a client's notes (owner/admin/manager; the site's «Журнал изменений»)
-- ---------------------------------------------------------------------------------------------------------------

create function public.business_client_audit_page(
    p_biz_id uuid,
    p_key text,
    p_limit integer default 50,
    p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
    v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 100000);
    v_account uuid;
    v_phone text;
    v_rows uuid[];
    v_total integer;
    v_items jsonb;
begin
    select a.o_account, a.o_phone
      into v_account, v_phone
      from private.client_card_access(p_biz_id, p_key, true) a;
    v_rows := private.client_card_rows(p_biz_id, v_account, v_phone);

    select count(*)::integer into v_total
      from public.business_client_audit a
     where a.biz_id = p_biz_id and a.business_client_id = any (v_rows);

    select coalesce(jsonb_agg(jsonb_build_object(
               'action', x.action,
               'at', x.at,
               'actorName', coalesce(
                   (select nullif(btrim(s.full_name), '') from public.staff s
                     where s.biz_id = p_biz_id and s.user_id = x.actor_user_id
                     order by coalesce(s.is_active, false) desc, s.id limit 1),
                   (select nullif(btrim(pr.full_name), '') from public.profiles pr where pr.id = x.actor_user_id)),
               'beforeBody', x.before_body,
               'afterBody', x.after_body,
               'beforePinned', x.before_pinned,
               'afterPinned', x.after_pinned)
               order by x.at desc, x.id desc), '[]'::jsonb)
      into v_items
      from (select a.*
              from public.business_client_audit a
             where a.biz_id = p_biz_id and a.business_client_id = any (v_rows)
             order by a.at desc, a.id desc
             limit v_limit offset v_offset) x;

    return jsonb_build_object('total', v_total, 'items', v_items);
end;
$$;

revoke all on function public.business_client_note_create(uuid, text, text, boolean, uuid) from public, anon, authenticated, service_role;
grant execute on function public.business_client_note_create(uuid, text, text, boolean, uuid) to authenticated, service_role;
revoke all on function public.business_client_note_update(uuid, uuid, text, boolean, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.business_client_note_update(uuid, uuid, text, boolean, timestamptz) to authenticated, service_role;
revoke all on function public.business_client_note_delete(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.business_client_note_delete(uuid, uuid) to authenticated, service_role;
revoke all on function public.business_client_pinned(uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.business_client_pinned(uuid, uuid[]) to authenticated, service_role;
revoke all on function public.business_client_audit_page(uuid, text, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.business_client_audit_page(uuid, text, integer, integer) to authenticated, service_role;
revoke all on function public.business_client_card(uuid, text, integer, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.business_client_card(uuid, text, integer, integer, text) to authenticated, service_role;

comment on function public.business_client_card(uuid, text, integer, integer, text) is
    'Client card: one client of a business by key a:<user id> | p:<E.164>, with summary, upcoming visits, paged history, active packages and notes; owner/admin/manager/platform admin, or a master with a booking of this client (amounts of own visits only, no spent). 20261228100000.';
comment on function public.business_client_note_create(uuid, text, text, boolean, uuid) is
    'Client card notes: a note about a client of the business (managers, or a master of this client); journal note_created. 20261228100000.';
comment on function public.business_client_note_update(uuid, uuid, text, boolean, timestamptz) is
    'Client card notes: edit a note with the updated_at the editor saw (CLIENT_NOTE_CONFLICT otherwise); managers any, masters their own; journal note_edited. 20261228100000.';
comment on function public.business_client_note_delete(uuid, uuid) is
    'Client card notes: soft delete; managers any, masters their own; journal note_deleted. 20261228100000.';
comment on function public.business_client_pinned(uuid, uuid[]) is
    'Client card notes: pinned («Важно») notes of the clients of up to 200 bookings; masters only for their own bookings. 20261228100000.';
comment on function public.business_client_audit_page(uuid, text, integer, integer) is
    'Client card notes: the journal of a client''s notes, newest first; owner/admin/manager/platform admin. 20261228100000.';

-- ---------------------------------------------------------------------------------------------------------------
-- Retention: account deletion and the 7-year PII job (current bodies from 20261009110000_prod_baseline.sql, one
-- added call each; their ACLs from 20261110132000 are kept by create or replace)
-- ---------------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION "public"."finalize_due_account_deletions"("batch_limit" integer DEFAULT 50) RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'auth'
    AS $$
declare
    request_row record;
    completed_count integer := 0;
    has_blocker boolean;
begin
    for request_row in
        select user_id
        from public.account_deletion_requests
        where status = 'pending' and scheduled_for <= now()
        order by scheduled_for
        limit greatest(1, least(batch_limit, 200))
        for update skip locked
    loop
        select
            exists(select 1 from public.businesses where owner_id = request_row.user_id)
            or exists(select 1 from public.staff where user_id = request_row.user_id)
            or exists(select 1 from public.user_roles where user_id = request_row.user_id)
            or exists(select 1 from public.user_global_roles where user_id = request_row.user_id)
            or exists(select 1 from public.super_admins_legacy where user_id = request_row.user_id)
            or exists(
                select 1 from public.bookings
                where client_id = request_row.user_id
                  and status in ('hold', 'confirmed', 'paid')
                  and start_at >= now()
            )
        into has_blocker;

        if has_blocker then
            update public.account_deletion_requests
            set status = 'blocked', updated_at = now()
            where user_id = request_row.user_id;
            continue;
        end if;

        -- Client card notes (20261228100000): the salons' notes about this person go, their cards are anonymised.
        -- Before the phone and the auth user are wiped below.
        perform private.client_card_forget_account(request_row.user_id);

        delete from public.reviews where client_id = request_row.user_id;
        update public.bookings
        set client_id = null,
            client_name = 'Удалённый пользователь',
            client_email = null,
            client_phone = null
        where client_id = request_row.user_id;

        delete from public.user_current_business where user_id = request_row.user_id;
        delete from public.profiles where id = request_row.user_id;
        delete from auth.users where id = request_row.user_id;

        update public.account_deletion_requests
        set status = 'completed', completed_at = now(), updated_at = now()
        where user_id = request_row.user_id;
        completed_count := completed_count + 1;
    end loop;

    return completed_count;
end;
$$;

CREATE OR REPLACE FUNCTION "public"."anonymize_old_bookings_pii"("p_older_than_days" integer DEFAULT 2555) RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
    v_updated_count integer;
begin
    update public.bookings
    set
        client_name = case when trim(coalesce(client_name, '')) <> '' then 'Anonymized' else client_name end,
        client_phone = null,
        client_email = null
    where start_at < timezone('utc'::text, now()) - (p_older_than_days || ' days')::interval
      and (client_name is not null or client_phone is not null or client_email is not null);
    get diagnostics v_updated_count = row_count;
    -- Client card notes (20261228100000): a guest card whose phone is on no guest booking of its business any more.
    perform private.client_card_forget_lapsed_guests();
    return v_updated_count;
end;
$$;

commit;
