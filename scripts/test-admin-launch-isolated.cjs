// Integration fixture for 20261229110000_admin_launch_and_privacy and its report change in
// 20261229130000_bookings_created_via_backfill, and of «Записи по неделям» (20261231850000_admin_bookings_by_week).
// A disposable PostgreSQL with the columns the migrations read
// (analytics_events and funnel_events from the baseline) and the live super-admin helpers: applies the real
// migrations and checks the «Запуск» report (Bishkek day bounds, online vs staff-made from bookings.created_via as
// backfilled from the idempotency receipts, the guest form and walk-in entries, team accounts excluded, active / quiet businesses, health counters), the funnel report
// (distinct sessions, Bishkek bounds, filters, period limits), the api_request_metrics retention, the one-off
// privacy cleanup, the one-booking_success index and the ACL (service role only).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { assertLiveFunctions, installLiveFunction } = require('./lib/live-schema.cjs');

const migrations = path.join(__dirname, '..', 'supabase', 'migrations');
const read = (file) => fs.readFileSync(path.join(migrations, file), 'utf8').replace(/\r/g, '');
function extract(file, start, end) {
    const text = read(file);
    const from = text.indexOf(start);
    assert.ok(from >= 0, `${start} not found in ${file}`);
    const to = text.indexOf(end, from);
    assert.ok(to > from, `${end} not found after ${start}`);
    return text.slice(from, to + end.length);
}
const baseline = '20261009110000_prod_baseline.sql';

const container = `kezek-admin-launch-${randomUUID()}`;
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
const asService = async (input) => JSON.parse(await sql(`set role service_role; ${input}`));

