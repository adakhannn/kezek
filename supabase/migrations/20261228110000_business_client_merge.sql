-- Client card, step 3: manual merge of a guest card into another card (reversible), «возможно, тот же клиент»,
-- deletion of a guest's data on request, the reception's «Из базы» over the business's clients. Lead decisions
-- 13.12.2026 (STEP3_CONTRACT.md):
--   * owner/admin/manager (finance_can_manage_business) merge a GUEST card (p:<E.164>) into another card (an account
--     or another guest) and unmerge it; masters never. Two accounts never merge; no chains (the source is not merged
--     and has nothing merged into it, the target is not merged); both keys are resolved within the business;
--   * merged = one client everywhere: the root card shows the bookings, visits, money, notes, pins and ratings of the
--     root and of every phone merged into it; the list shows only the root; a merged guest key opens the root; a
--     master's access counts the merged phones' bookings; pins of a merged phone's booking are the root's. New notes
--     land on the root; unmerging gives the source back its own bookings and the notes written on it before the merge;
--   * a guest's data deletion (guest root cards only, irreversible, the last 4 digits of the phone confirm it) blanks
--     the name/phone/e-mail of the bookings of the root phone and every merged phone in this business, the author
--     phone of their reviews, the phone of walk-in queue tickets and the typed name of the shift lines of those
--     bookings, deletes the notes and anonymises the cards; money, visits and shift lines stay. Refused while the guest
--     has a visit ahead here (hold/confirmed, start_at > now). Unsent message payloads of those bookings are pruned and
--     their review / return-reminder links deleted; finance operation logs keep their earlier text (accounting
--     records), the review / return-reminder opt-out lists stay (the person's own «do not contact»);
--   * a merge, an unmerge and a deletion are journaled (card_merged / card_unmerged on both cards with the other
--     card's kind and masked phone; guest_data_deleted once, no texts, no phone).
--
-- Data:
--   business_clients + merged_into_id (same business: the composite foreign key), merged_at, merged_by;
--   business_client_audit + other_kind, other_masked_phone; actions card_merged, card_unmerged, guest_data_deleted;
--   reviews_author_check also accepts a review whose guest author was erased (client_id and guest_phone both null).
-- Redefined (signatures kept, answers extended additively): business_clients_page, business_client_card,
-- business_client_pinned, business_client_audit_page; private helpers client_card_resolve and client_card_access
-- (dropped and recreated: two more out parameters), client_card_rows, client_card_anonymize,
-- client_card_forget_account, client_card_forget_lapsed_guests, client_card_audit_guard. The shift line triggers are
-- redefined by 20261228105900_client_erasure_shift_triggers.sql (flag kezek.client_data_erasure). finalize_due_account_deletions
-- and anonymize_old_bookings_pii are NOT changed (they call the private helpers).
-- New: business_client_merge, business_client_unmerge, business_client_delete_guest_data; private
-- client_card_norm_name, client_card_mask_phone, client_card_actor_name, client_card_merged_guest.
-- Errors: 42501 CLIENT_MERGE_FORBIDDEN / CLIENT_CARD_FORBIDDEN; P0001 CLIENT_MERGE_INVALID with the reason in DETAIL
-- (same_card | account_pair | source_merged | source_has_children | target_merged | not_found); P0001
-- CLIENT_DELETE_NOT_GUEST; P0001 CLIENT_DELETE_HAS_UPCOMING; 22023 CLIENT_DELETE_CONFIRM_MISMATCH; 22023 CLIENT_CARD_BAD_KEY.
--
-- Rollback (before any merge or deletion was made: merges are data, a deletion cannot be undone):
--   1. drop function public.business_client_merge(uuid, text, text), public.business_client_unmerge(uuid, text),
--      public.business_client_delete_guest_data(uuid, text, text), private.client_card_norm_name(text),
--      private.client_card_mask_phone(text), private.client_card_actor_name(uuid, uuid),
--      private.client_card_merged_guest(uuid, text);
--   2. drop function private.client_card_access(uuid, text, boolean), private.client_card_resolve(uuid, text), then
--      re-run from 20261228100000_business_client_notes.sql: client_card_resolve, client_card_access,
--      client_card_rows, client_card_anonymize, client_card_forget_account, client_card_forget_lapsed_guests,
--      client_card_audit_guard, business_client_card, business_client_pinned, business_client_audit_page (with their
--      revokes/grants), and business_clients_page from 20261228090000_business_client_card.sql;
--   3. alter table public.business_client_audit drop constraint business_client_audit_action_check,
--      business_client_audit_texts_check, business_client_audit_no_phone_check, drop column other_kind, drop column
--      other_masked_phone (rows with the new actions must be removed first: the journal is append-only, so only with
--      the trigger business_client_audit_append_only disabled for that delete), then restore the step 2 checks;
--   4. alter table public.business_clients drop constraint business_clients_merged_same_biz_fkey,
--      business_clients_biz_id_id_key, business_clients_not_merged_into_self, business_clients_merge_fields,
--      drop column merged_into_id, merged_at, merged_by;
--   5. restore reviews_author_check of 20261212090000 (fails while a review with an erased guest author exists);
--   6. roll back 20261228105900_client_erasure_shift_triggers.sql as its header says.
begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------------------------
-- Data
-- ---------------------------------------------------------------------------------------------------------------

alter table public.business_clients
    add column merged_into_id uuid,
    add column merged_at timestamptz,
    add column merged_by uuid,
    add constraint business_clients_biz_id_id_key unique (biz_id, id),
    add constraint business_clients_merged_same_biz_fkey foreign key (biz_id, merged_into_id)
        references public.business_clients (biz_id, id),
    add constraint business_clients_not_merged_into_self check (merged_into_id is null or merged_into_id <> id),
    add constraint business_clients_merge_fields check ((merged_into_id is null) = (merged_at is null));
create index business_clients_merged_into_idx on public.business_clients (merged_into_id) where merged_into_id is not null;

alter table public.business_client_audit
    add column other_kind text check (other_kind is null or other_kind in ('account', 'guest')),
    add column other_masked_phone text;
alter table public.business_client_audit drop constraint if exists business_client_audit_action_check;
alter table public.business_client_audit drop constraint if exists business_client_audit_check;
alter table public.business_client_audit
    add constraint business_client_audit_action_check check (action in ('note_created', 'note_edited', 'note_deleted',
        'card_anonymized', 'card_merged', 'card_unmerged', 'guest_data_deleted')),
    add constraint business_client_audit_texts_check check (action in ('note_created', 'note_edited', 'note_deleted')
        or (before_body is null and after_body is null)),
    add constraint business_client_audit_no_phone_check check (action not in ('card_anonymized', 'guest_data_deleted')
        or other_masked_phone is null);

-- A guest review whose author asked to delete their data keeps its rating and comment without an author.
alter table public.reviews drop constraint if exists reviews_author_check;
alter table public.reviews add constraint reviews_author_check
    check (client_id is not null or guest_phone is null or guest_phone ~ '^\+[1-9][0-9]{7,14}$');

-- The journal stays append-only; anonymisation may erase texts and the masked phone of a card's rows.
create or replace function private.client_card_audit_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
    if tg_op = 'UPDATE'
       and new.before_body is null and new.after_body is null and new.other_masked_phone is null
       and new.id = old.id and new.biz_id = old.biz_id and new.business_client_id = old.business_client_id
       and new.note_id is not distinct from old.note_id
       and new.actor_user_id is not distinct from old.actor_user_id
       and new.action = old.action
       and new.before_pinned is not distinct from old.before_pinned
       and new.after_pinned is not distinct from old.after_pinned
       and new.other_kind is not distinct from old.other_kind
       and new.at = old.at then
        return new;
    end if;
    if tg_op = 'DELETE' and not exists (select 1 from public.businesses z where z.id = old.biz_id) then
        return old;
    end if;
    raise exception using errcode = 'P0001', message = 'CLIENT_CARD_AUDIT_IMMUTABLE';
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------------------------

-- A name as «возможно, тот же клиент» compares it: lower case, trimmed, spaces collapsed, «ё» as «е». Empty names and
-- the deleted-client markers are null (never matched).
create function private.client_card_norm_name(p_name text)
returns text
language sql
immutable
set search_path = pg_catalog
as $$
    select case when x.n = '' or x.n in ('удаленный пользователь', 'удаленный клиент', 'anonymized') then null else x.n end
      from (select lower(btrim(regexp_replace(translate(coalesce(p_name, ''), 'ёЁ', 'еЕ'), '\s+', ' ', 'g'))) as n) x;
$$;

-- A phone with only its last 4 digits: «+996 *** 3456».
create function private.client_card_mask_phone(p_phone text)
returns text
language sql
immutable
set search_path = pg_catalog
as $$
    select case when p_phone is null or length(p_phone) < 5 then null
                when p_phone like '+996%' then '+996 *** ' || right(p_phone, 4)
                else '+*** ' || right(p_phone, 4) end;
$$;

-- Who did it: their staff card in the business, else their profile.
create function private.client_card_actor_name(p_biz_id uuid, p_user_id uuid)
returns text
language sql
stable
set search_path = pg_catalog, public
as $$
    select coalesce(
        (select nullif(btrim(s.full_name), '') from public.staff s
          where s.biz_id = p_biz_id and s.user_id = p_user_id
          order by coalesce(s.is_active, false) desc, s.id limit 1),
        (select nullif(btrim(pr.full_name), '') from public.profiles pr where pr.id = p_user_id));
$$;

-- A guest key whose card is merged into another card (the key itself, before any resolution).
create function private.client_card_merged_guest(p_biz_id uuid, p_key text)
returns boolean
language sql
stable
set search_path = pg_catalog, public
as $$
    select btrim(coalesce(p_key, '')) ~ '^p:\+[1-9][0-9]{7,14}$'
       and exists (select 1 from public.business_clients g
                    where g.biz_id = p_biz_id and g.client_id is null and g.anonymized_at is null
                      and g.phone_e164 = substr(btrim(p_key), 3) and g.merged_into_id is not null);
$$;

-- The note-carrying rows of a client: the root rows (the account's row and the guest row of the card's phone - for an
-- account its confirmed phone, the step 1 auto-link - unless that guest row is merged elsewhere) and every row merged
-- into them. Root rows first. Anonymised rows never match.
create or replace function private.client_card_rows(p_biz_id uuid, p_account uuid, p_phone text)
returns uuid[]
language sql
stable
set search_path = pg_catalog, public
as $$
    with root as (
        select c.id, c.created_at
          from public.business_clients c
         where c.biz_id = p_biz_id
           and c.anonymized_at is null
           and c.merged_into_id is null
           and ((p_account is not null and c.client_id = p_account)
                or (p_phone is not null and c.client_id is null and c.phone_e164 = p_phone))
    )
    select coalesce(array_agg(x.id order by x.ord, x.created_at, x.id), '{}'::uuid[])
      from (select r.id, 0 as ord, r.created_at from root r
            union all
            select k.id, 1, k.created_at
              from public.business_clients k
             where k.merged_into_id in (select r.id from root r) and k.anonymized_at is null) x;
$$;

drop function private.client_card_access(uuid, text, boolean);
drop function private.client_card_resolve(uuid, text);

-- Step 1/2 key rules plus merges: a guest key whose card is merged opens the root (an account, or a guest phone that
-- may itself be an account's confirmed phone); an account is a client here by its bookings, a package of the business
-- or a card merged into it. o_rows: the note-carrying rows (client_card_rows); o_phones: the guest phones whose
-- bookings are the client's (the card's own phone unless merged elsewhere, plus every merged phone); o_ids: those
-- bookings and the account's own. 22023 CLIENT_CARD_BAD_KEY; P0002 CLIENT_CARD_NOT_FOUND (not a client here, or the
-- business's team).
create function private.client_card_resolve(
    p_biz_id uuid,
    p_key text,
    out o_account uuid,
    out o_phone text,
    out o_canonical text,
    out o_ids uuid[],
    out o_rows uuid[],
    out o_phones text[]
)
language plpgsql
stable
set search_path = pg_catalog, public
as $$
declare
    v_key text := btrim(coalesce(p_key, ''));
    v_root_account uuid;
    v_root_phone text;
begin
    if v_key ~* '^a:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        o_account := substr(v_key, 3)::uuid;
        if not exists (select 1 from public.bookings b where b.biz_id = p_biz_id and b.client_id = o_account)
           and not exists (select 1 from public.client_visit_packages cvp
                             join public.visit_package_plans pl on pl.id = cvp.plan_id
                            where cvp.client_id = o_account and pl.biz_id = p_biz_id)
           and not exists (select 1 from public.business_clients c
                             join public.business_clients k on k.merged_into_id = c.id and k.anonymized_at is null
                            where c.biz_id = p_biz_id and c.client_id = o_account and c.anonymized_at is null) then
            raise exception 'CLIENT_CARD_NOT_FOUND' using errcode = 'P0002';
        end if;
    elsif v_key ~ '^p:\+[1-9][0-9]{7,14}$' and public.normalize_booking_phone(substr(v_key, 3)) = substr(v_key, 3) then
        o_phone := substr(v_key, 3);
        select r.client_id, r.phone_e164 into v_root_account, v_root_phone
          from public.business_clients g
          join public.business_clients r on r.id = g.merged_into_id
         where g.biz_id = p_biz_id and g.client_id is null and g.anonymized_at is null and g.phone_e164 = o_phone;
        if found then
            o_account := v_root_account;
            if v_root_account is null then
                o_phone := v_root_phone;
            end if;
        end if;
        if o_account is null then
            -- A guest phone that is the confirmed phone of an account that is a client here belongs to that account.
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
        end if;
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

    o_rows := private.client_card_rows(p_biz_id, o_account, o_phone);
    select coalesce(array_agg(distinct x.phone), '{}'::text[]) into o_phones
      from (select o_phone as phone
             where o_phone is not null
               and not exists (select 1 from public.business_clients g
                                where g.biz_id = p_biz_id and g.client_id is null and g.anonymized_at is null
                                  and g.phone_e164 = o_phone and g.merged_into_id is not null)
            union
            select c.phone_e164 from public.business_clients c
             where c.id = any (o_rows) and c.merged_into_id is not null and c.phone_e164 is not null) x;

    select array_agg(x.id) into o_ids
      from (select b.id from public.bookings b
             where o_account is not null and b.biz_id = p_biz_id and b.client_id = o_account
            union all
            select b.id from public.bookings b
             where cardinality(o_phones) > 0 and b.biz_id = p_biz_id and b.client_id is null
               and public.normalize_booking_phone(b.client_phone) = any (o_phones)) x;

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

-- Step 2's access rule over the merge-aware resolution (a master's booking with a merged phone counts).
create function private.client_card_access(
    p_biz_id uuid,
    p_key text,
    p_manager_only boolean,
    out o_role text,
    out o_staff_ids uuid[],
    out o_account uuid,
    out o_phone text,
    out o_canonical text,
    out o_ids uuid[],
    out o_rows uuid[],
    out o_phones text[]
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
        select r.o_account, r.o_phone, r.o_canonical, r.o_ids, r.o_rows, r.o_phones
          into o_account, o_phone, o_canonical, o_ids, o_rows, o_phones
          from private.client_card_resolve(p_biz_id, p_key) r;
        return;
    end if;

    begin
        select r.o_account, r.o_phone, r.o_canonical, r.o_ids, r.o_rows, r.o_phones
          into o_account, o_phone, o_canonical, o_ids, o_rows, o_phones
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

-- Anonymises cards: their notes are deleted, the texts and masked phones of their journal rows erased, the account,
-- phone and merge cleared (cards merged into them stand alone again), and one card_anonymized row (no texts) is
-- written per card.
create or replace function private.client_card_anonymize(p_card_ids uuid[])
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
       set before_body = null, after_body = null, other_masked_phone = null
     where a.business_client_id = any (v_ids)
       and (a.before_body is not null or a.after_body is not null or a.other_masked_phone is not null);
    update public.business_clients c
       set merged_into_id = null, merged_at = null, merged_by = null
     where c.merged_into_id = any (v_ids) and not (c.id = any (v_ids));
    update public.business_clients c
       set anonymized_at = now(), client_id = null, phone_e164 = null,
           merged_into_id = null, merged_at = null, merged_by = null
     where c.id = any (v_ids);
    insert into public.business_client_audit (biz_id, business_client_id, actor_user_id, action)
    select c.biz_id, c.id, null, 'card_anonymized'
      from public.business_clients c
     where c.id = any (v_ids);
    return cardinality(v_ids);
end;
$$;

-- Account deletion: the account's cards in every business, the guest cards of its confirmed phone and every guest
-- card merged into any of them. Runs before finalize_due_account_deletions wipes the phone and the auth user.
create or replace function private.client_card_forget_account(p_user_id uuid)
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
        with own as (
            select c.id from public.business_clients c
             where c.anonymized_at is null
               and (c.client_id = p_user_id
                    or (v_phone is not null and c.client_id is null and c.phone_e164 = v_phone))
        )
        select o.id from own o
        union
        select k.id from public.business_clients k
         where k.anonymized_at is null and k.merged_into_id in (select o.id from own o)));
