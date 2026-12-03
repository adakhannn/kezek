-- «Для кого»: salons and services for women, for men or for everyone (owner decision of 3 December
-- 2026, docs/AUDIENCE_SPLIT.md). A client picks a side (women or men) and the catalog, the map, the
-- nearby list and the business page show only what fits; the choice is a visibility filter, never a
-- booking rule, and masters, owners and the front desk keep seeing everything.
--
--   * businesses.audience (women | men | all, default all): who the salon is for as a whole.
--   * services.audience (women | men | all, default all): who the service is for; it counts only when
--     the salon is `all`. The effective audience of a service is the salon's when that is not `all`,
--     else the service's. The copies of one service (one name_ru in several branches) always carry
--     the same value: the create route writes it into every row, update_service_group into the group.
--   * profiles.audience (women | men | NULL): the signed-in client's choice; NULL = not chosen yet,
--     everything is shown. Written by POST /api/profile/audience with the service role on the caller's
--     own row; the existing "Users can update own profile" policy is unchanged (as preferred_locale).
--
-- Existing rows get `all`: nobody loses anything. businesses has column-level SELECT for anon
-- (20261117150000) and authenticated (20261117170000), so the new column is granted to both like
-- description/logo_url (20261130090100); services and profiles keep their table-level privileges.
--
-- public_bookable_business_ids_for(p_audience) is the catalog list for one side: the bookable businesses
-- (public_bookable_business_ids, 20261130090000) that have at least one active service whose effective
-- audience is that side or `all`. NULL answers the plain bookable list. SECURITY DEFINER for the same
-- reason as the bookable rule: it answers only ids the catalog shows anyway.
--
-- update_service_group gets p_audience (NULL = keep): the old ten-argument signature is dropped and the
-- grants are restated (service role only). A branch the edit adds gets the group's audience.
--
-- Rollback: drop function public.public_bookable_business_ids_for(text); restore update_service_group
-- from 20261119130000 (drop the eleven-argument one first); alter table ... drop column audience on
-- businesses, services and profiles. Re-running this file changes nothing.
begin;

set local lock_timeout = '5s';

alter table public.businesses add column if not exists audience text not null default 'all';
alter table public.businesses drop constraint if exists businesses_audience_check;
alter table public.businesses add constraint businesses_audience_check check (audience in ('women', 'men', 'all'));

alter table public.services add column if not exists audience text not null default 'all';
alter table public.services drop constraint if exists services_audience_check;
alter table public.services add constraint services_audience_check check (audience in ('women', 'men', 'all'));

alter table public.profiles add column if not exists audience text null;
alter table public.profiles drop constraint if exists profiles_audience_check;
alter table public.profiles add constraint profiles_audience_check check (audience in ('women', 'men'));

grant select (audience) on table public.businesses to anon, authenticated;

comment on column public.businesses.audience is 'Who the salon is for: women, men or all (docs/AUDIENCE_SPLIT.md). Clients who chose the other side do not see it in the catalog.';
comment on column public.services.audience is 'Who the service is for: women, men or all; counts only when the salon is all. Same value in every copy of the group (one name_ru).';
comment on column public.profiles.audience is 'The client''s catalog side: women or men; NULL = not chosen, everything is shown. Written by POST /api/profile/audience.';

create or replace function public.public_bookable_business_ids_for(p_audience text)
returns uuid[]
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    if p_audience is null then
        return public.public_bookable_business_ids();
    end if;
    if p_audience not in ('women', 'men') then
        raise exception using errcode = '22023', message = 'INVALID_AUDIENCE';
    end if;
    return (
        select coalesce(array_agg(b.id order by b.id), '{}'::uuid[])
        from public.businesses b
        where b.id = any(public.public_bookable_business_ids())
          and exists (
              select 1
              from public.services s
              where s.biz_id = b.id
                and s.active is true
                and (case when b.audience = 'all' then s.audience else b.audience end) in (p_audience, 'all')
          )
    );
end;
$$;

comment on function public.public_bookable_business_ids_for(text) is
    'The catalog list for one side (women or men): bookable businesses with an active service whose effective audience is that side or all. NULL = public_bookable_business_ids().';

revoke all on function public.public_bookable_business_ids_for(text) from public;
grant execute on function public.public_bookable_business_ids_for(text) to anon, authenticated, service_role;

drop function if exists public.update_service_group(uuid, uuid, uuid[], text, text, text, integer, numeric, numeric, boolean);

