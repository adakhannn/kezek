// Integration fixture for 20261209090000_audience_split («для кого», docs/AUDIENCE_SPLIT.md). A disposable
// PostgreSQL with the bookable rule (20261130090000) shows that public_bookable_business_ids_for lists, for
// the side `women` or `men`, only bookable businesses with an active service whose effective audience
// (the salon's unless it is `all`, else the service's) is that side or `all`; that NULL answers the plain
// bookable list and any other value is refused; that anon and authenticated can call it and read the new
// businesses.audience column (column-level SELECT) while the tables stay closed otherwise; that the checks
// refuse unknown values; that update_service_group writes p_audience into the whole group, keeps it when
// NULL and gives added branches the group's value; and that a re-run changes nothing.
// 20261209090100_audience_bookable_side_service: the side's service must be performed by an active master
// with a schedule (a unisex salon whose men's service has no master is not listed for men), and a salon
// kept visible only by upcoming bookings is listed for the side of the booked service (single or complex).
// 20261231870000_everyone_is_a_choice (B-098): a client's «Всем» is kept as `all`, and a side or an empty choice stay as they were.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { applyOldScheduleRemoval, assertLiveFunctions, installInCatalog, withoutOldScheduleTables } = require('./lib/live-schema.cjs');

const migrations = path.join(__dirname, '..', 'supabase', 'migrations');
const read = (file) => withoutOldScheduleTables(fs.readFileSync(path.join(migrations, file), 'utf8').replace(/\r/g, ''));
const bookableMigration = read('20261130090000_public_bookable_businesses.sql');
const migration = read('20261209090000_audience_split.sql');
const sideServiceMigration = read('20261209090100_audience_bookable_side_service.sql');
// Ratings v2 redefines update_service_group with p_specialty (docs/RATINGS_V2.md §3).
const specialtyMigration = read('20261210090200_service_specialties.sql');
const everyoneMigration = read('20261231870000_everyone_is_a_choice.sql');

const container = `kezek-audience-split-${randomUUID()}`;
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
const biz = (n) => id(n);
const branch = (n) => id(100 + n);
const staff = (n) => id(300 + n);
const service = (n, k = 0) => id(200 + n * 10 + k);

// Each business is bookable (a branch with hours, a master with a published week) unless noted.
// services: [audience, active] per service; the first service is the one the master performs.
const CASES = {
    ALL_MIXED: { n: 1, audience: 'all', services: [['all', true], ['women', true], ['men', true]] },
    ALL_WOMEN_ONLY: { n: 2, audience: 'all', services: [['women', true]] },
    ALL_MEN_ONLY: { n: 3, audience: 'all', services: [['men', true]] },
    MEN_SALON: { n: 4, audience: 'men', services: [['women', true]] }, // the salon wins over the service
    WOMEN_SALON: { n: 5, audience: 'women', services: [['all', true]] },
    ALL_UNISEX: { n: 6, audience: 'all', services: [['all', true]] },
    MEN_INACTIVE: { n: 7, audience: 'all', services: [['women', true], ['men', false]] },
    NOT_BOOKABLE_MEN: { n: 8, audience: 'men', services: [['men', true]], bookable: false },
    // The men's service has no master: men cannot book here (review finding of 3 December).
    SIDE_NO_MASTER: { n: 9, audience: 'all', services: [['women', true], ['men', true]] },
    // Nobody can book now, but an upcoming booking keeps the salon findable for the booked side.
    BOOKINGS_ONLY: { n: 10, audience: 'all', services: [['men', true], ['women', true]], bookable: false, booking: 'single' },
    BOOKINGS_ONLY_COMPLEX: { n: 11, audience: 'all', services: [['women', true]], bookable: false, booking: 'complex' },
};