end;
$$;

-- After the 7-year PII job: a guest card whose phone is on no guest booking of its business any more (a merged one
-- too: it is unmerged and anonymised) unless a card merged into it still has bookings, and an orphaned account card
-- (an account removed outside finalize_due_account_deletions: no account, no phone).
create or replace function private.client_card_forget_lapsed_guests()
returns integer
language sql
set search_path = pg_catalog, public
as $$
    select private.client_card_anonymize(array(
        select c.id from public.business_clients c
         where c.client_id is null
           and c.anonymized_at is null
           and (c.phone_e164 is null
                or (not exists (select 1 from public.bookings b
                                 where b.biz_id = c.biz_id and b.client_id is null
                                   and public.normalize_booking_phone(b.client_phone) = c.phone_e164)
                    and not exists (select 1 from public.business_clients k
                                     where k.merged_into_id = c.id and k.anonymized_at is null and k.phone_e164 is not null
                                       and exists (select 1 from public.bookings b
                                                    where b.biz_id = k.biz_id and b.client_id is null
                                                      and public.normalize_booking_phone(b.client_phone) = k.phone_e164))))));
$$;

revoke all on function private.client_card_norm_name(text) from public;
revoke all on function private.client_card_mask_phone(text) from public;
revoke all on function private.client_card_actor_name(uuid, uuid) from public;
revoke all on function private.client_card_merged_guest(uuid, text) from public;
revoke all on function private.client_card_rows(uuid, uuid, text) from public;
revoke all on function private.client_card_resolve(uuid, text) from public;
revoke all on function private.client_card_access(uuid, text, boolean) from public;
revoke all on function private.client_card_anonymize(uuid[]) from public;
revoke all on function private.client_card_forget_account(uuid) from public;
revoke all on function private.client_card_forget_lapsed_guests() from public;
revoke all on function private.client_card_audit_guard() from public;

