// Integration fixture for 20261231120000_weekly_digest (the weekly owner digest «Итоги недели»,
// docs/digest/WEEKLY_DIGEST.md). A disposable PostgreSQL with the tables the functions read, the live role predicates
// and the live functions the migration recreates, then the real migration file:
//   * the table has RLS on and no client grants; anon and authenticated reach no function, service_role the public ones;
//     every function but the role guard is SECURITY DEFINER; all pin search_path;
//   * claim: a row only for an approved business with an owner whose local time is from Monday 08:00 to the end of
//     Tuesday (time zone per business; a missed hour or a late approval is caught up), the past Monday–Sunday as the
//     week; a re-run builds nothing twice; an expired lease is taken over; a released build waits 5 min × 2^(n-1);
//     old rows are deleted, a build stuck past its day fails;
//   * the advice cost guard: one reservation per digest, the platform cap of the UTC month (spent + in-flight at the
//     worst price), cap 0 = no advice; settled once by the reservation (no lease), its text kept and returned by the
//     next claim after a failed save, which reuses it;
//   * save: the unsubscribe token's SHA-256 is stored, the token only until the delivery is final; skip keeps no data;
//     release gives up after 5 attempts;
//   * delivery outbox: backoff 5 min × 2^(n-1), failed after 8 attempts (also a lease that expired on the 8th),
//     channels merged, wrong lease refused;
//   * latest / set_channels: Reports readers (the owner, a co-owner, a platform admin) read both switches; only an owner
//     (also a co-owner by the role, since the roles admin and manager are retired) or a platform admin switch the e-mail or the push; another business, a master or a client are refused;
//   * unsubscribe: reading changes nothing, applying turns the e-mail off, unknown or old links are not found;
//   * month_stats for the super-admin; forget_client and retention empty the names of overdue regulars (30 days, or a
//     client with a pending account deletion) and keep the counts;
//   * assistant_lapsed_clients gains lastInitial (a letter only) and regulars (2+ visits); pg_cron gets the hourly job.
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
const biz = { a: id(), b: id(), utc: id(), draft: id(), orphan: id(), missed: id(), wed: id() };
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