const fixture = `
create role anon; create role authenticated; create role service_role bypassrls;
create type public.booking_status as enum ('hold', 'confirmed', 'paid', 'cancelled', 'no_show');

create table public.businesses(id uuid primary key, name text, is_approved boolean default true, tz text default 'Asia/Bishkek', owner_id uuid);
create table public.branches(id uuid primary key, biz_id uuid not null references public.businesses(id), name text, is_active boolean default true);
create table public.branch_working_hours(id uuid primary key default gen_random_uuid(), biz_id uuid not null, branch_id uuid not null references public.branches(id), day_of_week smallint not null);
create table public.services(id uuid primary key default gen_random_uuid(), biz_id uuid not null references public.businesses(id), branch_id uuid not null references public.branches(id),
    name_ru text not null, name_ky text, name_en text, duration_min integer not null default 30, price_from numeric not null default 0, price_to numeric not null default 0,
    active boolean default true);
create table public.staff(id uuid primary key, biz_id uuid not null references public.businesses(id), branch_id uuid not null, is_active boolean default true);
create table public.service_staff(service_id uuid not null references public.services(id) on delete cascade, staff_id uuid not null references public.staff(id), is_active boolean not null default true);
create table public.staff_schedule_versions(id uuid primary key default gen_random_uuid(), staff_id uuid not null, biz_id uuid not null, kind text not null);
create table public.bookings(id uuid primary key default gen_random_uuid(), biz_id uuid, service_id uuid references public.services(id) on delete restrict,
    start_at timestamptz not null, status public.booking_status not null);
create table public.booking_services(id uuid primary key default gen_random_uuid(), booking_id uuid not null references public.bookings on delete cascade,
    service_id uuid not null references public.services on delete restrict);
create table public.visit_package_plans(id uuid primary key default gen_random_uuid(), service_id uuid references public.services on delete set null);
create table public.profiles(id uuid primary key, full_name text, preferred_locale text);

-- Client sessions: no direct access, except column-level SELECT on approved businesses (20261117150000/170000).
do $$ declare t text; begin
    foreach t in array array['businesses','branches','branch_working_hours','services','staff','service_staff',
        'staff_schedule_versions','bookings','booking_services','visit_package_plans','profiles'] loop
        execute format('alter table public.%I enable row level security', t);
        execute format('revoke all on public.%I from public, anon, authenticated', t);
    end loop;
end $$;
create policy biz_public_read on public.businesses for select using (is_approved = true);
grant select (id, name, is_approved, tz) on table public.businesses to anon, authenticated;
grant all on all tables in schema public to service_role;

-- New objects are closed to client roles (20261119030000_closed_default_privileges).
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
alter default privileges for role postgres revoke execute on functions from public;
`;

function businessSql(name, { n, services, bookable = true, booking }) {
    const lines = [
        `insert into public.businesses(id, name) values ('${biz(n)}', '${name}');`,
        `insert into public.branches(id, biz_id, name) values ('${branch(n)}', '${biz(n)}', 'Branch ${n}');`,
        `insert into public.staff(id, biz_id, branch_id) values ('${staff(n)}', '${biz(n)}', '${branch(n)}');`,
    ];
    if (bookable) {
        lines.push(`insert into public.branch_working_hours(biz_id, branch_id, day_of_week) values ('${biz(n)}', '${branch(n)}', 1);`);
        lines.push(`insert into public.staff_schedule_versions(biz_id, staff_id, kind) values ('${biz(n)}', '${staff(n)}', 'week');`);
    }
    services.forEach(([, active], k) => {
        lines.push(`insert into public.services(id, biz_id, branch_id, name_ru, active) values ('${service(n, k)}', '${biz(n)}', '${branch(n)}', 'Service ${n}.${k}', ${active});`);
    });
    lines.push(`insert into public.service_staff(service_id, staff_id) values ('${service(n, 0)}', '${staff(n)}');`);
    if (booking === 'single') {
        lines.push(`insert into public.bookings(biz_id, service_id, start_at, status) values ('${biz(n)}', '${service(n, 0)}', now() + interval '2 days', 'confirmed');`);
        // A cancelled booking of the other service does not count.
        lines.push(`insert into public.bookings(biz_id, service_id, start_at, status) values ('${biz(n)}', '${service(n, 1)}', now() + interval '2 days', 'cancelled');`);
    }
    if (booking === 'complex') {
        lines.push(`insert into public.bookings(id, biz_id, service_id, start_at, status) values ('${id(700 + n)}', '${biz(n)}', null, now() + interval '2 days', 'hold');`);
        lines.push(`insert into public.booking_services(booking_id, service_id) values ('${id(700 + n)}', '${service(n, 0)}');`);
    }
    return lines.join('\n');
}