-- ---------------------------------------------------------------------------------------------------------------
-- The list: a merged guest phone's bookings belong to its root (step 1's body otherwise)
-- ---------------------------------------------------------------------------------------------------------------

create or replace function public.business_clients_page(
    p_biz_id uuid,
    p_search text default null,
    p_sort text default 'lastVisit',
    p_limit integer default 30,
    p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_actor uuid := auth.uid();
    v_raw text := left(nullif(btrim(coalesce(p_search, '')), ''), 100);
    v_pattern text;
    v_digits text;
    v_digits_intl text;
    v_sort text := coalesce(nullif(btrim(p_sort), ''), 'lastVisit');
    v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
    v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 100000);
    v_today date;
    v_result jsonb;
begin
    if p_biz_id is null
       or not (coalesce(auth.role(), '') = 'service_role'
               or coalesce(public.finance_can_manage_business(v_actor, p_biz_id), false)) then
        raise exception 'CLIENT_CARD_FORBIDDEN' using errcode = '42501';
    end if;
    if v_sort not in ('lastVisit', 'visits', 'spent') then
        raise exception 'CLIENT_CARD_BAD_SORT' using errcode = '22023';
    end if;
    v_today := (now() at time zone public.finance_business_timezone(p_biz_id))::date;

    if v_raw is not null then
        -- a literal substring: the backslash is the LIKE escape character
        v_pattern := '%' || replace(replace(replace(v_raw, chr(92), chr(92) || chr(92)), '%', chr(92) || '%'), '_', chr(92) || '_') || '%';
        -- phones are stored as +996555123456 and as free text from the desk (0555 12-34-56)
        if v_raw ~ '^[0-9 ()+.-]+$' and length(regexp_replace(v_raw, '[^0-9]', '', 'g')) >= 3 then
            v_digits := regexp_replace(v_raw, '[^0-9]', '', 'g');
            -- a local number typed with its leading 0 also finds the +996 form
            if left(v_digits, 1) = '0' and length(v_digits) >= 4 then
                v_digits_intl := '996' || substr(v_digits, 2);
            end if;
        end if;
    end if;

    with merged_phone as (
        -- step 3: a guest phone merged into another card belongs to that root
        select g.phone_e164 as phone, r.client_id as root_account, r.phone_e164 as root_phone
          from public.business_clients g
          join public.business_clients r on r.id = g.merged_into_id
         where g.biz_id = p_biz_id and g.client_id is null and g.anonymized_at is null
           and g.merged_into_id is not null and g.phone_e164 is not null
    ), pkg_acc as (
        -- accounts with a visit package of this business, booked here or not
        select distinct cvp.client_id as id
          from public.client_visit_packages cvp
          join public.visit_package_plans pl on pl.id = cvp.plan_id
         where pl.biz_id = p_biz_id and cvp.client_id is not null
    ), acc as (
        select b.client_id as id
          from public.bookings b
         where b.biz_id = p_biz_id and b.client_id is not null
        union
        select pa.id from pkg_acc pa
        union
        select mp.root_account from merged_phone mp where mp.root_account is not null
    ), acc_contact as (
        select a.id,
               case when u.phone_confirmed_at is not null and u.deleted_at is null
                    then public.normalize_booking_phone(u.phone) end as phone,
               case when u.email_confirmed_at is not null and u.deleted_at is null
                    then nullif(btrim(u.email), '') end as email,
               nullif(btrim(pr.full_name), '') as profile_name
          from acc a
          left join auth.users u on u.id = a.id
          left join public.profiles pr on pr.id = a.id
    ), phone_owner as (
        select distinct on (c.phone) c.phone, c.id
          from acc_contact c
         where c.phone is not null
         order by c.phone, c.id
    ), base as materialized (
        -- the phone of a guest booking is normalized once
        select b.id, b.status, b.start_at, b.client_name, b.client_phone, b.client_email, b.client_id,
               case when b.client_id is null then public.normalize_booking_phone(b.client_phone) end as guest_phone
          from public.bookings b
         where b.biz_id = p_biz_id
    ), routed as (
        select x.id, x.status, x.start_at, x.client_name, x.client_phone, x.client_email, x.client_id,
               mp.root_account,
               case when x.client_id is null then coalesce(mp.root_phone, x.guest_phone) end as guest_phone
          from base x
          left join merged_phone mp on x.client_id is null and mp.phone = x.guest_phone
    ), keyed as (
        select x.id, x.status, x.start_at, x.client_name, x.client_phone, x.client_email,
               coalesce(x.client_id, x.root_account, po.id) as account_id,
               x.guest_phone
          from routed x
          left join phone_owner po on x.client_id is null and x.root_account is null and po.phone = x.guest_phone
    ), team_ids as (
        -- private.is_business_team_member (20261212090000) as two sets, evaluated once per call:
        -- the owner, staff cards and owner/admin/manager/staff roles, and their phones.
        select z.owner_id as id from public.businesses z where z.id = p_biz_id and z.owner_id is not null
        union
        select s.user_id from public.staff s where s.biz_id = p_biz_id and s.user_id is not null
        union
        select ur.user_id from public.user_roles ur join public.roles ro on ro.id = ur.role_id
         where ur.biz_id = p_biz_id and ro.key in ('owner', 'admin', 'manager', 'staff')
    ), team_phones as (
        select x.phone
          from (select public.normalize_booking_phone(s.phone) as phone from public.staff s where s.biz_id = p_biz_id
                union
                select public.normalize_booking_phone(p.phone) from team_ids t join public.profiles p on p.id = t.id) x
         where x.phone is not null
    ), clients as (
        select case when k.account_id is not null then 'a:' || k.account_id::text else 'p:' || k.guest_phone end as key,
               k.account_id,
               max(k.guest_phone) as guest_phone,
               min(k.start_at) as first_visit_at,
               max(k.start_at) filter (where k.status = 'paid') as last_visit_at,
               count(*) filter (where k.status = 'paid') as visits,
               count(*) filter (where k.status = 'no_show') as no_shows,
               count(*) filter (where k.status = 'cancelled') as cancellations,
               (array_agg(btrim(k.client_name) order by k.start_at desc, k.id desc)
                    filter (where nullif(btrim(k.client_name), '') is not null))[1] as booking_name,
               (array_agg(btrim(k.client_phone) order by k.start_at desc, k.id desc)
                    filter (where nullif(btrim(k.client_phone), '') is not null))[1] as booking_phone,
               (array_agg(btrim(k.client_email) order by k.start_at desc, k.id desc)
                    filter (where nullif(btrim(k.client_email), '') is not null))[1] as booking_email,
               coalesce(sum(li.spent), 0) as line_spent,
               coalesce(bool_or(v_raw is not null and (
                    k.client_name ilike v_pattern
                    or k.client_email ilike v_pattern
                    or k.client_phone ilike v_pattern
                    or (v_digits is not null and regexp_replace(coalesce(k.client_phone, ''), '[^0-9]', '', 'g') like '%' || v_digits || '%')
                    or (v_digits_intl is not null and regexp_replace(coalesce(k.client_phone, ''), '[^0-9]', '', 'g') like '%' || v_digits_intl || '%'))),
                    false) as booking_match
          from keyed k
          left join lateral (
              select sum(case when i.payment_method = 'package' then 0
                              else greatest(coalesce(i.service_amount, 0)
                                            - least(coalesce(i.package_amount, 0), coalesce(i.service_amount, 0)), 0) end) as spent
                from public.staff_shift_items i
               where i.booking_id = k.id
          ) li on true
         where k.account_id is not null or k.guest_phone is not null
         group by 1, 2
    ), all_clients as (
        select c.* from clients c
        union all
        -- a package buyer without bookings here: no visits, its packages only
        select 'a:' || pa.id::text, pa.id, null::text, null::timestamptz, null::timestamptz, 0::bigint, 0::bigint, 0::bigint,
               null::text, null::text, null::text, 0::numeric, false
          from pkg_acc pa
         where not exists (select 1 from clients c where c.account_id = pa.id)
    ), enriched as (
        select c.*,
               ac.phone as account_phone,
               ac.email as account_email,
               ac.profile_name,
               coalesce(pk.net, 0) as package_spent,
               coalesce(pk.active, 0) as active_packages,
               pk.client_name as package_name
          from all_clients c
          left join acc_contact ac on ac.id = c.account_id
          left join lateral (
              select sum(case when cvp.sale_price is null then 0
                              else greatest(cvp.sale_price - coalesce(cvp.refund_amount, 0), 0) end) as net,
                     count(*) filter (where cvp.cancelled_at is null and cvp.remaining_visits > 0
                                        and cvp.valid_until >= v_today) as active,
                     (array_agg(btrim(cvp.client_name) order by cvp.purchased_at desc, cvp.id desc)
                          filter (where nullif(btrim(cvp.client_name), '') is not null))[1] as client_name
                from public.client_visit_packages cvp
                join public.visit_package_plans pl on pl.id = cvp.plan_id
               where c.account_id is not null and cvp.client_id = c.account_id and pl.biz_id = p_biz_id
          ) pk on true
    ), shaped as (
        select e.key,
               case when e.account_id is not null then 'account' else 'guest' end as kind,
               coalesce(e.profile_name, e.booking_name, e.package_name) as name,
               case when e.account_id is not null
                    then coalesce(e.account_phone, public.normalize_booking_phone(e.booking_phone), e.booking_phone)
                    else e.guest_phone end as phone,
               coalesce(e.account_email, e.booking_email) as email,
               e.first_visit_at, e.last_visit_at, e.visits, e.no_shows, e.cancellations,
               e.line_spent + e.package_spent as spent,
               e.active_packages,
               e.account_id,
               e.booking_match
          from enriched e
         where not (e.account_id is not null and exists (select 1 from team_ids t where t.id = e.account_id))
           and not exists (select 1 from team_phones tp
                            where tp.phone = case when e.account_id is not null then e.account_phone else e.guest_phone end)
    ), matched as (
        select s.*
          from shaped s
         where v_raw is null
            or s.booking_match
            or s.name ilike v_pattern
            or s.email ilike v_pattern
            or (v_digits is not null and regexp_replace(coalesce(s.phone, ''), '[^0-9]', '', 'g') like '%' || v_digits || '%')
            or (v_digits_intl is not null and regexp_replace(coalesce(s.phone, ''), '[^0-9]', '', 'g') like '%' || v_digits_intl || '%')
    ), page as (
        select m.*
          from matched m
         order by case when v_sort = 'visits' then m.visits end desc nulls last,
                  case when v_sort = 'spent' then m.spent end desc nulls last,
                  m.last_visit_at desc nulls last,
                  m.first_visit_at desc nulls last,
                  m.key
         limit v_limit offset v_offset
    )
    select jsonb_build_object(
        'total', (select count(*) from matched),
        'items', coalesce((
            select jsonb_agg(jsonb_build_object(
                       'key', p.key,
                       'kind', p.kind,
                       'name', p.name,
                       'phone', p.phone,
                       'email', p.email,
                       'firstVisitAt', p.first_visit_at,
                       'lastVisitAt', p.last_visit_at,
                       'visits', p.visits,
                       'noShows', p.no_shows,
                       'cancellations', p.cancellations,
                       'spent', p.spent,
                       'activePackages', p.active_packages)
                   order by case when v_sort = 'visits' then p.visits end desc nulls last,
                            case when v_sort = 'spent' then p.spent end desc nulls last,
                            p.last_visit_at desc nulls last,
                            p.first_visit_at desc nulls last,
                            p.key)
              from page p), '[]'::jsonb))
      into v_result;

    return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- The card: step 2's answer over the merge-aware resolution + merged cards, suggestions and the managers' rights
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
    v_rows uuid[];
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
    v_merged jsonb := '[]'::jsonb;
    v_suggestions jsonb := '[]'::jsonb;
    v_has_children boolean;
    v_norm text;
    v_seen text[] := '{}'::text[];
    v_cand record;
    v_r record;
    v_cand_has_children boolean;
    v_cand_name text;
    v_cand_stats record;
