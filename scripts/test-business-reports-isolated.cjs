// Integration fixture for 20261229100000_business_reports (owner «Отчёты», docs/analytics/REPORTS.md). A disposable
// PostgreSQL with the tables the report reads, the production helpers (normalize_booking_phone, the business-manager
// predicates, the business time zone) and the live Finance snapshot (read_finance_report_snapshot) checks: only the
// service role may call it and only for a manager of the business (never a master, another business's owner or a
// client); a branch or master of another business and a bad range are refused; bookings by visit day with holds out,
// one row per booking however often its status moved, upcoming vs not closed, online vs staff-made; the money equals
// the Finance turnover (closed shifts' total + open shifts' lines, walk-ins, package and promotion prices as charged)
// for the same filters, today included; client identity by card key (a merged guest phone counts as its account, the
// team is never a client), new vs returning, lapsed clients; services, masters and the weekday x hour load; the day
// bounds of the business time zone; bookings.created_via from the booking writers and walk-in entries, unchangeable
// afterwards; the backfill of older bookings (20261229130000) from proven signals only, without notifications, a
// failing row kept null, idempotent. Synthetic data only; no Supabase connection.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { applyMigrationFunctionsWhereExist, assertLiveFunctions, liveFunctionSql } = require('./lib/live-schema.cjs');

const migrations = path.join(__dirname, '..', 'supabase', 'migrations');
const read = (file) => fs.readFileSync(path.join(migrations, file), 'utf8').replace(/\r/g, '');

const container = `kezek-reports-${randomUUID()}`;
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
const lit = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);

const id = () => randomUUID();
const TZ = 'Asia/Bishkek';
const [bizA, bizB, branchA1, branchA2, branchB] = [id(), id(), id(), id(), id()];
const [owner, manager, masterUser, ownerB, stranger, acc1] = [id(), id(), id(), id(), id(), id()];
const [m1, m2, mB] = [id(), id(), id()];
const [haircut, color, serviceB] = [id(), id(), id()];
const R = { owner: id(), manager: id(), staff: id(), client: id() };
let created = false;