const minutes = (digest) => sql(`select round(extract(epoch from next_attempt_at - now()) / 60) from public.weekly_digests where id = '${digest}'`);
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
            create table public.account_deletion_requests(user_id uuid primary key, status text not null default 'pending');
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
        // 20261231490000 (P18): the worker also records the Telegram channel.
        await sql(read('20261231490000_weekly_digest_telegram.sql'));
        // 20261231130000 («Запись через WhatsApp») recreates update_billing_settings again with its kill switch: the live one,
        // so the parity check compares the function production has (this suite does not call it).
        await sql(liveFunctionSql('public.update_billing_settings(jsonb,uuid)'));

        await sql(`insert into auth.users(id) values ${[...Object.values(owners), manager, master, client, platformAdmin].map((u) => `('${u}')`).join(', ')};
            insert into public.businesses(id, owner_id, tz, name, is_approved) values
                ('${biz.a}', '${owners.a}', 'Asia/Bishkek', 'Salon A', true),
                ('${biz.b}', '${owners.b}', null, 'Salon B', true),
                ('${biz.utc}', '${owners.utc}', 'UTC', 'Salon UTC', true),
                ('${biz.draft}', '${owners.draft}', 'Asia/Bishkek', 'Salon Draft', false),
                ('${biz.orphan}', null, 'Asia/Bishkek', 'Salon Orphan', true);
            insert into public.roles values ('${R.owner}', 'owner', 'business') /* the roles manager and admin are retired (20261231330100, 20261231510000): this person is a co-owner */,
                ('${R.staff}', 'staff', 'business'), ('${R.client}', 'client', 'business'), ('${R.superAdmin}', 'super_admin', 'platform');
            insert into public.user_roles values ('${manager}', '${R.owner}', '${biz.a}'), ('${master}', '${R.staff}', '${biz.a}'),
                ('${client}', '${R.client}', '${biz.a}');
            insert into public.user_global_roles values ('${platformAdmin}', '${R.superAdmin}');`);

        // ---------------------------------------------------------------- grants and shape
        const publicFunctions = [
            'weekly_digest_claim(timestamptz,integer,integer)', 'weekly_digest_reserve_advice(uuid,uuid)',
            'weekly_digest_settle_advice(uuid,text,text,integer,integer,integer,integer,bigint,text,text)',
            'weekly_digest_save(uuid,uuid,jsonb,text,boolean,text)', 'weekly_digest_release(uuid,uuid,text)',
            'weekly_digest_claim_deliveries(integer,integer,uuid)', 'weekly_digest_finish_delivery(uuid,uuid,text,text,text[])',
            'weekly_digest_latest(uuid,uuid)', 'weekly_digest_set_channels(uuid,uuid,boolean,boolean)', 'weekly_digest_unsubscribe(text,boolean)',
            'weekly_digest_month_stats(timestamptz)', 'weekly_digest_forget_client(uuid)', 'weekly_digest_retention(integer)',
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
        assert.equal(shape.length, 15);
        for (const line of shape) {
            assert.match(line, /search_path=pg_catalog/, `${line}: pinned search_path`);
            if (!line.startsWith('weekly_digest_service_guard')) assert.match(line, /:true:/, `${line}: definer`);
        }
        await fails(`set role authenticated; select public.weekly_digest_latest('${biz.a}', '${owners.a}');`, /permission denied/, 'authenticated cannot call');
        assert.equal(await sql("select weekly_digest_email from public.businesses limit 1"), 't', 'the e-mail is on by default');
        assert.equal(await sql("select weekly_digest_push from public.businesses limit 1"), 't', 'the push is on by default');
        assert.equal(await sql('select weekly_digest_monthly_cost_cap_micro_usd from public.billing_settings'), '20000000', '$20 a month by default');
        assert.equal(await sql("select schedule || ' ' || command from cron.jobs where name = 'kezek_weekly_digest'"),
            "5 * * * * select private.call_cron_endpoint('/api/cron/weekly-digest')", 'the hourly job');
        console.log('PASS grants: RLS on, clients reach nothing, service_role the public functions, definer with pinned search_path, hourly job');

        // ---------------------------------------------------------------- claim by local time
        assert.deepEqual(await claim("'2026-12-14 01:59:00+00'"), [], 'Monday 07:59 in Bishkek: not yet');
        assert.equal(await sql('select count(*) from public.weekly_digests'), '0');
        const first = await claim(BISHKEK_MONDAY_0830);
        assert.deepEqual(first.map((c) => [c.biz_id, c.week_start, c.owner_id, c.tz, c.attempts]).sort(),
            [[biz.a, '2026-12-07', owners.a, 'Asia/Bishkek', 1], [biz.b, '2026-12-07', owners.b, 'Asia/Bishkek', 1]].sort(),
            'Monday 08:xx in Bishkek (a missing tz reads Bishkek): approved businesses with an owner; the UTC one, a draft and an orphan are not due');
        assert.deepEqual(await claim(BISHKEK_MONDAY_0830), [], 'a re-run in the same hour: nothing new, the leases still run');
        assert.deepEqual(await claim("'2026-12-14 03:30:00+00'"), [], '09:30 in Bishkek: the week is there already, the leases still run');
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
        // Catch-up: the 08:00 run missed (a cron outage) is built at 10:00; a business approved on Tuesday still gets
        // the past week late on Tuesday; Wednesday is too late.
        await sql(`insert into public.businesses(id, owner_id, tz, name, is_approved) values ('${biz.missed}', '${owners.draft}', 'Asia/Bishkek', 'Salon Missed', true);`);
        const missed = await claim("'2026-12-14 04:00:00+00'");
        assert.deepEqual(missed.map((c) => [c.biz_id, c.week_start, c.attempts]), [[biz.missed, '2026-12-07', 1]], 'a missed hour: Monday 10:00 builds the past week');
        await sql(`update public.businesses set is_approved = true where id = '${biz.draft}';`);
        const late = await claim("'2026-12-15 17:30:00+00'");
        assert.deepEqual(late.map((c) => [c.biz_id, c.week_start]), [[biz.draft, '2026-12-07']], 'approved on Tuesday: Tuesday 23:30 still builds the past week');
        assert.deepEqual(await claim("'2026-12-15 17:30:00+00'"), [], 'the catch-up is idempotent');
        await sql(`insert into public.businesses(id, owner_id, tz, name, is_approved) values ('${biz.wed}', '${owners.draft}', 'Asia/Bishkek', 'Salon Wednesday', true);`);
        assert.deepEqual(await claim("'2026-12-15 18:30:00+00'"), [], 'Wednesday 00:30: the window is closed');
        assert.equal(await sql(`select count(*) from public.weekly_digests where biz_id = '${biz.wed}'`), '0');
        await sql(`update public.businesses set is_approved = false where id = '${biz.wed}';
            update public.weekly_digests set status = 'skipped', lease_token = null, lease_expires_at = null where biz_id in ('${biz.missed}', '${biz.draft}');`);
        console.log('PASS claim: Monday 08:00 to the end of Tuesday per time zone (missed hour, late approval), approved with an owner, one row per business and week, lease takeover');

        // ---------------------------------------------------------------- advice cost guard
        await fails(`set role service_role; select public.weekly_digest_reserve_advice('${A.id}', '${id()}');`, /WEEKLY_DIGEST_LEASE_LOST/, 'wrong lease');
        assert.equal(await svc(`select public.weekly_digest_reserve_advice('${A.id}', '${A.lease_token}');`), 't', 'reserved');
        assert.equal(await svc(`select public.weekly_digest_reserve_advice('${A.id}', '${A.lease_token}');`), 'f', 'one reservation per digest');
        await fails(`set role service_role; select public.weekly_digest_settle_advice('${A.id}', 'maybe', 'm', 1, 1, 0, 0, 1);`, /WEEKLY_DIGEST_ARGUMENT_INVALID/);
        await fails(`set role service_role; select public.weekly_digest_settle_advice('${A.id}', 'ok', 'm', 1, 1, 0, 0, 1, null, repeat('x', 601));`, /WEEKLY_DIGEST_ARGUMENT_INVALID/, 'advice too long');
        // Settled by the reservation, not the lease: a build that lost its lease still records what it paid for.
        assert.equal(await svc(`select public.weekly_digest_settle_advice('${A.id}', 'ok', 'claude-opus-5-5', 1500, 300, 0, 0, 12000, null, '  Совет.  ');`), 't');
        assert.equal(await svc(`select public.weekly_digest_settle_advice('${A.id}', 'ok', 'claude-opus-5-5', 1500, 300, 0, 0, 12000, null, 'Другой.');`), 'f', 'settled once');
        const settled = await row(A.id);
        assert.deepEqual([settled.advice_status, settled.input_tokens, settled.output_tokens, settled.cost_micro_usd, settled.advice_model, settled.advice],
            ['ok', 1500, 300, 12000, 'claude-opus-5-5', 'Совет.']);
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
        // A save that failed after the advice was paid for: released with a backoff, claimed again with the advice,
        // saved without a second model call.
        assert.equal(await svc(`select public.weekly_digest_release('${A.id}', '${A.lease_token}', 'save_failed');`), 'building');
        assert.equal(await minutes(A.id), '5', 'the first retry after 5 minutes');
        assert.deepEqual(await claim(BISHKEK_MONDAY_0830), [], 'not before the backoff');
        await sql(`update public.weekly_digests set next_attempt_at = now() where id = '${A.id}';`);
        const [A2] = await claim(BISHKEK_MONDAY_0830);
        assert.deepEqual([A2.id, A2.attempts, A2.advice], [A.id, 2, 'Совет.'], 'the paid advice comes back with the claim');
        await fails(`set role service_role; select public.weekly_digest_save('${A.id}', '${A2.lease_token}', '${data}'::jsonb, 'Совет.', false, 'short');`, /WEEKLY_DIGEST_ARGUMENT_INVALID/, 'bad token');
        await fails(`set role service_role; select public.weekly_digest_save('${A.id}', '${A2.lease_token}', null, null, false, '${TOKEN}');`, /WEEKLY_DIGEST_ARGUMENT_INVALID/, 'no data');
        await fails(`set role service_role; select public.weekly_digest_save('${A.id}', '${id()}', '${data}'::jsonb, null, false, '${TOKEN}');`, /WEEKLY_DIGEST_LEASE_LOST/);
        assert.equal(await svc(`select public.weekly_digest_save('${A.id}', '${A2.lease_token}', '${data}'::jsonb, null, false, '${TOKEN}');`), 'pending');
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
        assert.equal(await minutes(B.id), '10', 'the second attempt failed: 10 minutes');
        assert.deepEqual(await claim(BISHKEK_MONDAY_0830), [], 'the building claim waits for next_attempt_at');
        await sql(`update public.weekly_digests set attempts = 4, next_attempt_at = now() where id = '${B.id}';`);
        const again = await claim(BISHKEK_MONDAY_0830);
        assert.deepEqual(again.map((c) => [c.id, c.attempts, c.advice]), [[B.id, 5, null]], 'no advice was written for B');
        assert.equal(await svc(`select public.weekly_digest_release('${B.id}', '${again[0].lease_token}', 'report_failed');`), 'failed');
        console.log('PASS save/release: advice reused after a failed save, release backoff, token hash, token kept until delivery, unsettled reservation closed, skip keeps no data, 5 attempts');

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
        // `telegram` passes the argument check (the stale lease is what refuses it); an unknown channel does not.
        await fails(`set role service_role; select public.weekly_digest_finish_delivery('${A.id}', '${d3.lease_token}', 'sent', null, '{telegram}');`, /WEEKLY_DIGEST_LEASE_LOST/);
        await fails(`set role service_role; select public.weekly_digest_finish_delivery('${A.id}', '${d3.lease_token}', 'sent', null, '{sms}');`, /WEEKLY_DIGEST_ARGUMENT_INVALID/);
        // A worker that died on the 8th attempt: failed by the next claim, not retried forever.
        await sql(`update public.weekly_digests set status = 'processing', lease_token = gen_random_uuid(), lease_expires_at = now() - interval '1 second',
            attempts = 8, unsubscribe_token = '${TOKEN}', last_error = null where id = '${A.id}';`);
        assert.deepEqual(await deliveries(), [], 'not taken again');
        state = await row(A.id);
        assert.deepEqual([state.status, state.last_error, state.unsubscribe_token, state.lease_token], ['failed', 'lease_expired', null, null]);
        // Expired processing lease is taken over; failed after 8 attempts.
        await sql(`update public.weekly_digests set status = 'processing', lease_token = gen_random_uuid(), lease_expires_at = now() - interval '1 second',
            attempts = 7, unsubscribe_token = '${TOKEN}' where id = '${A.id}';`);
        const [d4] = await deliveries();
        assert.equal(d4.attempts, 8);
        assert.equal(await finish(A.id, d4.lease_token, 'retry'), 'failed');
        assert.equal((await row(A.id)).unsubscribe_token, null);
        console.log('PASS delivery: lease, backoff 5 min doubling, failed after 8 (also an expired lease), channels merged, token cleared when final');

        // ---------------------------------------------------------------- latest and the setting
        // A newer week for A (the latest wins); an older week of A without data (skipped) is ignored.
        await sql(`insert into public.weekly_digests(biz_id, week_start, status, data, advice) values
            ('${biz.a}', '2026-11-30', 'sent', '{"version":1,"old":true}', null),
            ('${biz.a}', '2026-12-14', 'skipped', null, null);
            update public.weekly_digests set status = 'sent' where id = '${A.id}';`);
        const latest = await json(`select public.weekly_digest_latest('${biz.a}', '${owners.a}');`);
        assert.deepEqual([latest.email_enabled, latest.push_enabled, latest.digest.id, latest.digest.week_start, latest.digest.week_end, latest.digest.advice, latest.digest.data.version],
            [true, true, A.id, '2026-12-07', '2026-12-13', 'Совет.', 1]);
        for (const reader of [manager, platformAdmin]) {
            assert.equal((await json(`select public.weekly_digest_latest('${biz.a}', '${reader}');`)).digest.id, A.id, 'Reports readers');
        }
        for (const outsider of [master, client, owners.b]) {
            await fails(`set role service_role; select public.weekly_digest_latest('${biz.a}', '${outsider}');`, /WEEKLY_DIGEST_FORBIDDEN/);
        }
        assert.deepEqual(await json(`select public.weekly_digest_latest('${biz.utc}', '${owners.utc}');`), { email_enabled: true, push_enabled: true, digest: null }, 'skipped only: none');
        const channels = (b, actor, email, push) => json(`select public.weekly_digest_set_channels('${b}', '${actor}', ${email}, ${push});`);
        assert.deepEqual(await channels(biz.a, owners.a, false, null), { email_enabled: false, push_enabled: true }, 'the e-mail alone');
        assert.deepEqual(await channels(biz.a, owners.a, null, false), { email_enabled: false, push_enabled: false }, 'the push alone, the e-mail kept');
        const both = await json(`select public.weekly_digest_latest('${biz.a}', '${owners.a}');`);
        assert.deepEqual([both.email_enabled, both.push_enabled], [false, false]);
        assert.deepEqual(await channels(biz.a, platformAdmin, true, true), { email_enabled: true, push_enabled: true }, 'platform admin');
        for (const outsider of [master, client, owners.b]) {
            await fails(`set role service_role; select public.weekly_digest_set_channels('${biz.a}', '${outsider}', false, null);`, /WEEKLY_DIGEST_FORBIDDEN/);
            await fails(`set role service_role; select public.weekly_digest_set_channels('${biz.a}', '${outsider}', null, false);`, /WEEKLY_DIGEST_FORBIDDEN/);
        }
        await sql(`insert into public.user_roles values ('${owners.b}', '${R.owner}', '${biz.utc}');`);
        assert.deepEqual(await channels(biz.utc, owners.b, false, null), { email_enabled: false, push_enabled: true }, 'an owner by role');
        await fails(`set role service_role; select public.weekly_digest_set_channels('${biz.a}', '${owners.a}', null, null);`, /WEEKLY_DIGEST_ARGUMENT_INVALID/);
        console.log('PASS latest/set_channels: Reports readers read the latest built week and both switches, only the owner or a platform admin switch the e-mail or the push');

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

        // ---------------------------------------------------------------- month stats for the super-admin
        assert.deepEqual(await json("select public.weekly_digest_month_stats('2030-01-15 00:00:00+00');"),
            { month: '2030-01', sent: 0, failed: 0, skipped: 0, in_progress: 0, advice_written: 0, cost_micro_usd: 0, cap_micro_usd: 20000000 });
        await sql(`insert into public.weekly_digests(biz_id, week_start, status, created_at, advice_status, cost_micro_usd, advice_settled_at) values
            ('${biz.orphan}', '2029-12-31', 'sent', '2030-01-01 02:00:00+00', 'ok', 7000, '2030-01-01 02:01:00+00'),
            ('${biz.orphan}', '2029-12-24', 'failed', '2030-01-02 02:00:00+00', 'failed', 0, '2030-01-02 02:01:00+00'),
            ('${biz.orphan}', '2029-12-17', 'skipped', '2029-12-31 23:59:00+00', 'none', 0, null);`);
        assert.deepEqual(await json("select public.weekly_digest_month_stats('2030-01-15 00:00:00+00');"),
            { month: '2030-01', sent: 1, failed: 1, skipped: 0, in_progress: 0, advice_written: 1, cost_micro_usd: 7000, cap_micro_usd: 20000000 },
            'this UTC month only; the spend of the settled advice');
        await sql(`delete from public.weekly_digests where biz_id = '${biz.orphan}';`);
        console.log('PASS month_stats: outcomes and model spend of the UTC month');

        // ---------------------------------------------------------------- privacy: names of overdue regulars
        const named = (names) => JSON.stringify({ version: 1, lapsed: { locked: false, total: 5, clients: names.map((name) => ({ name, visits: 3 })) } });
        const names = async (b, week) => JSON.parse(await sql(`select data #> '{lapsed}' from public.weekly_digests where biz_id = '${b}' and week_start = '${week}'`));
        await sql(`insert into public.weekly_digests(biz_id, week_start, status, data) values
                ('${biz.utc}', '2026-11-23', 'sent', '${named(['Айгуль Б.'])}'),
                ('${biz.a}', '2026-11-23', 'sent', '${named(['Бакыт'])}');
            insert into public.bookings(biz_id, client_id, client_name, status, start_at, end_at) values
                ('${biz.utc}', '${client}', null, 'paid', now() - interval '40 days', now() - interval '40 days');`);
        assert.equal(await svc(`select public.weekly_digest_forget_client('${client}');`), '1', 'the businesses the client booked with');
        assert.deepEqual(await names(biz.utc, '2026-11-23'), { locked: false, total: 5, clients: [] }, 'names gone, the count stays');
        assert.deepEqual((await names(biz.a, '2026-11-23')).clients, [{ name: 'Бакыт', visits: 3 }], 'another business untouched');
        assert.equal(await svc(`select public.weekly_digest_forget_client('${client}');`), '0', 'idempotent');
        await fails('set role service_role; select public.weekly_digest_forget_client(null);', /WEEKLY_DIGEST_ARGUMENT_INVALID/);
        await sql(`insert into public.weekly_digests(biz_id, week_start, status, data, created_at) values
                ('${biz.a}', '2026-11-16', 'sent', '${named(['Эрмек К.'])}', now() - interval '31 days'),
                ('${biz.a}', '2026-11-09', 'sent', '${named(['Мира'])}', now() - interval '5 days'),
                ('${biz.utc}', '2026-11-16', 'sent', '${named(['Нурлан'])}', now());`);
        assert.equal(await svc('select public.weekly_digest_retention(30);'), '1', 'older than 30 days only');
        assert.deepEqual(await names(biz.a, '2026-11-16'), { locked: false, total: 5, clients: [] });
        assert.deepEqual((await names(biz.a, '2026-11-09')).clients, [{ name: 'Мира', visits: 3 }], 'within 30 days: kept');
        assert.deepEqual((await names(biz.utc, '2026-11-16')).clients, [{ name: 'Нурлан', visits: 3 }], 'no pending deletion yet');
        await sql(`insert into public.account_deletion_requests(user_id, status) values ('${client}', 'pending');`);
        assert.equal(await svc('select public.weekly_digest_retention(30);'), '1', 'a digest built after the deletion request');
        assert.deepEqual((await names(biz.utc, '2026-11-16')).clients, []);
        assert.equal(await svc('select public.weekly_digest_retention(30);'), '0', 'idempotent');
        await fails('set role service_role; select public.weekly_digest_retention(0);', /WEEKLY_DIGEST_ARGUMENT_INVALID/);
        console.log('PASS privacy: names of overdue regulars emptied after 30 days and for a client deleting the account; counts kept');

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
        assert.equal(lapsed.regulars, 0, 'one visit each: no regulars');
        await sql(`insert into public.bookings(biz_id, client_id, client_name, status, start_at, end_at) values
            ('${biz.b}', '${acc[0]}', null, 'paid', now() - interval '60 days', now() - interval '60 days'),
            ('${biz.b}', '${acc[2]}', null, 'paid', now() - interval '70 days', now() - interval '70 days');`);
        const withRegulars = await json(`select public.assistant_lapsed_clients('${biz.b}', '${owners.b}', 30, 1);`);
        assert.deepEqual([withRegulars.regulars, withRegulars.clients.length], [2, 1], 'the real count of regulars, not the rows returned');
        assert.match(await sql("select obj_description('public.assistant_lapsed_clients(uuid,uuid,integer,integer)'::regprocedure, 'pg_proc')"), /20261231120000/);
        console.log('PASS assistant_lapsed_clients: lastInitial is one capital letter or null; regulars counted; commented');

        await assertLiveFunctions(sql, { suite: 'test-weekly-digest-isolated.cjs' });
        console.log('weekly digest: ok');
    } finally {
        if (created) await docker(['rm', '-f', container]).catch(() => {});
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