begin
    select a.o_role, a.o_staff_ids, a.o_account, a.o_phone, a.o_canonical, a.o_ids, a.o_rows
      into v_role, v_staff_ids, v_account, v_phone, v_canonical, v_ids, v_rows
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

    -- Notes of the root and of every card merged into it: pinned first, then the newest; at most 200.
    select coalesce(jsonb_agg(private.client_card_note_json(n, v_actor, v_manager)
                              order by n.pinned desc, n.created_at desc, n.id), '[]'::jsonb)
      into v_notes
      from (select x.*
              from public.business_client_notes x
             where x.business_client_id = any (v_rows)
               and x.deleted_at is null
             order by x.pinned desc, x.created_at desc, x.id
             limit 200) n;

    -- Step 3, managers only: the open card's masked phone (the confirmation of a deletion names its last 4 digits).
    if v_manager then
        v_client := v_client || jsonb_build_object('maskedPhone', private.client_card_mask_phone(v_client->>'phone'));
    end if;
    -- Step 3, managers only: the cards merged into this one and «возможно, тот же клиент».
    if v_manager then
        select coalesce(jsonb_agg(jsonb_build_object(
                   'key', 'p:' || c.phone_e164,
                   'kind', 'guest',
                   'maskedPhone', private.client_card_mask_phone(c.phone_e164),
                   'mergedAt', c.merged_at,
                   'mergedByName', private.client_card_actor_name(p_biz_id, c.merged_by))
                   order by c.merged_at desc, c.id), '[]'::jsonb),
               count(*) > 0
          into v_merged, v_has_children
          from public.business_clients c
         where c.id = any (v_rows) and c.merged_into_id is not null and c.phone_e164 is not null;

        -- Up to 5 other root cards with the same normalized name that may merge with this one: the guest goes into the
        -- other card; of two guests the candidate goes into this card. A candidate that would have to be the source
        -- but has cards merged into it, and this card when it would be the source and has some, are left out.
        v_norm := private.client_card_norm_name(v_client->>'name');
        if v_norm is not null then
            for v_cand in
                select distinct x.k
                  from (select case when b.client_id is not null then 'a:' || b.client_id::text
                                    else 'p:' || public.normalize_booking_phone(b.client_phone) end as k
                          from public.bookings b
                         where b.biz_id = p_biz_id and private.client_card_norm_name(b.client_name) = v_norm
                        union
                        select 'a:' || pr.id::text
                          from public.profiles pr
                         where pr.id in (select b.client_id from public.bookings b where b.biz_id = p_biz_id and b.client_id is not null)
                           and private.client_card_norm_name(pr.full_name) = v_norm
                        union
                        select 'a:' || cvp.client_id::text
                          from public.client_visit_packages cvp
                          join public.visit_package_plans pl on pl.id = cvp.plan_id
                         where pl.biz_id = p_biz_id and cvp.client_id is not null
                           and private.client_card_norm_name(cvp.client_name) = v_norm) x
                 where x.k is not null
                 order by x.k
                 limit 30
            loop
                begin
                    select r.o_account, r.o_phone, r.o_canonical, r.o_ids, r.o_rows into v_r
                      from private.client_card_resolve(p_biz_id, v_cand.k) r;
                exception when sqlstate 'P0002' or sqlstate '22023' then
                    continue;
                end;
                if v_r.o_canonical = v_canonical or v_r.o_canonical = any (v_seen) then
                    continue;
                end if;
                v_seen := v_seen || v_r.o_canonical;
                if v_account is not null and v_r.o_account is not null then
                    continue;
                end if;
                select exists (select 1 from public.business_clients c
                                where c.id = any (v_r.o_rows) and c.merged_into_id is not null)
                  into v_cand_has_children;
                if (v_r.o_account is null and v_cand_has_children)
                   or (v_account is null and v_r.o_account is not null and v_has_children) then
                    continue;
                end if;
                select coalesce(
                           (select nullif(btrim(pr.full_name), '') from public.profiles pr where v_r.o_account is not null and pr.id = v_r.o_account),
                           (select btrim(b.client_name) from public.bookings b
                             where b.id = any (v_r.o_ids) and nullif(btrim(b.client_name), '') is not null
                             order by b.start_at desc, b.id desc limit 1),
                           (select btrim(cvp.client_name) from public.client_visit_packages cvp
                              join public.visit_package_plans pl on pl.id = cvp.plan_id
                             where v_r.o_account is not null and cvp.client_id = v_r.o_account and pl.biz_id = p_biz_id
                               and nullif(btrim(cvp.client_name), '') is not null
                             order by cvp.purchased_at desc, cvp.id desc limit 1))
                  into v_cand_name;
                if private.client_card_norm_name(v_cand_name) is distinct from v_norm then
                    continue;
                end if;
                select count(*) filter (where b.status = 'paid') as visits,
                       max(b.start_at) filter (where b.status = 'paid') as last_visit_at
                  into v_cand_stats
                  from public.bookings b
                 where b.id = any (v_r.o_ids);
                v_suggestions := v_suggestions || jsonb_build_array(jsonb_build_object(
                    'key', v_r.o_canonical,
                    'kind', case when v_r.o_account is not null then 'account' else 'guest' end,
                    'name', v_cand_name,
                    'maskedPhone', private.client_card_mask_phone(v_r.o_phone),
                    'visits', v_cand_stats.visits,
                    'lastVisitAt', v_cand_stats.last_visit_at));
                exit when jsonb_array_length(v_suggestions) >= 5;
            end loop;
        end if;
    end if;

    return jsonb_build_object(
        'timezone', v_tz,
        'viewer', jsonb_build_object('role', v_role, 'canSeeMoney', v_manager, 'canManageAllNotes', v_manager,
                                     'canMerge', v_manager, 'canDeleteGuestData', v_manager and v_account is null),
        'client', v_client,
        'summary', v_summary,
        'upcoming', v_upcoming,
        'history', v_history,
        'historyTotal', v_history_total,
        'packages', v_packages,
        'notes', v_notes,
        'merged', v_merged,
        'suggestions', v_suggestions);
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- «Важно» for a page of bookings: a merged phone's booking shows its root's pinned notes
-- ---------------------------------------------------------------------------------------------------------------

