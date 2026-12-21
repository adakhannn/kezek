-- The public catalog in one call (audit 2026-12-21, A8; docs/OPERATIONS.md «Каталог одним запросом»).
-- The website home and GET /api/mobile/businesses read the bookable ids (public_bookable_business_ids[_for]) and
-- then put every id into the URL of the next PostgREST request (`id=in.(...)`, `biz_id=in.(...)`); with a few
-- hundred businesses that hits the URL length limit. These two functions do the same filtering in SQL:
--
--   * public_catalog_businesses: bookable for the side, approved, search by name/address (ILIKE, %/_/\ escaped,
--     at most 100 characters, as publicBusinessSearchFilter), category, specialty (an active service of it at an
--     active branch whose effective audience — the salon's unless it is `all`, then the service's — is the side
--     or `all`), sorted by rating (rating desc nulls last, review count desc, name) or by name, one page
--     (limit 1..50); answers {"total": n, "rows": [...]}.
--   * public_specialty_counts: specialties (not `other`) with at least one such business, salon count, by sort.
--
-- SECURITY INVOKER: the caller's RLS applies exactly as for the table reads they replace (anon reads public rows).
-- New functions only; nothing existing changes. Idempotent.
--
-- Rollback: drop function public.public_catalog_businesses(text, text, text, text, text, integer, integer);
--           drop function public.public_specialty_counts(text); (the apps then need the previous build).

create or replace function public.public_catalog_businesses(
    p_audience text default null,
    p_q text default null,
    p_cat text default null,
    p_specialty text default null,
    p_order text default 'rating',
    p_limit integer default 20,
    p_offset integer default 0)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
    with ids as (
        select unnest(case when p_audience is null then public.public_bookable_business_ids()
                           else public.public_bookable_business_ids_for(p_audience) end) as id
    ), pattern as (
        select case when nullif(pg_catalog.btrim(coalesce(p_q, '')), '') is null then null
                    else '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
                             pg_catalog.left(pg_catalog.btrim(p_q), 100), '\', '\\'), '%', '\%'), '_', '\_') || '%'
               end as p
    ), matched as (
        select b.id, b.slug, b.name, b.address, b.phones, b.categories, b.review_avg,
               coalesce(b.review_count, 0) as review_count, b.logo_url, b.cover_url, b.audience
        from public.businesses b
        join ids on ids.id = b.id
        cross join pattern
        where b.is_approved = true
          and (pattern.p is null or b.name ilike pattern.p or b.address ilike pattern.p)
          and (nullif(p_cat, '') is null or b.categories @> array[p_cat])
          and (nullif(p_specialty, '') is null or exists (
                select 1
                from public.services s
                join public.specialties sp on sp.id = s.specialty_id
                join public.branches br on br.id = s.branch_id
                where s.biz_id = b.id and s.active = true and br.is_active = true and sp.slug = p_specialty
                  and (p_audience is null
                       or (case when coalesce(b.audience, 'all') = 'all' then coalesce(s.audience, 'all')
                                else b.audience end) in (p_audience, 'all'))))
    ), page as (
        select m.*,
               row_number() over (order by
                   case when p_order = 'name' then null else m.review_avg end desc nulls last,
                   case when p_order = 'name' then null else m.review_count end desc,
                   m.name, m.id) as position
        from matched m
    )
    select jsonb_build_object(
        'total', (select count(*) from matched),
        'rows', coalesce((
            select jsonb_agg(to_jsonb(p) - 'position' order by p.position)
            from page p
            where p.position > greatest(coalesce(p_offset, 0), 0)
              and p.position <= greatest(coalesce(p_offset, 0), 0) + greatest(least(coalesce(p_limit, 20), 50), 1)
        ), '[]'::jsonb));
$$;

comment on function public.public_catalog_businesses(text, text, text, text, text, integer, integer) is
    'Audit A8: one page of the public catalog (bookable, approved, search, category, specialty, side) and the total.';
revoke all on function public.public_catalog_businesses(text, text, text, text, text, integer, integer) from public;
grant execute on function public.public_catalog_businesses(text, text, text, text, text, integer, integer)
    to anon, authenticated, service_role;

create or replace function public.public_specialty_counts(p_audience text default null)
returns table (slug text, salon_count bigint)
language sql
stable
security invoker
set search_path = ''
as $$
    with ids as (
        select unnest(case when p_audience is null then public.public_bookable_business_ids()
                           else public.public_bookable_business_ids_for(p_audience) end) as id
    )
    select sp.slug::text, count(distinct s.biz_id)
    from public.services s
    join ids on ids.id = s.biz_id
    join public.specialties sp on sp.id = s.specialty_id
    join public.branches br on br.id = s.branch_id
    join public.businesses b on b.id = s.biz_id
    where s.active = true and br.is_active = true and sp.slug <> 'other'
      and (p_audience is null
           or (case when coalesce(b.audience, 'all') = 'all' then coalesce(s.audience, 'all') else b.audience end)
              in (p_audience, 'all'))
    group by sp.slug, sp.sort
    order by coalesce(sp.sort, 0), sp.slug;
$$;

comment on function public.public_specialty_counts(text) is
    'Audit A8: specialties (not other) with at least one bookable business for the side, and how many.';
revoke all on function public.public_specialty_counts(text) from public;
grant execute on function public.public_specialty_counts(text) to anon, authenticated, service_role;
