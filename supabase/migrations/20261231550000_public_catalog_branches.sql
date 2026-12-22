-- The branches of the public catalog in one call (audit 2026-12-21, A8; docs/OPERATIONS.md «Каталог одним запросом»).
-- The map and «nearby» read the bookable ids (public_bookable_business_ids[_for]) and then put every id into the
-- URL of the branch request (`biz_id=in.(...)`), which hits the URL length limit with a few hundred businesses.
-- This function returns the same rows as `branches` rows, so PostgREST still embeds the business and applies the
-- coordinate filters, the order and the page to its answer. The filters on the business (category, city) are
-- arguments: PostgREST does not filter a function's answer by an embedded table's column.
--
-- SECURITY INVOKER: the caller's RLS applies exactly as for the table read it replaces.
-- New function only; nothing existing changes. Idempotent.
--
-- Rollback: drop function public.public_catalog_branches(text, text, text); (the site then needs the previous build).

create or replace function public.public_catalog_branches(
    p_audience text default null,
    p_cat text default null,
    p_city text default null)
returns setof public.branches
language sql
stable
security invoker
set search_path = ''
as $$
    with ids as (
        select unnest(case when p_audience is null then public.public_bookable_business_ids()
                           else public.public_bookable_business_ids_for(p_audience) end) as id
    )
    select br.*
    from public.branches br
    join ids on ids.id = br.biz_id
    join public.businesses b on b.id = br.biz_id and b.is_approved = true
    where (nullif(p_cat, '') is null or b.categories @> array[p_cat])
      and (nullif(p_city, '') is null or b.city_id::text = p_city)
      and br.is_active = true and br.lat is not null and br.lon is not null;
$$;

comment on function public.public_catalog_branches(text, text, text) is
    'Audit A8: active branches with coordinates of the businesses a client can book for the side (map, nearby).';
revoke all on function public.public_catalog_branches(text, text, text) from public;
grant execute on function public.public_catalog_branches(text, text, text) to anon, authenticated, service_role;