create or replace function public.business_client_pinned(p_biz_id uuid, p_booking_ids uuid[])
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
    ), routed as (
        -- step 3: a merged guest phone belongs to its root
        select k.id, k.client_id, r.client_id as root_account,
               case when k.client_id is null then coalesce(r.phone_e164, k.guest_phone) end as guest_phone
          from bk k
          left join public.business_clients g
            on k.client_id is null and g.biz_id = p_biz_id and g.client_id is null and g.anonymized_at is null
           and g.phone_e164 = k.guest_phone and g.merged_into_id is not null
          left join public.business_clients r on r.id = g.merged_into_id
    ), guest_owner as (
        -- a guest phone that is the confirmed phone of an account that is a client here belongs to that account
        select distinct on (g.phone) g.phone, u.id as account_id
          from (select distinct k.guest_phone as phone from routed k
                 where k.client_id is null and k.root_account is null and k.guest_phone is not null) g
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
               coalesce(k.client_id, k.root_account, go.account_id) as account_id,
               k.guest_phone
          from routed k
          left join guest_owner go on k.client_id is null and k.root_account is null and go.phone = k.guest_phone
    ), keyed as (
        select r.booking_id, r.account_id,
               case when r.account_id is not null
                    then (select case when u.phone_confirmed_at is not null and u.deleted_at is null
                                      then public.normalize_booking_phone(u.phone) end
                            from auth.users u where u.id = r.account_id)
                    else r.guest_phone end as phone
          from resolved r
    ), cards as (
        select k.booking_id, rows.card_id
          from keyed k
          cross join lateral unnest(private.client_card_rows(p_biz_id, k.account_id, k.phone)) as rows(card_id)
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
-- The journal (managers; site only): merged cards' rows too, the other card of a merge
-- ---------------------------------------------------------------------------------------------------------------

create or replace function public.business_client_audit_page(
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
    v_rows uuid[];
    v_total integer;
    v_items jsonb;
begin
    select a.o_rows into v_rows from private.client_card_access(p_biz_id, p_key, true) a;

    select count(*)::integer into v_total
      from public.business_client_audit a
     where a.biz_id = p_biz_id and a.business_client_id = any (v_rows);

    select coalesce(jsonb_agg(jsonb_build_object(
               'action', x.action,
               'at', x.at,
               'actorName', private.client_card_actor_name(p_biz_id, x.actor_user_id),
               'beforeBody', x.before_body,
               'afterBody', x.after_body,
               'beforePinned', x.before_pinned,
               'afterPinned', x.after_pinned,
               'otherKind', x.other_kind,
               'otherMaskedPhone', x.other_masked_phone)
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

-- ---------------------------------------------------------------------------------------------------------------
-- Merge and unmerge (owner/admin/manager)
-- ---------------------------------------------------------------------------------------------------------------

-- Merges the guest card of one key into the card of the other key; an account source with a guest target is turned
-- around (the guest always goes into the other card). -> { rootKey }.
create function public.business_client_merge(p_biz_id uuid, p_source_key text, p_target_key text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_actor uuid := auth.uid();
    v_src record;
    v_dst record;
    v_tmp record;
    v_src_row uuid;
    v_dst_row uuid;
begin
    if p_biz_id is null
       or not (coalesce(auth.role(), '') = 'service_role'
               or coalesce(public.finance_can_manage_business(v_actor, p_biz_id), false)) then
        raise exception 'CLIENT_MERGE_FORBIDDEN' using errcode = '42501';
    end if;
    -- one merge, unmerge or deletion of a business at a time
    perform pg_advisory_xact_lock(hashtextextended('business_client_merge:' || p_biz_id::text, 0));

    if private.client_card_merged_guest(p_biz_id, p_source_key) then
        raise exception using errcode = 'P0001', message = 'CLIENT_MERGE_INVALID', detail = 'source_merged';
    end if;
    if private.client_card_merged_guest(p_biz_id, p_target_key) then
        raise exception using errcode = 'P0001', message = 'CLIENT_MERGE_INVALID', detail = 'target_merged';
    end if;
    begin
        select r.o_account, r.o_phone, r.o_canonical into v_src from private.client_card_resolve(p_biz_id, p_source_key) r;
        select r.o_account, r.o_phone, r.o_canonical into v_dst from private.client_card_resolve(p_biz_id, p_target_key) r;
    exception when sqlstate 'P0002' then
        raise exception using errcode = 'P0001', message = 'CLIENT_MERGE_INVALID', detail = 'not_found';
    end;
    if v_src.o_canonical = v_dst.o_canonical then
        raise exception using errcode = 'P0001', message = 'CLIENT_MERGE_INVALID', detail = 'same_card';
    end if;
    if v_src.o_account is not null and v_dst.o_account is not null then
        raise exception using errcode = 'P0001', message = 'CLIENT_MERGE_INVALID', detail = 'account_pair';
    end if;
    if v_src.o_account is not null then
        v_tmp := v_src;
        v_src := v_dst;
        v_dst := v_tmp;
    end if;

    -- the source: the guest row of its phone (created if it carried no notes yet)
    insert into public.business_clients (biz_id, phone_e164, created_by)
    values (p_biz_id, v_src.o_phone, v_actor)
    on conflict (biz_id, phone_e164) where client_id is null and phone_e164 is not null do nothing;
    select c.id into v_src_row
      from public.business_clients c
     where c.biz_id = p_biz_id and c.client_id is null and c.phone_e164 = v_src.o_phone
     for update;
    if exists (select 1 from public.business_clients k where k.merged_into_id = v_src_row and k.anonymized_at is null) then
        raise exception using errcode = 'P0001', message = 'CLIENT_MERGE_INVALID', detail = 'source_has_children';
    end if;

    -- the target: the account's row, else the guest row of its phone
    if v_dst.o_account is not null then
        insert into public.business_clients (biz_id, client_id, created_by)
        values (p_biz_id, v_dst.o_account, v_actor)
        on conflict (biz_id, client_id) where client_id is not null do nothing;
        select c.id into v_dst_row from public.business_clients c where c.biz_id = p_biz_id and c.client_id = v_dst.o_account;
    else
        insert into public.business_clients (biz_id, phone_e164, created_by)
        values (p_biz_id, v_dst.o_phone, v_actor)
        on conflict (biz_id, phone_e164) where client_id is null and phone_e164 is not null do nothing;
        select c.id into v_dst_row
          from public.business_clients c
         where c.biz_id = p_biz_id and c.client_id is null and c.phone_e164 = v_dst.o_phone;
    end if;

    update public.business_clients c
       set merged_into_id = v_dst_row, merged_at = now(), merged_by = v_actor
     where c.id = v_src_row;

    insert into public.business_client_audit (biz_id, business_client_id, actor_user_id, action, other_kind, other_masked_phone)
    values (p_biz_id, v_src_row, v_actor, 'card_merged',
            case when v_dst.o_account is not null then 'account' else 'guest' end,
            case when v_dst.o_account is null then private.client_card_mask_phone(v_dst.o_phone) end),
           (p_biz_id, v_dst_row, v_actor, 'card_merged', 'guest', private.client_card_mask_phone(v_src.o_phone));

    return jsonb_build_object('rootKey', v_dst.o_canonical);
end;
$$;

-- Unmerges the guest card of a merged key: it stands alone again with its own bookings and the notes written on it
-- before the merge. -> { ok, rootKey } (the card it was merged into).
create function public.business_client_unmerge(p_biz_id uuid, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_actor uuid := auth.uid();
    v_key text := btrim(coalesce(p_key, ''));
    v_row public.business_clients;
    v_root public.business_clients;
    v_root_key text;
begin
    if p_biz_id is null
       or not (coalesce(auth.role(), '') = 'service_role'
               or coalesce(public.finance_can_manage_business(v_actor, p_biz_id), false)) then
        raise exception 'CLIENT_MERGE_FORBIDDEN' using errcode = '42501';
    end if;
    if not (v_key ~ '^p:\+[1-9][0-9]{7,14}$') then
        raise exception 'CLIENT_CARD_BAD_KEY' using errcode = '22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('business_client_merge:' || p_biz_id::text, 0));

    select c.* into v_row
      from public.business_clients c
     where c.biz_id = p_biz_id and c.client_id is null and c.anonymized_at is null
       and c.phone_e164 = substr(v_key, 3) and c.merged_into_id is not null
     for update;
    if not found then
        raise exception using errcode = 'P0001', message = 'CLIENT_MERGE_INVALID', detail = 'not_found';
    end if;
    select c.* into v_root from public.business_clients c where c.id = v_row.merged_into_id;

    update public.business_clients c
       set merged_into_id = null, merged_at = null, merged_by = null
     where c.id = v_row.id;

    insert into public.business_client_audit (biz_id, business_client_id, actor_user_id, action, other_kind, other_masked_phone)
    values (p_biz_id, v_row.id, v_actor, 'card_unmerged',
            case when v_root.client_id is not null then 'account' else 'guest' end,
            case when v_root.client_id is null then private.client_card_mask_phone(v_root.phone_e164) end),
           (p_biz_id, v_root.id, v_actor, 'card_unmerged', 'guest', private.client_card_mask_phone(v_row.phone_e164));

    v_root_key := case when v_root.client_id is not null then 'a:' || v_root.client_id::text else 'p:' || v_root.phone_e164 end;
    -- the root key as the card opens it (a guest root may be an account's confirmed phone)
    begin
        select r.o_canonical into v_root_key from private.client_card_resolve(p_biz_id, v_root_key) r;
    exception when sqlstate 'P0002' or sqlstate '22023' then
        null;
    end;
    return jsonb_build_object('ok', true, 'rootKey', v_root_key);
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- A guest's data deletion on their request (owner/admin/manager; guest root cards only)
-- ---------------------------------------------------------------------------------------------------------------

-- Within this business, for the root phone and every phone merged into it: bookings lose name (the deleted-client
-- marker), phone and e-mail; their reviews lose the author phone; walk-in tickets lose the phone; shift lines of
-- those bookings lose the typed name (the same marker); notes are deleted; the cards are anonymised; one journal row
-- guest_data_deleted; their unsent message payloads and review / return-reminder links go too. Refused with
-- CLIENT_DELETE_HAS_UPCOMING while a booking of them is still ahead (hold/confirmed). p_confirm_last4: the last 4
-- digits of the root phone. Repeating it for a key whose data is gone
-- returns zeros. -> { bookings, reviews, queue, notes } (rows changed).
create function public.business_client_delete_guest_data(p_biz_id uuid, p_key text, p_confirm_last4 text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_actor uuid := auth.uid();
    v_key text := btrim(coalesce(p_key, ''));
    v_confirm text := btrim(coalesce(p_confirm_last4, ''));
    v_marker constant text := 'Удалённый пользователь';
    v_r record;
    v_root_row uuid;
    v_cards uuid[];
    v_bookings integer := 0;
    v_reviews integer := 0;
    v_queue integer := 0;
    v_notes integer := 0;
begin
    if p_biz_id is null
       or not (coalesce(auth.role(), '') = 'service_role'
               or coalesce(public.finance_can_manage_business(v_actor, p_biz_id), false)) then
        raise exception 'CLIENT_CARD_FORBIDDEN' using errcode = '42501';
    end if;
    if v_confirm !~ '^[0-9]{4}$' then
        raise exception 'CLIENT_DELETE_CONFIRM_MISMATCH' using errcode = '22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('business_client_merge:' || p_biz_id::text, 0));

    begin
        select r.o_account, r.o_phone, r.o_canonical, r.o_ids, r.o_rows, r.o_phones into v_r
          from private.client_card_resolve(p_biz_id, v_key) r;
    exception when sqlstate 'P0002' then
        -- already deleted (no booking carries the phone any more): nothing left to do
        if v_key ~ '^p:\+[1-9][0-9]{7,14}$' and right(v_key, 4) = v_confirm then
            return jsonb_build_object('bookings', 0, 'reviews', 0, 'queue', 0, 'notes', 0);
        end if;
        raise;
    end;
    if v_r.o_account is not null then
        raise exception 'CLIENT_DELETE_NOT_GUEST' using errcode = 'P0001';
    end if;
    if right(v_r.o_phone, 4) <> v_confirm then
        raise exception 'CLIENT_DELETE_CONFIRM_MISMATCH' using errcode = '22023';
    end if;
    -- Lead decision A: not while the guest (root or a merged phone) still has a visit ahead here; cancel it first.
    if exists (select 1 from public.bookings b
                where b.id = any (v_r.o_ids) and b.status in ('hold', 'confirmed') and b.start_at > now()) then
        raise exception 'CLIENT_DELETE_HAS_UPCOMING' using errcode = 'P0001';
    end if;

    -- the journal row needs the root card
    insert into public.business_clients (biz_id, phone_e164, created_by)
    values (p_biz_id, v_r.o_phone, v_actor)
    on conflict (biz_id, phone_e164) where client_id is null and phone_e164 is not null do nothing;
    select c.id into v_root_row
      from public.business_clients c
     where c.biz_id = p_biz_id and c.client_id is null and c.anonymized_at is null and c.phone_e164 = v_r.o_phone;
    v_cards := array(select distinct x from unnest(v_r.o_rows || v_root_row) x where x is not null);

    select count(*)::integer into v_notes
      from public.business_client_notes n
     where n.business_client_id = any (v_cards) and n.deleted_at is null;

    update public.bookings b
       set client_name = v_marker, client_phone = null, client_email = null
     where b.id = any (v_r.o_ids) and b.client_id is null;
    get diagnostics v_bookings = row_count;

    update public.reviews rv
       set guest_phone = null
     where rv.booking_id = any (v_r.o_ids) and rv.client_id is null and rv.guest_phone is not null;
    get diagnostics v_reviews = row_count;

    update public.walk_in_queue_entries e
       set client_phone_e164 = null
     where e.biz_id = p_biz_id and e.client_phone_e164 = any (v_r.o_phones);
    get diagnostics v_queue = row_count;

    -- Unsent messages of those bookings (lead decision B): events not under a live worker lease lose their prepared
    -- payloads (prune_booking_notifications' rule) and a queued one becomes obsolete. A sent event keeps its row (no
    -- payload). An event a worker holds right now (lease <= 300 s) is left to finish; the 30-day prune removes it.
    with ev as (
        select o.id from public.booking_notification_outbox o
         where o.booking_id = any (v_r.o_ids)
           and o.payloads_pruned_at is null
           and (o.status <> 'processing' or o.lease_until <= now())
         for update skip locked
    ), dropped as (
        delete from public.booking_notification_deliveries d using ev where d.event_id = ev.id
    )
    update public.booking_notification_outbox o
       set payloads_pruned_at = now(),
           status = case when o.status in ('pending', 'processing') then 'obsolete' else o.status end,
           completed_at = coalesce(o.completed_at, now()),
           last_error_code = case when o.status in ('pending', 'processing') then 'client_data_deleted' else o.last_error_code end,
           lease_token = null, lease_until = null
      from ev where o.id = ev.id;
    -- Review and return-reminder links of those bookings stop working (they would show the booking and invite a review
    -- that can no longer be attributed). The opt-out lists stay: they are the person's own «do not contact» choice.
    delete from public.review_request_tokens t where t.booking_id = any (v_r.o_ids);
    delete from public.return_reminder_tokens t where t.booking_id = any (v_r.o_ids);

    -- Shift lines of those bookings keep their money and lose the typed name, closed shifts included. The item
    -- triggers honour a transaction-local flag naming this business (lock_shift_for_item_write lets exactly this
    -- change through without the closed-shift check; log_shift_items_trigger logs it without the old name), so no
    -- trigger is switched off and no table lock is taken. Open shifts get their ledger revision bumped by the lock
    -- trigger so a stale draft cannot write the name back. Earlier finance log rows keep their text (accounting).
    perform set_config('kezek.client_data_erasure', p_biz_id::text, true);
    update public.staff_shift_items i
       set client_name = v_marker
     where i.booking_id = any (v_r.o_ids) and i.client_name is distinct from v_marker;
    perform set_config('kezek.client_data_erasure', '', true);

    -- the cards: notes deleted, journal texts and masked phones erased, phone and merge cleared
    delete from public.business_client_notes n where n.business_client_id = any (v_cards);
    update public.business_client_audit a
       set before_body = null, after_body = null, other_masked_phone = null
     where a.business_client_id = any (v_cards)
       and (a.before_body is not null or a.after_body is not null or a.other_masked_phone is not null);
    update public.business_clients c
       set anonymized_at = now(), client_id = null, phone_e164 = null,
           merged_into_id = null, merged_at = null, merged_by = null
     where c.id = any (v_cards);
    insert into public.business_client_audit (biz_id, business_client_id, actor_user_id, action)
    values (p_biz_id, v_root_row, v_actor, 'guest_data_deleted');

    return jsonb_build_object('bookings', v_bookings, 'reviews', v_reviews, 'queue', v_queue, 'notes', v_notes);
end;
$$;

revoke all on function public.business_client_merge(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.business_client_merge(uuid, text, text) to authenticated, service_role;
revoke all on function public.business_client_unmerge(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.business_client_unmerge(uuid, text) to authenticated, service_role;
revoke all on function public.business_client_delete_guest_data(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.business_client_delete_guest_data(uuid, text, text) to authenticated, service_role;
revoke all on function public.business_clients_page(uuid, text, text, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.business_clients_page(uuid, text, text, integer, integer) to authenticated, service_role;
revoke all on function public.business_client_card(uuid, text, integer, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.business_client_card(uuid, text, integer, integer, text) to authenticated, service_role;
revoke all on function public.business_client_pinned(uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.business_client_pinned(uuid, uuid[]) to authenticated, service_role;
revoke all on function public.business_client_audit_page(uuid, text, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.business_client_audit_page(uuid, text, integer, integer) to authenticated, service_role;

comment on function public.business_clients_page(uuid, text, text, integer, integer) is
    'Client card: the clients of a business (accounts by client_id, guests by normalized phone, merged guest phones under their root) with visits, no-shows, cancellations, spent and active packages; owner/admin/manager or platform admin. 20261228110000.';
comment on function public.business_client_card(uuid, text, integer, integer, text) is
    'Client card: one client of a business by key a:<user id> | p:<E.164> (a merged guest key opens its root), with summary, visits, packages, notes and, for managers, merged cards and same-name suggestions; masters of this client see their own amounts only. 20261228110000.';
comment on function public.business_client_pinned(uuid, uuid[]) is
    'Client card notes: pinned («Важно») notes of the clients of up to 200 bookings (merged phones under their root); masters only for their own bookings. 20261228110000.';
comment on function public.business_client_audit_page(uuid, text, integer, integer) is
    'Client card: the journal of a client (notes, merges, deletions) incl. the cards merged into it, newest first; owner/admin/manager/platform admin. 20261228110000.';
comment on function public.business_client_merge(uuid, text, text) is
    'Client card step 3: merge a guest card into another card of the business (no account pairs, no chains); owner/admin/manager; journal card_merged on both. 20261228110000.';
comment on function public.business_client_unmerge(uuid, text) is
    'Client card step 3: unmerge a merged guest card; owner/admin/manager; journal card_unmerged on both. 20261228110000.';
comment on function public.business_client_delete_guest_data(uuid, text, text) is
    'Client card step 3: erase a guest''s contacts in the business (bookings, reviews, queue, shift line names, unsent message payloads, review/return links), delete notes, anonymise cards; refused while a visit is ahead; irreversible; owner/admin/manager; journal guest_data_deleted. 20261228110000.';

commit;
