// Integration fixture for 20261231120000_weekly_digest (the weekly owner digest «Итоги недели»,
// docs/digest/WEEKLY_DIGEST.md). A disposable PostgreSQL with the tables the functions read, the live role predicates
// and the live functions the migration recreates, then the real migration file:
//   * the table has RLS on and no client grants; anon and authenticated reach no function, service_role the public ones;
//     every function but the role guard is SECURITY DEFINER; all pin search_path;
//   * claim: a row only for an approved business with an owner whose local time is Monday 08:xx (time zone per
//     business), the past Monday–Sunday as the week; a re-run in the same hour builds nothing twice; an expired lease is
//     taken over; old rows are deleted, a build stuck past its day fails;
//   * the advice cost guard: one reservation per digest, the platform cap of the UTC month (spent + in-flight at the
//     worst price), cap 0 = no advice; settle once; a wrong lease is refused;
//   * save: the unsubscribe token's SHA-256 is stored, the token only until the delivery is final; skip keeps no data;
//     release gives up after 5 attempts;
//   * delivery outbox: backoff 5 min × 2^(n-1), failed after 8 attempts, channels merged, wrong lease refused;
//   * latest / set_email: Reports readers (owner, admin, manager, platform admin) read; only the owner or a platform
//     admin switch the e-mail; another business, a master or a client are refused;
//   * unsubscribe: reading changes nothing, applying turns the e-mail off, unknown or old links are not found;
//   * assistant_lapsed_clients gains lastInitial (a letter only); pg_cron gets the hourly job.
// Synthetic data only; no Supabase connection.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { assertLiveFunctions, liveFunctionSql } = require('./lib/live-schema.cjs');

const migrations = path.join(__dirname, '..', 'supabase', 'migrations');
const read = (file) => fs.readFileSync(path.join(migrations, file), 'utf8').replace(/\r/g, '');

const container = `kezek-weekly-digest-${randomUUID()}`;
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
const svc = (input) => sql(`set role service_role; ${input}`);
const json = async (input) => JSON.parse(await svc(input));
const fails = (input, pattern, message) => assert.rejects(sql(input), pattern, message);

const id = () => randomUUID();
const biz = { a: id(), b: id(), utc: id(), draft: id(), orphan: id() };
const owners = { a: id(), b: id(), utc: id(), draft: id() };
const [manager, master, client, platformAdmin] = [id(), id(), id(), id()];
const R = { owner: id(), manager: id(), staff: id(), client: id(), superAdmin: id() };
const sha = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const TOKEN = 'T'.repeat(42) + '1';
const TOKEN2 = 'U'.repeat(42) + '2';
let created = false;

// Monday 14 Dec 2026: 08:30 in Bishkek (UTC+6) is 02:30 UTC; 08:30 in UTC is 08:30 UTC.
const BISHKEK_MONDAY_0830 = "'2026-12-14 02:30:00+00'";
const UTC_MONDAY_0830 = "'2026-12-14 08:30:00+00'";

const claim = (now, limit = 20) => json(`select coalesce(json_agg(c order by c.biz_id), '[]') from public.weekly_digest_claim(${now}, ${limit}, 120) c;`);
const row = async (digest) => JSON.parse(await sql(`select row_to_json(d) from public.weekly_digests d where id = '${digest}';`) || 'null');
const deliveries = (only = null) => json(`select coalesce(json_agg(c), '[]') from public.weekly_digest_claim_deliveries(20, 90, ${only ? `'${only}'` : 'null'}) c;`);
const finish = (digest, lease, outcome, channels = '{}') =>
    svc(`select public.weekly_digest_finish_delivery('${digest}', '${lease}', '${outcome}', ${outcome === 'sent' ? 'null' : "'provider_down'"}, '${channels}');`);
