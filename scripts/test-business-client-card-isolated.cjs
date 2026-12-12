// Integration fixture for 20261228090000_business_client_card (client card, step 1). A disposable PostgreSQL
// with the tables the two reads use and the production helpers (normalize_booking_phone, the business-manager
// predicates, the business time zone, the team-member rule) checks: who may read (owner, admin, manager and the
// platform admin; never a master, another business, a client or anon), one card per guest phone across formats,
// guest bookings joining an account only through its CONFIRMED phone, the «Потрачено» rule (lines after the
// discount without their prepaid part, tips out, package sales net of refunds), a package buyer who never booked,
// the business's own team hidden (no row, no card),
// search, sort, pages and the card's upcoming / history / packages. Synthetic data only; no Supabase connection.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { assertLiveFunctions, liveFunctionSql, SUPABASE_DEFAULT_PRIVILEGES } = require('./lib/live-schema.cjs');

const migrations = path.join(__dirname, '..', 'supabase', 'migrations');
const read = (file) => fs.readFileSync(path.join(migrations, file), 'utf8').replace(/\r/g, '');

const container = `kezek-client-card-${randomUUID()}`;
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
const as = (role, sub) => `set role ${role}; set request.jwt.claims='${JSON.stringify({ sub: sub ?? '', role })}';`;