const id = () => randomUUID();
const [bizActive, bizQuiet, bizNew, client, guestClient, owner, master, admin, app1, app2, app3] = Array.from({ length: 11 }, id);
const hash = (text) => `encode(sha256(convert_to('${text}', 'UTF8')), 'hex')`;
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
                    await sql('select 1');
                    ready = true;
                    break;
                }
            } catch { /* still starting */ }
            await new Promise((r) => setTimeout(r, 500));
        }
        assert.ok(ready, 'PostgreSQL did not start');

        // Supabase roles; default privileges closed as on prod since 20261119030000.
        await sql(`create role anon; create role authenticated; create role service_role bypassrls;
            create schema private; create schema auth;
            alter default privileges in schema public revoke execute on functions from public;
            grant usage on schema public to anon, authenticated, service_role;
            create type public.booking_status as enum ('hold', 'confirmed', 'paid', 'cancelled', 'no_show');
            create table auth.users(id uuid primary key, created_at timestamptz not null, is_anonymous boolean not null default false);
            create table public.roles(id uuid primary key default gen_random_uuid(), key text, scope text);
            create table public.user_global_roles(user_id uuid, role_id uuid);
            create table public.user_roles(user_id uuid, role_id uuid, biz_id uuid);
            create table public.super_admins_legacy(user_id uuid);
            create table public.staff(id uuid primary key default gen_random_uuid(), biz_id uuid, user_id uuid);
            create table public.business_registration_applications(id uuid primary key, status text not null,
                created_at timestamptz not null, reviewed_at timestamptz);
            create table public.businesses(id uuid primary key, name text not null, slug text, owner_id uuid,
                is_approved boolean, created_at timestamptz default now(), source_application_id uuid,
                in_catalog boolean not null default true);
            create table public.bookings(id uuid primary key default gen_random_uuid(), biz_id uuid not null,
                status public.booking_status not null, created_at timestamptz not null, start_at timestamptz not null,
                source text default 'web', client_id uuid, created_via text);
            create table public.profiles(id uuid primary key);
            create table public.booking_creation_requests(request_id uuid primary key default gen_random_uuid(),
                caller_hash text not null, booking_id uuid, created_at timestamptz not null default now());
            create table public.walk_in_queue_entries(id uuid primary key default gen_random_uuid(), booking_id uuid not null unique,
                origin text not null);
            create table public.staff_shifts(id uuid primary key default gen_random_uuid(), biz_id uuid not null);
            create table public.staff_shift_items(id uuid primary key default gen_random_uuid(), shift_id uuid not null,
                created_at timestamptz not null default now());
            create table public.booking_notification_outbox(id uuid primary key default gen_random_uuid(), status text not null,
                attempts integer not null default 0, created_at timestamptz not null default now(),
                available_at timestamptz not null default now(), lease_until timestamptz, completed_at timestamptz);
            create table public.shift_notification_outbox(id uuid primary key default gen_random_uuid(), status text not null,
                next_attempt_at timestamptz not null default now(), lease_expires_at timestamptz,
                updated_at timestamptz not null default now());
            create table public.cron_executions(id uuid primary key default gen_random_uuid(), outcome text not null,
                completed_at timestamptz);
            create table public.api_request_metrics(id uuid primary key default gen_random_uuid(), created_at timestamptz not null,
                status_code integer not null, ip_address inet, user_agent text);`);
        await sql([
            extract(baseline, 'CREATE TABLE IF NOT EXISTS "public"."analytics_events"', '\n);\n'),
            extract(baseline, 'CREATE TABLE IF NOT EXISTS "public"."funnel_events"', '\n);\n'),
        ].join('\n'));
        await installLiveFunction(sql, 'private.super_admin_ids()');
        await installLiveFunction(sql, 'public.super_admin_user_ids()');

        // ---- fixture (now is real time; Bishkek = UTC+6) ----
        const bishkekToday = "(now() at time zone 'Asia/Bishkek')::date";
        const atBishkek = (dayOffset, hhmm) => `((${bishkekToday} + ${dayOffset})::timestamp + time '${hhmm}') at time zone 'Asia/Bishkek'`;
        await sql(`
            insert into public.roles(id, key, scope) values ('${id()}', 'super_admin', 'platform');
            insert into public.user_global_roles select '${admin}', id from public.roles;
            insert into auth.users values
                ('${client}', ${atBishkek(0, '00:30')}, false),          -- today, Bishkek (still yesterday in UTC)
                ('${guestClient}', ${atBishkek(-6, '12:00')}, false),    -- first day of the 7-day period
                ('${id()}', ${atBishkek(-7, '23:30')}, false),           -- the day before the period
                ('${id()}', ${atBishkek(-1, '10:00')}, true),            -- anonymous
                ('${owner}', ${atBishkek(-1, '10:00')}, false),          -- business owner
                ('${master}', ${atBishkek(-1, '10:00')}, false),         -- master
                ('${admin}', ${atBishkek(-1, '10:00')}, false);          -- super admin
            insert into public.staff(biz_id, user_id) values ('${bizActive}', '${master}');
            insert into public.business_registration_applications values
                ('${app1}', 'new', ${atBishkek(-2, '09:00')}, null),
                ('${app2}', 'approved', ${atBishkek(-3, '09:00')}, now() - interval '20 days'),
                ('${app3}', 'rejected', ${atBishkek(-40, '09:00')}, null),
                ('${id()}', 'contacted', ${atBishkek(0, '09:00')}, null);
            insert into public.businesses(id, name, slug, owner_id, is_approved, created_at, source_application_id) values
                ('${bizActive}', 'Active', 'active', '${owner}', true, now() - interval '60 days', null),
                ('${bizQuiet}', 'Quiet', 'quiet', null, true, now() - interval '60 days', '${app2}'),
                ('${bizNew}', 'Pending', 'pending', null, false, now(), null);
            -- bookings of the active business, created today (Bishkek)
            insert into public.bookings(id, biz_id, status, created_at, start_at, source, client_id) values
                ('00000000-0000-4000-8000-000000000001', '${bizActive}', 'confirmed', ${atBishkek(0, '00:10')}, now() + interval '1 day', 'web', '${client}'),
                ('00000000-0000-4000-8000-000000000002', '${bizActive}', 'confirmed', ${atBishkek(0, '01:00')}, now() + interval '1 day', 'guest', null),
                ('00000000-0000-4000-8000-000000000003', '${bizActive}', 'confirmed', ${atBishkek(0, '02:00')}, now() + interval '1 day', 'web', '${client}'),
                ('00000000-0000-4000-8000-000000000004', '${bizActive}', 'paid', ${atBishkek(-3, '02:00')}, ${atBishkek(-2, '10:00')}, 'walk_in', null),
                ('00000000-0000-4000-8000-000000000005', '${bizActive}', 'no_show', ${atBishkek(-3, '03:00')}, ${atBishkek(-1, '10:00')}, 'web', null),
                ('00000000-0000-4000-8000-000000000006', '${bizActive}', 'hold', ${atBishkek(0, '03:00')}, now() + interval '1 day', 'web', '${client}'),
                ('00000000-0000-4000-8000-000000000007', '${bizActive}', 'confirmed', ${atBishkek(-7, '23:00')}, now() + interval '1 day', 'web', '${client}'),
                ('00000000-0000-4000-8000-000000000008', '${bizActive}', 'confirmed', ${atBishkek(0, '04:00')}, now() + interval '1 hour', 'walk_in', '${client}');
            -- the client joined the walk-in queue from the site: online
            insert into public.booking_creation_requests(caller_hash, booking_id) values
                (${hash(`user:${client}`)}, '00000000-0000-4000-8000-000000000001'),
                (${hash(`internal:${master}`)}, '00000000-0000-4000-8000-000000000003');
            -- later reschedules by the client add a second receipt to the same bookings: counted once, by the first receipt
            insert into public.booking_creation_requests(caller_hash, booking_id, created_at) values
                (${hash(`reschedule:${client}`)}, '00000000-0000-4000-8000-000000000001', now() + interval '1 minute'),
                (${hash(`reschedule:${client}`)}, '00000000-0000-4000-8000-000000000003', now() + interval '1 minute');
            insert into public.walk_in_queue_entries(booking_id, origin) values ('00000000-0000-4000-8000-000000000008', 'client_web');
            -- the quiet business: an old booking and an old shift line only
            insert into public.bookings(biz_id, status, created_at, start_at) values
                ('${bizQuiet}', 'paid', now() - interval '30 days', now() - interval '30 days');
            insert into public.staff_shifts(id, biz_id) values ('00000000-0000-4000-8000-0000000000aa', '${bizQuiet}');
            insert into public.staff_shift_items(shift_id, created_at) values ('00000000-0000-4000-8000-0000000000aa', now() - interval '20 days');
            -- health
            insert into public.booking_notification_outbox(status, attempts, created_at, available_at, completed_at) values
                ('pending', 1, now() - interval '1 hour', now() - interval '1 hour', null),     -- stuck
                ('pending', 1, now(), now(), null),                                               -- fresh
                ('failed', 8, now() - interval '2 hours', now(), now() - interval '1 hour'),     -- failed 24 h
                ('failed', 8, now() - interval '3 days', now(), now() - interval '2 days');      -- older
            insert into public.shift_notification_outbox(status, next_attempt_at, updated_at) values
                ('pending', now() - interval '20 minutes', now()), ('failed', now(), now() - interval '2 hours');
            insert into public.cron_executions(outcome, completed_at) values
                ('failed', now() - interval '1 hour'), ('failed', now() - interval '2 days'), ('succeeded', now());
            insert into public.api_request_metrics(created_at, status_code, ip_address, user_agent) values
                (now() - interval '1 hour', 500, '10.0.0.1', 'ua'),
                (now() - interval '1 hour', 404, '10.0.0.1', 'ua'),
                (now() - interval '40 days', 200, '10.0.0.2', 'ua-old'),
                (now() - interval '40 days', 503, '10.0.0.3', 'ua-old'),
                (now() - interval '100 days', 500, '10.0.0.4', 'ua-older'),
                (now() - interval '100 days', 200, '10.0.0.5', 'ua-older');
            -- privacy fixtures
            insert into public.analytics_events(event_type, source, session_id, metadata) values
                ('mobile_whatsapp_login_success', 'mobile_auth_whatsapp', 'a', jsonb_build_object('userId', '${client}', 'linkage', 'existing')),
                ('telegram_mobile_login_approved', 'mobile_auth_telegram', 'b', '{"telegram_id": 123, "linkage": "existing"}'),
                ('home_view', 'web', 'c', '{"step": "x"}');
            insert into public.funnel_events(event_type, source, biz_id, session_id, referrer, booking_id, created_at) values
                ('business_view', 'public', '${bizActive}', 's1', 'https://kelchi.kg/b/x?utm=1#top', null, ${atBishkek(0, '00:05')}),
                ('business_view', 'public', '${bizActive}', 's1', null, null, ${atBishkek(0, '00:06')}),
                ('business_view', 'public', '${bizActive}', 's2', 'https://t.me/', null, ${atBishkek(-1, '12:00')}),
                ('business_view', 'quickdesk', '${bizActive}', 's3', null, null, ${atBishkek(-1, '12:00')}),
                ('business_view', 'public', '${bizQuiet}', 's4', null, null, ${atBishkek(-1, '12:00')}),
                ('business_view', 'public', '${bizActive}', 's5', null, null, ${atBishkek(-31, '12:00')}),
                ('booking_success', 'public', '${bizActive}', 's1', null, '00000000-0000-4000-8000-000000000001', ${atBishkek(0, '00:10')}),
                ('booking_success', 'public', '${bizActive}', 's1', null, '00000000-0000-4000-8000-000000000001', ${atBishkek(0, '00:11')});`);

        await sql(read('20261229110000_admin_launch_and_privacy.sql'));
        await sql(read('20261229130000_bookings_created_via_backfill.sql'));

        // ---- ACL: service role only ----
        for (const role of ['anon', 'authenticated']) {
            await assert.rejects(sql(`set role ${role}; select public.admin_launch_report(7);`), /permission denied/);
            await assert.rejects(sql(`set role ${role}; select public.admin_funnel_report(current_date, current_date);`), /permission denied/);
            await assert.rejects(sql(`set role ${role}; select public.cleanup_old_api_metrics(90);`), /permission denied/);
        }
        await assert.rejects(sql('set role service_role; select public.admin_launch_report(14);'), /ADMIN_LAUNCH_INVALID_PERIOD/);
        await assert.rejects(sql("set role service_role; select public.admin_funnel_report('2025-01-01', '2026-12-01');"), /ADMIN_FUNNEL_INVALID_PERIOD/);
        await assert.rejects(sql("set role service_role; select public.admin_funnel_report('2026-12-02', '2026-12-01');"), /ADMIN_FUNNEL_INVALID_PERIOD/);
        await assert.rejects(sql("set role service_role; select public.admin_funnel_report('2026-12-01', '2026-12-02', null, 'app');"), /ADMIN_FUNNEL_INVALID_SOURCE/);

        // ---- launch report ----
        const week = await asService('select public.admin_launch_report(7);');
        assert.equal(week.byDay.length, 7);
        assert.equal(week.period.days, 7);
        assert.deepEqual(week.applications, { total: 3, pending: 2, approved: 1, rejected: 0 });
        assert.equal(week.clientAccounts, 2, 'team, anonymous and out-of-period accounts are not clients');
        assert.equal(week.byDay[6].clientAccounts, 1, 'a 00:30 Bishkek account counts on the Bishkek day');
        assert.equal(week.byDay[0].clientAccounts, 1);
        // created in the period without holds: 1 (user receipt, then rescheduled: online), 2 (guest: online), 3 (internal
        // receipt, then rescheduled by the client: staff), 4 (walk-in without its queue entry: unknown), 5 (no receipt:
        // unknown), 8 (walk-in queue joined on the site: online); created_via backfilled by 20261229130000
        assert.deepEqual(week.bookings, { created: 6, online: 3, staffMade: 1, done: 1, noShow: 1 });
        assert.equal(week.businesses.approved, 2);
        assert.equal(week.businesses.active, 1);
        assert.equal(week.businesses.quietTotal, 1);
        assert.deepEqual(week.businesses.quiet.map((b) => [b.name, b.slug]), [['Quiet', 'quiet']]);
        assert.ok(!('phone' in week.businesses.quiet[0]) && !('owner_id' in week.businesses.quiet[0]), 'no contacts in the quiet list');
        assert.ok(new Date(week.businesses.quiet[0].approvedAt) < new Date(Date.now() - 19 * 86400e3), 'approval date from the application');
        assert.deepEqual(week.health, { outboxStuck: 2, outboxFailed24h: 2, cronFailed24h: 1, api5xx24h: 1 });
        const month = await asService('select public.admin_launch_report(30);');
        assert.equal(month.byDay.length, 30);
        assert.equal(month.bookings.created, 7, 'the 30-day period includes the booking of day −7');

        // ---- visits by week: Monday 00:00 to Sunday 24:00 in Bishkek ----
        await sql(read('20261231850000_admin_bookings_by_week.sql'));
        for (const role of ['anon', 'authenticated']) {
            await assert.rejects(sql(`set role ${role}; select public.admin_bookings_by_week();`), /permission denied/);
        }
        for (const weeks of ['1', '13', 'null']) {
            await assert.rejects(sql(`set role service_role; select public.admin_bookings_by_week(${weeks});`), /ADMIN_WEEKS_INVALID_PERIOD/);
        }
        const bizWeekly = id();
        const thisMonday = "date_trunc('week', now() at time zone 'Asia/Bishkek')::date";
        const visit = (week, day, hhmm, status, via) => `('${bizWeekly}', '${status}', now() - interval '60 days',
            ((${thisMonday} + ${7 * week + day})::timestamp + time '${hhmm}') at time zone 'Asia/Bishkek', ${via ? `'${via}'` : 'null'})`;
        await sql(`insert into public.businesses(id, name, slug, is_approved, in_catalog) values ('${bizWeekly}', 'Weekly', 'weekly', true, false);
            insert into public.bookings(biz_id, status, created_at, start_at, created_via) values ${[
                visit(-6, 6, '23:59', 'paid', 'online'),       // the week before the first column
                visit(-5, 0, '00:00', 'paid', 'staff'),
                visit(-1, 0, '00:00', 'paid', 'online'),
                visit(-1, 2, '12:00', 'no_show', 'staff'),     // it was in the calendar
                visit(-1, 2, '13:00', 'cancelled', 'online'),
                visit(-1, 2, '14:00', 'hold', 'online'),
                visit(-1, 6, '23:59', 'confirmed', 'staff'),
                visit(0, 0, '00:00', 'confirmed', 'online'),
                visit(0, 6, '23:59', 'confirmed', null),       // booked till the end of this week
                visit(1, 0, '00:00', 'confirmed', 'online'),   // the next week
            ].join(',\n')};`);
        const weekly = await asService('select public.admin_bookings_by_week();');
        assert.equal(weekly.weeks.length, 6);
        assert.equal(weekly.weeks[5], await sql(`select ${thisMonday}`), 'the last week is the current one');
        assert.equal(weekly.weeks[0], await sql(`select ${thisMonday} - 35`));
        assert.deepEqual(weekly.businesses.map((b) => b.name), ['Active', 'Quiet', 'Weekly'], 'approved businesses by name');
        const counted = weekly.businesses[2];
        assert.deepEqual([counted.id, counted.slug, counted.inCatalog], [bizWeekly, 'weekly', false]);
        assert.deepEqual(counted.weeks, [
            { total: 1, online: 0 }, { total: 0, online: 0 }, { total: 0, online: 0 }, { total: 0, online: 0 },
            { total: 3, online: 1 }, { total: 2, online: 1 }]);
        assert.deepEqual((await asService('select public.admin_bookings_by_week(2);')).businesses[2].weeks, [{ total: 3, online: 1 }, { total: 2, online: 1 }]);

        // ---- funnel report ----
        const today = await sql(`select ${bishkekToday}`);
        const minus1 = await sql(`select ${bishkekToday} - 1`);
        const minus29 = await sql(`select ${bishkekToday} - 29`);
        const funnel = await asService(`select public.admin_funnel_report('${minus29}', '${today}');`);
        const step = (report, key) => report.steps.find((s) => s.step === key);
        assert.equal(funnel.steps.length, 6);
        assert.deepEqual(step(funnel, 'business_view'), { step: 'business_view', sessions: 4, events: 5 });
        assert.deepEqual(step(funnel, 'booking_success'), { step: 'booking_success', sessions: 1, events: 1 }, 'duplicate success removed');
        assert.equal(funnel.totalEvents, 6);
        const todayOnly = await asService(`select public.admin_funnel_report('${today}', '${today}');`);
        assert.equal(step(todayOnly, 'business_view').events, 2, 'Bishkek day bounds: 00:05 Bishkek is today');
        const publicActive = await asService(`select public.admin_funnel_report('${minus1}', '${today}', '${bizActive}', 'public');`);
        assert.equal(step(publicActive, 'business_view').sessions, 2);

        // ---- one booking_success per booking ----
        await assert.rejects(sql(`insert into public.funnel_events(event_type, source, biz_id, session_id, booking_id)
            values ('booking_success', 'public', '${bizActive}', 's9', '00000000-0000-4000-8000-000000000001');`), /funnel_events_booking_success_once/);
        await sql(`insert into public.funnel_events(event_type, source, biz_id, session_id) values ('booking_success', 'quickdesk', '${bizActive}', 's9'), ('booking_success', 'quickdesk', '${bizActive}', 's9');`);

        // ---- privacy cleanup ----
        assert.equal(await sql("select count(*) from public.analytics_events where metadata ?| array['userId', 'telegram_id']"), '0');
        assert.equal(await sql("select client_id from public.analytics_events where event_type = 'mobile_whatsapp_login_success'"), client);
        assert.equal(await sql("select metadata->>'linkage' from public.analytics_events where event_type = 'telegram_mobile_login_approved'"), 'existing');
        assert.equal(await sql("select count(*) from public.funnel_events where referrer ~ '[?#]'"), '0');
        assert.equal(await sql("select referrer from public.funnel_events where session_id = 's1' and referrer is not null"), 'https://kelchi.kg/b/x');
        assert.equal(await sql("select count(*) from public.api_request_metrics where created_at < now() - interval '90 days' and status_code >= 400"), '0');
        assert.equal(await sql("select count(*) from public.api_request_metrics where created_at < now() - interval '30 days' and (ip_address is not null or user_agent is not null)"), '0');
        assert.equal(await sql("select count(*) from public.api_request_metrics where created_at > now() - interval '1 day' and ip_address is not null"), '2', 'recent addresses stay');

        // ---- retention function ----
        await sql(`insert into public.api_request_metrics(created_at, status_code, ip_address, user_agent) values
            (now() - interval '95 days', 500, '10.1.0.1', 'x'), (now() - interval '35 days', 200, '10.1.0.2', 'x'),
            (now() - interval '35 days', 404, '10.1.0.3', 'x'), (now() - interval '1 day', 200, '10.1.0.4', 'x');`);
        const deleted = Number(await sql('set role service_role; select public.cleanup_old_api_metrics(90);'));
        assert.equal(deleted, 2, 'the 95-day error and the 100-day success row go; 35-day rows stay with 90 days');
        assert.equal(await sql("select count(*) from public.api_request_metrics where created_at < now() - interval '30 days' and ip_address is not null"), '0');
        assert.equal(await sql("select count(*) from public.api_request_metrics where created_at > now() - interval '2 days' and ip_address is not null"), '3');
        assert.equal(Number(await sql('set role service_role; select public.cleanup_old_api_metrics(30);')), 2, 'a shorter keep removes the 35/40-day successes, errors stay until 90 days');

        await assertLiveFunctions(sql, { suite: 'test-admin-launch-isolated.cjs' });
        console.log('PASS admin launch: report periods, Bishkek bounds, online/staff split, team excluded, active/quiet, health; visits by week; funnel sessions and limits; retention; privacy cleanup; ACL');
    } finally {
        if (created) await docker(['rm', '--force', container]);
    }
})().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
