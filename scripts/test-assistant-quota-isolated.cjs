// Integration fixture for 20261230090000_assistant_quota (AI assistant «Помощник», docs/assistant/ASSISTANT.md). A disposable
// PostgreSQL with the tables the functions read, the live billing helpers (billing_launched, billing_tz,
// business_effective_plan), the business-manager predicates and the client-card identity (report_client_keys) checks:
//   * the quota per plan after launch (start 10, studio 100, salon 300, network 1000), the pre-launch quota (50, from
//     billing_settings) and the trial bound least(plan, 50); only 'reserved' and 'answered' rows count;
//   * the month is the calendar month of the business time zone (the same instant counts in one zone and not in another);
//   * exhaustion answers allowed=false with the next plan up (a trialing business: its own plan; before launch: none);
//   * two reserves at the last slot: exactly one wins (per-business advisory lock);
//   * 'reserved' rows older than 10 minutes are swept to 'failed' and stop counting; younger ones stay;
//   * settle moves a row out of 'reserved' once (idempotent, scoped by business, validated);
//   * only the owner / admin / manager of the business (or a platform admin) passes; a master, another owner and a client
//     do not; anon and authenticated reach no table or function, service_role only the public functions;
//   * the monthly cost cap (micro-USD) per plan, before launch and in a trial: answered and failed spend at or over the cap
//     refuses with reason 'cost_cap' and the next plan with a higher cap; the counter reports the cap and the reason;
//   * upcoming load: hold, confirmed and paid bookings (per status) per business day and master, cancelled and no-show
//     left out, the business's own only, branch filter, bounds;
//   * lapsed clients: card keys (a merged account), the team left out, nothing booked ahead, first name only, an opaque
//     ref and never a phone; a name with a digit or '@' gives no first name.
// Synthetic data only; no Supabase connection.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { assertLiveFunctions, liveFunctionSql } = require('./lib/live-schema.cjs');

const migrations = path.join(__dirname, '..', 'supabase', 'migrations');
const read = (file) => fs.readFileSync(path.join(migrations, file), 'utf8').replace(/\r/g, '');

const container = `kezek-assistant-${randomUUID()}`;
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
const fails = async (input, pattern, message) => {
    await assert.rejects(sql(input), pattern, message);
};

const id = () => randomUUID();
const TZ = 'Asia/Bishkek';
const biz = { start: id(), studio: id(), trial: id(), network: id(), utc: id(), race: id(), cap: id(), data: id(), other: id() };
const owners = Object.fromEntries(Object.keys(biz).map((key) => [key, id()]));
const [manager, masterUser, clientUser, platformAdmin] = [id(), id(), id(), id()];
const [branch1, branch2, branchOther] = [id(), id(), id()];
const [m1, m2, mOther] = [id(), id(), id()];
const [acc1, acc2, acc3] = [id(), id(), id()];
const R = { owner: id(), manager: id(), staff: id(), client: id(), superAdmin: id() };
let created = false;

