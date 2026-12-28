// Integration fixture for 20261130090000_public_bookable_businesses (salon onboarding, package 3) and
// 20261231840000_business_in_catalog (a place that opens only by its link). A
// disposable PostgreSQL shows that business_is_bookable answers true only for an approved business with
// an active branch with hours and an active service performed by an active master of the business with a
// published week (20261231620000 dropped the old schedule model; one day set on its own is not a schedule),
// or with an upcoming booking that is not cancelled or a no-show; that
// public_bookable_business_ids lists exactly those approved businesses; that anon and authenticated
// sessions can call both although RLS hides the tables they read; that a re-run changes nothing; and that a
// business out of the catalogue leaves the list, while the question about it alone still answers true.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { applyOldScheduleRemoval, assertLiveFunctions, liveFunctionSql, withoutOldScheduleTables } = require('./lib/live-schema.cjs');

const migrations = path.join(__dirname, '..', 'supabase', 'migrations');
const migration = withoutOldScheduleTables(fs.readFileSync(path.join(migrations, '20261130090000_public_bookable_businesses.sql'), 'utf8').replace(/\r/g, ''));
const inCatalogMigration = fs.readFileSync(path.join(migrations, '20261231840000_business_in_catalog.sql'), 'utf8').replace(/\r/g, '');

const container = `kezek-public-bookable-${randomUUID()}`;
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
// One business per case; each gets branch 1xx, service 2xx, staff 3xx with the same suffix.
const CASES = {
    READY: 1, EMPTY: 2, NO_HOURS: 3, NO_SCHEDULE: 4, LINK_INACTIVE: 5, DAY_ONLY: 6, FOREIGN_WEEK: 7, FUTURE_BOOKING: 10,
    CANCELLED_BOOKING: 11, PAST_BOOKING: 12, UNAPPROVED: 13, FOREIGN_STAFF: 14, INACTIVE_SERVICE: 16, INACTIVE_BRANCH: 17,
};
const biz = (n) => id(n);
const branch = (n) => id(100 + n);
const service = (n) => id(200 + n);
const staff = (n) => id(300 + n);

const fixture = `
create role anon; create role authenticated; create role service_role bypassrls;
create type public.booking_status as enum ('hold', 'confirmed', 'paid', 'cancelled', 'no_show');

create table public.businesses(id uuid primary key, name text, is_approved boolean default true, tz text default 'Asia/Bishkek');
create table public.branches(id uuid primary key, biz_id uuid not null references public.businesses(id), is_active boolean default true);
create table public.branch_working_hours(id uuid primary key default gen_random_uuid(), biz_id uuid not null, branch_id uuid not null references public.branches(id), day_of_week smallint not null);
create table public.services(id uuid primary key, biz_id uuid not null references public.businesses(id), branch_id uuid not null, active boolean default true);
create table public.staff(id uuid primary key, biz_id uuid not null references public.businesses(id), branch_id uuid not null, is_active boolean default true);
create table public.service_staff(service_id uuid not null references public.services(id), staff_id uuid not null references public.staff(id), is_active boolean not null default true);
create table public.staff_schedule_versions(id uuid primary key default gen_random_uuid(), staff_id uuid not null, biz_id uuid not null, kind text not null);
create table public.bookings(id uuid primary key default gen_random_uuid(), biz_id uuid not null, start_at timestamptz not null, status public.booking_status not null);

-- Client sessions read none of these tables directly (RLS on, no policies, no grants).
do $$ declare t text; begin
    foreach t in array array['businesses','branches','branch_working_hours','services','staff','service_staff',
        'staff_schedule_versions','bookings'] loop
        execute format('alter table public.%I enable row level security', t);
        execute format('revoke all on public.%I from public, anon, authenticated', t);
    end loop;
end $$;

-- New objects are closed to client roles (20261119030000_closed_default_privileges).
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
alter default privileges for role postgres revoke execute on functions from public;
`;