// Audiences are written after the migration adds the columns.
function audienceSql(name, { n, audience, services }) {
    return [
        `update public.businesses set audience = '${audience}' where id = '${biz(n)}';`,
        ...services.map(([value], k) => `update public.services set audience = '${value}' where id = '${service(n, k)}';`),
    ].join('\n');
}

const expectedFor = (side) => Object.entries({
    ALL_MIXED: { women: true, men: true },
    ALL_WOMEN_ONLY: { women: true, men: false },
    ALL_MEN_ONLY: { women: false, men: true },
    MEN_SALON: { women: false, men: true },
    WOMEN_SALON: { women: true, men: false },
    ALL_UNISEX: { women: true, men: true },
    MEN_INACTIVE: { women: true, men: false },
    NOT_BOOKABLE_MEN: { women: false, men: false },
    SIDE_NO_MASTER: { women: true, men: false },
    BOOKINGS_ONLY: { women: false, men: true },
    BOOKINGS_ONLY_COMPLEX: { women: true, men: false },
}).filter(([, sides]) => sides[side]).map(([name]) => biz(CASES[name].n)).sort().join(',');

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
        await sql(Object.entries(CASES).map(([name, c]) => businessSql(name, c)).join('\n'));
        await sql(bookableMigration);

        // Before the migration a visitor cannot name the column (column-level SELECT only).
        await assert.rejects(asRole('anon', 'select audience from public.businesses'), /does not exist|permission denied/);

        await sql(migration);
        await sql(sideServiceMigration);
        await sql(specialtyMigration);
        // 20261231620000: a schedule is a published week only.
        await applyOldScheduleRemoval(sql);
        await installInCatalog(sql);
        await sql(Object.entries(CASES).map(([name, c]) => audienceSql(name, c)).join('\n'));

        // Existing and new rows default to `all`; profiles to NULL.
        await sql(`insert into public.businesses(id, name) values ('${id(900)}', 'Fresh'); insert into public.profiles(id) values ('${id(901)}');`);
        assert.equal(await sql(`select audience from public.businesses where id = '${id(900)}'`), 'all');
        assert.equal(await sql(`select coalesce(audience, 'null') from public.profiles where id = '${id(901)}'`), 'null');
        assert.equal(await sql(`select audience from public.services where id = '${service(1, 0)}'`), 'all');

        // The checks refuse anything else.
        await assert.rejects(sql(`update public.businesses set audience = 'kids' where id = '${id(900)}'`), /businesses_audience_check/);
        await assert.rejects(sql(`update public.services set audience = 'unisex' where id = '${service(1, 0)}'`), /services_audience_check/);
        await assert.rejects(sql(`update public.profiles set audience = 'all' where id = '${id(901)}'`), /profiles_audience_check/);
        await sql(`update public.profiles set audience = 'men' where id = '${id(901)}'`);
        // «Всем» becomes a choice: the side and the empty choice that were there stay, anything else is still refused.
        await sql(`insert into public.profiles(id) values ('${id(902)}')`);
        const choices = () => sql(`select string_agg(coalesce(audience, 'null'), ',' order by id) from public.profiles`);
        await sql(everyoneMigration);
        assert.equal(await choices(), 'men,null');
        await sql(`update public.profiles set audience = 'all' where id = '${id(902)}'`);
        await assert.rejects(sql(`update public.profiles set audience = 'kids' where id = '${id(902)}'`), /profiles_audience_check/);
        // The rollback of the header takes «Всем» back to nothing; then forward again.
        await sql(/^-- Rollback, after the site is rolled back:\n((?:-- {3}.+\n)+)/m.exec(everyoneMigration)[1].replace(/^-- {3}/gm, ''));
        assert.equal(await choices(), 'men,null');
        await assert.rejects(sql(`update public.profiles set audience = 'all' where id = '${id(902)}'`), /profiles_audience_check/);
        await sql(everyoneMigration);
        await sql(everyoneMigration);
        await sql(`update public.profiles set audience = 'all' where id = '${id(902)}'`);
        await sql(`update public.profiles set audience = null where id = '${id(902)}'`);

        // Visibility per side, from anon, authenticated and the service role.
        const bookable = await asRole('anon', `select array_to_string(public.public_bookable_business_ids(), ',')`);
        for (const role of ['anon', 'authenticated', 'service_role']) {
            assert.equal(await asRole(role, `select array_to_string(public.public_bookable_business_ids_for('women'), ',')`), expectedFor('women'), `${role} women`);
            assert.equal(await asRole(role, `select array_to_string(public.public_bookable_business_ids_for('men'), ',')`), expectedFor('men'), `${role} men`);
            // No choice: the plain bookable list.
            assert.equal(await asRole(role, `select array_to_string(public.public_bookable_business_ids_for(null), ',')`), bookable, `${role} null`);
        }
        assert.ok(!bookable.includes(biz(CASES.NOT_BOOKABLE_MEN.n)), 'a business nobody can book stays out');
        // A salon kept only by bookings is in the plain list; the side list follows the booked service.
        assert.ok(bookable.includes(biz(CASES.BOOKINGS_ONLY.n)) && bookable.includes(biz(CASES.BOOKINGS_ONLY_COMPLEX.n)));

        // The men's service of SIDE_NO_MASTER gets a master: men can book there now.
        const noMaster = CASES.SIDE_NO_MASTER.n;
        await sql(`insert into public.service_staff(service_id, staff_id) values ('${service(noMaster, 1)}', '${staff(noMaster)}')`);
        assert.ok((await asRole('anon', `select array_to_string(public.public_bookable_business_ids_for('men'), ',')`)).includes(biz(noMaster)));
        // An inactive link or an inactive master does not count.
        await sql(`update public.service_staff set is_active = false where service_id = '${service(noMaster, 1)}'`);
        assert.ok(!(await asRole('anon', `select array_to_string(public.public_bookable_business_ids_for('men'), ',')`)).includes(biz(noMaster)));
        await sql(`delete from public.service_staff where service_id = '${service(noMaster, 1)}'`);
        for (const invalid of ['all', 'kids', '']) {
            await assert.rejects(asRole('anon', `select public.public_bookable_business_ids_for('${invalid}')`), /INVALID_AUDIENCE/, invalid);
        }

        // The salon side follows businesses.audience: switching the men's salon to `all` shows its women's service.
        await sql(`update public.businesses set audience = 'all' where id = '${biz(CASES.MEN_SALON.n)}'`);
        assert.ok((await asRole('anon', `select array_to_string(public.public_bookable_business_ids_for('women'), ',')`)).includes(biz(CASES.MEN_SALON.n)));
        await sql(`update public.businesses set audience = 'men' where id = '${biz(CASES.MEN_SALON.n)}'`);

        // Visitors and signed-in accounts read the new column; other columns stay closed.
        for (const role of ['anon', 'authenticated']) {
            assert.equal(await asRole(role, `select audience from public.businesses where id = '${biz(CASES.MEN_SALON.n)}'`), 'men', `${role} businesses.audience`);
            await assert.rejects(asRole(role, 'select owner_id from public.businesses'), /permission denied/, `${role} businesses.owner_id`);
            await assert.rejects(asRole(role, 'select audience from public.services'), /permission denied/, `${role} services`);
            await assert.rejects(asRole(role, 'select audience from public.profiles'), /permission denied/, `${role} profiles`);
        }

        // EXECUTE: anon, authenticated, service_role; not PUBLIC. update_service_group: service role only.
        assert.equal(await sql(`select string_agg(r || '=' || has_function_privilege(r, 'public.public_bookable_business_ids_for(text)', 'EXECUTE'), ',' order by r)
            from unnest(array['anon','authenticated','service_role']) r`), 'anon=true,authenticated=true,service_role=true');
        assert.equal(await sql(`select exists (select 1 from aclexplode((select proacl from pg_proc where proname = 'public_bookable_business_ids_for')) a where a.grantee = 0)`), 'f');
        const groupSignature = 'public.update_service_group(uuid, uuid, uuid[], text, text, text, integer, numeric, numeric, boolean, text, text)';
        assert.equal(await sql(`select string_agg(r || '=' || has_function_privilege(r, '${groupSignature}', 'EXECUTE'), ',' order by r)
            from unnest(array['anon','authenticated','service_role']) r`), 'anon=false,authenticated=false,service_role=true');
        assert.equal(await sql(`select count(*) from pg_proc where proname = 'update_service_group'`), '1', 'the old signature is dropped');

        // update_service_group: one group in two branches of ALL_MIXED, then a third branch added.
        const g = CASES.ALL_MIXED.n;
        await sql(`insert into public.branches(id, biz_id, name) values ('${id(150)}', '${biz(g)}', 'Second'), ('${id(151)}', '${biz(g)}', 'Third');
            insert into public.services(id, biz_id, branch_id, name_ru, active, audience) values
                ('${id(950)}', '${biz(g)}', '${branch(g)}', 'Beard', true, 'all'), ('${id(951)}', '${biz(g)}', '${id(150)}', 'Beard', true, 'all');`);
        const groupCall = (branches, audience) => `set role service_role; select public.update_service_group('${biz(g)}', '${id(950)}',
            array[${branches.map((b) => `'${b}'`).join(',')}]::uuid[], 'Beard', null, null, 30, 0, 0, true${audience === undefined ? '' : `, ${audience}`})`;
        const groupAudience = () => sql(`select string_agg(audience, ',' order by branch_id) from public.services where name_ru = 'Beard'`);
        await sql(groupCall([branch(g), id(150)], `'men'`));
        assert.equal(await groupAudience(), 'men,men');
        // NULL (or the argument left out, as older callers do) keeps it; an added branch inherits it.
        await sql(groupCall([branch(g), id(150), id(151)]));
        assert.equal(await groupAudience(), 'men,men,men');
        await sql(groupCall([branch(g), id(150), id(151)], 'null'));
        assert.equal(await groupAudience(), 'men,men,men');
        await assert.rejects(sql(groupCall([branch(g)], `'kids'`)), /INVALID_AUDIENCE/);
        assert.equal(await groupAudience(), 'men,men,men', 'a refused edit changes nothing');

        // Re-running changes nothing.
        const before = await sql(`select md5(string_agg(concat_ws(':', id, audience), ',' order by id)) from (select id, audience from public.businesses union all select id, audience from public.services) x`);
        await sql(migration);
        await sql(sideServiceMigration);
        await sql(specialtyMigration);
        await applyOldScheduleRemoval(sql);
        await installInCatalog(sql);
        await sql(everyoneMigration);
        assert.equal(await sql(`select md5(string_agg(concat_ws(':', id, audience), ',' order by id)) from (select id, audience from public.businesses union all select id, audience from public.services) x`), before);
        assert.equal(await asRole('anon', `select array_to_string(public.public_bookable_business_ids_for('men'), ',')`), expectedFor('men'));

        await assertLiveFunctions(sql, { suite: 'test-audience-split-isolated.cjs' });
        console.log('Audience split: each side sees only salons with services for it (the salon side wins over the service), NULL sees every bookable salon, anon reads businesses.audience, update_service_group keeps the group on one audience; re-run is a no-op.');
    } finally {
        if (created) await docker(['rm', '-f', container]).catch(() => {});
    }
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
