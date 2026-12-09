// Disposable Docker PostgreSQL only (lib/explicit-schedule-postgres.mjs); no Supabase connection or credentials.
// node scripts/test-favorites-db.mjs
//
// 20261226090000_favorites (favorites CONTRACT §2A, §7) on a synthetic fixture with the columns the
// functions read and the foreign keys production has. Dependencies at their live definitions
// (business_is_bookable, tenant_reference_guard); the closed default privileges of 20261119030000 apply.
//   - grants: the table is selectable by authenticated (own rows through RLS) and the service role only, never
//     writable by a client; the functions are service-role only;
//   - add: limit 100 counting closed branches, re-adding is idempotent and never hits the limit, two concurrent
//     adds at 99 -> exactly one wins; a missing / inactive branch or an unapproved business is P0002;
//   - remove: idempotent, works for a closed branch;
//   - list: order by the last paid visit in that branch (none last), then added_at newest first; a closed branch
//     or a business that takes no online bookings stays with bookable = false; the read writes nothing;
//   - RLS: a client reads only own rows, the business owner reads none;
//   - stats: distinct clients, per branch, branches with 0 omitted;
//   - cascades: branch, business and user delete; tenant guard on biz_id.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

import { withSchedulePostgres } from './lib/explicit-schedule-postgres.mjs';

const require = createRequire(import.meta.url);
const { SUPABASE_DEFAULT_PRIVILEGES, assertLiveFunctions, liveFunctionSql } = require('./lib/live-schema.cjs');

