-- Ratings v2, part 3a (docs/RATINGS_V2.md §3 «Специальности»): masters are ranked per specialty.
--
--   * public.specialties (slug, name_ru, name_ky, name_en, sort): hair, barber, nails, brows_lashes,
--     cosmetology, massage, makeup, other. Public reference data: anon and authenticated may read it
--     (RLS on, a read-all policy; 20261119030000 closed the default privileges, so the grant is explicit).
--   * services.specialty_id (nullable, on delete set null): the owner picks it in the service form, one
--     value per service group (the copies with one name_ru), like the audience. When the column is added,
--     existing services are filled by keywords in name_ru (barber and brows/lashes are matched before
--     hair, so «Стрижка бороды» is barber and «Окрашивание бровей» brows_lashes); anything else stays NULL.
--   * update_service_group gets p_specialty (NULL keeps, '' clears, else a slug; an unknown slug raises
--     INVALID_SPECIALTY); the eleven-argument signature is dropped and the grants restated (service role
--     only). A branch the edit adds gets the group's specialty.
--
-- Rollback: drop function public.update_service_group(... text, text) and restore it from
-- 20261209090000_audience_split.sql; alter table public.services drop column specialty_id;
-- drop table public.specialties. Re-running this file changes nothing (the backfill runs only when the
-- column is added).
begin;

set local lock_timeout = '5s';

create table if not exists public.specialties (
    id uuid primary key default gen_random_uuid(),
    slug text not null unique check (slug ~ '^[a-z_]{2,40}$'),
    name_ru text not null,
    name_ky text not null,
    name_en text not null,
    sort integer not null default 0,
    created_at timestamptz not null default now()
);

comment on table public.specialties is 'Master specialties of the rankings (docs/RATINGS_V2.md §3); services.specialty_id points here.';

insert into public.specialties (slug, name_ru, name_ky, name_en, sort) values
    ('hair', 'Парикмахер', 'Чач тарач', 'Hairdresser', 10),
    ('barber', 'Барбер', 'Барбер', 'Barber', 20),
    ('nails', 'Маникюр и педикюр', 'Маникюр жана педикюр', 'Manicure and pedicure', 30),
    ('brows_lashes', 'Брови и ресницы', 'Каш жана кирпик', 'Brows and lashes', 40),
    ('cosmetology', 'Косметолог', 'Косметолог', 'Cosmetologist', 50),
    ('massage', 'Массаж', 'Массаж', 'Massage', 60),
    ('makeup', 'Визажист', 'Визажист', 'Makeup artist', 70),
    ('other', 'Другое', 'Башка', 'Other', 100)
on conflict (slug) do nothing;

alter table public.specialties enable row level security;
drop policy if exists specialties_public_read on public.specialties;
create policy specialties_public_read on public.specialties for select to anon, authenticated using (true);
revoke all on table public.specialties from public, anon, authenticated;
grant select on table public.specialties to anon, authenticated;
grant all on table public.specialties to service_role;

do $backfill$
begin
    if not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'services' and column_name = 'specialty_id') then
        alter table public.services add column specialty_id uuid references public.specialties(id) on delete set null;
        update public.services s
           set specialty_id = sp.id
          from public.specialties sp
         where sp.slug = case
                when s.name_ru ~* '(бород|барбер|fade|фейд)' then 'barber'
                when s.name_ru ~* '(бров|ресниц)' then 'brows_lashes'
                when s.name_ru ~* '(маник|педик|ногт)' then 'nails'
                when s.name_ru ~* '(чистк|пилинг|уход за лиц)' then 'cosmetology'
                when s.name_ru ~* 'массаж' then 'massage'
                when s.name_ru ~* 'макияж' then 'makeup'
                when s.name_ru ~* '(стрижк|окраш|уклад)' then 'hair'
            end;
    end if;
end
$backfill$;

create index if not exists services_specialty_id_idx on public.services (specialty_id) where specialty_id is not null;

comment on column public.services.specialty_id is 'The master rankings'' specialty of the service (docs/RATINGS_V2.md §3); same value in every copy of the group (one name_ru). NULL = not counted.';

drop function if exists public.update_service_group(uuid, uuid, uuid[], text, text, text, integer, numeric, numeric, boolean, text);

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
    p_audience text default null,
    p_specialty text default null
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
    v_specialty uuid;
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
    select name_ru, audience, specialty_id into v_name, v_audience, v_specialty from public.services where id = p_service_id and biz_id = p_biz_id;
    if not found then
        raise exception using errcode = '42501', message = 'SERVICE_FORBIDDEN';
    end if;
    if p_audience is not null and p_audience not in ('women', 'men', 'all') then
        raise exception using errcode = '22023', message = 'INVALID_AUDIENCE';
    end if;
    v_audience := coalesce(p_audience, v_audience);
    -- The master rankings' specialty (docs/RATINGS_V2.md §3): NULL keeps it, '' clears it, else a slug.
    if p_specialty = '' then
        v_specialty := null;
    elsif p_specialty is not null then
        select id into v_specialty from public.specialties where slug = p_specialty;
        if not found then
            raise exception using errcode = '22023', message = 'INVALID_SPECIALTY';
        end if;
    end if;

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
           price_from = p_price_from, price_to = p_price_to, active = p_active, audience = v_audience,
           specialty_id = v_specialty
     where biz_id = p_biz_id and name_ru = v_name and branch_id = any(v_keep);
    get diagnostics v_updated = row_count;

    insert into public.services (biz_id, branch_id, name_ru, name_ky, name_en, duration_min, price_from, price_to, active, audience, specialty_id)
    select p_biz_id, b, p_name_ru, p_name_ky, p_name_en, p_duration_min, p_price_from, p_price_to, p_active, v_audience, v_specialty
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

revoke all on function public.update_service_group(uuid, uuid, uuid[], text, text, text, integer, numeric, numeric, boolean, text, text)
    from public, anon, authenticated;
grant execute on function public.update_service_group(uuid, uuid, uuid[], text, text, text, integer, numeric, numeric, boolean, text, text)
    to service_role;

commit;
