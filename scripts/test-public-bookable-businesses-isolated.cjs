// Integration fixture for 20261130090000_public_bookable_businesses (salon onboarding, package 3). A
// disposable PostgreSQL shows that business_is_bookable answers true only for an approved business with
// an active branch with hours and an active service performed by an active master of the business with a
// schedule (a published week, a weekly/range rule in force, a dated rule from today on, or legacy
// working_hours), or with an upcoming booking that is not cancelled or a no-show; that
// public_bookable_business_ids lists exactly those approved businesses; that anon and authenticated
// sessions can call both although RLS hides the tables they read; and that a re-run changes nothing.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { assertLiveFunctions } = require('./lib/live-schema.cjs');

const migrations = path.join(__dirname, '..', 'supabase', 'migrations');
const migration = fs.readFileSync(path.join(migrations, '20261130090000_public_bookable_businesses.sql'), 'utf8').replace(/\r/g, '');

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
    READY_RULE: 1, EMPTY: 2, NO_HOURS: 3, NO_SCHEDULE: 4, LINK_INACTIVE: 5, PAST_DATE_RULE: 6, FUTURE_DATE_RULE: 7,
    WEEK_VERSION: 8, WORKING_HOURS: 9, FUTURE_BOOKING: 10, CANCELLED_BOOKING: 11, PAST_BOOKING: 12, UNAPPROVED: 13,
    FOREIGN_STAFF: 14, ENDED_RANGE: 15, INACTIVE_SERVICE: 16, INACTIVE_BRANCH: 17,
};
const biz = (n) => id(n);
const branch = (n) => id(100 + n);
const service = (n) => id(200 + n);
const staff = (n) => id(300 + n);

const fixture = `
create role anon; create role authenticated; create role service_role bypassrls;
create type public.schedule_rule_kind as enum ('weekly', 'date', 'range');
create type public.booking_status as enum ('hold', 'confirmed', 'paid', 'cancelled', 'no_show');

create table public.businesses(id uuid primary key, name text, is_approved boolean default true, tz text default 'Asia/Bishkek');
create table public.branches(id uuid primary key, biz_id uuid not null references public.businesses(id), is_active boolean default true);
create table public.branch_working_hours(id uuid primary key default gen_random_uuid(), biz_id uuid not null, branch_id uuid not null references public.branches(id), day_of_week smallint not null);
create table public.services(id uuid primary key, biz_id uuid not null references public.businesses(id), branch_id uuid not null, active boolean default true);
create table public.staff(id uuid primary key, biz_id uuid not null references public.businesses(id), branch_id uuid not null, is_active boolean default true);
create table public.service_staff(service_id uuid not null references public.services(id), staff_id uuid not null references public.staff(id), is_active boolean not null default true);
create table public.staff_schedule_versions(id uuid primary key default gen_random_uuid(), staff_id uuid not null, biz_id uuid not null, kind text not null);
create table public.staff_schedule_rules(id uuid primary key default gen_random_uuid(), biz_id uuid not null, staff_id uuid not null,
    kind public.schedule_rule_kind not null, day_of_week smallint, date_on date, date_from date, date_to date, is_active boolean not null default true);
create table public.working_hours(id uuid primary key default gen_random_uuid(), biz_id uuid not null, staff_id uuid not null, day_of_week smallint not null);
create table public.bookings(id uuid primary key default gen_random_uuid(), biz_id uuid not null, start_at timestamptz not null, status public.booking_status not null);

-- Client sessions read none of these tables directly (RLS on, no policies, no grants).
do $$ declare t text; begin
    foreach t in array array['businesses','branches','branch_working_hours','services','staff','service_staff',
        'staff_schedule_versions','staff_schedule_rules','working_hours','bookings'] loop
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
const weekly = (n) => `insert into public.staff_schedule_rules(biz_id, staff_id, kind, day_of_week) values ('${biz(n)}', '${staff(n)}', 'weekly', 1);`;

const data = `
insert into public.businesses(id, name, is_approved) select id, 'Business ' || n, n <> ${CASES.UNAPPROVED}
    from (values ${Object.values(CASES).map((n) => `('${biz(n)}'::uuid, ${n})`).join(', ')}) v(id, n);