// The six booking writers, as stubs with their live interface: the trigger reads the writer's name from the call stack.
const WRITERS = {
    'public._hold_slot_for_actor(uuid,uuid,uuid,uuid,timestamp with time zone,uuid)': 'online',
    'public._hold_complex_slot_for_actor(uuid,uuid,uuid,timestamp with time zone,jsonb,uuid)': 'online',
    'public.hold_slot_guest(uuid,uuid,uuid,uuid,timestamp with time zone,text,text,text)': 'online',
    'public.hold_complex_slot_guest(uuid,uuid,uuid,timestamp with time zone,jsonb,text,text,text)': 'online',
    'public.create_internal_booking(uuid,uuid,uuid,uuid,timestamp with time zone,integer,uuid,text,text)': 'staff',
    'public.create_internal_complex_booking(uuid,uuid,uuid,timestamp with time zone,jsonb,uuid,text,text,text)': 'staff',
};
function writerStubSql(signature) {
    const live = liveFunctionSql(signature);
    const start = live.indexOf('AS $function$') + 'AS $function$'.length;
    const end = live.indexOf('$function$', start);
    const service = signature.includes('jsonb') ? "(p_services->0->>'service_id')::uuid" : 'p_service_id';
    const body = `
declare v uuid;
begin
    insert into public.bookings(biz_id, branch_id, service_id, staff_id, status, start_at, end_at)
    values (p_biz_id, p_branch_id, ${service}, p_staff_id, 'confirmed', p_start, p_start + interval '30 minutes')
    returning id into v;
    return v;
end;
`;
    return live.slice(0, start) + body + live.slice(end);
}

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

        await sql(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema private;
            grant usage on schema public to anon, authenticated, service_role;
            create table auth.users(id uuid primary key, phone text, phone_confirmed_at timestamptz, deleted_at timestamptz);
            create type public.booking_status as enum ('hold', 'confirmed', 'paid', 'cancelled', 'no_show');
            create table public.businesses(id uuid primary key, owner_id uuid, tz text);
            create table public.branches(id uuid primary key, biz_id uuid, name text);
            create table public.roles(id uuid primary key, key text, scope text);
            create table public.user_roles(user_id uuid, role_id uuid, biz_id uuid);
            create table public.user_global_roles(user_id uuid, role_id uuid);
            create table public.super_admins_legacy(user_id uuid);
            create table public.profiles(id uuid primary key, full_name text, phone text);
            create table public.staff(id uuid primary key, biz_id uuid, full_name text, user_id uuid, phone text, is_active boolean default true,
                branch_id uuid, hourly_rate numeric, percent_master numeric default 60, percent_salon numeric default 40);
            create table public.services(id uuid primary key, biz_id uuid, name_ru text not null, name_ky text, name_en text, branch_id uuid);
            create table public.booking_services(booking_id uuid not null, service_id uuid not null, duration_min integer, order_index integer);
            create table public.bookings(id uuid primary key default gen_random_uuid(), biz_id uuid not null, branch_id uuid not null,
                service_id uuid not null, staff_id uuid not null, client_id uuid, client_name text, client_phone text,
                status public.booking_status not null, start_at timestamptz not null, end_at timestamptz not null, source text default 'web');
            create table public.walk_in_queue_entries(id uuid primary key default gen_random_uuid(), booking_id uuid, origin text not null);
            create table public.booking_creation_requests(request_id uuid primary key default gen_random_uuid(), caller_hash text not null,
                booking_id uuid, created_at timestamptz not null default now());
            create table public.business_clients(id uuid primary key default gen_random_uuid(), biz_id uuid not null, client_id uuid,
                phone_e164 text, anonymized_at timestamptz, merged_into_id uuid, created_at timestamptz default now());
            create table public.visit_package_plans(id uuid primary key, biz_id uuid);
            create table public.client_visit_packages(id uuid primary key default gen_random_uuid(), client_id uuid, plan_id uuid);
            create table public.staff_shifts(id uuid primary key default gen_random_uuid(), biz_id uuid, staff_id uuid, branch_id uuid,
                shift_date date not null, status text not null default 'open', total_amount numeric default 0, master_share numeric default 0,
                salon_share numeric default 0, consumables_amount numeric default 0, late_minutes integer default 0, tips_amount numeric default 0,
                topup_amount numeric default 0, opened_at timestamptz, ledger_revision bigint not null default 0);
            create table public.staff_shift_items(id uuid primary key default gen_random_uuid(), shift_id uuid not null, booking_id uuid,
                service_amount numeric not null default 0, discount_amount numeric not null default 0, package_amount numeric not null default 0,
                tip_amount numeric not null default 0, consumables_amount numeric not null default 0, payment_method text not null default 'cash',
                client_name text, service_name text, created_at timestamptz not null default clock_timestamp());`);
        await sql([
            'public.normalize_booking_phone(text)',
            'public.finance_is_platform_admin(uuid)',
            'public.finance_can_manage_business(uuid,uuid)',
            'public.finance_business_timezone(uuid)',
            'public.read_finance_report_snapshot(uuid,date,date,uuid,uuid)',
        ].map(liveFunctionSql).join('\n'));
        await sql(Object.keys(WRITERS).map(writerStubSql).join('\n'));
        await sql(read('20261229100000_business_reports.sql'));
        // 20261231330000: the team rules without the retired role manager.
        await applyMigrationFunctionsWhereExist(sql, '20261231330000_retire_manager_role_rights.sql');
        // 20261231520000 (audit A11 step 2): the functions without the retired keys admin and manager.
        await applyMigrationFunctionsWhereExist(sql, '20261231520000_retire_admin_manager_functions.sql');
        // 20261231700000: a place in the live queue that somebody left is not a cancelled booking.
        await applyMigrationFunctionsWhereExist(sql, '20261231700000_queue_places_are_not_cancellations.sql');

        const T = await sql(`select (now() at time zone '${TZ}')::date`);
        const day = (k) => {
            const d = new Date(`${T}T00:00:00Z`);
            d.setUTCDate(d.getUTCDate() - k);
            return d.toISOString().slice(0, 10);
        };
        const at = (k, time = '10:00') => `(timestamp '${day(k)} ${time}' at time zone '${TZ}')`;

        // ---------------------------------------------------------------- fixture
        await sql(`insert into public.businesses values ('${bizA}', '${owner}', '${TZ}'), ('${bizB}', '${ownerB}', '${TZ}');
            insert into public.branches values ('${branchA1}', '${bizA}', 'Центр'), ('${branchA2}', '${bizA}', 'Юг'), ('${branchB}', '${bizB}', 'B');
            insert into public.roles values ('${R.owner}', 'owner', 'business') /* the roles manager and admin are retired (20261231330100, 20261231510000): this person is a co-owner */,
                ('${R.staff}', 'staff', 'business'), ('${R.client}', 'client', 'business');
            insert into public.user_roles values ('${manager}', '${R.owner}', '${bizA}'), ('${masterUser}', '${R.staff}', '${bizA}'),
                ('${ownerB}', '${R.owner}', '${bizB}'), ('${stranger}', '${R.client}', '${bizA}');
            insert into public.staff(id, biz_id, full_name, user_id, phone, branch_id) values
                ('${m1}', '${bizA}', 'Асель', '${masterUser}', null, '${branchA1}'),
                ('${m2}', '${bizA}', 'Бакыт', null, '+996700000009', '${branchA2}'),
                ('${mB}', '${bizB}', 'Чужой', null, null, '${branchB}');
            insert into public.services values ('${haircut}', '${bizA}', 'Стрижка', 'Чач кыркуу', 'Haircut'),
                ('${color}', '${bizA}', 'Окрашивание', null, null), ('${serviceB}', '${bizB}', 'Чужая', null, null);
            insert into auth.users values ('${acc1}', '996700000001', now(), null);
            insert into public.profiles values ('${acc1}', 'Айбек', null);`);
        const bk = {};
        const booking = async (name, { staff = m1, branch = branchA1, service = haircut, client = null, guestName = null, phone = null,
            status = 'paid', when, biz = bizA, source = null }) => {
            bk[name] = id();
            await sql(`begin; ${source ? `set local app.booking_source = '${source}';` : ''}
                insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, client_id, client_name, client_phone, status, start_at, end_at)
                values ('${bk[name]}', '${biz}', '${branch}', '${service}', '${staff}', ${lit(client)}, ${lit(guestName)}, ${lit(phone)},
                        '${status}', ${when}, ${when} + interval '1 hour'); commit;`);
        };
        // In the period [T-6, T]:
        await booking('b1', { client: acc1, when: at(3) });
        await booking('b2', { client: null, guestName: 'Айбек (второй номер)', phone: '+996700000003', service: color, when: at(2) });
        await booking('b3', { staff: m2, branch: branchA2, guestName: 'Пери', phone: '0700 000 002', status: 'no_show', when: at(1) });
        await booking('b4', { staff: m2, branch: branchA2, guestName: 'Пери', phone: '+996700000002', when: at(1, '11:00') });
        await booking('b5', { status: 'hold', guestName: 'Холд', phone: '+996700000006', when: `now() + interval '3 hours'` });
        await booking('b6', { status: 'confirmed', guestName: 'Будущая', phone: '+996700000007', when: `now() + interval '1 minute'`, source: 'staff' });
        await booking('b7', { status: 'confirmed', guestName: 'Не закрыта', phone: '+996700000008', when: at(2, '12:00') });
        await booking('b8', { status: 'cancelled', guestName: 'Отмена', phone: '+996700000002', when: at(4) });
        await booking('b9', { guestName: 'Сотрудник', phone: '+996700000009', when: at(3, '12:00') });
        await booking('b10', { staff: m2, branch: branchA2, service: color, guestName: 'Пери', phone: '+996700000002', when: at(6, '00:10'), source: 'online' });
        // Outside: the evening before the period (Bishkek), a booking of another business.
        await booking('b11', { guestName: 'Вчерашний', phone: '+996700000004', when: at(7, '23:30') });
        await booking('bB', { biz: bizB, staff: mB, branch: branchB, service: serviceB, guestName: 'Чужой', phone: '+996700000002', when: at(2) });
        // History: acc1 came long ago (returning); lapsed candidates.
        await booking('h1', { client: acc1, when: at(200) });
        await booking('h2', { client: acc1, when: at(100) });
        await booking('l1', { guestName: 'Лена', phone: '+996700000005', when: at(100) });
        await booking('l2', { guestName: 'Лена', phone: '+996700000005', when: at(90) });
        await booking('l3', { guestName: 'Вернётся', phone: '+996700000010', when: at(100) });
        await booking('l4', { guestName: 'Вернётся', phone: '+996700000010', when: at(90) });
        await booking('l5', { guestName: 'Вернётся', phone: '+996700000010', status: 'confirmed', when: `now() + interval '5 days'` });
        await booking('l6', { guestName: 'Один раз', phone: '+996700000011', when: at(80) });
        // A double transition: counted once.
        await sql(`update public.bookings set status = 'confirmed' where id = '${bk.b1}'; update public.bookings set status = 'paid' where id = '${bk.b1}';`);
        // The guest phone +996700000003 is merged into acc1's card.
        await sql(`insert into public.business_clients(id, biz_id, client_id) values ('${id()}', '${bizA}', '${acc1}');
            insert into public.business_clients(biz_id, phone_e164, merged_into_id)
                select '${bizA}', '+996700000003', id from public.business_clients where client_id = '${acc1}';`);

        // Shifts and lines (the Finance ledger).
        const shift = async (staff, branch, k, status, total, lines, biz = bizA) => {
            const sid = id();
            await sql(`insert into public.staff_shifts(id, biz_id, staff_id, branch_id, shift_date, status, total_amount)
                values ('${sid}', '${biz}', '${staff}', '${branch}', '${day(k)}', '${status}', ${total});
                ${lines.map((l) => `insert into public.staff_shift_items(shift_id, booking_id, service_amount, discount_amount, package_amount, payment_method, service_name)
                    values ('${sid}', ${lit(l.booking)}, ${l.amount}, ${l.discount ?? 0}, ${l.package ?? 0}, '${l.method ?? 'cash'}', ${lit(l.name)});`).join('\n')}`);
        return sid;
        };
        await shift(m1, branchA1, 3, 'closed', 1900, [
            { booking: bk.b1, amount: 1000, name: 'Стрижка' },
            { booking: null, amount: 500, name: 'Стрижка бороды' },
            { booking: bk.b9, amount: 400, name: 'Стрижка' }]);
        // A package visit: the visit's value (price / visits) is the turnover, wholly prepaid.
        await shift(m1, branchA1, 2, 'closed', 800, [{ booking: bk.b2, amount: 800, package: 800, method: 'package', name: 'Окрашивание' }]);
        // A promotion price: 1500 in the catalogue, 1200 charged.
        await shift(m2, branchA2, 1, 'open', 0, [{ booking: bk.b4, amount: 1200, discount: 300, name: 'Стрижка' }]);
        await shift(m2, branchA2, 6, 'closed', 600, [{ booking: bk.b10, amount: 600, name: 'Окрашивание' }]);
        await shift(m1, branchA1, 0, 'open', 0, [{ booking: null, amount: 700, name: ' стрижка бороды ' }]);
        await shift(m1, branchA1, 7, 'closed', 999, [{ booking: null, amount: 999, name: 'Вне периода' }]);
        await shift(mB, branchB, 2, 'closed', 5000, [{ booking: bk.bB, amount: 5000, name: 'Чужая' }], bizB);

        const report = async (actor, args = {}, role = 'service_role') => {
            const { from = day(6), to = day(0), branch = null, staff = null, locale = 'ru', sections = null } = args;
            const out = await sql(`set role ${role}; select public.business_reports('${args.biz ?? bizA}', '${actor}', '${from}', '${to}',
                ${branch ? `'${branch}'` : 'null'}, ${staff ? `'${staff}'` : 'null'}, '${locale}',
                ${sections ? `array[${sections.map((s) => `'${s}'`).join(',')}]::text[]` : 'null'})::text`);
            return JSON.parse(out);
        };
        const finance = async (branch = null, staff = null) => {
            const snap = JSON.parse(await sql(`set role service_role; select public.read_finance_report_snapshot('${bizA}', '${day(6)}', '${day(0)}',
                ${staff ? `'${staff}'` : 'null'}, ${branch ? `'${branch}'` : 'null'})::text`));
            // The Finance page: closed shifts' totals + the open shifts' preview (core-domain: sum of service_amount).
            const closed = snap.closedStats.reduce((s, r) => s + Number(r.total_amount), 0);
            const open = snap.shifts.filter((s) => s.status === 'open')
                .reduce((s, sh) => s + sh.items.reduce((a, i) => a + Number(i.service_amount), 0), 0);
            return closed + open;
        };

        // ---------------------------------------------------------------- access
        for (const [who, why] of [[masterUser, 'a master'], [ownerB, 'the owner of another business'], [stranger, 'a client'], [id(), 'nobody']]) {
            await assert.rejects(report(who), /REPORTS_FORBIDDEN/, why);
        }
        await assert.rejects(report(owner, {}, 'authenticated'), /permission denied/, 'no EXECUTE for authenticated');
        await assert.rejects(report(owner, {}, 'anon'), /permission denied/, 'no EXECUTE for anon');
        await assert.rejects(report(owner, { branch: branchB }), /REPORTS_SCOPE_INVALID/, 'a branch of another business');
        await assert.rejects(report(owner, { staff: mB }), /REPORTS_SCOPE_INVALID/, 'a master of another business');
        await assert.rejects(report(owner, { from: day(0), to: day(1) }), /REPORTS_RANGE_INVALID/, 'from after to');
        await assert.rejects(report(owner, { from: day(366), to: day(0) }), /REPORTS_RANGE_INVALID/, '367 days');
        assert.equal((await report(owner, { from: day(365), to: day(0), sections: [] })).period.from, day(365), '366 days are fine');
        assert.ok(await report(manager), 'a manager reads it');
        console.log('PASS access: service role + business managers only; foreign branch/master and bad ranges refused');

        // ---------------------------------------------------------------- the whole report
        const r = await report(owner);
        assert.deepEqual(r.period, { from: day(6), to: day(0), today: day(0), tz: TZ });
        assert.deepEqual(r.filters, { branchId: null, staffId: null });
        const { byDay, ...counts } = r.bookings;
        assert.deepEqual(counts, { total: 9, done: 5, cancelled: 1, noShow: 1, upcoming: 1, notClosed: 1,
            noShowRate: Number((1 / 6).toFixed(4)), online: 1, staffMade: 1 });
        assert.equal(byDay.length, 7);
        assert.deepEqual(byDay[0], { date: day(6), total: 1, done: 1, cancelled: 0, noShow: 0 }, 'the 00:10 visit is on its Bishkek day');
        assert.equal(byDay.reduce((s, d) => s + d.total, 0), 9);
        console.log('PASS bookings: holds out, one row per booking, upcoming vs not closed, TZ day bounds, online / staff-made');

        assert.equal(r.money.turnover, 5200, 'closed 1900 + 800 + 600, open 1200 + today 700');
        assert.equal(r.money.visits, 7, 'shift lines, walk-ins included');
        assert.equal(r.money.avgCheck, 742.86);
        assert.deepEqual(r.money.byDay.at(-1), { date: day(0), turnover: 700, visits: 1 }, 'today is included');
        assert.equal(r.money.turnover, await finance(), 'Reports turnover = Finance turnover');
        for (const [branch, staff] of [[branchA1, null], [branchA2, null], [null, m1], [null, m2], [branchA2, m2]]) {
            const scoped = await report(owner, { branch, staff });
            assert.equal(scoped.money.turnover, await finance(branch, staff), `Finance parity for ${branch} / ${staff}`);
        }
        assert.equal((await report(owner, { branch: branchA1 })).money.turnover, 3400);
        assert.equal((await report(owner, { staff: m2 })).money.turnover, 1800);
        console.log('PASS money: Finance turnover for every filter (walk-ins, package and promotion prices, open shifts, today)');

        assert.deepEqual({ ...r.clients, lapsed: undefined }, { served: 2, new: 1, returning: 1, returningRate: 0.5, lapsed: undefined },
            'acc1 (with its merged phone) is one returning client, Пери is new, the team member is not a client');
        assert.deepEqual(r.clients.lapsed, [{ key: 'p:+996700000005', name: 'Лена', lastVisit: day(90), visits: 2 }],
            'two visits, the last 90 days ago; not one with an upcoming visit, not a one-time client');
        const merged = await report(owner, { staff: m1 });
        assert.equal(merged.clients.served, 1, 'b1 and the merged phone b2 are one client');
        console.log('PASS clients: card keys, merged cards, team out, new vs returning, lapsed');

        assert.deepEqual(r.services, [
            { serviceId: haircut, name: 'Стрижка', visits: 3, turnover: 2600 },
            { serviceId: color, name: 'Окрашивание', visits: 2, turnover: 1400 },
            { serviceId: null, name: 'стрижка бороды', visits: 2, turnover: 1200 },
        ]);
        assert.equal((await report(owner, { locale: 'ky' })).services[0].name, 'Чач кыркуу');
        assert.equal((await report(owner, { locale: 'ky' })).services[1].name, 'Окрашивание', 'no Kyrgyz name: Russian');
        // A service kept per branch, a walk-in line typed in English (matched to the shift's branch copy) and a complex
        // visit (several booking_services: its line goes by its typed name, not by its first service).
        const haircut2 = id();
        const complexVisit = id();
        await sql(`insert into public.services values ('${haircut2}', '${bizA}', 'Стрижка', 'Чач кыркуу', 'Haircut', '${branchA2}');
            insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, client_name, client_phone, status, start_at, end_at)
                values ('${complexVisit}', '${bizA}', '${branchA2}', '${haircut2}', '${m2}', 'Комплекс', '+996700000013', 'paid',
                        ${at(1, '15:00')}, ${at(1, '16:00')});
            insert into public.booking_services(booking_id, service_id) values ('${complexVisit}', '${haircut2}'), ('${complexVisit}', '${color}');`);
        const extraShift = await shift(m2, branchA2, 1, 'open', 0, [
            { booking: null, amount: 100, name: ' HAIRCUT ' },
            { booking: complexVisit, amount: 900, name: 'Стрижка + Окрашивание' }]);
        const extra = await report(owner);
        assert.deepEqual(extra.services, [
            { serviceId: null, name: 'Стрижка', visits: 4, turnover: 2700 },
            { serviceId: color, name: 'Окрашивание', visits: 2, turnover: 1400 },
            { serviceId: null, name: 'стрижка бороды', visits: 2, turnover: 1200 },
            { serviceId: null, name: 'Стрижка + Окрашивание', visits: 1, turnover: 900 },
        ], 'one row per shown name: the branch copies and the typed English name are «Стрижка»; a complex visit by its line');
        assert.equal(extra.services.reduce((sum, row) => sum + row.turnover, 0), extra.money.turnover, 'services add up to the turnover');
        await sql(`delete from public.staff_shift_items where shift_id = '${extraShift}'; delete from public.staff_shifts where id = '${extraShift}';
            delete from public.booking_services where booking_id = '${complexVisit}'; delete from public.bookings where id = '${complexVisit}';
            delete from public.services where id = '${haircut2}';`);
        console.log('PASS services: by booking service, walk-ins by typed name, localized names, branch copies and complex visits');

        assert.deepEqual(r.staff, [
            { staffId: m1, name: 'Асель', visits: 5, turnover: 3400, avgCheck: 680, noShow: 0, noShowRate: 0, returningRate: 1 },
            { staffId: m2, name: 'Бакыт', visits: 2, turnover: 1800, avgCheck: 900, noShow: 1, noShowRate: Number((1 / 3).toFixed(4)), returningRate: 0 },
        ]);
        console.log('PASS masters: turnover, visits, no-shows, returning share');

        assert.equal(r.load.hourFrom, 0);
        assert.equal(r.load.cells.length, 7 * (r.load.hourTo - r.load.hourFrom + 1), 'a full grid');
        assert.equal(r.load.cells.reduce((s, c) => s + c.visits, 0), 8, 'paid, confirmed and no-show bookings');
        const isoDow = (d) => ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
        assert.equal(r.load.cells.find((c) => c.weekday === isoDow(day(6)) && c.hour === 0).visits, 1);
        const empty = await report(owner, { from: day(60), to: day(50) });
        assert.deepEqual([empty.load.hourFrom, empty.load.hourTo, empty.bookings.total, empty.money.turnover, empty.money.avgCheck],
            [9, 21, 0, 0, null], 'an empty period');
        console.log('PASS load: weekday x hour in the business time zone; empty period defaults');

        const locked = await report(owner, { sections: [] });
        assert.deepEqual([locked.money, locked.clients, locked.services, locked.staff, locked.load], [null, null, null, null, null]);
        assert.equal(locked.bookings.total, 9, 'bookings always');
        console.log('PASS sections: locked sections are not computed');

        // ---------------------------------------------------------------- created_via
        for (const [signature, expected] of Object.entries(WRITERS)) {
            const name = signature.slice(0, signature.indexOf('('));
            const complex = signature.includes('jsonb');
            const args = signature.includes('create_internal_booking')
                ? `'${bizA}', '${branchA1}', '${haircut}', '${m1}', now(), 30`
                : complex
                    ? `'${bizA}', '${branchA1}', '${m1}', now(), '[{"service_id":"${haircut}"}]'::jsonb${signature.includes('actor') ? `, '${acc1}'` : signature.includes('guest') ? ", 'Гость', '+996700000012'" : ''}`
                    : `'${bizA}', '${branchA1}', '${haircut}', '${m1}', now()${signature.includes('actor') ? `, '${acc1}'` : ", 'Гость', '+996700000012'"}`;
            const made = await sql(`select ${name}(${args})`);
            const via = await sql(`select created_via from public.bookings where id = '${made}'`);
            assert.equal(via, expected, `${name} makes ${expected} bookings`);
        }
        const plain = id();
        await sql(`insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, status, start_at, end_at, created_via)
            values ('${plain}', '${bizA}', '${branchA1}', '${haircut}', '${m1}', 'confirmed', now(), now() + interval '1 hour', 'online')`);
        assert.equal(await sql(`select coalesce(created_via, 'null') from public.bookings where id = '${plain}'`), 'null', 'an insert cannot claim a source');
        await sql(`update public.bookings set created_via = 'staff' where id = '${bk.b10}'`);
        assert.equal(await sql(`select created_via from public.bookings where id = '${bk.b10}'`), 'online', 'an update cannot change it');
        const [walkClient, walkDesk] = [id(), id()];
        await sql(`insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, status, start_at, end_at, source) values
            ('${walkClient}', '${bizA}', '${branchA1}', '${haircut}', '${m1}', 'confirmed', now(), now() + interval '1 hour', 'walk_in'),
            ('${walkDesk}', '${bizA}', '${branchA1}', '${haircut}', '${m1}', 'confirmed', now(), now() + interval '1 hour', 'walk_in');
            insert into public.walk_in_queue_entries(booking_id, origin) values ('${walkClient}', 'client_app'), ('${walkDesk}', 'reception');`);
        assert.equal(await sql(`select string_agg(created_via, ',' order by id = '${walkDesk}') from public.bookings where id in ('${walkClient}', '${walkDesk}')`),
            'online,staff', 'a walk-in follows its entry\'s origin');
        console.log('PASS created_via: the six writers, walk-in entries, no claim on insert, no change afterwards');

        // ---------------------------------------------------------------- created_via backfill (20261229130000)
        const hash = (v) => `encode(sha256(convert_to(${lit(v)}, 'UTF8')), 'hex')`;
        const old = {};
        const oldBooking = async (key, { client = null, source = 'web', name = null } = {}) => {
            old[key] = id();
            await sql(`insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, client_id, client_name, status, start_at, end_at, source)
                values ('${old[key]}', '${bizA}', '${branchA1}', '${haircut}', '${m1}', ${lit(client)}, ${lit(name)}, 'cancelled',
                        now() - interval '90 days', now() - interval '90 days' + interval '30 minutes', ${lit(source)})`);
        };
        await oldBooking('client', { client: acc1 });           // 'user:' receipt of its own client, then rescheduled
        await oldBooking('desk', { client: acc1 });             // 'internal:' receipt of the manager
        await oldBooking('deskGuest');                          // 'internal:' receipt of the owner, no account on the booking
        await oldBooking('guest', { source: 'guest' });         // guest form
        await oldBooking('rescheduleOnly', { client: acc1 });   // only a reschedule receipt: who made it is unknown
        await oldBooking('otherUser', { client: acc1 });        // a 'user:' receipt of another account
        await oldBooking('unknownHash');                        // a 'guest:' (or unknown) receipt
        await oldBooking('both', { client: acc1 });             // receipts of both kinds: not provable
        await oldBooking('walkNoEntry', { source: 'walk_in' }); // a walk-in whose entry is gone
        await oldBooking('none', { client: acc1 });             // no signal
        await oldBooking('failing', { client: acc1, name: 'FAIL' }); // a row trigger refuses the update
        assert.equal(await sql(`select count(*) from public.bookings where id in (${Object.values(old).map(lit).join(', ')}) and created_via is null`),
            String(Object.keys(old).length), 'plain inserts make null rows, as before 20261229100000');
        await sql(`insert into public.booking_creation_requests(caller_hash, booking_id, created_at) values
            (${hash(`user:${acc1}`)}, '${old.client}', now() - interval '90 days'),
            (${hash(`reschedule:${acc1}`)}, '${old.client}', now() - interval '80 days'),
            (${hash(`internal:${manager}`)}, '${old.desk}', now() - interval '90 days'),
            (${hash(`internal:${owner}`)}, '${old.deskGuest}', now() - interval '90 days'),
            (${hash(`reschedule:${acc1}`)}, '${old.rescheduleOnly}', now() - interval '80 days'),
            (${hash(`user:${stranger}`)}, '${old.otherUser}', now() - interval '90 days'),
            (${hash('guest:' + 'ab'.repeat(32))}, '${old.unknownHash}', now() - interval '90 days'),
            (${hash(`user:${acc1}`)}, '${old.both}', now() - interval '90 days'),
            (${hash(`internal:${manager}`)}, '${old.both}', now() - interval '90 days'),
            (${hash(`user:${acc1}`)}, '${old.failing}', now() - interval '90 days'),
            (${hash(`internal:${manager}`)}, '${bk.b10}', now());`);
        // A row trigger that refuses one booking (as bookings_branch_guard can for a master who has moved), and a
        // count of what an update would enqueue: the backfill must not touch other columns.
        await sql(`create table public.backfill_side_effects(booking_id uuid);
            create function public.backfill_test_guard() returns trigger language plpgsql as $t$
            begin
                if new.client_name = 'FAIL' then raise exception 'BOOKING_BRANCH_MISMATCH'; end if;
                if (new.status, new.start_at, new.end_at, new.staff_id, new.branch_id, new.biz_id, new.service_id, new.client_id)
                   is distinct from (old.status, old.start_at, old.end_at, old.staff_id, old.branch_id, old.biz_id, old.service_id, old.client_id)
                then insert into public.backfill_side_effects values (new.id); end if;
                return new;
            end $t$;
            create trigger backfill_test_guard before update on public.bookings for each row execute function public.backfill_test_guard();`);
        const before = await sql(`select count(*) from public.bookings where created_via is not null`);
        await sql(read('20261229130000_bookings_created_via_backfill.sql'));
        const viaOf = async (key) => sql(`select coalesce(created_via, 'null') from public.bookings where id = '${old[key]}'`);
        const got = {};
        for (const key of Object.keys(old)) got[key] = await viaOf(key);
        assert.deepEqual(got, {
            client: 'online', desk: 'staff', deskGuest: 'staff', guest: 'online', rescheduleOnly: 'null', otherUser: 'null',
            unknownHash: 'null', both: 'null', walkNoEntry: 'null', none: 'null', failing: 'null',
        }, 'only proven origins are set');
        assert.equal(await sql(`select created_via from public.bookings where id = '${bk.b10}'`), 'online', 'a set row is never changed');
        assert.equal(Number(await sql(`select count(*) from public.bookings where created_via is not null`)), Number(before) + 4,
            'nothing else is set');
        assert.equal(await sql('select count(*) from public.backfill_side_effects'), '0', 'no other column changes');
        await sql(`update public.bookings set created_via = 'staff' where id = '${old.none}'`);
        assert.equal(await viaOf('none'), 'null', 'the guard is back on after the backfill');
        await sql(`update public.bookings set client_name = null where id = '${old.failing}'`);
        await sql(read('20261229130000_bookings_created_via_backfill.sql'));
        assert.equal(await viaOf('failing'), 'online', 'a skipped row is set by a re-run once it passes');
        assert.equal(await viaOf('client'), 'online', 'a re-run keeps what is set');
        assert.equal(await sql("select count(*) from pg_proc where proname = 'bookings_created_via_backfill_rows'"), '0', 'no helper left behind');
        await sql(`drop trigger backfill_test_guard on public.bookings; drop function public.backfill_test_guard(); drop table public.backfill_side_effects;`);
        console.log('PASS created_via backfill: receipts by namespace, guest form, reschedule/unknown/conflicting receipts left null, failing row kept null, no side effects, idempotent');

        // ---------------------------------------------------------------- a year of a busy salon
        await sql(`insert into public.bookings(biz_id, branch_id, service_id, staff_id, client_name, client_phone, status, start_at, end_at)
            select '${bizA}', '${branchA1}', '${haircut}', '${m1}', 'Нагрузка', '+996779' || lpad((n % 4000)::text, 6, '0'), 'paid',
                   now() - n * interval '25 minutes', now() - n * interval '25 minutes' + interval '30 minutes'
              from generate_series(1, 20000) n; analyze public.bookings;`);
        const started = Date.now();
        const year = await report(owner, { from: day(365), to: day(0) });
        const elapsed = Date.now() - started;
        assert.ok(year.bookings.total > 20000);
        assert.ok(elapsed < 10000, `a full-year report over 20k bookings took ${elapsed} ms`);
        console.log(`PASS load test: a year, 20k bookings / 4k clients in ${elapsed} ms incl. docker exec`);

        await assertLiveFunctions(sql, { suite: 'test-business-reports-isolated.cjs', stubs: Object.fromEntries(Object.keys(WRITERS).map((signature) => [
            signature, { reason: 'booking writers: only their name in the call stack matters for created_via', skip: ['body', 'config'] }])) });
        console.log('business reports: ok');
    } finally {
        if (created) await docker(['rm', '--force', container]).catch(() => undefined);
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
