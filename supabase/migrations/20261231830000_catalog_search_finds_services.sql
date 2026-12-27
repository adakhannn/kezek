-- The search of the catalogue finds what its field promises, «Название, услуга, адрес» (docs/BUGS.md, B-088).
--
-- public_catalog_businesses compared the query only with the name and the address of the business: «стрижка» found nothing though the field gives it as an
-- example, and neither did the street of a branch. The site (home page, search sheet) and the app call the same function.
--
--   * The query is cut into words (the first eight). A business fits when every word is found in its name, address or category, in the name or the address of
--     an active branch, or in the name or the specialty of an active service of such a branch, in any of the three languages. Services are only those the
--     chosen side can take, by the same rule as p_specialty.
--   * A word is found anywhere in the text as it is, and by its stem at the start of a word: «стрижку» finds «Стрижка». «ё» and «е» are one letter.
--   * Words that say nothing («на», «ул.», «город») are skipped while there are others.
--   * Businesses with the whole query in their name come first, then the order asked for.
-- The signature, the rows, the page rules and the rights are as before.
--
-- ORDER: any; the site and the app need no change.
-- Rollback: create the function again from 20261231500000_public_catalog_rpc.sql.
-- Checked by scripts/test-public-catalog-rpc-isolated.cjs.
begin;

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
    ), query as (
        select replace(lower(btrim(left(coalesce(p_q, ''), 100))), 'ё', 'е') as q
    ), split as (
        -- The punctuation around a word goes («ул.»); a word of nothing but signs stays as it is.
        select coalesce(nullif(regexp_replace(w.word, '^[^[:alnum:]]+|[^[:alnum:]]+$', '', 'g'), ''), w.word) as word
        from query
        cross join lateral regexp_split_to_table(query.q, '[\s,;/+–—-]+') with ordinality as w(word, n)
        where w.word <> ''
        order by w.n
        limit 8
    ), words as (
        select s.word,
               -- % _ \ are looked for literally
               '%' || replace(replace(replace(s.word, '\', '\\'), '%', '\%'), '_', '\_') || '%' as anywhere,
               case when s.word ~ '^[[:alpha:]]{4,}$' and cardinality(x.lexemes) > 0 then '\m' || x.lexemes[1] end as stem,
               coalesce(cardinality(x.lexemes) = 0, false)
                   or s.word in ('ул', 'улица', 'пр', 'проспект', 'пер', 'переулок', 'мкр', 'микрорайон', 'г', 'город', 'көчө', 'көчөсү', 'шаар', 'шаары') as idle
        from (select word from split union all select q from query where q <> '' and not exists (select 1 from split)) s
        cross join lateral (
            select case when s.word ~ '^[a-z]+$' then ts_lexize('pg_catalog.english_stem', s.word)
                        else ts_lexize('pg_catalog.russian_stem', s.word) end as lexemes) x
    ), needed as (
        select w.anywhere, w.stem from words w where not w.idle or not exists (select 1 from words o where not o.idle)
    ), matched as (
        select b.id, b.slug, b.name, b.address, b.phones, b.categories, b.review_avg,
               coalesce(b.review_count, 0) as review_count, b.logo_url, b.cover_url, b.audience,
               query.q <> '' and strpos(replace(lower(b.name), 'ё', 'е'), query.q) > 0 as named
        from public.businesses b
        join ids on ids.id = b.id
        cross join query
        left join lateral (
            select replace(lower(string_agg(t.text, E'\n')), 'ё', 'е') as text
            from (
                select concat_ws(E'\n', b.name, b.address) as text
                union all
                select c.name_ru from public.categories c where c.is_active and c.slug = any (b.categories)
                union all
                select concat_ws(E'\n', br.name, br.address) from public.branches br where br.biz_id = b.id and br.is_active = true
                union all
                select concat_ws(E'\n', s.name_ru, s.name_ky, s.name_en, sp.name_ru, sp.name_ky, sp.name_en)
                from public.services s
                join public.branches br on br.id = s.branch_id and br.is_active = true
                left join public.specialties sp on sp.id = s.specialty_id and sp.slug <> 'other'
                where s.biz_id = b.id and s.active = true
                  and (p_audience is null
                       or (case when coalesce(b.audience, 'all') = 'all' then coalesce(s.audience, 'all')
                                else b.audience end) in (p_audience, 'all'))
            ) t
            where query.q <> ''
        ) found on true
        where b.is_approved = true
          and not exists (
                select 1 from needed w
                where not (coalesce(found.text like w.anywhere, false) or coalesce(found.text ~ w.stem, false)))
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
                   m.named desc,
                   case when p_order = 'name' then null else m.review_avg end desc nulls last,
                   case when p_order = 'name' then null else m.review_count end desc,
                   m.name, m.id) as position
        from matched m
    )
    select jsonb_build_object(
        'total', (select count(*) from matched),
        'rows', coalesce((
            select jsonb_agg(to_jsonb(p) - 'position' - 'named' order by p.position)
            from page p
            where p.position > greatest(coalesce(p_offset, 0), 0)
              and p.position <= greatest(coalesce(p_offset, 0), 0) + greatest(least(coalesce(p_limit, 20), 50), 1)
        ), '[]'::jsonb));
$$;

comment on function public.public_catalog_businesses(text, text, text, text, text, integer, integer) is
    'One page of the public catalog and the total: bookable, approved, category, specialty, side; every word of the search is found in the name, address, category, branches or services.';
revoke all on function public.public_catalog_businesses(text, text, text, text, text, integer, integer) from public;
grant execute on function public.public_catalog_businesses(text, text, text, text, text, integer, integer)
    to anon, authenticated, service_role;

commit;