create or replace function public.update_service_group(
    p_biz_id uuid,
    p_service_id uuid,
    p_branch_ids uuid[],
    p_name_ru text,
    p_name_ky text,
    p_name_en text,
    p_duration_min integer,
    p_price_from numeric,
    p_price_to numeric,
    p_active boolean,
    p_audience text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set lock_timeout = '5s'
as $$
declare
    v_name text;
    v_audience text;
    v_branches uuid[];
    v_missing uuid[];
    v_keep uuid[];
    v_remove uuid[];
    v_add uuid[];
    v_busy text[];
    v_copy uuid;
    v_updated integer := 0;
    v_deleted integer := 0;
    v_archived integer := 0;
begin
    select name_ru, audience into v_name, v_audience from public.services where id = p_service_id and biz_id = p_biz_id;
    if not found then
        raise exception using errcode = '42501', message = 'SERVICE_FORBIDDEN';
    end if;
    if p_audience is not null and p_audience not in ('women', 'men', 'all') then
        raise exception using errcode = '22023', message = 'INVALID_AUDIENCE';
    end if;
    v_audience := coalesce(p_audience, v_audience);

    select array_agg(distinct b) into v_branches from unnest(p_branch_ids) b where b is not null;
    if v_branches is null then
        raise exception using errcode = '22023', message = 'SERVICE_BRANCH_REQUIRED';
    end if;
    select array_agg(b order by b) into v_missing from unnest(v_branches) b
     where not exists (select 1 from public.branches br where br.id = b and br.biz_id = p_biz_id);
    if v_missing is not null then
        raise exception using errcode = '42501', message = 'SERVICE_BRANCH_FORBIDDEN', detail = array_to_string(v_missing, ',');
    end if;

    -- The group as the editor shows it: every copy of the business with the edited row's name.
    -- Concurrent edits of one service, and bookings checking a copy, wait for this transaction.
    perform 1 from public.services where biz_id = p_biz_id and name_ru = v_name order by id for update;

    select coalesce(array_agg(distinct branch_id) filter (where branch_id = any(v_branches)), '{}'),
           coalesce(array_agg(distinct branch_id) filter (where not branch_id = any(v_branches)), '{}')
      into v_keep, v_remove
      from public.services
     where biz_id = p_biz_id and name_ru = v_name;
    select coalesce(array_agg(b order by b), '{}') into v_add from unnest(v_branches) b where not b = any(v_keep);

    -- A removed copy with future bookings blocks the whole edit: nothing is saved.
    select array_agg(distinct coalesce(br.name, s.branch_id::text) order by coalesce(br.name, s.branch_id::text))
      into v_busy
      from public.services s
      left join public.branches br on br.id = s.branch_id
     where s.biz_id = p_biz_id and s.name_ru = v_name and s.branch_id = any(v_remove)
       and (exists (select 1 from public.bookings bk
                     where bk.service_id = s.id and bk.start_at >= now() and bk.status <> 'cancelled')
            or exists (select 1 from public.booking_services bs join public.bookings bk on bk.id = bs.booking_id
                        where bs.service_id = s.id and bk.start_at >= now() and bk.status <> 'cancelled'));
    if v_busy is not null then
        raise exception using errcode = 'P0001', message = 'SERVICE_BRANCH_HAS_FUTURE_BOOKINGS', detail = array_to_string(v_busy, ', ');
    end if;

    update public.services
       set name_ru = p_name_ru, name_ky = p_name_ky, name_en = p_name_en, duration_min = p_duration_min,
           price_from = p_price_from, price_to = p_price_to, active = p_active, audience = v_audience
     where biz_id = p_biz_id and name_ru = v_name and branch_id = any(v_keep);
    get diagnostics v_updated = row_count;

    insert into public.services (biz_id, branch_id, name_ru, name_ky, name_en, duration_min, price_from, price_to, active, audience)
    select p_biz_id, b, p_name_ru, p_name_ky, p_name_en, p_duration_min, p_price_from, p_price_to, p_active, v_audience
      from unnest(v_add) b;

    for v_copy in
        select id from public.services
         where biz_id = p_biz_id and name_ru = v_name and branch_id = any(v_remove)
         order by id
    loop
        -- History and sold packages keep the copy: it is switched off instead (DB-14).
        if exists (select 1 from public.visit_package_plans where service_id = v_copy) then
            update public.services set active = false where id = v_copy;
            v_archived := v_archived + 1;
            continue;
        end if;
        begin
            delete from public.services where id = v_copy;
            v_deleted := v_deleted + 1;
        exception when foreign_key_violation then
            update public.services set active = false where id = v_copy;
            v_archived := v_archived + 1;
        end;
    end loop;

    return jsonb_build_object('updated', v_updated, 'added', cardinality(v_add), 'deleted', v_deleted, 'archived', v_archived);
end;
$$;

revoke all on function public.update_service_group(uuid, uuid, uuid[], text, text, text, integer, numeric, numeric, boolean, text)
    from public, anon, authenticated;
grant execute on function public.update_service_group(uuid, uuid, uuid[], text, text, text, integer, numeric, numeric, boolean, text)
    to service_role;

commit;
