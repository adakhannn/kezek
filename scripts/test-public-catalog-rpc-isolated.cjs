// Integration fixture for 20261231500000_public_catalog_rpc (audit A8) and 20261231830000_catalog_search_finds_services
// (B-088). A disposable PostgreSQL shows that public_catalog_businesses lists only bookable approved businesses for the
// side, filters by search (every word in the name, address, category, an active branch or an active service of the side,
// % _ \ taken literally), category and specialty (an active service of it at an active branch whose
// effective audience — the salon's unless it is `all`, then the service's — is the side or `all`), sorts by
// rating (nulls last, then review count, then name) or by name, pages with a total and clamps the page size;
// that public_specialty_counts counts salons per specialty for the side without `other`; that both run with
// the caller's rights (SECURITY INVOKER: anon sees only what RLS shows) and are callable by anon,
// authenticated and service_role but not PUBLIC; and that a re-run changes nothing. The bookable rule itself is
// tested by test-public-bookable-businesses-isolated.cjs and test-audience-split-isolated.cjs: here it is a stub
// reading a table.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { assertLiveFunctions } = require('./lib/live-schema.cjs');

const migration = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', '20261231500000_public_catalog_rpc.sql'), 'utf8').replace(/\r/g, '')
    // The map and nearby (20261231550000): the branches of the same businesses, as `branches` rows.
    + fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', '20261231550000_public_catalog_branches.sql'), 'utf8').replace(/\r/g, '')
    // The search finds services, branches and categories too (20261231830000).
    + fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', '20261231830000_catalog_search_finds_services.sql'), 'utf8').replace(/\r/g, '');