const reserve = (b, actor = owners[b]) => json(`select public.assistant_reserve_question('${biz[b]}', '${actor}');`);
const quota = (b, actor = owners[b]) => json(`select public.assistant_quota('${biz[b]}', '${actor}');`);
const usage = (b, status, at = 'now()') => `insert into public.assistant_usage(biz_id, actor_id, status, created_at)
    values ('${biz[b]}', '${owners[b]}', '${status}', ${at});`;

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

        // The tables the functions read, with the columns they use.
        await sql(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema private;
            grant usage on schema public to anon, authenticated, service_role;
            create table auth.users(id uuid primary key, phone text, phone_confirmed_at timestamptz, deleted_at timestamptz);
            create type public.booking_status as enum ('hold', 'confirmed', 'paid', 'cancelled', 'no_show');
            create table public.businesses(id uuid primary key, owner_id uuid, tz text, name text);
            create table public.branches(id uuid primary key, biz_id uuid, name text);
            create table public.roles(id uuid primary key, key text, scope text);
            create table public.user_roles(user_id uuid, role_id uuid, biz_id uuid);
            create table public.user_global_roles(user_id uuid, role_id uuid);
            create table public.super_admins_legacy(user_id uuid);
            create table public.profiles(id uuid primary key, full_name text, phone text);
            create table public.staff(id uuid primary key, biz_id uuid, full_name text, user_id uuid, phone text, is_active boolean default true, branch_id uuid);
            create table public.bookings(id uuid primary key default gen_random_uuid(), biz_id uuid not null, branch_id uuid not null,
                staff_id uuid not null, client_id uuid, client_name text, client_phone text,
                status public.booking_status not null, start_at timestamptz not null, end_at timestamptz not null);
            create table public.business_clients(id uuid primary key default gen_random_uuid(), biz_id uuid not null, client_id uuid,
                phone_e164 text, anonymized_at timestamptz, merged_into_id uuid);
            create table public.visit_package_plans(id uuid primary key, biz_id uuid);
            create table public.client_visit_packages(id uuid primary key default gen_random_uuid(), client_id uuid, plan_id uuid);
            create table public.staff_shift_items(id uuid primary key default gen_random_uuid(), shift_id uuid, booking_id uuid,
                service_amount numeric not null default 0, package_amount numeric not null default 0, payment_method text not null default 'cash');
            -- billing (20261203090000), the columns the effective plan reads
            create table public.billing_plans(code text primary key, max_active_staff integer, max_branches integer not null,
                whatsapp_monthly_quota integer not null, features text[] not null default '{}', is_public boolean not null default true,
                sort integer not null default 0);
            insert into public.billing_plans(code, max_active_staff, max_branches, whatsapp_monthly_quota, features, sort) values
                ('start', 2, 1, 0, '{}', 10), ('studio', 5, 1, 150, '{finance}', 20),
                ('salon', 12, 3, 500, '{finance}', 30), ('network', null, 5, 1500, '{finance}', 40);
            create table public.billing_settings(id boolean primary key default true check (id), launched_at timestamptz,
                grace_days integer not null default 7, whatsapp_prelaunch_quota integer not null default 50);
            insert into public.billing_settings(id) values (true);
            create table public.business_subscriptions(biz_id uuid primary key, plan_code text not null, status text not null,
                trial_ends_at timestamptz, current_period_end timestamptz, cancel_at_period_end boolean not null default false,
                pending_plan_code text, grace_ends_at timestamptz);`);
        await sql([
            'public.normalize_booking_phone(text)',
            'public.finance_is_platform_admin(uuid)',
            'public.finance_can_manage_business(uuid,uuid)',
            'private.billing_launched()',
            'private.billing_tz(uuid)',
            'private.business_effective_plan(uuid)',
            'private.report_client_keys(uuid)',
        ].map(liveFunctionSql).join('\n'));
        await sql(read('20261230090000_assistant_quota.sql'));
        // 20261231120000 (weekly digest) recreates assistant_lapsed_clients with the surname initial: the live one.
        await sql(liveFunctionSql('public.assistant_lapsed_clients(uuid,uuid,integer,integer)'));

        // ---------------------------------------------------------------- fixture
        await sql(`${Object.entries(biz).map(([key, value]) => `insert into public.businesses values ('${value}', '${owners[key]}', '${key === 'utc' ? 'UTC' : TZ}', 'Salon ${key}');`).join('\n')}
            insert into public.roles values ('${R.owner}', 'owner', 'business') /* the roles manager and admin are retired (20261231330100, 20261231510000): this person is a co-owner */,
                ('${R.staff}', 'staff', 'business'), ('${R.client}', 'client', 'business'), ('${R.superAdmin}', 'super_admin', 'platform');
            insert into public.user_roles values ('${manager}', '${R.owner}', '${biz.data}'), ('${masterUser}', '${R.staff}', '${biz.data}'),
                ('${clientUser}', '${R.client}', '${biz.data}');
            insert into public.user_global_roles values ('${platformAdmin}', '${R.superAdmin}');
            insert into public.branches values ('${branch1}', '${biz.data}', 'Центр'), ('${branch2}', '${biz.data}', 'Юг'), ('${branchOther}', '${biz.other}', 'X');
            insert into public.staff(id, biz_id, full_name, user_id, phone, branch_id) values
                ('${m1}', '${biz.data}', 'Асель Мастерова', '${masterUser}', null, '${branch1}'),
                ('${m2}', '${biz.data}', 'Бакыт', null, '+996700000009', '${branch2}'),
                ('${mOther}', '${biz.other}', 'Other', null, null, '${branchOther}');`);

        // ---------------------------------------------------------------- grants
        for (const role of ['anon', 'authenticated']) {
            assert.equal(await sql(`select has_table_privilege('${role}', 'public.assistant_usage', 'select')
                or has_table_privilege('${role}', 'public.assistant_usage', 'insert') or has_table_privilege('${role}', 'public.assistant_usage', 'update')`), 'f', `${role}: no table access`);
            for (const fn of ['public.assistant_reserve_question(uuid,uuid)', 'public.assistant_quota(uuid,uuid)',
                'public.assistant_settle_question(uuid,uuid,text,integer,integer,integer,bigint,integer,text,text)',
                'public.assistant_upcoming_load(uuid,uuid,integer,uuid)', 'public.assistant_lapsed_clients(uuid,uuid,integer,integer)',
                'private.assistant_quota_state(uuid)']) {
                assert.equal(await sql(`select has_function_privilege('${role}', '${fn}', 'execute')`), 'f', `${role} ${fn}`);
            }
        }
        assert.equal(await sql("select has_function_privilege('service_role', 'public.assistant_reserve_question(uuid,uuid)', 'execute')"), 't');
        assert.equal(await sql("select has_function_privilege('service_role', 'private.assistant_quota_state(uuid)', 'execute')"), 'f');
        assert.equal(await sql("select relrowsecurity from pg_class where oid = 'public.assistant_usage'::regclass"), 't', 'RLS on');
        await fails(`set role authenticated; select public.assistant_quota('${biz.start}', '${owners.start}');`, /permission denied/, 'authenticated cannot call');
        assert.equal(await sql("select count(*) from information_schema.columns where table_name = 'assistant_usage' and column_name ~ 'question|answer|text|content'"), '0',
            'the ledger holds no question or answer text');
        console.log('PASS grants: RLS on, no client grants, service_role only, no text columns');

        // ---------------------------------------------------------------- pre-launch
        let q = await quota('start');
        assert.deepEqual([q.enabled, q.quota, q.used, q.plan_code], [true, 50, 0, null], 'before launch: 50 for everyone');
        assert.deepEqual([q.cost_cap_micro_usd, q.spent_micro_usd, q.exhausted_reason], [7000000, 0, null], 'before launch: $7 a month');
        await sql('update public.billing_settings set assistant_prelaunch_quota = 3');
        assert.equal((await quota('start')).quota, 3, 'the pre-launch quota is a setting');
        for (let i = 0; i < 3; i += 1) assert.equal((await reserve('start')).allowed, true);
        let r = await reserve('start');
        assert.deepEqual([r.allowed, r.used, r.quota, r.plan_code, r.required_plan], [false, 3, 3, null, null], 'before launch nothing to buy');
        await sql('update public.billing_settings set assistant_prelaunch_quota = 50; delete from public.assistant_usage;');
        console.log('PASS pre-launch: the setting applies, not unlimited, no plan to suggest');

        // ---------------------------------------------------------------- plans after launch
        await sql(`update public.billing_settings set launched_at = now() - interval '1 day';
            insert into public.business_subscriptions(biz_id, plan_code, status, current_period_end) values
                ('${biz.studio}', 'studio', 'active', now() + interval '20 days'),
                ('${biz.network}', 'network', 'active', now() + interval '20 days');
            insert into public.business_subscriptions(biz_id, plan_code, status, trial_ends_at) values
                ('${biz.trial}', 'salon', 'trialing', now() + interval '20 days');`);
        assert.deepEqual(await sql(`select string_agg(code || '=' || assistant_monthly_quota, ',' order by sort) from public.billing_plans`),
            'start=10,studio=100,salon=300,network=1000');
        q = await quota('start');
        assert.deepEqual([q.quota, q.plan_code], [10, 'start'], 'no subscription: the free plan');
        assert.deepEqual([(await quota('studio')).quota, (await quota('network')).quota], [100, 1000]);
        q = await quota('trial');
        assert.deepEqual([q.quota, q.plan_code], [50, 'salon'], 'trial: least(plan, trial quota)');
        await sql('update public.billing_settings set assistant_trial_quota = 500');
        assert.equal((await quota('trial')).quota, 300, 'trial bound above the plan: the plan');
        assert.equal((await quota('trial')).cost_cap_micro_usd, 7000000, 'trial: least(plan cap, trial cap)');
        await sql('update public.billing_settings set assistant_trial_quota = 50');

        await sql(`${usage('start', 'answered').repeat(9)} ${usage('start', 'failed').repeat(5)}`);
        assert.equal((await quota('start')).used, 9, 'failed rows do not count');
        r = await reserve('start');
        assert.deepEqual([r.allowed, r.used, r.quota], [true, 10, 10]);
        assert.match(r.usage_id, /^[0-9a-f-]{36}$/);
        r = await reserve('start');
        assert.deepEqual([r.allowed, r.used, r.quota, r.plan_code, r.required_plan], [false, 10, 10, 'start', 'studio'], 'the next plan up');
        await sql(usage('trial', 'answered').repeat(50));
        r = await reserve('trial');
        assert.deepEqual([r.allowed, r.required_plan], [false, 'salon'], 'a trialing business lifts the bound with its own plan');
        await sql(usage('network', 'answered').repeat(1000));
        r = await reserve('network');
        assert.deepEqual([r.allowed, r.required_plan], [false, null], 'nothing above network');
        console.log('PASS plans: start 10, studio 100, salon trial 50, network 1000; failed rows free; next plan up');

        // ---------------------------------------------------------------- month of the business time zone
        // The local month of Asia/Bishkek starts at 18:00 UTC of the previous day: one minute after it is this month there
        // and still the previous month in UTC.
        const edge = `((date_trunc('month', now() at time zone '${TZ}') at time zone '${TZ}') + interval '1 minute')`;
        await sql(`update public.billing_settings set launched_at = null;
            ${usage('studio', 'answered', edge)} ${usage('utc', 'answered', edge)}
            ${usage('studio', 'answered', `(${edge} - interval '2 minutes')`)}`);
        assert.equal((await quota('studio')).used, 1, 'Bishkek: the instant after its month start counts, the one before does not');
        assert.equal((await quota('utc')).used, (await sql(`select (${edge} >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC')::int`)) === '1' ? 1 : 0,
            'UTC: the same instant counts only if it is in the UTC month');
        // In the first six hours of a month in Bishkek UTC is still in the month before, and there the instant counts, too.
        const apart = await sql(`select date_trunc('month', now() at time zone '${TZ}') <> date_trunc('month', now() at time zone 'UTC')`);
        assert.equal(await sql(`select (${edge} >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC')`), apart,
            'the edge instant is in the previous UTC month, unless UTC itself is still there');
        q = await quota('studio');
        assert.equal(q.resets_at, await sql(`select to_jsonb((date_trunc('month', now() at time zone '${TZ}') + interval '1 month') at time zone '${TZ}') #>> '{}'`),
            'resets at the next local month start');
        await sql('update public.billing_settings set launched_at = now() - interval \'1 day\'');
        console.log('PASS month boundary in the business time zone');

        // ---------------------------------------------------------------- the last slot under concurrency
        await sql(`insert into public.business_subscriptions(biz_id, plan_code, status) values ('${biz.race}', 'start', 'free');
            ${usage('race', 'answered').repeat(9)}`);
        const racer = () => docker(['exec', '-i', container, 'psql', '-X', '-q', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'],
            `set role service_role; begin; select public.assistant_reserve_question('${biz.race}', '${owners.race}') ->> 'allowed'; select pg_sleep(0.5); commit;`);
        const results = (await Promise.all([racer(), racer()])).map((out) => out.split('\n')[0]).sort();
        assert.deepEqual(results, ['false', 'true'], 'exactly one of two reserves takes the last slot');
        assert.equal((await quota('race')).used, 10);
        console.log('PASS concurrency: two reserves at the last slot, one wins');

        // ---------------------------------------------------------------- stale reservations
        await sql(`delete from public.assistant_usage where biz_id = '${biz.race}';
            ${usage('race', 'answered').repeat(8)}
            ${usage('race', 'reserved', "now() - interval '11 minutes'")}
            ${usage('race', 'reserved', "now() - interval '5 minutes'")}`);
        assert.equal((await quota('race')).used, 10, 'reserved rows count');
        r = await reserve('race');
        assert.equal(r.allowed, true, 'the abandoned reservation is swept first');
        assert.equal(await sql(`select string_agg(status || ':' || coalesce(error_code, '-'), ',' order by created_at)
            from public.assistant_usage where biz_id = '${biz.race}' and status <> 'answered'`),
        'failed:stale_reservation,reserved:-,reserved:-', 'older than 10 minutes: failed; younger: kept');
        console.log('PASS stale reservations swept after 10 minutes');

        // ---------------------------------------------------------------- settle
        const usageId = r.usage_id;
        const settle = (status, b = 'race', u = usageId) => svc(`select public.assistant_settle_question('${u}', '${biz[b]}', '${status}', 1200, 300, 800, 10960, 2, null, 'claude-opus-5-5');`);
        assert.equal(await settle('answered', 'start'), 'f', 'another business cannot settle it');
        assert.equal(await settle('answered'), 't');
        assert.equal(await settle('failed'), 'f', 'settled once');
        assert.equal(await sql(`select status || ',' || input_tokens || ',' || output_tokens || ',' || cache_read_tokens || ',' || cost_micro_usd || ',' || tool_rounds || ',' || model || ',' || (settled_at is not null)
            from public.assistant_usage where id = '${usageId}'`), 'answered,1200,300,800,10960,2,claude-opus-5-5,true');
        await fails(`set role service_role; select public.assistant_settle_question('${usageId}', '${biz.race}', 'reserved');`, /ASSISTANT_ARGUMENT_INVALID/);
        r = await reserve('race');
        assert.equal(r.allowed, false, 'the settled answer still counts');
        const failedId = (await json(`select to_jsonb(u.id) from public.assistant_usage u where biz_id = '${biz.race}' and status = 'reserved' order by created_at desc limit 1`));
        assert.equal(await svc(`select public.assistant_settle_question('${failedId}', '${biz.race}', 'failed', 0, 0, 0, 0, 0, 'api_529', null)`), 't');
        assert.equal((await quota('race')).used, 9, 'a failed question frees its slot');
        console.log('PASS settle: once, scoped, validated; failed frees the slot');

        // ---------------------------------------------------------------- the monthly cost cap
        assert.equal(await sql(`select string_agg(code || '=' || assistant_monthly_cost_cap_micro_usd, ',' order by sort) from public.billing_plans`),
            'start=2000000,studio=15000000,salon=40000000,network=120000000');
        await sql(`insert into public.business_subscriptions(biz_id, plan_code, status) values ('${biz.cap}', 'start', 'free');
            insert into public.assistant_usage(biz_id, actor_id, status, cost_micro_usd) values
                ('${biz.cap}', '${owners.cap}', 'answered', 1500000), ('${biz.cap}', '${owners.cap}', 'failed', 499999);`);
        q = await quota('cap');
        assert.deepEqual([q.used, q.cost_cap_micro_usd, q.spent_micro_usd, q.exhausted_reason, q.enabled], [1, 2000000, 1999999, null, true],
            'failed questions are money spent, not questions used');
        r = await reserve('cap');
        assert.equal(r.allowed, true, 'under the cap by one micro-dollar');
        await svc(`select public.assistant_settle_question('${r.usage_id}', '${biz.cap}', 'answered', 10, 10, 0, 1, 0, null, 'm')`);
        r = await reserve('cap');
        assert.deepEqual([r.allowed, r.reason, r.used, r.quota, r.required_plan], [false, 'cost_cap', 2, 10, 'studio'],
            'at the cap: refused although questions are left, with the plan of a higher cap');
        assert.equal((await quota('cap')).exhausted_reason, 'cost_cap');
        r = await reserve('start');
        assert.equal(r.reason, 'quota', 'the question quota keeps its own reason');
        console.log('PASS cost cap: $2/$15/$40/$120, $7 before launch and in a trial, failed spend counts, reason cost_cap');

        // ---------------------------------------------------------------- who may ask
        for (const [actor, ok] of [[owners.data, true], [manager, true], [platformAdmin, true], [masterUser, false], [clientUser, false], [owners.other, false]]) {
            for (const call of [
                `select public.assistant_quota('${biz.data}', '${actor}')`,
                `select public.assistant_reserve_question('${biz.data}', '${actor}')`,
                `select public.assistant_upcoming_load('${biz.data}', '${actor}', 3, null)`,
                `select public.assistant_lapsed_clients('${biz.data}', '${actor}', 30, 5)`,
            ]) {
                if (ok) await svc(call);
                else await fails(`set role service_role; ${call};`, /ASSISTANT_FORBIDDEN/, `${actor} refused`);
            }
        }
        await fails(`set role service_role; select public.assistant_quota('${biz.data}', null);`, /ASSISTANT_FORBIDDEN/);
        console.log('PASS roles: owner, manager, platform admin; never a master, a client or another owner');

        // ---------------------------------------------------------------- upcoming load
        const T = await sql(`select (now() at time zone '${TZ}')::date`);
        const at = (days, time) => `((date '${T}' + ${days}) + time '${time}') at time zone '${TZ}'`;
        await sql(`insert into public.bookings(biz_id, branch_id, staff_id, status, start_at, end_at) values
            ('${biz.data}', '${branch1}', '${m1}', 'confirmed', ${at(1, '10:00')}, ${at(1, '11:00')}),
            ('${biz.data}', '${branch1}', '${m1}', 'confirmed', ${at(1, '12:00')}, ${at(1, '12:30')}),
            ('${biz.data}', '${branch2}', '${m2}', 'confirmed', ${at(1, '00:10')}, ${at(1, '01:10')}),
            ('${biz.data}', '${branch1}', '${m1}', 'cancelled', ${at(1, '13:00')}, ${at(1, '14:00')}),
            ('${biz.data}', '${branch1}', '${m1}', 'no_show', ${at(1, '14:00')}, ${at(1, '15:00')}),
            ('${biz.data}', '${branch1}', '${m1}', 'paid', ${at(1, '15:00')}, ${at(1, '15:30')}),
            ('${biz.data}', '${branch2}', '${m2}', 'hold', ${at(1, '16:00')}, ${at(1, '16:30')}),
            ('${biz.data}', '${branch1}', '${m1}', 'confirmed', ${at(3, '10:00')}, ${at(3, '11:00')}),
            ('${biz.other}', '${branchOther}', '${mOther}', 'confirmed', ${at(1, '10:00')}, ${at(1, '11:00')});`);
        let load = await json(`select public.assistant_upcoming_load('${biz.data}', '${owners.data}', 3, null)`);
        assert.equal(load.days.length, 3);
        assert.equal(load.from, T);
        const d1 = load.days[1];
        assert.deepEqual([d1.bookings, d1.bookedMinutes, d1.pending, d1.confirmed, d1.done], [5, 210, 1, 3, 1],
            'hold, confirmed and paid; cancelled and no-show left out; the business day by its time zone (00:10 local is that day)');
        assert.deepEqual(d1.staff.map((s) => [s.name, s.bookings, s.bookedMinutes]), [['Асель Мастерова', 3, 120], ['Бакыт', 2, 90]]);
        assert.equal(load.days[2].bookings, 0, 'day 3 is outside 3 days from today');
        load = await json(`select public.assistant_upcoming_load('${biz.data}', '${owners.data}', 14, '${branch2}')`);
        assert.equal(load.days.reduce((sum, day) => sum + day.bookings, 0), 2, 'branch filter');
        await fails(`set role service_role; select public.assistant_upcoming_load('${biz.data}', '${owners.data}', 15, null);`, /ASSISTANT_ARGUMENT_INVALID/);
        await fails(`set role service_role; select public.assistant_upcoming_load('${biz.data}', '${owners.data}', 0, null);`, /ASSISTANT_ARGUMENT_INVALID/);
        await fails(`set role service_role; select public.assistant_upcoming_load('${biz.data}', '${owners.data}', 3, '${branchOther}');`, /ASSISTANT_ARGUMENT_INVALID/,
            'a branch of another business');
        console.log('PASS upcoming load: hold/confirmed/paid per status, per day and master, own business, branch filter, 1..14 days');

        // ---------------------------------------------------------------- lapsed clients
        const ago = (days) => `now() - interval '${days} days'`;
        await sql(`insert into auth.users values ('${acc1}', '+996555000001', now(), null), ('${acc2}', '+996555000002', now(), null),
                ('${acc3}', null, null, null);
            insert into public.profiles values ('${acc1}', 'Айгуль Секретова', '+996555000001'), ('${acc2}', 'Нурлан', null),
                ('${acc3}', 'Скоро Придёт', null), ('${masterUser}', 'Асель', null);
            insert into public.bookings(id, biz_id, branch_id, staff_id, client_id, client_name, client_phone, status, start_at, end_at) values
                ('${id()}', '${biz.data}', '${branch1}', '${m1}', '${acc1}', 'Айгуль', null, 'paid', ${ago(200)}, ${ago(200)}),
                ('${id()}', '${biz.data}', '${branch1}', '${m1}', '${acc1}', 'Айгуль', null, 'paid', ${ago(120)}, ${ago(120)}),
                ('aaaaaaaa-0000-4000-8000-000000000001', '${biz.data}', '${branch1}', '${m1}', '${acc1}', 'Айгуль', null, 'paid', ${ago(40)}, ${ago(40)}),
                ('aaaaaaaa-0000-4000-8000-000000000002', '${biz.data}', '${branch1}', '${m1}', null, 'Гость Телефонов', '0555 00-00-07', 'paid', ${ago(100)}, ${ago(100)}),
                ('${id()}', '${biz.data}', '${branch1}', '${m1}', '${acc2}', 'Нурлан', null, 'paid', ${ago(10)}, ${ago(10)}),
                ('${id()}', '${biz.data}', '${branch1}', '${m1}', null, '0700111222', '+996700111222', 'paid', ${ago(50)}, ${ago(50)}),
                ('${id()}', '${biz.data}', '${branch1}', '${m1}', '${acc3}', 'Скоро', null, 'paid', ${ago(90)}, ${ago(90)}),
                ('${id()}', '${biz.data}', '${branch1}', '${m1}', '${acc3}', 'Скоро', null, 'confirmed', now() + interval '2 days', now() + interval '2 days'),
                ('${id()}', '${biz.data}', '${branch1}', '${m1}', '${masterUser}', 'Мастер Сама', null, 'paid', ${ago(80)}, ${ago(80)}),
                ('${id()}', '${biz.other}', '${branchOther}', '${mOther}', '${acc2}', 'Нурлан', null, 'paid', ${ago(300)}, ${ago(300)});
            insert into public.staff_shift_items(booking_id, service_amount, package_amount, payment_method) values
                ('aaaaaaaa-0000-4000-8000-000000000001', 1500, 0, 'cash'),
                ('aaaaaaaa-0000-4000-8000-000000000001', 800, 300, 'cash'),
                ('aaaaaaaa-0000-4000-8000-000000000002', 700, 0, 'package');`);
        const lapsed = await json(`select public.assistant_lapsed_clients('${biz.data}', '${owners.data}', 30, 10)`);
        assert.equal(lapsed.total, 3, 'a recent client, one with a booking ahead and the team are left out');
        assert.deepEqual(lapsed.clients.map((c) => [c.firstName, c.visits, c.daysSinceLastVisit, c.spent]),
            [['Айгуль', 3, 40, 2000], [null, 1, 50, 0], ['Гость', 1, 100, 0]],
            'most visits first; spent on visits (a package line is not money); a phone typed as the name gives no first name');
        for (const c of lapsed.clients) assert.match(c.ref, /^c_[0-9a-f]{10}$/);
        // Without the refs: they are random, and «996» stood in one of them by chance about once in 150 runs.
        const text = JSON.stringify(lapsed, (key, value) => (key === 'ref' ? undefined : value));
        assert.ok(!/996|0555|0700|Секретова|Телефонов|a:|p:/.test(text), `no phone, surname or raw card key: ${text}`);
        assert.deepEqual(Object.keys(lapsed.clients[0]).sort(), ['daysSinceLastVisit', 'firstName', 'lastInitial', 'lastVisit', 'ref', 'spent', 'visits']);
        assert.deepEqual(lapsed.clients.map((c) => c.lastInitial), ['С', null, 'Т'], 'the surname initial only, none without a first name');
        const narrow = await json(`select public.assistant_lapsed_clients('${biz.data}', '${owners.data}', 60, 1)`);
        assert.deepEqual([narrow.total, narrow.clients.length, narrow.clients[0].firstName], [1, 1, 'Гость'], 'min days and limit');
        await fails(`set role service_role; select public.assistant_lapsed_clients('${biz.data}', '${owners.data}', 29, 5);`, /ASSISTANT_ARGUMENT_INVALID/);
        await fails(`set role service_role; select public.assistant_lapsed_clients('${biz.data}', '${owners.data}', 30, 21);`, /ASSISTANT_ARGUMENT_INVALID/);
        console.log('PASS lapsed clients: card keys, team out, nothing ahead, first name (never digits or @) and opaque ref only');

        await assertLiveFunctions(sql, { suite: 'test-assistant-quota-isolated.cjs' });
        console.log('assistant quota: ok');
    } finally {
        if (created) await docker(['rm', '--force', container]).catch(() => undefined);
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