function complete(n, { hours = true, link = true, branchActive = true, serviceActive = true, staffBiz = n } = {}) {
    return `
insert into public.branches(id, biz_id, is_active) values ('${branch(n)}', '${biz(n)}', ${branchActive});
${hours ? `insert into public.branch_working_hours(biz_id, branch_id, day_of_week) values ('${biz(n)}', '${branch(n)}', 1);` : ''}
insert into public.services(id, biz_id, branch_id, active) values ('${service(n)}', '${biz(n)}', '${branch(n)}', ${serviceActive});
insert into public.staff(id, biz_id, branch_id) values ('${staff(n)}', '${biz(staffBiz)}', '${branch(n)}');
insert into public.service_staff(service_id, staff_id, is_active) values ('${service(n)}', '${staff(n)}', ${link});`;
}
const version = (n, kind = 'week', owner = n) => `insert into public.staff_schedule_versions(staff_id, biz_id, kind) values ('${staff(n)}', '${biz(owner)}', '${kind}');`;

const data = `
insert into public.businesses(id, name, is_approved) select id, 'Business ' || n, n <> ${CASES.UNAPPROVED}
    from (values ${Object.values(CASES).map((n) => `('${biz(n)}'::uuid, ${n})`).join(', ')}) v(id, n);
${complete(CASES.READY)} ${version(CASES.READY)}
${complete(CASES.NO_HOURS, { hours: false })} ${version(CASES.NO_HOURS)}
${complete(CASES.NO_SCHEDULE)}
${complete(CASES.LINK_INACTIVE, { link: false })} ${version(CASES.LINK_INACTIVE)}
${complete(CASES.DAY_ONLY)} ${version(CASES.DAY_ONLY, 'day')}
${complete(CASES.FOREIGN_WEEK)} ${version(CASES.FOREIGN_WEEK, 'week', CASES.EMPTY)}
insert into public.bookings(biz_id, start_at, status) values
    ('${biz(CASES.FUTURE_BOOKING)}', now() + interval '2 days', 'confirmed'),
    ('${biz(CASES.CANCELLED_BOOKING)}', now() + interval '2 days', 'cancelled'),
    ('${biz(CASES.CANCELLED_BOOKING)}', now() + interval '3 days', 'no_show'),
    ('${biz(CASES.PAST_BOOKING)}', now() - interval '2 days', 'confirmed');
${complete(CASES.UNAPPROVED)} ${version(CASES.UNAPPROVED)}
${complete(CASES.FOREIGN_STAFF, { staffBiz: CASES.EMPTY })} ${version(CASES.FOREIGN_STAFF)}
${complete(CASES.INACTIVE_SERVICE, { serviceActive: false })} ${version(CASES.INACTIVE_SERVICE)}
${complete(CASES.INACTIVE_BRANCH, { branchActive: false })} ${version(CASES.INACTIVE_BRANCH)}
`;