${complete(CASES.READY_RULE)} ${weekly(CASES.READY_RULE)}
${complete(CASES.NO_HOURS, { hours: false })} ${weekly(CASES.NO_HOURS)}
${complete(CASES.NO_SCHEDULE)}
${complete(CASES.LINK_INACTIVE, { link: false })} ${weekly(CASES.LINK_INACTIVE)}
${complete(CASES.PAST_DATE_RULE)}
insert into public.staff_schedule_rules(biz_id, staff_id, kind, date_on) values ('${biz(CASES.PAST_DATE_RULE)}', '${staff(CASES.PAST_DATE_RULE)}', 'date', current_date - 3);
${complete(CASES.FUTURE_DATE_RULE)}
insert into public.staff_schedule_rules(biz_id, staff_id, kind, date_on) values ('${biz(CASES.FUTURE_DATE_RULE)}', '${staff(CASES.FUTURE_DATE_RULE)}', 'date', current_date + 3);
${complete(CASES.WEEK_VERSION)}
insert into public.staff_schedule_versions(staff_id, biz_id, kind) values ('${staff(CASES.WEEK_VERSION)}', '${biz(CASES.WEEK_VERSION)}', 'week');
${complete(CASES.WORKING_HOURS)}
insert into public.working_hours(biz_id, staff_id, day_of_week) values ('${biz(CASES.WORKING_HOURS)}', '${staff(CASES.WORKING_HOURS)}', 1);
insert into public.bookings(biz_id, start_at, status) values
    ('${biz(CASES.FUTURE_BOOKING)}', now() + interval '2 days', 'confirmed'),
    ('${biz(CASES.CANCELLED_BOOKING)}', now() + interval '2 days', 'cancelled'),
    ('${biz(CASES.CANCELLED_BOOKING)}', now() + interval '3 days', 'no_show'),
    ('${biz(CASES.PAST_BOOKING)}', now() - interval '2 days', 'confirmed');
${complete(CASES.UNAPPROVED)} ${weekly(CASES.UNAPPROVED)}
${complete(CASES.FOREIGN_STAFF, { staffBiz: CASES.EMPTY })} ${weekly(CASES.FOREIGN_STAFF)}
${complete(CASES.ENDED_RANGE)}
insert into public.staff_schedule_rules(biz_id, staff_id, kind, date_from, date_to) values ('${biz(CASES.ENDED_RANGE)}', '${staff(CASES.ENDED_RANGE)}', 'range', current_date - 30, current_date - 1);
${complete(CASES.INACTIVE_SERVICE, { serviceActive: false })} ${weekly(CASES.INACTIVE_SERVICE)}
${complete(CASES.INACTIVE_BRANCH, { branchActive: false })} ${weekly(CASES.INACTIVE_BRANCH)}
`;

const BOOKABLE = ['READY_RULE', 'FUTURE_DATE_RULE', 'WEEK_VERSION', 'WORKING_HOURS', 'FUTURE_BOOKING'];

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

        // Turning the last master's schedule off hides the business again.
        await sql(`update public.staff_schedule_rules set is_active = false where staff_id = '${staff(CASES.READY_RULE)}'`);
        assert.equal(await asRole('anon', `select public.business_is_bookable('${biz(CASES.READY_RULE)}')`), 'f');
        await sql(`update public.staff_schedule_rules set is_active = true where staff_id = '${staff(CASES.READY_RULE)}'`);

        // EXECUTE: anon, authenticated and service_role; not PUBLIC.
        assert.equal(await sql(`select string_agg(r || '=' || has_function_privilege(r, 'public.business_is_bookable(uuid)', 'EXECUTE'), ',' order by r)
            from unnest(array['anon','authenticated','service_role']) r`), 'anon=true,authenticated=true,service_role=true');
        assert.equal(await sql(`select exists (select 1 from aclexplode((select proacl from pg_proc where proname = 'public_bookable_business_ids')) a where a.grantee = 0)`), 'f');

        // Re-running changes nothing.
        await sql(migration);
        assert.equal(await asRole('anon', `select array_to_string(public.public_bookable_business_ids(), ',')`), expected);

        await assertLiveFunctions(sql, { suite: 'test-public-bookable-businesses-isolated.cjs' });
        console.log('Public bookable businesses (package 3): only approved businesses a client can book, or with upcoming bookings, are listed; anon can ask, the tables stay closed; re-run is a no-op.');
    } finally {
        if (created) await docker(['rm', '-f', container]).catch(() => {});
    }
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