const migration = async (name) => (await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8')).replace(/\r/g, '');
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const BIZ = id(1), BIZ2 = id(2), HIDDEN = id(3);
const B1 = id(11), B2 = id(12), B_CLOSED = id(13), B21 = id(21), B_HIDDEN = id(31);
const OWNER = id(41), C1 = id(51), C2 = id(52), C3 = id(53), FILL = id(54);
const STAFF = id(61), SERVICE = id(71);

await withSchedulePostgres('kezek-favorites', async (sql) => {
    const value = async (text) => (await sql(text)).split(/\r?\n/).pop();
    const call = (text) => value(`set role service_role; ${text}`);
    const json = async (text) => JSON.parse(await call(text));

    await sql(`
create role anon; create role authenticated; create role service_role bypassrls;
${SUPABASE_DEFAULT_PRIVILEGES}
create schema auth; create schema private;
grant usage on schema auth, public to anon, authenticated, service_role;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
    select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid $$;
grant execute on function auth.uid() to anon, authenticated, service_role;
create type public.booking_status as enum ('hold', 'confirmed', 'paid', 'cancelled', 'no_show');
create table public.businesses(id uuid primary key, name text not null, slug text not null, owner_id uuid, tz text default 'Asia/Bishkek',
    is_approved boolean default true, logo_url text, cover_url text, review_avg numeric, review_count integer not null default 0);
create table public.branches(id uuid primary key, biz_id uuid not null references public.businesses(id) on delete cascade,
    name text not null, address text, is_active boolean default true);
create table public.branch_working_hours(id uuid primary key default gen_random_uuid(), biz_id uuid not null,
    branch_id uuid not null references public.branches(id) on delete cascade, day_of_week smallint not null);
create table public.staff(id uuid primary key, biz_id uuid not null references public.businesses(id) on delete cascade,
    branch_id uuid not null references public.branches(id) on delete cascade, is_active boolean default true);
create table public.services(id uuid primary key, biz_id uuid not null references public.businesses(id) on delete cascade,
    branch_id uuid not null references public.branches(id) on delete cascade, name_ru text not null, active boolean default true);
create table public.service_staff(service_id uuid not null references public.services(id) on delete cascade,
    staff_id uuid not null references public.staff(id) on delete cascade, is_active boolean not null default true);
create table public.staff_schedule_versions(id uuid primary key default gen_random_uuid(), staff_id uuid not null, biz_id uuid not null, kind text not null);
create table public.staff_schedule_rules(id uuid primary key default gen_random_uuid(), staff_id uuid not null, biz_id uuid not null,
    kind text not null, is_active boolean not null default true, date_on date, date_to date);
create table public.working_hours(id uuid primary key default gen_random_uuid(), staff_id uuid not null, biz_id uuid not null);
create table public.bookings(id uuid primary key default gen_random_uuid(), biz_id uuid not null references public.businesses(id) on delete cascade,
    branch_id uuid not null references public.branches(id) on delete cascade, client_id uuid, status public.booking_status not null,
    start_at timestamptz not null);
`);
    await sql(liveFunctionSql('public.business_is_bookable(uuid)'));
    await sql(liveFunctionSql('private.tenant_reference_guard()'));
    await sql(`alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
alter default privileges for role postgres revoke execute on functions from public;`);
    const file = await migration('20261226090000_favorites.sql');
    await sql(file);

    // Two bookable businesses (BIZ: two active branches and a closed one; BIZ2) and one not approved.
    await sql(`
insert into auth.users(id) values ('${OWNER}'), ('${C1}'), ('${C2}'), ('${C3}'), ('${FILL}');
insert into public.businesses(id, name, slug, owner_id, is_approved, logo_url, review_avg, review_count) values
    ('${BIZ}', 'Barber X', 'barber-x', '${OWNER}', true, 'https://x/logo.png', 4.8, 12),
    ('${BIZ2}', 'Second', 'second', null, true, null, null, 0),
    ('${HIDDEN}', 'Hidden', 'hidden', null, false, null, null, 0);
insert into public.branches(id, biz_id, name, address, is_active) values
    ('${B1}', '${BIZ}', 'Центр', 'Ленина 1', true), ('${B2}', '${BIZ}', 'Восток', null, true),
    ('${B_CLOSED}', '${BIZ}', 'Архив', null, false), ('${B21}', '${BIZ2}', 'Главный', null, true),
    ('${B_HIDDEN}', '${HIDDEN}', 'Скрытый', null, true);
insert into public.branch_working_hours(biz_id, branch_id, day_of_week) values ('${BIZ}', '${B1}', 1), ('${BIZ2}', '${B21}', 1);
insert into public.staff(id, biz_id, branch_id) values ('${STAFF}', '${BIZ}', '${B1}'), ('${id(62)}', '${BIZ2}', '${B21}');
insert into public.services(id, biz_id, branch_id, name_ru) values ('${SERVICE}', '${BIZ}', '${B1}', 'Стрижка'), ('${id(72)}', '${BIZ2}', '${B21}', 'Маникюр');
insert into public.service_staff(service_id, staff_id) values ('${SERVICE}', '${STAFF}'), ('${id(72)}', '${id(62)}');
insert into public.working_hours(staff_id, biz_id) values ('${STAFF}', '${BIZ}'), ('${id(62)}', '${BIZ2}');
`);
    assert.equal(await value(`select public.business_is_bookable('${BIZ}')::text || public.business_is_bookable('${BIZ2}')::text`), 'truetrue');

    // ---- grants ----
    assert.equal(await value(`select string_agg(r || ':' || has_table_privilege(r, 'public.client_favorites', p)::text, ',' order by r, p)
        from unnest(array['anon','authenticated','service_role']) r, unnest(array['SELECT','INSERT','UPDATE','DELETE']) p`),
    'anon:false,anon:false,anon:false,anon:false,authenticated:false,authenticated:false,authenticated:true,authenticated:false,service_role:false,service_role:false,service_role:true,service_role:false');
    for (const fn of ['public.favorite_add(uuid,uuid)', 'public.favorite_remove(uuid,uuid)', 'public.favorite_branch_ids(uuid)', 'public.favorite_list(uuid)', 'public.business_favorite_stats(uuid)']) {
        assert.equal(await value(`select has_function_privilege('anon', '${fn}', 'execute')::text || has_function_privilege('authenticated', '${fn}', 'execute')::text
            || has_function_privilege('service_role', '${fn}', 'execute')::text || has_function_privilege('public', '${fn}', 'execute')::text`), 'falsefalsetruefalse', fn);
        assert.equal(await value(`select (select prosecdef and proconfig @> array['search_path=pg_catalog, public'] from pg_proc where oid = '${fn}'::regprocedure)::text`), 'true', fn);
    }
    assert.equal(await value(`select relrowsecurity::text from pg_class where oid = 'public.client_favorites'::regclass`), 'true');
    await assert.rejects(sql(`set role authenticated; set request.jwt.claims = '{"sub":"${C1}"}'; insert into public.client_favorites(client_id, branch_id, biz_id) values ('${C1}', '${B1}', '${BIZ}');`), /permission denied/);
    await assert.rejects(sql(`set role authenticated; select public.favorite_add('${C1}', '${B1}');`), /permission denied/);

    // ---- add / remove ----
    const add = (client, branch) => json(`select public.favorite_add('${client}', '${branch}');`);
    const remove = (client, branch) => json(`select public.favorite_remove('${client}', '${branch}');`);
    assert.deepEqual(await add(C1, B1), { ok: true, added: true, count: 1 });
    assert.deepEqual(await add(C1, B1), { ok: true, added: false, count: 1 }, 're-adding is a no-op');
    assert.equal(await value(`select biz_id from public.client_favorites where client_id = '${C1}' and branch_id = '${B1}'`), BIZ, 'biz_id from the branch');
    await assert.rejects(call(`select public.favorite_add('${C1}', '${B_CLOSED}');`), /FAVORITE_BRANCH_NOT_FOUND/);
    await assert.rejects(call(`select public.favorite_add('${C1}', '${B_HIDDEN}');`), /FAVORITE_BRANCH_NOT_FOUND/);
    await assert.rejects(call(`select public.favorite_add('${C1}', '${id(999)}');`), /FAVORITE_BRANCH_NOT_FOUND/);
    await assert.rejects(call(`select public.favorite_add(null, '${B1}');`), /FAVORITE_INVALID/);
    // The error codes the API maps: P0002 and 22023.
    assert.equal(await value(`do $$ begin perform public.favorite_add('${C1}', '${B_CLOSED}'); exception when sqlstate 'P0002' then raise notice 'ok'; end $$; select 'p0002'`), 'p0002');
    assert.deepEqual(await add(C1, B2), { ok: true, added: true, count: 2 });
    assert.deepEqual(await add(C1, B21), { ok: true, added: true, count: 3 });
    assert.deepEqual(await remove(C1, B2), { ok: true, removed: true, count: 2 });
    assert.deepEqual(await remove(C1, B2), { ok: true, removed: false, count: 2 }, 'remove is idempotent');
    assert.deepEqual(await add(C1, B2), { ok: true, added: true, count: 3 });

    // ---- list: order, bookable, last visit, read-only ----
    await sql(`insert into public.bookings(biz_id, branch_id, client_id, status, start_at) values
        ('${BIZ}', '${B2}', '${C1}', 'paid', '2026-11-01 10:00+06'), ('${BIZ}', '${B2}', '${C1}', 'paid', '2026-11-20 10:00+06'),
        ('${BIZ}', '${B2}', '${C1}', 'cancelled', '2026-12-01 10:00+06'), ('${BIZ}', '${B2}', '${C2}', 'paid', '2026-12-05 10:00+06'),
        ('${BIZ2}', '${B21}', '${C1}', 'paid', '2026-10-01 10:00+06'), ('${BIZ}', '${B1}', '${C1}', 'confirmed', '2026-12-30 10:00+06');
        update public.client_favorites set created_at = now() - interval '1 day' where branch_id = '${B21}';`);
    // B1 has no paid visit -> after the visited ones. Then close B2 (it stays, not bookable).
    await sql(`update public.branches set is_active = false where id = '${B2}'`);
    const before = await value(`select count(*) || ':' || coalesce(sum(hashtext(client_id::text || branch_id::text || created_at::text)), 0) from public.client_favorites`);
    let list = (await json(`select public.favorite_list('${C1}');`)).items;
    assert.deepEqual(list.map((item) => item.branch_id), [B2, B21, B1]);
    assert.equal(list[0].last_visit_at.slice(0, 10), '2026-11-20', 'latest paid visit in that branch, the cancelled one ignored');
    assert.equal(list[0].bookable, false, 'closed branch: not bookable');
    assert.equal(list[0].branch.is_active, false);
    assert.equal(list[1].last_visit_at.slice(0, 10), '2026-10-01');
    assert.equal(list[2].last_visit_at, null, 'a confirmed booking is not a visit');
    assert.equal(list[2].bookable, true);
    assert.deepEqual(list[2].business, { slug: 'barber-x', name: 'Barber X', logo_url: 'https://x/logo.png', cover_url: null, review_avg: 4.8, review_count: 12 });
    assert.deepEqual(list[2].branch, { name: 'Центр', address: 'Ленина 1', is_active: true });
    assert.equal(list[2].biz_id, BIZ);
    assert.ok(list[2].added_at);
    assert.equal(await value(`select count(*) || ':' || coalesce(sum(hashtext(client_id::text || branch_id::text || created_at::text)), 0) from public.client_favorites`), before, 'the list writes nothing');
    assert.deepEqual(await remove(C1, B2), { ok: true, removed: true, count: 2 }, 'a closed branch can be removed');
    assert.deepEqual(await add(C1, B2).catch((error) => error.message.includes('FAVORITE_BRANCH_NOT_FOUND')), true, 'a closed branch cannot be added');
    await sql(`update public.branches set is_active = true where id = '${B2}'`);
    // A business that is no longer approved: the row stays, not bookable.
    await sql(`update public.businesses set is_approved = false where id = '${BIZ2}'`);
    list = (await json(`select public.favorite_list('${C1}');`)).items;
    assert.equal(list.find((item) => item.branch_id === B21).bookable, false);
    await sql(`update public.businesses set is_approved = true where id = '${BIZ2}'`);
    // Order of items without visits: newest added first.
    await add(C3, B2);
    await sql(`update public.client_favorites set created_at = now() - interval '2 days' where client_id = '${C3}'`);
    await add(C3, B1);
    assert.deepEqual((await json(`select public.favorite_list('${C3}');`)).items.map((item) => item.branch_id), [B1, B2]);
    assert.deepEqual(JSON.parse(await call(`select to_json(public.favorite_branch_ids('${C3}'));`)).sort(), [B1, B2].sort());
    assert.deepEqual(JSON.parse(await call(`select to_json(public.favorite_branch_ids('${FILL}'));`)), []);

    // ---- RLS: own rows only, the owner sees none ----
    const visible = (user) => value(`set role authenticated; set request.jwt.claims = '{"sub":"${user}"}'; select count(*) || ':' || count(*) filter (where client_id = '${user}') from public.client_favorites`);
    assert.equal(await visible(C1), '2:2');
    assert.equal(await visible(C3), '2:2');
    assert.equal(await visible(OWNER), '0:0');
    assert.equal(await value(`set role anon; select count(*) from public.client_favorites`).catch((error) => (/permission denied/.test(error.message) ? 'denied' : error.message)), 'denied');

    // ---- stats ----
    await add(C2, B1);
    assert.deepEqual(await json(`select public.business_favorite_stats('${BIZ}');`), {
        total: 3, branches: [{ branch_id: B1, count: 3 }, { branch_id: B2, count: 1 }],
    });
    assert.deepEqual(await json(`select public.business_favorite_stats('${HIDDEN}');`), { total: 0, branches: [] });

    // ---- limit: 100, counting closed branches; re-adding never hits it ----
    await sql(`insert into public.branches(id, biz_id, name, is_active)
        select ('00000000-0000-4000-9000-' || lpad(g::text, 12, '0'))::uuid, '${BIZ2}', 'Филиал ' || g, g % 10 <> 0 from generate_series(1, 101) g;
        insert into public.client_favorites(client_id, branch_id, biz_id)
        select '${FILL}', ('00000000-0000-4000-9000-' || lpad(g::text, 12, '0'))::uuid, '${BIZ2}' from generate_series(1, 98) g;`);
    // 98 rows, ten of them closed branches. Two concurrent adds at 99: one wins, the other gets the limit.
    assert.deepEqual(await add(FILL, B1), { ok: true, added: true, count: 99 });
    const slow = sql(`set role service_role; begin; select public.favorite_add('${FILL}', '${B2}'); select pg_sleep(1.5); commit;`);
    await new Promise((resolve) => setTimeout(resolve, 400));
    const fast = call(`select public.favorite_add('${FILL}', '${B21}');`);
    const [slowOut, fastOut] = await Promise.all([slow, fast]);
    const results = [JSON.parse(slowOut.split(/\r?\n/).find((line) => line.startsWith('{'))), JSON.parse(fastOut)];
    assert.deepEqual(results, [{ ok: true, added: true, count: 100 }, { ok: false, error: 'FAVORITE_LIMIT', limit: 100 }], 'two adds at 99: exactly one wins');
    assert.equal(await value(`select count(*) from public.client_favorites where client_id = '${FILL}'`), '100');
    assert.deepEqual(await add(FILL, B1), { ok: true, added: false, count: 100 }, 're-adding at the limit is fine');
    assert.deepEqual(await add(FILL, '00000000-0000-4000-9000-000000000099'), { ok: false, error: 'FAVORITE_LIMIT', limit: 100 });
    assert.deepEqual(await remove(FILL, B1), { ok: true, removed: true, count: 99 });

    // ---- tenant guard ----
    await assert.rejects(sql(`insert into public.client_favorites(client_id, branch_id, biz_id) values ('${C2}', '${B21}', '${BIZ}')`), /TENANT_REFERENCE_MISMATCH/);

    // ---- cascades: branch, user, business ----
    await sql(`delete from public.branches where id = '${B2}'`);
    assert.equal(await value(`select count(*) from public.client_favorites where branch_id = '${B2}'`), '0', 'a deleted branch leaves the lists');
    await sql(`delete from auth.users where id = '${C3}'`);
    assert.equal(await value(`select count(*) from public.client_favorites where client_id = '${C3}'`), '0');
    await sql(`delete from public.bookings; delete from public.businesses where id = '${BIZ}'`);
    assert.equal(await value(`select count(*) from public.client_favorites where biz_id = '${BIZ}'`), '0');

    // ---- re-running the file changes nothing ----
    const snapshot = `select count(*) || ':' || (select count(*) from pg_policies where tablename = 'client_favorites') || ':' || (select count(*) from pg_trigger where tgrelid = 'public.client_favorites'::regclass and not tgisinternal) from public.client_favorites`;
    const once = await value(snapshot);
    await sql(file);
    assert.equal(await value(snapshot), once);

    await assertLiveFunctions(sql, { suite: 'test-favorites-db.mjs' });
});
console.log('PASS: favorites: grants and RLS, add/remove idempotent, limit 100 under concurrency, list order and bookable, read-only list, stats, tenant guard, cascades, re-run');
