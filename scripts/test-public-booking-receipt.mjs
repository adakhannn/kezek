// Disposable PostgreSQL 17 in Docker only (no network, no project data): the public booking receipt
// as production has it. booking_receipt_public comes from the prod baseline (definition, owner and
// grants, created under its default privileges), then 20261125100100 adds the business time zone and 20261231600000 the
// salon with its branch, contacts and prices; it reads the baseline tables, each with row level security. The receipt
// UUID is the capability: anon gets the ordered localized composition and durations or the single-service fallback and
// no client field, an unknown UUID discloses nothing, and reading bookings directly returns no row.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { POSTGRES_IMAGE } from './lib/isolated-postgres.cjs';
import { assertLiveFunctions, liveFunctionSql, SUPABASE_DEFAULT_PRIVILEGES } from './lib/live-schema.cjs';

const baseline = readFileSync(new URL('../supabase/migrations/20261009110000_prod_baseline.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
// The statement of the prod baseline that starts with `start`, up to `end`.
function baselineStatement(start, end) {
    const from = baseline.indexOf(start);
    assert.ok(from >= 0 && baseline.indexOf(start, from + 1) < 0, `${start}: once in the prod baseline`);
    return baseline.slice(from, baseline.indexOf(end, from) + end.length);
}
// A function as the prod baseline creates it: definition, owner and grants.
function baselineFunction(name) {
    const owner = baselineStatement(`ALTER FUNCTION "public"."${name}"(`, ';\n');
    const from = baseline.indexOf(`CREATE OR REPLACE FUNCTION "public"."${name}"(`);
    assert.ok(from >= 0 && baseline.indexOf(`CREATE OR REPLACE FUNCTION "public"."${name}"(`, from + 1) < 0, `${name}: one definition in the prod baseline`);
    const identity = owner.slice('ALTER FUNCTION '.length, owner.indexOf(' OWNER TO '));
    const grants = baseline.split('\n').filter((line) => /^(GRANT|REVOKE) ALL ON FUNCTION /.test(line) && line.includes(` ON FUNCTION ${identity} `));
    return [baseline.slice(from, baseline.indexOf(owner, from)), owner, ...grants].join('\n');
}
// A table as the prod baseline creates it, with row level security (the receipt needs neither its
// keys, indexes and triggers nor the tables they reference).
const baselineTable = (name) => `${baselineStatement(`CREATE TABLE IF NOT EXISTS "public"."${name}" (`, '\n);\n')}
${baselineStatement(`ALTER TABLE "public"."${name}" ENABLE ROW LEVEL SECURITY;`, ';')}`;

const container = `kezek-booking-receipt-${randomUUID()}`;
const docker = (args, input = '') => new Promise((resolve, reject) => {
    const child = spawn('docker', args, { windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (data) => { out += data; });
    child.stderr.on('data', (data) => { err += data; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(err || out || `exit ${code}`))));
    child.stdin.end(input);
});
const sql = (input) => docker(['exec', '-i', container, 'psql', '-X', '-q', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], input);
const asAnon = (statement) => sql(`set role anon; ${statement};`);
const receipt = async (booking) => JSON.parse(await asAnon(`select row_to_json(r) from public.booking_receipt_public('${booking}') r`));

const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const biz = id(10);
const branch = id(11);
let created = false;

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

    await sql(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
${SUPABASE_DEFAULT_PRIVILEGES}
${baselineStatement('CREATE TYPE "public"."booking_status" AS ENUM (', '\n);\n')}
${['services', 'staff', 'bookings', 'booking_services'].map(baselineTable).join('\n')}
-- The receipt of 20261125100100 also reads the business time zone (ARCH-11).
create table public.businesses(id uuid primary key, tz text);
alter table public.businesses enable row level security;
insert into public.businesses(id, tz) values ('${biz}', 'Europe/Moscow');
-- As in production, client roles may SELECT bookings and RLS decides the rows: no policy admits anon
-- (20261110123000_service_only_booking_commands revoked only the writes of the baseline grants).
grant select on public.bookings to anon, authenticated;
insert into public.services(id, biz_id, branch_id, name_ru, name_ky, name_en, duration_min, price_from, price_to)
    values ('${id(1)}', '${biz}', '${branch}', 'Первая', 'Биринчи', 'First', 60, 500, 700),
           ('${id(2)}', '${biz}', '${branch}', 'Вторая', 'Экинчи', 'Second', 1, 100, 100);
insert into public.staff(id, biz_id, branch_id, full_name) values ('${id(3)}', '${biz}', '${branch}', 'Test staff');
insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, status, start_at, end_at, client_phone)
    values ('${id(4)}', '${biz}', '${branch}', '${id(1)}', '${id(3)}', 'confirmed', '2099-01-05T09:00:00+06:00', '2099-01-05T10:01:00+06:00', 'PRIVATE'),
           ('${id(5)}', '${biz}', '${branch}', '${id(1)}', '${id(3)}', 'cancelled', '2099-01-05T11:00:00+06:00', '2099-01-05T12:00:00+06:00', 'PRIVATE');
insert into public.booking_services(booking_id, service_id, duration_min, order_index)
    values ('${id(4)}', '${id(2)}', 1, 1), ('${id(4)}', '${id(1)}', 60, 0);
${baselineFunction('booking_receipt_public')}`);

    const composed = await receipt(id(4));
    assert.equal(composed.status, 'confirmed');
    assert.deepEqual(composed.services.map((s) => [s.name_en, s.duration_min]), [['First', 60], ['Second', 1]]);
    assert.deepEqual(Object.keys(composed), ['id', 'status', 'start_at', 'end_at', 'staff_name', 'services']);
    const single = await receipt(id(5));
    assert.equal(single.status, 'cancelled');
    assert.equal(single.services.length, 1);
    assert.equal(single.services[0].duration_min, 60);
    assert.equal(await asAnon(`select count(*) from public.booking_receipt_public('${id(99)}')`), '0');
    // The bookings and their client phones exist, but anon reads none of them directly.
    assert.equal(await sql('select count(*) from public.bookings'), '2');
    assert.equal(await asAnon('select count(*) from public.bookings'), '0', 'RLS hides every booking from anon');
    assert.equal(await sql("select has_function_privilege('anon', 'public.booking_receipt_public(uuid)', 'execute')"), 't');

    // 20261125100100 (ARCH-11): the receipt also returns the business time zone, NULL as Asia/Bishkek;
    // composition, privacy and access stay as they were.
    await sql(readFileSync(new URL('../supabase/migrations/20261125100100_booking_receipt_time_zone.sql', import.meta.url), 'utf8'));
    const zoned = await receipt(id(4));
    assert.deepEqual(Object.keys(zoned), ['id', 'status', 'start_at', 'end_at', 'staff_name', 'services', 'tz']);
    assert.equal(zoned.tz, 'Europe/Moscow');
    assert.deepEqual(zoned.services, composed.services);
    await sql(`update public.businesses set tz = null where id = '${biz}'`);
    assert.equal((await receipt(id(4))).tz, 'Asia/Bishkek');
    assert.equal(await asAnon(`select count(*) from public.booking_receipt_public('${id(99)}')`), '0');
    for (const role of ['anon', 'authenticated', 'service_role']) {
        assert.equal(await sql(`select has_function_privilege('${role}', 'public.booking_receipt_public(uuid)', 'execute')`), 't', role);
    }
    assert.equal(await sql("select bool_or(a.grantee = 0) from pg_proc p, aclexplode(p.proacl) a where p.oid = 'public.booking_receipt_public(uuid)'::regprocedure"), 'f');

    // 20261231600000: a person who booked without an account has only this page, so it also names the salon, the branch
    // and their phones with the price of each service (docs/BUGS.md B-040). No client field, the same access.
    await sql(`alter table public.businesses add column name text, add column slug text, add column is_approved boolean,
        add column phones text[], add column contact_phone text, add column contact_whatsapp text;
create table public.branches(id uuid primary key, name text, address text, lat double precision, lon double precision,
    contact_phone text, contact_whatsapp text, inherit_business_contacts boolean);
alter table public.branches enable row level security;
update public.businesses set name = 'Salon', slug = 'salon', is_approved = true, phones = '{+996555000001}' where id = '${biz}';
insert into public.branches values ('${branch}', 'Centre', '1 Main st', 40.5, 72.8, '+996700000003', null, true);`);
    await sql(readFileSync(new URL('../supabase/migrations/20261231600000_guest_receipt_names_the_salon.sql', import.meta.url), 'utf8'));
    const named = await receipt(id(4));
    assert.deepEqual(Object.keys(named), ['id', 'status', 'start_at', 'end_at', 'staff_name', 'services', 'tz', 'salon']);
    assert.deepEqual(named.services.map((s) => [s.name_en, s.duration_min, s.price_from, s.price_to]), [['First', 60, 500, 700], ['Second', 1, 100, 100]]);
    assert.deepEqual(named.salon, {
        name: 'Salon', slug: 'salon', phones: ['+996555000001'], contact_phone: null, contact_whatsapp: null,
        branch: { name: 'Centre', address: '1 Main st', lat: 40.5, lon: 72.8, contact_phone: '+996700000003', contact_whatsapp: null, inherit_business_contacts: true },
    });
    assert.ok(!JSON.stringify(named).includes('PRIVATE'), 'the client phone is not in the receipt');
    assert.deepEqual((await receipt(id(5))).services.map((s) => [s.name_en, s.price_from]), [['First', 500]]);
    // The page of a salon that is not approved does not open: its name stays, the link does not.
    await sql(`update public.businesses set is_approved = false where id = '${biz}'; delete from public.branches`);
    assert.deepEqual([(await receipt(id(4))).salon.name, (await receipt(id(4))).salon.slug, (await receipt(id(4))).salon.branch], ['Salon', null, null]);
    assert.equal(await asAnon(`select count(*) from public.booking_receipt_public('${id(99)}')`), '0');
    for (const role of ['anon', 'authenticated', 'service_role']) {
        assert.equal(await sql(`select has_function_privilege('${role}', 'public.booking_receipt_public(uuid)', 'execute')`), 't', role);
    }
    assert.equal(await sql("select bool_or(a.grantee = 0) from pg_proc p, aclexplode(p.proacl) a where p.oid = 'public.booking_receipt_public(uuid)'::regprocedure"), 'f');

    // 20270102100000 (W-025): the price of the day of the booking; a booking from before the columns follows the price list.
    await sql(`alter table public.bookings add column price_from numeric, add column price_to numeric;
        ${liveFunctionSql('public.booking_receipt_public(uuid)')}
        update public.services set price_from = 9000, price_to = 9000;
        update public.booking_services set price_from = 500, price_to = 700 where booking_id = '${id(4)}' and service_id = '${id(1)}';
        update public.bookings set price_from = 450, price_to = 450 where id = '${id(5)}';`);
    assert.deepEqual((await receipt(id(4))).services.map((s) => [s.price_from, s.price_to]), [[500, 700], [9000, 9000]]);
    assert.deepEqual((await receipt(id(5))).services.map((s) => [s.price_from, s.price_to]), [[450, 450]]);

    await assertLiveFunctions(sql, { suite: 'test-public-booking-receipt.mjs' });
    console.log('PASS: anon exact UUID receipt returns ordered localized composition/durations/prices, single-service fallback and the salon with its contacts; no private fields, unknown booking disclosure or direct booking read');
} finally {
    if (created) await docker(['rm', '-f', container]).catch(() => {});
}