const data = JSON.stringify({ version: 1, tz: 'Asia/Bishkek', bookings: { total: { value: 3, previous: 1, change_pct: 200 } } });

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

        // The tables the functions read, with the columns they use (as test-client-assistant-isolated.cjs), and a
        // pg_cron stand-in that records the schedule.
        await sql(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema private;
            grant usage on schema public to anon, authenticated, service_role;
            create table auth.users(id uuid primary key, phone text, phone_confirmed_at timestamptz, deleted_at timestamptz);
            create type public.booking_status as enum ('hold', 'confirmed', 'paid', 'cancelled', 'no_show');
            create table public.businesses(id uuid primary key, owner_id uuid, tz text, name text, is_approved boolean);
            create table public.branches(id uuid primary key, biz_id uuid, name text);
            create table public.roles(id uuid primary key, key text, scope text);
            create table public.user_roles(user_id uuid, role_id uuid, biz_id uuid);
            create table public.user_global_roles(user_id uuid, role_id uuid);
            create table public.super_admins_legacy(user_id uuid);
            create table public.profiles(id uuid primary key, full_name text, phone text);
            create table public.staff(id uuid primary key, biz_id uuid, full_name text, user_id uuid, phone text, is_active boolean default true, branch_id uuid);
            create table public.bookings(id uuid primary key default gen_random_uuid(), biz_id uuid, branch_id uuid,
                staff_id uuid, client_id uuid, client_name text, client_phone text,
                status public.booking_status, start_at timestamptz, end_at timestamptz);
            create table public.business_clients(id uuid primary key default gen_random_uuid(), biz_id uuid not null, client_id uuid,
                phone_e164 text, anonymized_at timestamptz, merged_into_id uuid);
            create table public.visit_package_plans(id uuid primary key, biz_id uuid);
            create table public.client_visit_packages(id uuid primary key default gen_random_uuid(), client_id uuid, plan_id uuid);
            create table public.staff_shift_items(id uuid primary key default gen_random_uuid(), shift_id uuid, booking_id uuid,
                service_amount numeric not null default 0, package_amount numeric not null default 0, payment_method text not null default 'cash');
            create table public.billing_settings(id boolean primary key default true check (id), launched_at timestamptz);
            insert into public.billing_settings(id) values (true);
            create schema cron;
            create table cron.jobs(name text primary key, schedule text, command text);
            create function cron.schedule(p_name text, p_schedule text, p_command text) returns bigint language sql as
                $f$ insert into cron.jobs values (p_name, p_schedule, p_command) on conflict (name) do update set schedule = excluded.schedule, command = excluded.command returning 1::bigint $f$;`);
        await sql([
            'public.normalize_booking_phone(text)',
            'public.finance_is_platform_admin(uuid)',
            'public.finance_can_manage_business(uuid,uuid)',
            'private.billing_tz(uuid)',
            'private.report_client_keys(uuid)',
            // Recreated by the migration with create or replace: the live ones first, so the grants are the live ones.
            'public.assistant_lapsed_clients(uuid,uuid,integer,integer)',
            'public.update_billing_settings(jsonb,uuid)',
        ].map(liveFunctionSql).join('\n'));
        await sql(read('20261231120000_weekly_digest.sql'));

        await sql(`insert into auth.users(id) values ${[...Object.values(owners), manager, master, client, platformAdmin].map((u) => `('${u}')`).join(', ')};
            insert into public.businesses(id, owner_id, tz, name, is_approved) values
                ('${biz.a}', '${owners.a}', 'Asia/Bishkek', 'Salon A', true),
                ('${biz.b}', '${owners.b}', null, 'Salon B', true),
                ('${biz.utc}', '${owners.utc}', 'UTC', 'Salon UTC', true),
                ('${biz.draft}', '${owners.draft}', 'Asia/Bishkek', 'Salon Draft', false),
                ('${biz.orphan}', null, 'Asia/Bishkek', 'Salon Orphan', true);
            insert into public.roles values ('${R.owner}', 'owner', 'business'), ('${R.manager}', 'manager', 'business'),
                ('${R.staff}', 'staff', 'business'), ('${R.client}', 'client', 'business'), ('${R.superAdmin}', 'super_admin', 'platform');
            insert into public.user_roles values ('${manager}', '${R.manager}', '${biz.a}'), ('${master}', '${R.staff}', '${biz.a}'),
                ('${client}', '${R.client}', '${biz.a}');
            insert into public.user_global_roles values ('${platformAdmin}', '${R.superAdmin}');`);

        // ---------------------------------------------------------------- grants and shape
        const publicFunctions = [
            'weekly_digest_claim(timestamptz,integer,integer)', 'weekly_digest_reserve_advice(uuid,uuid)',
            'weekly_digest_settle_advice(uuid,uuid,text,text,integer,integer,integer,integer,bigint,text)',
            'weekly_digest_save(uuid,uuid,jsonb,text,boolean,text)', 'weekly_digest_release(uuid,uuid,text)',
            'weekly_digest_claim_deliveries(integer,integer,uuid)', 'weekly_digest_finish_delivery(uuid,uuid,text,text,text[])',
            'weekly_digest_latest(uuid,uuid)', 'weekly_digest_set_email(uuid,uuid,boolean)', 'weekly_digest_unsubscribe(text,boolean)',
        ];
        for (const role of ['anon', 'authenticated']) {
            assert.equal(await sql(`select has_table_privilege('${role}', 'public.weekly_digests', 'select')
                or has_table_privilege('${role}', 'public.weekly_digests', 'insert') or has_table_privilege('${role}', 'public.weekly_digests', 'update')`), 'f', `${role}: no table access`);
            for (const fn of publicFunctions) assert.equal(await sql(`select has_function_privilege('${role}', 'public.${fn}', 'execute')`), 'f', `${role} ${fn}`);
            for (const fn of ['private.weekly_digest_service_guard()', 'private.weekly_digest_owner_guard(uuid,uuid)']) {
                assert.equal(await sql(`select has_function_privilege('${role}', '${fn}', 'execute')`), 'f', `${role} ${fn}`);
            }
        }
        for (const fn of publicFunctions) assert.equal(await sql(`select has_function_privilege('service_role', 'public.${fn}', 'execute')`), 't', `service_role ${fn}`);
        assert.equal(await sql("select relrowsecurity from pg_class where oid = 'public.weekly_digests'::regclass"), 't', 'RLS on');
        const shape = (await sql(`select p.proname || ':' || p.prosecdef || ':' || coalesce(array_to_string(p.proconfig, ','), '')
            from pg_proc p where p.proname like 'weekly_digest%' order by 1`)).split('\n');
        assert.equal(shape.length, 12);
        for (const line of shape) {
            assert.match(line, /search_path=pg_catalog/, `${line}: pinned search_path`);
            if (!line.startsWith('weekly_digest_service_guard')) assert.match(line, /:true:/, `${line}: definer`);
        }
        await fails(`set role authenticated; select public.weekly_digest_latest('${biz.a}', '${owners.a}');`, /permission denied/, 'authenticated cannot call');
        assert.equal(await sql("select weekly_digest_email from public.businesses limit 1"), 't', 'the e-mail is on by default');
        assert.equal(await sql('select weekly_digest_monthly_cost_cap_micro_usd from public.billing_settings'), '20000000', '$20 a month by default');
        assert.equal(await sql("select schedule || ' ' || command from cron.jobs where name = 'kezek_weekly_digest'"),
            "5 * * * * select private.call_cron_endpoint('/api/cron/weekly-digest')", 'the hourly job');
        console.log('PASS grants: RLS on, clients reach nothing, service_role the public functions, definer with pinned search_path, hourly job');

        // ---------------------------------------------------------------- claim by local time
        const first = await claim(BISHKEK_MONDAY_0830);
        assert.deepEqual(first.map((c) => [c.biz_id, c.week_start, c.owner_id, c.tz, c.attempts]).sort(),
            [[biz.a, '2026-12-07', owners.a, 'Asia/Bishkek', 1], [biz.b, '2026-12-07', owners.b, 'Asia/Bishkek', 1]].sort(),
            'Monday 08:xx in Bishkek (a missing tz reads Bishkek): approved businesses with an owner; the UTC one, a draft and an orphan are not due');
        assert.deepEqual(await claim(BISHKEK_MONDAY_0830), [], 'a re-run in the same hour: nothing new, the leases still run');
        assert.deepEqual(await claim("'2026-12-14 03:30:00+00'"), [], '09:30 in Bishkek: no new rows');
        assert.deepEqual(await claim("'2026-12-15 02:30:00+00'"), [], 'Tuesday 08:30: no new rows');
        const utc = await claim(UTC_MONDAY_0830);
        assert.deepEqual(utc.map((c) => [c.biz_id, c.week_start]), [[biz.utc, '2026-12-07']], 'the UTC business at its own 08:xx');
        assert.equal(await sql(`select count(*) from public.weekly_digests`), '3', 'one row per business and week');
        const A = first.find((c) => c.biz_id === biz.a);
        const B = first.find((c) => c.biz_id === biz.b);
        await sql(`update public.weekly_digests set lease_expires_at = now() - interval '1 second' where id = '${B.id}';`);
        const retaken = await claim(BISHKEK_MONDAY_0830);
        assert.deepEqual(retaken.map((c) => [c.id, c.attempts]), [[B.id, 2]], 'an expired lease is taken over');
        assert.notEqual(retaken[0].lease_token, B.lease_token);
        await fails(`set role service_role; select public.weekly_digest_claim(${BISHKEK_MONDAY_0830}, 0, 120);`, /WEEKLY_DIGEST_ARGUMENT_INVALID/);
        console.log('PASS claim: local Monday 08:xx per time zone, approved with an owner, one row per business and week, lease takeover');

        // ---------------------------------------------------------------- advice cost guard
        await fails(`set role service_role; select public.weekly_digest_reserve_advice('${A.id}', '${id()}');`, /WEEKLY_DIGEST_LEASE_LOST/, 'wrong lease');
        assert.equal(await svc(`select public.weekly_digest_reserve_advice('${A.id}', '${A.lease_token}');`), 't', 'reserved');
        assert.equal(await svc(`select public.weekly_digest_reserve_advice('${A.id}', '${A.lease_token}');`), 'f', 'one reservation per digest');
        await fails(`set role service_role; select public.weekly_digest_settle_advice('${A.id}', '${A.lease_token}', 'maybe', 'm', 1, 1, 0, 0, 1);`, /WEEKLY_DIGEST_ARGUMENT_INVALID/);
        assert.equal(await svc(`select public.weekly_digest_settle_advice('${A.id}', '${A.lease_token}', 'ok', 'claude-opus-5-5', 1500, 300, 0, 0, 12000);`), 't');
        assert.equal(await svc(`select public.weekly_digest_settle_advice('${A.id}', '${A.lease_token}', 'ok', 'claude-opus-5-5', 1500, 300, 0, 0, 12000);`), 'f', 'settled once');
        const settled = await row(A.id);
        assert.deepEqual([settled.advice_status, settled.input_tokens, settled.output_tokens, settled.cost_micro_usd, settled.advice_model],
            ['ok', 1500, 300, 12000, 'claude-opus-5-5']);
        // The cap: spent 12 000 + the worst price of one advice (100 000) must fit.
        await sql('update public.billing_settings set weekly_digest_monthly_cost_cap_micro_usd = 111999;');
        assert.equal(await svc(`select public.weekly_digest_reserve_advice('${B.id}', '${retaken[0].lease_token}');`), 'f', 'over the cap: refused');
        const refused = await row(B.id);
        assert.deepEqual([refused.advice_status, refused.advice_error], ['refused', 'cost_cap']);
        const U = utc[0];
        await sql('update public.billing_settings set weekly_digest_monthly_cost_cap_micro_usd = 112000;');
        assert.equal(await svc(`select public.weekly_digest_reserve_advice('${U.id}', '${U.lease_token}');`), 't', 'exactly fits');
        await sql(`update public.weekly_digests set advice_status = 'none' where id = '${B.id}';`);
        assert.equal(await svc(`select public.weekly_digest_reserve_advice('${B.id}', '${retaken[0].lease_token}');`), 'f', 'an in-flight reservation counts at the worst price');
        await sql(`update public.weekly_digests set advice_status = 'none' where id = '${B.id}'; update public.billing_settings set weekly_digest_monthly_cost_cap_micro_usd = 0;`);
        assert.equal(await svc(`select public.weekly_digest_reserve_advice('${B.id}', '${retaken[0].lease_token}');`), 'f', 'cap 0: no advice');
        await sql('update public.billing_settings set weekly_digest_monthly_cost_cap_micro_usd = 20000000;');
        console.log('PASS advice guard: one reservation, platform cap of the month with in-flight at the worst price, cap 0, settle once');

        // ---------------------------------------------------------------- save and release
        await fails(`set role service_role; select public.weekly_digest_save('${A.id}', '${A.lease_token}', '${data}'::jsonb, 'Совет.', false, 'short');`, /WEEKLY_DIGEST_ARGUMENT_INVALID/, 'bad token');
        await fails(`set role service_role; select public.weekly_digest_save('${A.id}', '${A.lease_token}', null, null, false, '${TOKEN}');`, /WEEKLY_DIGEST_ARGUMENT_INVALID/, 'no data');
        await fails(`set role service_role; select public.weekly_digest_save('${A.id}', '${id()}', '${data}'::jsonb, null, false, '${TOKEN}');`, /WEEKLY_DIGEST_LEASE_LOST/);
        assert.equal(await svc(`select public.weekly_digest_save('${A.id}', '${A.lease_token}', '${data}'::jsonb, '  Совет.  ', false, '${TOKEN}');`), 'pending');
        const saved = await row(A.id);
        assert.deepEqual([saved.status, saved.advice, saved.unsubscribe_token, saved.unsubscribe_token_hash, saved.attempts, saved.lease_token],
            ['pending', 'Совет.', TOKEN, sha(TOKEN), 0, null]);
        // The UTC digest: reserved but never settled (a crash) → closed as failed when saved; skipped keeps no data.
        assert.equal(await svc(`select public.weekly_digest_save('${U.id}', '${U.lease_token}', null, null, true, null);`), 'skipped');
        const skipped = await row(U.id);
        assert.deepEqual([skipped.status, skipped.data, skipped.advice_status, skipped.advice_error, skipped.unsubscribe_token_hash],
            ['skipped', null, 'failed', 'not_settled', null]);
        // Release: back to the queue, failed after 5 attempts.
        assert.equal(await svc(`select public.weekly_digest_release('${B.id}', '${retaken[0].lease_token}', 'report_failed');`), 'building');
        await sql(`update public.weekly_digests set attempts = 4 where id = '${B.id}';`);
        const again = await claim(BISHKEK_MONDAY_0830);
        assert.deepEqual(again.map((c) => [c.id, c.attempts]), [[B.id, 5]]);
        assert.equal(await svc(`select public.weekly_digest_release('${B.id}', '${again[0].lease_token}', 'report_failed');`), 'failed');
        console.log('PASS save/release: token hash, token kept until delivery, unsettled reservation closed, skip keeps no data, 5 attempts');

        // ---------------------------------------------------------------- delivery outbox
        assert.deepEqual(await deliveries(id()), [], 'another id: nothing');
        const [d1] = await deliveries(A.id);
        assert.deepEqual([d1.id, d1.week_start, d1.attempts, d1.unsubscribe_token], [A.id, '2026-12-07', 1, TOKEN]);
        assert.deepEqual(await deliveries(), [], 'leased: not claimed twice');
        await fails(`set role service_role; select public.weekly_digest_finish_delivery('${A.id}', '${d1.lease_token}', 'sent', null, '{sms}');`, /WEEKLY_DIGEST_ARGUMENT_INVALID/);
        await fails(`set role service_role; select public.weekly_digest_finish_delivery('${A.id}', '${id()}', 'sent', null, '{}');`, /WEEKLY_DIGEST_LEASE_LOST/);
        assert.equal(await finish(A.id, d1.lease_token, 'retry', '{push}'), 'pending');
        let state = await row(A.id);
        assert.deepEqual([state.channels, state.unsubscribe_token, state.last_error], [['push'], TOKEN, 'provider_down'], 'the token stays for the retry');
        assert.equal(await sql(`select round(extract(epoch from next_attempt_at - now()) / 60) from public.weekly_digests where id = '${A.id}'`), '5', '5 minutes');
        assert.deepEqual(await deliveries(), [], 'not before the backoff');
        await sql(`update public.weekly_digests set next_attempt_at = now() where id = '${A.id}';`);
        const [d2] = await deliveries();
        assert.equal(d2.attempts, 2);
        assert.equal(await finish(A.id, d2.lease_token, 'retry'), 'pending');
        assert.equal(await sql(`select round(extract(epoch from next_attempt_at - now()) / 60) from public.weekly_digests where id = '${A.id}'`), '10', 'doubled');
        await sql(`update public.weekly_digests set next_attempt_at = now() where id = '${A.id}';`);
        const [d3] = await deliveries();
        assert.equal(await finish(A.id, d3.lease_token, 'sent', '{email,push}'), 'sent');
        state = await row(A.id);
        assert.deepEqual([state.status, state.channels, state.unsubscribe_token, state.unsubscribe_token_hash, state.last_error, state.sent_at !== null],
            ['sent', ['email', 'push'], null, sha(TOKEN), null, true], 'channels merged; the token goes, its hash stays');
        // Expired processing lease is taken over; failed after 8 attempts.
        await sql(`update public.weekly_digests set status = 'processing', lease_token = gen_random_uuid(), lease_expires_at = now() - interval '1 second',
            attempts = 7, unsubscribe_token = '${TOKEN}' where id = '${A.id}';`);
        const [d4] = await deliveries();
        assert.equal(d4.attempts, 8);
        assert.equal(await finish(A.id, d4.lease_token, 'retry'), 'failed');
        assert.equal((await row(A.id)).unsubscribe_token, null);
        console.log('PASS delivery: lease, backoff 5 min doubling, failed after 8, channels merged, token cleared when final');

        // ---------------------------------------------------------------- latest and the setting
        // A newer week for A (the latest wins); an older week of A without data (skipped) is ignored.
        await sql(`insert into public.weekly_digests(biz_id, week_start, status, data, advice) values
            ('${biz.a}', '2026-11-30', 'sent', '{"version":1,"old":true}', null),
            ('${biz.a}', '2026-12-14', 'skipped', null, null);
            update public.weekly_digests set status = 'sent' where id = '${A.id}';`);
        const latest = await json(`select public.weekly_digest_latest('${biz.a}', '${owners.a}');`);
        assert.deepEqual([latest.email_enabled, latest.digest.id, latest.digest.week_start, latest.digest.week_end, latest.digest.advice, latest.digest.data.version],
            [true, A.id, '2026-12-07', '2026-12-13', 'Совет.', 1]);
        for (const reader of [manager, platformAdmin]) {
            assert.equal((await json(`select public.weekly_digest_latest('${biz.a}', '${reader}');`)).digest.id, A.id, 'Reports readers');
        }
        for (const outsider of [master, client, owners.b]) {
            await fails(`set role service_role; select public.weekly_digest_latest('${biz.a}', '${outsider}');`, /WEEKLY_DIGEST_FORBIDDEN/);
        }
        assert.deepEqual(await json(`select public.weekly_digest_latest('${biz.utc}', '${owners.utc}');`), { email_enabled: true, digest: null }, 'skipped only: none');
        assert.equal(await svc(`select public.weekly_digest_set_email('${biz.a}', '${owners.a}', false);`), 'f');
        assert.equal((await json(`select public.weekly_digest_latest('${biz.a}', '${owners.a}');`)).email_enabled, false);
        assert.equal(await svc(`select public.weekly_digest_set_email('${biz.a}', '${platformAdmin}', true);`), 't', 'platform admin');
        for (const outsider of [manager, master, client, owners.b]) {
            await fails(`set role service_role; select public.weekly_digest_set_email('${biz.a}', '${outsider}', false);`, /WEEKLY_DIGEST_FORBIDDEN/);
        }
        await sql(`insert into public.user_roles values ('${owners.b}', '${R.owner}', '${biz.utc}');`);
        assert.equal(await svc(`select public.weekly_digest_set_email('${biz.utc}', '${owners.b}', false);`), 'f', 'an owner by role');
        await fails(`set role service_role; select public.weekly_digest_set_email('${biz.a}', '${owners.a}', null);`, /WEEKLY_DIGEST_ARGUMENT_INVALID/);
        console.log('PASS latest/set_email: Reports readers read the latest built week, only the owner or a platform admin switch the e-mail');

        // ---------------------------------------------------------------- unsubscribe
        const view = await json(`select public.weekly_digest_unsubscribe('${sha(TOKEN)}', false);`);
        assert.deepEqual(view, { found: true, business_name: 'Salon A', email_enabled: true }, 'reading changes nothing');
        assert.equal(await sql(`select weekly_digest_email from public.businesses where id = '${biz.a}'`), 't');
        assert.deepEqual(await json(`select public.weekly_digest_unsubscribe('${sha(TOKEN)}', true);`), { found: true, business_name: 'Salon A', email_enabled: false });
        assert.equal(await sql(`select weekly_digest_email from public.businesses where id = '${biz.a}'`), 'f');
        assert.deepEqual(await json(`select public.weekly_digest_unsubscribe('${sha(TOKEN2)}', true);`), { found: false }, 'unknown');
        assert.deepEqual(await json("select public.weekly_digest_unsubscribe('not-a-hash', true);"), { found: false }, 'malformed');
        await sql(`update public.weekly_digests set created_at = now() - interval '91 days' where id = '${A.id}';`);
        assert.deepEqual(await json(`select public.weekly_digest_unsubscribe('${sha(TOKEN)}', false);`), { found: false }, 'older than 90 days');
        console.log('PASS unsubscribe: by token hash, reading changes nothing, unknown/old links not found');

        // ---------------------------------------------------------------- housekeeping
        await sql(`update public.weekly_digests set created_at = now() - interval '181 days' where id = '${A.id}';
            insert into public.weekly_digests(biz_id, week_start, created_at) values ('${biz.b}', '2026-11-30', now() - interval '2 days');`);
        await claim("'2026-12-16 02:30:00+00'");
        assert.equal(await sql(`select count(*) from public.weekly_digests where id = '${A.id}'`), '0', 'older than 180 days: deleted');
        assert.equal(await sql(`select status || ':' || last_error from public.weekly_digests where biz_id = '${biz.b}' and week_start = '2026-11-30'`),
            'failed:build_expired', 'a build stuck past its day gives up');
        assert.equal(await sql(`select count(*) from public.weekly_digests where biz_id = '${biz.b}' and week_start = '2026-11-30'`), '1');
        console.log('PASS housekeeping: 180-day retention, stale builds fail');

        // ---------------------------------------------------------------- lastInitial
        const acc = [id(), id(), id(), id()];
        await sql(`insert into public.profiles values ('${acc[0]}', 'aida   karimova', null), ('${acc[1]}', 'Бакыт 7', null),
                ('${acc[2]}', 'Нурлан', null), ('${acc[3]}', '+996555000111', null);
            insert into public.bookings(biz_id, client_id, client_name, status, start_at, end_at) values
                ${acc.map((a) => `('${biz.b}', '${a}', null, 'paid', now() - interval '45 days', now() - interval '45 days')`).join(',\n')};`);
        const lapsed = await json(`select public.assistant_lapsed_clients('${biz.b}', '${owners.b}', 30, 10);`);
        const initials = Object.fromEntries(lapsed.clients.map((c) => [c.firstName ?? '(none)', c.lastInitial]));
        assert.deepEqual(initials, { aida: 'K', 'Бакыт': null, 'Нурлан': null, '(none)': null }, 'a letter, upper case; digits or a phone give none');
        assert.ok(!/karimova|996555/.test(JSON.stringify(lapsed)), 'no surname, no phone');
        console.log('PASS assistant_lapsed_clients: lastInitial is one capital letter or null');

        await assertLiveFunctions(sql, { suite: 'test-weekly-digest-isolated.cjs' });
        console.log('weekly digest: ok');
    } finally {
        if (created) await docker(['rm', '-f', container]).catch(() => {});
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