const id = () => randomUUID();
const [bizA, bizB, branchA, branchB] = [id(), id(), id(), id()];
const [owner, admin, manager, master, managerB, superAdmin, stranger] = [id(), id(), id(), id(), id(), id(), id()];
// Clients: an account with a confirmed phone, one with an unconfirmed phone, one with only a profile phone.
const [confirmed, unconfirmed, profileOnly, teamClient] = [id(), id(), id(), id()];
// A package buyer who never booked here (S1) and an account known here only by guest bookings with its confirmed phone (N1).
const [packageOnly, guestOnly] = [id(), id()];
const [staffA, staffA2, staffMaster, staffB] = [id(), id(), id(), id()];
const [haircut, color, serviceB] = [id(), id(), id()];
const [planA, planB] = [id(), id()];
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

        await sql(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
            ${SUPABASE_DEFAULT_PRIVILEGES}
            create function auth.uid() returns uuid language sql stable as $$ select nullif(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub','')::uuid $$;
            create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role' $$;
            grant usage on schema auth to anon, authenticated, service_role;
            grant usage on schema public to anon, authenticated, service_role;
            create table auth.users(id uuid primary key, phone text unique, phone_confirmed_at timestamptz, email text,
                email_confirmed_at timestamptz, deleted_at timestamptz);
            create type public.booking_status as enum ('hold', 'confirmed', 'paid', 'cancelled', 'no_show');
            create table public.businesses(id uuid primary key, owner_id uuid, tz text);
            create table public.branches(id uuid primary key, biz_id uuid, name text);
            create table public.roles(id uuid primary key, key text, scope text);
            create table public.user_roles(user_id uuid, role_id uuid, biz_id uuid);
            create table public.user_global_roles(user_id uuid, role_id uuid);
            create table public.super_admins_legacy(user_id uuid);
            create table public.profiles(id uuid primary key, full_name text, phone text);
            create table public.staff(id uuid primary key, biz_id uuid, full_name text, user_id uuid, phone text);
            create table public.services(id uuid primary key, biz_id uuid, name_ru text not null, name_ky text, name_en text);
            create table public.bookings(id uuid primary key default gen_random_uuid(), biz_id uuid not null, branch_id uuid not null,
                service_id uuid not null, staff_id uuid not null, client_id uuid, client_name text, client_phone text, client_email text,
                status public.booking_status not null, start_at timestamptz not null, end_at timestamptz not null);
            create table public.booking_services(id uuid primary key default gen_random_uuid(), booking_id uuid not null,
                service_id uuid not null, duration_min integer not null default 30, order_index integer default 0 not null);
            create table public.staff_shift_items(id uuid primary key default gen_random_uuid(), booking_id uuid,
                service_amount numeric not null default 0, discount_amount numeric not null default 0, package_amount numeric not null default 0,
                tip_amount numeric not null default 0, consumables_amount numeric not null default 0, payment_method text not null default 'cash',
                note text, created_at timestamptz default now());
            create table public.visit_package_plans(id uuid primary key, biz_id uuid, name_ru text, name_ky text, name_en text, visit_count integer);
            create table public.client_visit_packages(id uuid primary key default gen_random_uuid(), client_id uuid, plan_id uuid,
                remaining_visits integer, visits_total integer, valid_until date, sale_price numeric, refund_amount numeric,
                cancelled_at timestamptz, plan_name_ru text, plan_name_ky text, plan_name_en text, client_name text,
                purchased_at timestamptz default now());
            create table public.client_visit_package_uses(id uuid primary key default gen_random_uuid(), booking_id uuid, reverted_at timestamptz);
            create table public.reviews(id uuid primary key default gen_random_uuid(), booking_id uuid, rating smallint, created_at timestamptz default now());
            grant select on all tables in schema public to anon, authenticated;`);
        await sql([
            'public.normalize_booking_phone(text)',
            'public.finance_is_platform_admin(uuid)',
            'public.finance_can_manage_business(uuid,uuid)',
            'public.finance_business_timezone(uuid)',
        ].map(liveFunctionSql).join('\n'));
        await sql(read('20261228090000_business_client_card.sql'));

        const R = { manager: id(), admin: id(), staff: id(), client: id(), superAdmin: id() };
        // Bookings: [bookingId, biz, branch, service, staff, client, name, phone, email, status, start (days from today)]
        const bookings = [];
        const booking = (row) => { const bid = id(); bookings.push({ id: bid, biz: bizA, branch: branchA, service: haircut, staff: staffA, ...row }); return bid; };
        // Guest Айгерим: two spellings of one phone.
        const g1 = booking({ name: 'Айгерим', phone: '0555 12-34-56', status: 'paid', day: -30 });
        const g2 = booking({ name: 'Айгерим Т.', phone: '+996555123456', status: 'no_show', day: -10, staff: staffA2 });
        // A guest without a parseable phone has no card.
        booking({ name: 'Без телефона', phone: 'нет', status: 'paid', day: -5 });
        booking({ name: 'Пусто', phone: null, status: 'paid', day: -5 });
        // The confirmed account: its own bookings plus a guest booking with its confirmed phone typed locally.
        const c1 = booking({ client: confirmed, name: '', status: 'paid', day: -60 });
        const c2 = booking({ client: confirmed, name: null, status: 'paid', day: -20, service: color });
        const c3 = booking({ client: confirmed, status: 'paid', day: -15 });
        booking({ client: confirmed, status: 'cancelled', day: -12 });
        const cGuest = booking({ name: 'Жылдыз гость', phone: '0700 111 222', email: 'guest@example.test', status: 'paid', day: -40 });
        const cFuture = booking({ client: confirmed, status: 'confirmed', day: 3 });
        const cNoLine = booking({ client: confirmed, status: 'paid', day: -2 });
        // Unconfirmed phone: its guest booking stays a separate guest card.
        booking({ client: unconfirmed, name: 'Unconfirmed', status: 'paid', day: -8 });
        booking({ name: 'Гость 333', phone: '+996700333444', status: 'paid', day: -9 });
        // Profile phone only: never merged.
        booking({ client: profileOnly, status: 'hold', day: 5 });
        booking({ name: 'Гость 555', phone: '+996700555666', status: 'confirmed', day: 6 });
        // The team: the master's own account and a guest booking with a staff card's phone.
        booking({ client: teamClient, name: 'Мастер как клиент', status: 'paid', day: -3 });
        booking({ name: 'Телефон мастера', phone: '0777 000 111', status: 'paid', day: -3 });
        // An account with no bookings of its own and no package here: only a guest booking with its confirmed phone.
        booking({ name: 'Гость с аккаунтом', phone: '0700 999 888', status: 'paid', day: -4 });
        // Business B: the same confirmed account and the same guest phone.
        booking({ biz: bizB, branch: branchB, service: serviceB, staff: staffB, client: confirmed, status: 'paid', day: -1 });
        booking({ biz: bizB, branch: branchB, service: serviceB, staff: staffB, name: 'Айгерим', phone: '+996555123456', status: 'paid', day: -1 });

        const q = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
        await sql(`insert into public.roles values ('${R.manager}', 'manager', 'business'), ('${R.admin}', 'admin', 'business'),
                ('${R.staff}', 'staff', 'business'), ('${R.client}', 'client', 'business'), ('${R.superAdmin}', 'super_admin', 'platform');
            insert into public.businesses values ('${bizA}', '${owner}', 'Asia/Bishkek'), ('${bizB}', '${managerB}', null);
            insert into public.branches values ('${branchA}', '${bizA}', 'Центр'), ('${branchB}', '${bizB}', 'B');
            insert into public.user_roles values ('${admin}', '${R.admin}', '${bizA}'), ('${manager}', '${R.manager}', '${bizA}'),
                ('${master}', '${R.staff}', '${bizA}'), ('${teamClient}', '${R.staff}', '${bizA}'),
                ('${managerB}', '${R.manager}', '${bizB}'), ('${stranger}', '${R.client}', '${bizA}');
            insert into public.user_global_roles values ('${superAdmin}', '${R.superAdmin}');
            insert into auth.users values
                ('${confirmed}', '996700111222', now(), 'zhyldyz@example.test', now(), null),
                ('${unconfirmed}', '996700333444', null, null, null, null),
                ('${profileOnly}', null, null, null, null, null),
                ('${teamClient}', null, null, null, null, null),
                ('${packageOnly}', null, null, null, null, null),
                ('${guestOnly}', '996700999888', now(), null, null, null);
            insert into public.profiles values ('${confirmed}', 'Жылдыз Профиль', null), ('${profileOnly}', 'Профиль', '+996700555666');
            insert into public.staff values ('${staffA}', '${bizA}', 'Адахан', null, null), ('${staffA2}', '${bizA}', 'Второй', null, '+996777000111'),
                ('${staffMaster}', '${bizA}', 'Мастер', '${teamClient}', null), ('${staffB}', '${bizB}', 'Мастер B', null, null);
            insert into public.services values ('${haircut}', '${bizA}', 'Стрижка', 'Чач кыркуу', 'Haircut'),
                ('${color}', '${bizA}', 'Окрашивание', null, 'Coloring'), ('${serviceB}', '${bizB}', 'Стрижка B', null, null);
            insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, client_id, client_name, client_phone, client_email, status, start_at, end_at) values
            ${bookings.map((b) => `('${b.id}', '${b.biz}', '${b.branch}', '${b.service}', '${b.staff}', ${q(b.client)}, ${q(b.name)}, ${q(b.phone)}, ${q(b.email)},
                '${b.status}', date_trunc('day', now()) + interval '${b.day} days' + interval '10 hours', date_trunc('day', now()) + interval '${b.day} days' + interval '11 hours')`).join(',\n')};
            -- c2 is a complex booking: coloring then haircut.
            insert into public.booking_services(booking_id, service_id, order_index) values ('${c2}', '${color}', 0), ('${c2}', '${haircut}', 1);
            -- Shift lines. c1: cash after a 200 discount, a 100 tip -> 1000. c2: wholly by package -> 0.
            -- c3: card 1500 with a 500 prepaid part -> 1000. cGuest (merged): 700. g1: 900. cNoLine: none.
            insert into public.staff_shift_items(booking_id, service_amount, discount_amount, package_amount, tip_amount, consumables_amount, payment_method, note) values
                ('${c1}', 1000, 200, 0, 100, 50, 'cash', 'Формула 6/0'),
                ('${c2}', 800, 0, 800, 0, 0, 'package', null),
                ('${c3}', 1500, 0, 500, 0, 0, 'card', '  '),
                ('${cGuest}', 700, 0, 0, 0, 0, 'transfer', null),
                ('${g1}', 900, 0, 0, 0, 0, 'cash', null);
            insert into public.client_visit_package_uses(booking_id, reverted_at) values ('${c3}', null), ('${g1}', now());
            insert into public.reviews(booking_id, rating) values ('${c1}', 5);
            insert into public.visit_package_plans values ('${planA}', '${bizA}', 'Пять стрижек', 'Беш чач кыркуу', null, 5), ('${planB}', '${bizB}', 'B plan', null, null, 5);
            -- Sales: 4000 active; 3000 cancelled with a 1000 refund -> 2000; a free card -> 0; an expired one 500; B's plan never counts.
            insert into public.client_visit_packages(client_id, plan_id, remaining_visits, visits_total, valid_until, sale_price, refund_amount, cancelled_at, plan_name_ru, plan_name_ky) values
                ('${confirmed}', '${planA}', 3, 5, current_date + 30, 4000, null, null, 'Пять стрижек', 'Беш чач кыркуу'),
                ('${confirmed}', '${planA}', 0, 5, current_date + 30, 3000, 1000, now(), 'Пять стрижек', null),
                ('${confirmed}', '${planA}', 2, null, current_date + 10, null, null, null, 'Клубная карта', null),
                ('${confirmed}', '${planA}', 4, 5, current_date - 1, 500, null, null, 'Старый', null),
                ('${confirmed}', '${planB}', 5, 5, current_date + 30, 9999, null, null, 'B plan', null);
            -- S1: a package sold to an account that never booked here.
            insert into public.client_visit_packages(client_id, plan_id, remaining_visits, visits_total, valid_until, sale_price, plan_name_ru, client_name) values
                ('${packageOnly}', '${planA}', 5, 5, current_date + 60, 2500, 'Пять стрижек', 'Пакетный клиент');`);
        console.log('PASS fixture');

        const page = async (args = '', who = manager) => JSON.parse(await sql(`${as('authenticated', who)} select public.business_clients_page('${bizA}'${args ? `, ${args}` : ''})::text`));
        const card = async (key, args = '', who = manager) => JSON.parse(await sql(`${as('authenticated', who)} select public.business_client_card('${bizA}', '${key}'${args ? `, ${args}` : ''})::text`));
        const byKey = (list) => Object.fromEntries(list.items.map((item) => [item.key, item]));

        // ---------------------------------------------------------------- access
        for (const who of [owner, admin, manager, superAdmin]) {
            assert.ok((await page('', who)).total > 0, `list for ${who}`);
            assert.equal((await card(`a:${confirmed}`, '', who)).client.key, `a:${confirmed}`);
        }
        assert.ok(JSON.parse(await sql(`${as('service_role')} select public.business_clients_page('${bizA}')::text`)).total > 0);
        for (const who of [master, managerB, stranger, teamClient]) {
            await assert.rejects(page('', who), /CLIENT_CARD_FORBIDDEN/, `list refused for ${who}`);
            await assert.rejects(card(`a:${confirmed}`, '', who), /CLIENT_CARD_FORBIDDEN/, `card refused for ${who}`);
        }
        await assert.rejects(sql(`${as('anon')} select public.business_clients_page('${bizA}')`), /permission denied for function/);
        await assert.rejects(sql(`${as('anon')} select public.business_client_card('${bizA}', 'a:${confirmed}')`), /permission denied for function/);
        // Business B's manager reads B, never A's history of the same client.
        const cardB = JSON.parse(await sql(`${as('authenticated', managerB)} select public.business_client_card('${bizB}', 'a:${confirmed}')::text`));
        assert.equal(cardB.summary.visits, 1);
        assert.equal(cardB.summary.spent, 9999, "only B's own package sale");
        assert.equal(cardB.timezone, 'Asia/Bishkek');
        console.log('PASS access: owner/admin/manager/platform admin read; master, another business, a client and anon are refused');

        // ---------------------------------------------------------------- guests grouped by phone
        const all = await page(`p_limit => 100`);
        const items = byKey(all);
        const guest = items['p:+996555123456'];
        assert.ok(guest, 'one guest card for both spellings');
        assert.equal(all.items.filter((item) => item.phone === '+996555123456').length, 1);
        assert.deepEqual([guest.kind, guest.name, guest.visits, guest.noShows, guest.spent], ['guest', 'Айгерим Т.', 1, 1, 900]);
        const guestCard = await card('p:+996555123456');
        assert.deepEqual(guestCard.history.map((row) => row.bookingId).sort(), [g1, g2].sort());
        assert.equal(guestCard.history.find((row) => row.bookingId === g1).paidByPackage, false, 'a reverted use is not a package visit');
        assert.ok(!all.items.some((item) => item.name === 'Без телефона' || item.name === 'Пусто'), 'no card without a phone');
        console.log('PASS guest phone grouping: «0555 12-34-56» and «+996555123456» are one card; no phone, no card');

        // ---------------------------------------------------------------- the confirmed-phone merge rule
        const account = items[`a:${confirmed}`];
        assert.equal(items['p:+996700111222'], undefined, 'the guest booking with the confirmed phone joins the account');
        assert.deepEqual([account.kind, account.name, account.phone, account.email], ['account', 'Жылдыз Профиль', '+996700111222', 'zhyldyz@example.test']);
        assert.equal(account.visits, 5, 'c1, c2, c3, cNoLine and the merged guest visit');
        assert.equal(account.cancellations, 1);
        const merged = await card('p:+996700111222');
        assert.equal(merged.client.key, `a:${confirmed}`, 'a merged guest key opens the account card');
        assert.ok(merged.history.some((row) => row.bookingId === cGuest));
        assert.ok(items['p:+996700333444'] && items[`a:${unconfirmed}`], 'an unconfirmed phone never merges');
        assert.equal(items[`a:${unconfirmed}`].phone, null);
        assert.ok(items['p:+996700555666'] && items[`a:${profileOnly}`], 'a profile phone never merges');
        console.log('PASS confirmed-phone merge: only auth.users.phone with phone_confirmed_at joins guest bookings to an account');

        // ---------------------------------------------------------------- spent
        // Lines 1000 (c1) + 0 (c2 package) + 1000 (c3 card minus prepaid) + 700 (merged guest) + packages 4000 + (3000 - 1000) + 0 + 500 (expired, still paid).
        assert.equal(account.spent, 9200);
        assert.equal(account.activePackages, 2, 'the 4000 package and the free card; not cancelled, expired or of business B');
        const full = await card(`a:${confirmed}`);
        assert.equal(full.summary.spent, 9200);
        const row = (bid) => full.history.find((item) => item.bookingId === bid);
        assert.deepEqual([row(c1).amount, row(c1).paidByPackage, row(c1).rating, row(c1).shiftNote], [1000, false, 5, 'Формула 6/0']);
        assert.deepEqual([row(c2).amount, row(c2).paidByPackage], [800, true]);
        assert.deepEqual([row(c3).amount, row(c3).paidByPackage, row(c3).shiftNote], [1500, true, null]);
        assert.deepEqual([row(cNoLine).amount, row(cNoLine).paidByPackage, row(cNoLine).rating], [null, false, null]);
        console.log('PASS spent: lines after discount without prepaid parts, tips and consumables out, package sales net of refunds');

        // ---------------------------------------------------------------- the card
        assert.deepEqual(full.upcoming.map((item) => item.bookingId), [cFuture]);
        assert.equal(full.historyTotal, 6);
        assert.ok(!full.history.some((item) => item.bookingId === cFuture));
        assert.deepEqual(row(c2).services, ['Окрашивание', 'Стрижка']);
        assert.deepEqual([row(c1).branchName, row(c1).staffName, row(c1).status], ['Центр', 'Адахан', 'paid']);
        assert.equal(full.summary.favoriteStaffName, 'Адахан');
        assert.equal(full.summary.favoriteServiceName, 'Стрижка');
        assert.deepEqual(full.packages.map((p) => [p.planName, p.remaining, p.total]), [['Клубная карта', 2, 5], ['Пять стрижек', 3, 5]]);
        const ky = await card(`a:${confirmed}`, `p_locale => 'ky'`);
        assert.deepEqual(ky.history.find((item) => item.bookingId === c2).services, ['Окрашивание', 'Чач кыркуу']);
        assert.ok(ky.packages.some((p) => p.planName === 'Беш чач кыркуу'));
        const en = await card(`a:${confirmed}`, `p_locale => 'en'`);
        assert.deepEqual(en.history.find((item) => item.bookingId === c2).services, ['Coloring', 'Haircut']);
        const first = await card(`a:${confirmed}`, `p_history_limit => 4`);
        const second = await card(`a:${confirmed}`, `p_history_limit => 4, p_history_offset => 4`);
        assert.deepEqual([first.history.length, second.history.length, second.historyTotal], [4, 2, 6]);
        assert.equal(new Set([...first.history, ...second.history].map((item) => item.bookingId)).size, 6);
        await assert.rejects(card(`a:${randomUUID()}`), /CLIENT_CARD_NOT_FOUND/);
        await assert.rejects(card('p:+996555000000'), /CLIENT_CARD_NOT_FOUND/);
        for (const bad of ['x', `a:${confirmed}x`, 'p:0555123456', 'p:+99655512345', '']) {
            await assert.rejects(card(bad), /CLIENT_CARD_BAD_KEY/, bad);
        }
        console.log('PASS card: upcoming, paged history, localized services, favourites, active packages, 404 and bad keys');

        // ---------------------------------------------------------------- the team is hidden
        assert.equal(items[`a:${teamClient}`], undefined, 'a master of the business booked as a client');
        assert.equal(items['p:+996777000111'], undefined, 'a guest booking with a staff card phone');
        await assert.rejects(card(`a:${teamClient}`), /CLIENT_CARD_NOT_FOUND/, 'a team account has no card');
        await assert.rejects(card('p:+996777000111'), /CLIENT_CARD_NOT_FOUND/, 'a staff card phone has no card');
        console.log('PASS team members are not listed and have no card');

        // ---------------------------------------------------------------- a package buyer without bookings (S1, N1)
        const buyer = items[`a:${packageOnly}`];
        assert.deepEqual([buyer.kind, buyer.name, buyer.visits, buyer.spent, buyer.activePackages, buyer.firstVisitAt, buyer.lastVisitAt],
            ['account', 'Пакетный клиент', 0, 2500, 1, null, null]);
        const buyerCard = await card(`a:${packageOnly}`);
        assert.deepEqual([buyerCard.client.name, buyerCard.summary.visits, buyerCard.summary.spent, buyerCard.historyTotal,
            buyerCard.history.length, buyerCard.upcoming.length, buyerCard.packages.length, buyerCard.summary.favoriteStaffName],
            ['Пакетный клиент', 0, 2500, 0, 0, 0, 1, null]);
        // N1: an account is never opened only through guest bookings with its confirmed phone; the guest key opens them.
        await assert.rejects(card(`a:${guestOnly}`), /CLIENT_CARD_NOT_FOUND/);
        assert.equal(items[`a:${guestOnly}`], undefined);
        assert.equal(items['p:+996700999888'].kind, 'guest');
        const guestOnlyCard = await card('p:+996700999888');
        assert.deepEqual([guestOnlyCard.client.key, guestOnlyCard.client.kind, guestOnlyCard.summary.visits], ['p:+996700999888', 'guest', 1]);
        // Another business never sees the buyer.
        await assert.rejects(sql(`${as('authenticated', managerB)} select public.business_client_card('${bizB}', 'a:${packageOnly}')`), /CLIENT_CARD_NOT_FOUND/);
        console.log('PASS a package buyer without bookings has a row and a card; an account is not opened through guest bookings alone');

        // ---------------------------------------------------------------- search, sort, pages
        const keys = async (args) => (await page(args)).items.map((item) => item.key).sort();
        assert.deepEqual(await keys(`p_search => '555 12'`), ['p:+996555123456']);
        assert.deepEqual(await keys(`p_search => '0555123'`), ['p:+996555123456']);
        assert.deepEqual(await keys(`p_search => 'жылдыз'`), [`a:${confirmed}`]);
        assert.deepEqual(await keys(`p_search => 'guest@example'`), [`a:${confirmed}`]);
        assert.deepEqual(await keys(`p_search => 'ZHYLDYZ@'`), [`a:${confirmed}`]);
        assert.deepEqual(await keys(`p_search => '%'`), []);
        assert.equal((await page(`p_sort => 'spent'`)).items[0].key, `a:${confirmed}`);
        assert.equal((await page(`p_sort => 'visits'`)).items[0].key, `a:${confirmed}`);
        await assert.rejects(page(`p_sort => 'name'`), /CLIENT_CARD_BAD_SORT/);
        const pages = await Promise.all([0, 2, 4].map((offset) => page(`p_limit => 2, p_offset => ${offset}`)));
        assert.equal(new Set(pages.flatMap((p) => p.items.map((item) => item.key))).size, Math.min(6, all.total));
        assert.ok(pages.every((p) => p.total === all.total));
        assert.equal(all.total, 8, 'guest 555, the account, unconfirmed + its guest, profile-only + its guest, the package buyer, guest 999');
        console.log('PASS search over name, phone formats and e-mail; sort; disjoint pages with the total');

        // ---------------------------------------------------------------- definer settings and a large business
        assert.equal(await sql(`select string_agg(proname || ':' || prosecdef::text || ',' || provolatile::text || ',' || array_to_string(proconfig, ';'), ' ' order by proname)
            from pg_proc where proname in ('business_clients_page', 'business_client_card')`),
            'business_client_card:true,s,search_path=pg_catalog, public business_clients_page:true,s,search_path=pg_catalog, public');
        await sql(`insert into public.bookings(biz_id, branch_id, service_id, staff_id, client_name, client_phone, status, start_at, end_at)
            select '${bizA}', '${branchA}', '${haircut}', '${staffA}', 'Нагрузка ' || (n % 4000), '+996779' || lpad((n % 4000)::text, 6, '0'), 'paid',
                   timestamptz '2024-01-01' + n * interval '1 hour', timestamptz '2024-01-01' + n * interval '1 hour' + interval '30 minutes'
              from generate_series(1, 20000) n; analyze public.bookings;`);
        const started = Date.now();
        const heavy = await page(`p_search => 'нагрузка 399'`);
        const listed = await page('');
        const elapsed = Date.now() - started;
        assert.equal(heavy.total, 11);
        assert.equal(listed.total, 4008);
        assert.ok(elapsed < 10000, `two list reads took ${elapsed} ms`);

        await assertLiveFunctions(sql, { suite: 'test-business-client-card-isolated.cjs' });
        console.log(`business client card: ok (20k bookings / 4k clients: search + list ${elapsed} ms incl. docker exec)`);
    } finally {
        if (created) await docker(['rm', '--force', container]).catch(() => undefined);
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