const BOOKABLE = ['READY', 'FUTURE_BOOKING'];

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
        await applyOldScheduleRemoval(sql);
        await sql(`create schema private; ${liveFunctionSql('private.guard_server_only_columns()')}`);
        await sql(inCatalogMigration);

        // Each case, from an anonymous visitor's session (the catalog reads with the anon key).
        for (const [name, n] of Object.entries(CASES)) {
            const answer = await asRole('anon', `select public.business_is_bookable('${biz(n)}')`);
            assert.equal(answer, BOOKABLE.includes(name) ? 't' : 'f', name);
        }
        // A missing business is not bookable.
        assert.equal(await asRole('anon', `select public.business_is_bookable('${id(999)}')`), 'f');

        // The list holds exactly the bookable approved businesses, for anon and signed-in sessions.
        const expected = BOOKABLE.map((name) => biz(CASES[name])).sort().join(',');
        for (const role of ['anon', 'authenticated', 'service_role']) {
            assert.equal(await asRole(role, `select array_to_string(public.public_bookable_business_ids(), ',')`), expected, role);
        }
        // The tables stay closed to client sessions: the functions are the only window.
        await assert.rejects(asRole('anon', 'select count(*) from public.branch_working_hours'), /permission denied/);

        // Never hide a business with upcoming bookings: an empty business with a hold stays listed too.
        await sql(`insert into public.bookings(biz_id, start_at, status) values ('${biz(CASES.EMPTY)}', now() + interval '1 hour', 'hold')`);
        assert.equal(await asRole('anon', `select public.business_is_bookable('${biz(CASES.EMPTY)}')`), 't');
        await sql(`delete from public.bookings where biz_id = '${biz(CASES.EMPTY)}'`);

        // Without the last master's published week the business is hidden again.
        await sql(`delete from public.staff_schedule_versions where staff_id = '${staff(CASES.READY)}'`);
        assert.equal(await asRole('anon', `select public.business_is_bookable('${biz(CASES.READY)}')`), 'f');
        await sql(version(CASES.READY));

        // Out of the catalogue (20261231840000): not in the list for anybody, but its own page still finds it bookable.
        assert.equal(await sql(`select count(*) from public.businesses where not in_catalog`), '0', 'everybody is in the catalogue by default');
        await sql(`update public.businesses set in_catalog = false where id = '${biz(CASES.READY)}'`);
        for (const role of ['anon', 'authenticated', 'service_role']) {
            assert.equal(await asRole(role, `select array_to_string(public.public_bookable_business_ids(), ',')`), biz(CASES.FUTURE_BOOKING), `${role}: only by the link`);
        }
        assert.equal(await asRole('anon', `select public.business_is_bookable('${biz(CASES.READY)}')`), 't', 'the page of the place itself works');
        // Client sessions read the column (the page tells search engines not to index the place) and never write it.
        assert.equal(await sql(`select string_agg(r || '=' || has_column_privilege(r, 'public.businesses', 'in_catalog', 'SELECT') || '/' || has_column_privilege(r, 'public.businesses', 'in_catalog', 'UPDATE'), ',' order by r)
            from unnest(array['anon','authenticated']) r`), 'anon=true/false,authenticated=true/false');
        await sql(`grant select, insert, update on public.businesses to authenticated; create policy everything on public.businesses for all to authenticated using (true) with check (true);`);
        await assert.rejects(asRole('authenticated', `update public.businesses set in_catalog = true where id = '${biz(CASES.READY)}'`), /SERVER_ONLY_COLUMN/, 'the guard holds even with a right to update');
        await asRole('authenticated', `insert into public.businesses(id, name, in_catalog) values ('${id(998)}', 'New', false)`);
        assert.equal(await sql(`select in_catalog from public.businesses where id = '${id(998)}'`), 't', 'a new business cannot choose it either');
        await sql(`delete from public.businesses where id = '${id(998)}'; drop policy everything on public.businesses; revoke all on public.businesses from authenticated;
            grant select (in_catalog) on public.businesses to authenticated;
            update public.businesses set in_catalog = true where id = '${biz(CASES.READY)}'`);

        // EXECUTE: anon, authenticated and service_role; not PUBLIC.
        assert.equal(await sql(`select string_agg(r || '=' || has_function_privilege(r, 'public.business_is_bookable(uuid)', 'EXECUTE'), ',' order by r)
            from unnest(array['anon','authenticated','service_role']) r`), 'anon=true,authenticated=true,service_role=true');
        assert.equal(await sql(`select exists (select 1 from aclexplode((select proacl from pg_proc where proname = 'public_bookable_business_ids')) a where a.grantee = 0)`), 'f');

        // Re-running the rule changes nothing.
        await sql(migration);
        await applyOldScheduleRemoval(sql);
        assert.equal(await asRole('anon', `select array_to_string(public.public_bookable_business_ids(), ',')`), expected);
        await sql(liveFunctionSql('public.public_bookable_business_ids()'));

        await assertLiveFunctions(sql, { suite: 'test-public-bookable-businesses-isolated.cjs' });
        console.log('Public bookable businesses (package 3): only approved businesses a client can book, or with upcoming bookings, are listed, one out of the catalogue only by its link; anon can ask, the tables stay closed; re-run is a no-op.');
    } finally {
        if (created) await docker(['rm', '-f', container]).catch(() => {});
    }
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