const container = `kezek-public-catalog-${randomUUID()}`;
const docker = (args, input = '') => new Promise((resolve, reject) => {
    const child = spawn('docker', args, { windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', (data) => { out += data; });
    child.stderr.on('data', (data) => { err += data; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(err || out || `exit ${code}`))));
    child.stdin.end(input);
});
const sql = (input) => docker(['exec', '-i', container, 'psql', '-X', '-q', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], input);
const asRole = (role, body) => sql(`set role ${role}; ${body}`);

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// [n, slug, name, address, categories, review_avg, review_count, audience, approved, bookable sides]
const BUSINESSES = [
    [1, 'alpha', 'Alpha', 'Lenina 1', ['barbershop'], 4.9, 10, 'all', true, ['women', 'men']],
    [2, 'beta', 'Beta 100%', 'Kurmanjan 5', ['beauty'], 4.9, 30, 'women', true, ['women']],
    [3, 'gamma', 'Gamma_x', null, ['barbershop', 'beauty'], null, 0, 'men', true, ['men']],
    [4, 'delta', 'Delta', 'Masaliev 2', ['beauty'], 3.5, 2, 'all', true, ['women', 'men']],
    [5, 'hidden', 'Hidden', 'Lenina 9', ['beauty'], 5, 99, 'all', false, ['women', 'men']], // not approved
    [6, 'closed', 'Closed', 'Lenina 3', ['beauty'], 5, 50, 'all', true, []], // nobody can book
];
// [n, biz, specialty, audience, active, branch active, names in Russian, Kyrgyz and English]
const SERVICES = [
    [1, 1, 'hair', 'men', true, true, 'Мужская стрижка', 'Эркек чач тарачы', 'Haircuts for men'],
    [2, 1, 'nails', 'women', true, true, 'Гель-лак', null, null],
    [3, 2, 'nails', 'all', true, true, 'Чистка и полировка', null, null], // women's salon: the salon side wins
    [4, 3, 'hair', 'women', true, true, 'Окрашивание', 'Чач боёо', null], // men's salon: counts for men
    [5, 4, 'nails', 'all', false, true, 'Педикюр', null, null], // inactive service
    [6, 4, 'hair', 'all', true, false, 'Стрижка чёлки', null, null], // inactive branch
    [7, 4, 'other', 'all', true, true, 'Плетение кос', null, null], // `other` is not a tile
    [8, 5, 'nails', 'all', true, true, 'Стрижка', null, null], // not approved
    [9, 6, 'nails', 'all', true, true, 'Стрижка', null, null], // not bookable
];

const fixture = `
create role anon; create role authenticated; create role service_role bypassrls;
create table public.businesses(id uuid primary key, slug text, name text, address text, phones text[], categories text[],
    review_avg numeric, review_count integer, logo_url text, cover_url text, audience text not null default 'all',
    is_approved boolean default true, owner_id uuid, city_id uuid);
create table public.branches(id uuid primary key, biz_id uuid not null references public.businesses(id), name text, address text, is_active boolean default true,
    lat double precision, lon double precision);
create table public.categories(id uuid primary key default gen_random_uuid(), slug text not null, name_ru text not null, is_active boolean not null default true);
create table public.specialties(id uuid primary key, slug text not null, sort integer, name_ru text, name_ky text, name_en text);
create table public.services(id uuid primary key, biz_id uuid not null references public.businesses(id), branch_id uuid not null references public.branches(id),
    specialty_id uuid references public.specialties(id), audience text not null default 'all', active boolean default true,
    name_ru text, name_ky text, name_en text);
create table public.bookable_stub(biz_id uuid not null, side text not null);

-- What anon may read (RLS as in production: approved businesses, public catalog rows).
alter table public.businesses enable row level security;
create policy biz_public_read on public.businesses for select using (is_approved = true);
grant select (id, slug, name, address, phones, categories, review_avg, review_count, logo_url, cover_url, audience, is_approved, city_id)
    on public.businesses to anon, authenticated;
grant select on public.branches, public.categories, public.specialties, public.services to anon, authenticated;
grant all on all tables in schema public to service_role;

alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
alter default privileges for role postgres revoke execute on functions from public;

-- Stubs of the bookable rule: the same signature, owner, rights and search_path, the list from a table.
create function public.public_bookable_business_ids() returns uuid[] language sql stable security definer
    set search_path = pg_catalog, public
    as $$ select coalesce(array_agg(distinct biz_id order by biz_id), '{}') from public.bookable_stub $$;
create function public.public_bookable_business_ids_for(p_audience text) returns uuid[] language plpgsql stable security definer
    set search_path = pg_catalog, public
    as $$ begin
        if p_audience is null then return public.public_bookable_business_ids(); end if;
        return (select coalesce(array_agg(distinct biz_id order by biz_id), '{}') from public.bookable_stub where side = p_audience);
    end $$;
revoke all on function public.public_bookable_business_ids(), public.public_bookable_business_ids_for(text) from public;
grant execute on function public.public_bookable_business_ids(), public.public_bookable_business_ids_for(text) to anon, authenticated, service_role;
`;

const quote = (value) => (value === null ? 'null' : `'${String(value).replace(/'/g, "''")}'`);
const data = [
    `insert into public.specialties(id, slug, sort, name_ru, name_ky, name_en) values ('${id(901)}', 'hair', 10, 'Парикмахер', 'Чач тарач', 'Hairdresser'),
        ('${id(902)}', 'nails', 20, 'Маникюр и педикюр', 'Маникюр жана педикюр', 'Manicure and pedicure'), ('${id(903)}', 'other', 99, 'Другое', 'Башка', 'Other');
    insert into public.categories(slug, name_ru, is_active) values ('barbershop', 'Барбершоп', true), ('beauty', 'Салон красоты', false);`,
    ...BUSINESSES.flatMap(([n, slug, name, address, categories, avg, count, audience, approved, sides]) => [
        `insert into public.businesses(id, slug, name, address, categories, review_avg, review_count, audience, is_approved, owner_id)
            values ('${id(n)}', '${slug}', ${quote(name)}, ${quote(address)}, array[${categories.map(quote).join(',')}]::text[], ${avg ?? 'null'}, ${count}, '${audience}', ${approved}, '${id(800)}');`,
        `insert into public.branches(id, biz_id, name, address) values ('${id(100 + n)}', '${id(n)}', 'Филиал ${n}', 'ул. Масалиева, ${n}0'), ('${id(200 + n)}', '${id(n)}', 'Закрытый', 'ул. Навои, ${n}');`,
        `update public.branches set is_active = false where id = '${id(200 + n)}';`,
        ...sides.map((side) => `insert into public.bookable_stub values ('${id(n)}', '${side}');`),
    ]),
    ...SERVICES.map(([n, b, specialty, audience, active, branchActive, ru, ky, en]) => `insert into public.services(id, biz_id, branch_id, specialty_id, audience, active, name_ru, name_ky, name_en)
        values ('${id(300 + n)}', '${id(b)}', '${id((branchActive ? 100 : 200) + b)}', (select id from public.specialties where slug = '${specialty}'), '${audience}', ${active}, ${quote(ru)}, ${quote(ky)}, ${quote(en)});`),
].join('\n');

const call = (args) => `select public.public_catalog_businesses(${args})::text`;
const page = async (role, args) => JSON.parse(await asRole(role, call(args)));
const slugs = (answer) => answer.rows.map((row) => row.slug).join(',');

let created = false;

(async () => {
    try {
        await docker(['run', '--detach', '--rm', '--network', 'none', '--tmpfs', '/var/lib/postgresql/data', '--name', container, '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', POSTGRES_IMAGE]);
        created = true;
        let ready = false;
        for (let i = 0; i < 120; i += 1) {
            try {
                if (await docker(['exec', container, 'cat', '/proc/1/comm']) === 'postgres') {
                    await docker(['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']);
                    ready = true;
                    break;
                }
            } catch { /* still starting */ }
            await new Promise((r) => setTimeout(r, 500));
        }
        assert.ok(ready, 'PostgreSQL did not start');
        await sql(fixture);
        await sql(data);
        await sql(migration);

        for (const role of ['anon', 'authenticated', 'service_role']) {
            // Bookable and approved only; rating desc nulls last, then review count, then name.
            const all = await page(role, '');
            assert.equal(slugs(all), 'beta,alpha,delta,gamma', `${role} default order`);
            assert.equal(all.total, 4);
            assert.equal(slugs(await page(role, `p_order => 'name'`)), 'alpha,beta,delta,gamma', `${role} by name`);
        }

        // The row carries what the catalogs show; the owner never travels.
        const [first] = (await page('anon', `p_q => 'beta'`)).rows;
        assert.deepEqual(Object.keys(first).sort(), ['address', 'audience', 'categories', 'cover_url', 'id', 'logo_url', 'name', 'phones', 'review_avg', 'review_count', 'slug']);
        assert.equal(first.review_count, 30);

        // Sides (the stubbed bookable rule).
        assert.equal(slugs(await page('anon', `p_audience => 'women', p_order => 'name'`)), 'alpha,beta,delta');
        assert.equal(slugs(await page('anon', `p_audience => 'men', p_order => 'name'`)), 'alpha,delta,gamma');

        // Search by name or address, case-insensitive, trimmed; % _ \ are literal; blank means no search.
        assert.equal(slugs(await page('anon', `p_q => '  LENINA '`)), 'alpha');
        assert.equal(slugs(await page('anon', `p_q => '100%'`)), 'beta');
        assert.equal(slugs(await page('anon', `p_q => '%'`)), 'beta');
        assert.equal(slugs(await page('anon', `p_q => 'a_x'`)), 'gamma');
        assert.equal((await page('anon', `p_q => '_'`)).total, 1, 'an underscore matches only itself');
        assert.equal((await page('anon', `p_q => '\\'`)).total, 0);
        assert.equal((await page('anon', `p_q => '   '`)).total, 4);
        assert.equal((await page('anon', `p_q => 'Hidden'`)).total, 0, 'not approved');
        assert.equal((await page('anon', `p_q => 'Closed'`)).total, 0, 'not bookable');

        // B-088: the search field promises «Название, услуга, адрес». Every word is found somewhere: the name, the address, the category, an active
        // branch, an active service of an active branch or its specialty.
        const found = async (q, more = '') => slugs(await page('anon', `p_q => ${quote(q)}, p_order => 'name'${more}`));
        assert.equal(await found('стрижка'), 'alpha', 'a service; the one at a closed branch and those of hidden businesses do not count');
        assert.equal(await found('СТРИЖКУ'), 'alpha', 'another ending of the word');
        assert.equal(await found('стрижка мужская'), 'alpha', 'any order of the words');
        assert.equal(await found('мужская стрижка, lenina'), 'alpha', 'a service and the street together');
        assert.equal(await found('мужская стрижка kurmanjan'), '', 'every word has to be found');
        assert.equal(await found('гель лак'), 'alpha', 'a hyphen is the same as a space');
        assert.equal(await found('чач тарач'), 'alpha,gamma', 'Kyrgyz: the name of a service and of a specialty');
        assert.equal(await found('чач боео'), 'gamma', '«ё» and «е» are one letter');
        assert.equal(await found('haircut'), 'alpha', 'English');
        assert.equal(await found('парикмахер'), 'alpha,gamma', 'the specialty of a service');
        assert.equal(await found('маникюр'), 'alpha,beta');
        assert.equal(await found('педикюр'), 'alpha,beta', 'the specialty is found, the switched-off service of Delta is not');
        assert.equal(await found('другое'), '', 'the specialty «other» says nothing');
        assert.equal(await found('плетение'), 'delta', 'a service without a tile is found by its name');
        assert.equal(await found('барбершоп'), 'alpha,gamma', 'the category');
        assert.equal(await found('салон красоты'), '', 'a switched-off category');
        assert.equal(await found('масалиева 20'), 'beta', 'the address of a branch');
        assert.equal(await found('навои'), '', 'a closed branch');
        assert.equal(await found('ул. Масалиева'), 'alpha,beta,delta,gamma');
        assert.equal(await found('стрижка на масалиева'), 'alpha', 'words that say nothing are skipped');
        assert.equal(await found('улица'), '', 'unless there is nothing else');
        assert.equal(await found('женская стрижка'), '');
        // The side: only services it can take.
        assert.equal(await found('стрижка', `, p_audience => 'women'`), '');
        assert.equal(await found('стрижка', `, p_audience => 'men'`), 'alpha');
        assert.equal(await found('окрашивание', `, p_audience => 'men'`), 'gamma', 'the side of the salon wins');
        assert.equal(await found('маникюр', `, p_audience => 'women'`), 'alpha,beta');
        // Together with a category; a business with the whole query in its name comes first, before a better rating.
        assert.equal(await found('парикмахер', `, p_cat => 'beauty'`), 'gamma');
        await sql(`update public.services set name_ru = 'Delta spa' where id = '${id(303)}'`);
        assert.equal(slugs(await page('anon', `p_q => 'delta'`)), 'delta,beta');
        assert.ok(!('named' in (await page('anon', `p_q => 'delta'`)).rows[0]));
        // A long query is cut, not refused; signs of a pattern do no harm.
        assert.equal(await found(`${'стрижка '.repeat(40)}`), 'alpha');
        assert.equal(await found('стрижка (.*) [a-z]+ \\m $'), '');
        assert.equal(await found("o'k"), '');

        // Category.
        assert.equal(slugs(await page('anon', `p_cat => 'barbershop', p_order => 'name'`)), 'alpha,gamma');
        assert.equal(slugs(await page('anon', `p_cat => '', p_order => 'name'`)), 'alpha,beta,delta,gamma');

        // Specialty: active service at an active branch, effective audience for the side.
        assert.equal(slugs(await page('anon', `p_specialty => 'nails', p_order => 'name'`)), 'alpha,beta');
        assert.equal(slugs(await page('anon', `p_specialty => 'nails', p_audience => 'women', p_order => 'name'`)), 'alpha,beta');
        assert.equal(slugs(await page('anon', `p_specialty => 'nails', p_audience => 'men'`)), '', 'Alpha\'s nails are for women');
        assert.equal(slugs(await page('anon', `p_specialty => 'hair', p_order => 'name'`)), 'alpha,gamma', 'Delta\'s hair is at an inactive branch');
        assert.equal(slugs(await page('anon', `p_specialty => 'hair', p_audience => 'men', p_order => 'name'`)), 'alpha,gamma', 'the men\'s salon wins over its women\'s service');
        assert.equal(slugs(await page('anon', `p_specialty => 'hair', p_audience => 'women'`)), '');
        assert.equal(slugs(await page('anon', `p_specialty => 'other'`)), 'delta');

        // Pages: disjoint, the total stays; the size is clamped to 1..50 and the offset to 0.
        const pageOne = await page('anon', `p_limit => 2, p_offset => 0`);
        const pageTwo = await page('anon', `p_limit => 2, p_offset => 2`);
        assert.equal(`${slugs(pageOne)}|${slugs(pageTwo)}`, 'beta,alpha|delta,gamma');
        assert.equal(pageTwo.total, 4);
        assert.deepEqual((await page('anon', `p_limit => 2, p_offset => 10`)), { total: 4, rows: [] });
        assert.equal((await page('anon', `p_limit => 0`)).rows.length, 1);
        assert.equal((await page('anon', `p_limit => -5, p_offset => -3`)).rows[0].slug, 'beta');
        await sql(`insert into public.businesses(id, slug, name, audience) select ('00000000-0000-4000-9000-' || lpad(g::text, 12, '0'))::uuid, 'bulk' || g, 'Bulk ' || g, 'all' from generate_series(1, 60) g;
            insert into public.bookable_stub select ('00000000-0000-4000-9000-' || lpad(g::text, 12, '0'))::uuid, 'women' from generate_series(1, 60) g;`);
        const big = await page('anon', `p_limit => 500`);
        assert.equal(big.rows.length, 50);
        assert.equal(big.total, 64);
        await sql(`delete from public.bookable_stub where biz_id::text like '00000000-0000-4000-9000-%'; delete from public.businesses where slug like 'bulk%';`);

        // SECURITY INVOKER: RLS of the caller applies (an approved-only policy hides a bookable row from anon).
        await sql(`update public.businesses set is_approved = false where slug = 'alpha'`);
        assert.equal((await page('anon', '')).total, 3);
        await sql(`update public.businesses set is_approved = true where slug = 'alpha'`);
        assert.equal(await sql(`select string_agg(proname || '=' || prosecdef, ',' order by proname) from pg_proc where proname in ('public_catalog_businesses', 'public_specialty_counts')`),
            'public_catalog_businesses=false,public_specialty_counts=false');

        // Specialty counts: by sort, without `other`, per side.
        const counts = (side) => asRole('anon', `select coalesce(string_agg(slug || '=' || salon_count, ','), '') from public.public_specialty_counts(${side})`);
        assert.equal(await counts('null'), 'hair=2,nails=2');
        assert.equal(await counts(`'women'`), 'nails=2');
        assert.equal(await counts(`'men'`), 'hair=2');

        // Branches for the map: active, with coordinates, of a bookable business for the side.
        const branches = (side) => asRole('anon', `select coalesce(string_agg(right(id::text, 3), ',' order by id), '') from public.public_catalog_branches(${side})`);
        assert.equal(await branches('null'), '');
        await sql(`update public.branches set lat = 40.5, lon = 72.8 where id <> '${id(104)}'`);
        assert.equal(await branches('null'), '101,102,103'); // 5 is not approved, 104 has no coordinates, 106 is not bookable, 2xx are off
        assert.equal(await branches(`'men'`), '101,103');
        assert.equal(await branches(`p_cat => 'barbershop'`), '101,103');
        await sql(`update public.businesses set city_id = '${id(700)}' where slug = 'beta'`);
        assert.equal(await branches(`p_city => '${id(700)}'`), '102');
        assert.equal(await branches(`p_city => 'nowhere'`), '');
        assert.equal(await sql(`select prosecdef from pg_proc where proname = 'public_catalog_branches'`), 'f');

        // EXECUTE: anon, authenticated, service_role; not PUBLIC.
        for (const signature of ['public.public_catalog_businesses(text, text, text, text, text, integer, integer)', 'public.public_specialty_counts(text)', 'public.public_catalog_branches(text, text, text)']) {
            assert.equal(await sql(`select string_agg(r || '=' || has_function_privilege(r, '${signature}', 'EXECUTE'), ',' order by r)
                from unnest(array['anon','authenticated','service_role']) r`), 'anon=true,authenticated=true,service_role=true', signature);
            assert.equal(await sql(`select exists (select 1 from aclexplode((select proacl from pg_proc where oid = '${signature}'::regprocedure)) a where a.grantee = 0)`), 'f', signature);
        }

        // Re-running changes nothing.
        const before = await asRole('anon', call(`p_order => 'name'`));
        await sql(migration);
        assert.equal(await asRole('anon', call(`p_order => 'name'`)), before);

        await assertLiveFunctions(sql, { suite: 'test-public-catalog-rpc-isolated.cjs', stubs: {
            'public.public_bookable_business_ids()': { reason: 'the bookable rule is a table stub here; its own suites test it', skip: ['body'] },
            'public.public_bookable_business_ids_for(text)': { reason: 'the bookable rule is a table stub here; its own suites test it', skip: ['body'] },
        } });
        console.log('Public catalog: bookable approved businesses for the side, literal search, category, specialty with the effective audience, rating/name order, clamped pages with a total, specialty counts without other; invoker rights; anon may call; re-run is a no-op.');
    } finally {
        if (created) await docker(['rm', '-f', container]).catch(() => {});
    }
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
