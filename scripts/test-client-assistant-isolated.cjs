// Integration fixture for 20261231100000_client_assistant (the client booking chat «Записаться в чате», AI assistant v3,
// docs/assistant/ASSISTANT.md §v3). A disposable PostgreSQL with the tables the functions read, the live billing and
// platform-admin predicates, and the v1 / v2 assistant migrations it builds on:
//   * the ledger has RLS on and no client grants; anon and authenticated reach no function, service_role the public
//     ones; every function is SECURITY DEFINER with a pinned search_path;
//   * the opt-in is off by default; status and reserve answer disabled until the owner turns it on;
//   * the quota and cost cap per tariff: prelaunch 100 / $3, start 0 (not in plan), studio 200, a trial min(plan, 100);
//     the settings card (as recreated by 20261231110000) names the cheapest public plan with the chat (required_plan)
//     and reads a cost cap of 0 as not in the plan;
//     the quota counts reserved and answered messages, failed ones never; the cost cap counts settled spend;
//   * stale reservations (> 10 min) are swept as failed; settle happens once;
//   * settings and the toggle: the owner or a platform admin only (a manager, a master, a client, another owner refused);
//   * client drafts: only while the salon opted in; kind 'client'; another client, another business or an owner draft is
//     not_found; claim once (busy), double confirm = same booking, slot taken releases, expiry, cancel, late takeover
//     settled from the booking receipt; the global sweep of 20261231090000 covers client drafts.
//   * guests (20261231370000): their own ceilings under the salon's, drafts adopted once by the token after signing in;
// Synthetic data only; no Supabase connection.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { visitorTriggerSql } = require('./lib/visitor-drafts.cjs');
const { assertLiveFunctions, liveFunctionSql } = require('./lib/live-schema.cjs');

const migrations = path.join(__dirname, '..', 'supabase', 'migrations');
const read = (file) => fs.readFileSync(path.join(migrations, file), 'utf8').replace(/\r/g, '');

const container = `kezek-client-assistant-${randomUUID()}`;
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
const biz = { a: id(), b: id(), studio: id(), start: id(), trial: id() };
const owners = { a: id(), b: id(), studio: id(), start: id(), trial: id() };
const [manager, master, client, client2, platformAdmin, client3, client4] = [id(), id(), id(), id(), id(), id(), id()];
const R = { owner: id(), manager: id(), staff: id(), client: id(), superAdmin: id() };
const q = (value) => `'${String(value).replace(/'/g, "''")}'`;
let created = false;
const hash = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

const payload = () => JSON.stringify({
    v: 1, kind: 'client', branch_id: id(), staff_id: id(), start_at: '2026-12-17T08:00:00Z', end_at: '2026-12-17T09:00:00Z',
    services: [{ service_id: id(), duration_min: 60 }],
});
const summary = JSON.stringify({ client: { name: null, new: false }, services: [{ name: 'Стрижка', duration_min: 60 }] });

const status = (b) => json(`select public.client_assistant_status('${biz[b]}');`);
const reserve = (b, who = client) => json(`select public.client_assistant_reserve_message('${biz[b]}', '${who}');`);
const settle = (usage, b, st = 'answered', cost = 0) =>
    svc(`select public.client_assistant_settle_message('${usage}', '${biz[b]}', '${st}', 10, 5, 0, ${cost}, 1, null, 'claude-opus-5-5');`);
const settings = (b, actor = owners[b]) => json(`select public.client_assistant_settings('${biz[b]}', '${actor}');`);
const toggle = (b, on, actor = owners[b]) => json(`select public.client_assistant_set_enabled('${biz[b]}', '${actor}', ${on});`);
const createDraft = (b = 'a', who = client) =>
    json(`select public.client_assistant_create_booking_draft('${biz[b]}', '${who}', ${q(payload())}::jsonb, ${q(summary)}::jsonb);`);
const claim = (draft, b = 'a', who = client) => json(`select public.client_assistant_claim_booking_draft('${draft}', '${biz[b]}', '${who}');`);
const finish = (draft, booking, b = 'a', who = client) =>
    json(`select public.client_assistant_finish_booking_draft('${draft}', '${biz[b]}', '${who}', ${booking ? `'${booking}'` : 'null'});`);
const cancel = (draft, b = 'a', who = client) => json(`select public.client_assistant_cancel_booking_draft('${draft}', '${biz[b]}', '${who}');`);
const row = async (draft) => JSON.parse(await sql(`select row_to_json(d) from public.assistant_booking_drafts d where id = '${draft}';`) || 'null');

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

        // The tables the three migrations read, with the columns they use (as test-assistant-quota-isolated.cjs).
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
            create table public.bookings(id uuid primary key default gen_random_uuid(), biz_id uuid, branch_id uuid,
                staff_id uuid, client_id uuid, client_name text, client_phone text,
                status public.booking_status, start_at timestamptz, end_at timestamptz);
            create table public.business_clients(id uuid primary key default gen_random_uuid(), biz_id uuid not null, client_id uuid,
                phone_e164 text, anonymized_at timestamptz, merged_into_id uuid);
            create table public.visit_package_plans(id uuid primary key, biz_id uuid);
            create table public.client_visit_packages(id uuid primary key default gen_random_uuid(), client_id uuid, plan_id uuid);
            create table public.staff_shift_items(id uuid primary key default gen_random_uuid(), shift_id uuid, booking_id uuid,
                service_amount numeric not null default 0, package_amount numeric not null default 0, payment_method text not null default 'cash');
            create table public.booking_creation_requests(request_id uuid primary key, caller_hash text not null, payload_hash text not null,
                booking_id uuid, response jsonb, created_at timestamptz not null default now());
            create table public.billing_plans(code text primary key, name_ru text not null, name_ky text not null, name_en text not null,
                price_month_som integer not null default 0, max_active_staff integer, max_branches integer not null,
                whatsapp_monthly_quota integer not null, features text[] not null default '{}', is_public boolean not null default true,
                sort integer not null default 0);
            insert into public.billing_plans(code, name_ru, name_ky, name_en, price_month_som, max_active_staff, max_branches, whatsapp_monthly_quota, features, sort) values
                ('start', 'Старт', 'Старт', 'Start', 0, 2, 1, 0, '{}', 10), ('studio', 'Студия', 'Студия', 'Studio', 990, 5, 1, 150, '{finance}', 20),
                ('salon', 'Салон', 'Салон', 'Salon', 2490, 12, 3, 500, '{finance}', 30), ('network', 'Сеть', 'Тармак', 'Network', 4990, null, 5, 1500, '{finance}', 40);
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
        await sql(read('20261231090000_assistant_booking_drafts.sql'));
        await sql(read('20261231100000_client_assistant.sql'));
        // 20261231110000 recreates the owner's settings card (required_plan, a 0 cost cap reads not_in_plan): the live one.
        await sql(liveFunctionSql('public.client_assistant_settings(uuid,uuid)'));
        await sql(read('20261231370000_client_assistant_guests.sql'));
        // 20261231380000: the visitor's name leaves a settled draft (the booking command itself: test-guest-booking-limits-isolated.cjs).
        await sql(visitorTriggerSql(read));
        // 20261231120000 (weekly digest) recreates assistant_lapsed_clients with the surname initial: the live one.
        await sql(liveFunctionSql('public.assistant_lapsed_clients(uuid,uuid,integer,integer)'));

        await sql(`insert into auth.users(id) values ${[...Object.values(owners), manager, master, client, client2, platformAdmin, client3, client4].map((u) => `('${u}')`).join(', ')};
            ${Object.keys(biz).map((k) => `insert into public.businesses(id, owner_id, tz, name) values ('${biz[k]}', '${owners[k]}', 'Asia/Bishkek', 'Salon ${k}');`).join('\n')}
            insert into public.roles values ('${R.owner}', 'owner', 'business'), ('${R.manager}', 'admin', 'business') /* the role manager is retired (20261231330100): this person holds admin */,
                ('${R.staff}', 'staff', 'business'), ('${R.client}', 'client', 'business'), ('${R.superAdmin}', 'super_admin', 'platform');
            insert into public.user_roles values ('${manager}', '${R.manager}', '${biz.a}'), ('${master}', '${R.staff}', '${biz.a}'),
                ('${client}', '${R.client}', '${biz.a}');
            insert into public.user_global_roles values ('${platformAdmin}', '${R.superAdmin}');`);

        // ---------------------------------------------------------------- grants
        const grants = await sql(`select coalesce(string_agg(grantee || ':' || privilege_type, ',' order by grantee, privilege_type), '')
            from information_schema.role_table_grants where table_name = 'client_assistant_usage' and grantee in ('anon', 'authenticated', 'public');`);
        assert.equal(grants, '', 'no client grants on the ledger');
        assert.equal(await sql(`select relrowsecurity from pg_class where oid = 'public.client_assistant_usage'::regclass;`), 't', 'RLS on');
        const fns = await sql(`select string_agg(p.oid::regprocedure::text, '|' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'client\\_assistant\\_%';`);
        assert.equal(fns.split('|').length, 13, 'thirteen public functions');
        for (const fn of fns.split('|')) {
            const access = await sql(`select has_function_privilege('anon', '${fn}', 'execute') || ',' || has_function_privilege('authenticated', '${fn}', 'execute')
                || ',' || has_function_privilege('service_role', '${fn}', 'execute');`);
            assert.equal(access, 'false,false,true', `${fn}: service role only`);
        }
        const definers = await sql(`select string_agg(p.proname || ':' || p.prosecdef || ':' || coalesce(array_to_string(p.proconfig, ';'), ''), '|' order by p.proname)
            from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('public', 'private') and p.proname like 'client\\_assistant\\_%' and p.proname <> 'client_assistant_service_guard';`);
        for (const entry of definers.split('|')) assert.match(entry, /:true:search_path=pg_catalog, public$/, `definer with pinned path: ${entry}`);
        await fails(`set role authenticated; select * from public.client_assistant_usage;`, /permission denied/);
        await fails(`set role authenticated; select public.client_assistant_status('${biz.a}');`, /permission denied/);
        await fails(`set role anon; select public.client_assistant_reserve_message('${biz.a}', '${client}');`, /permission denied/);
        console.log('PASS grants: ledger closed, service role only, definer functions with a pinned search_path');

        // ---------------------------------------------------------------- opt-in
        assert.deepEqual(await status('a'), { enabled: false, available: false, guest: false }, 'off by default');
        assert.deepEqual(await reserve('a'), { allowed: false, reason: 'disabled' });
        await fails(`set role service_role; select public.client_assistant_create_booking_draft('${biz.a}', '${client}', ${q(payload())}::jsonb, ${q(summary)}::jsonb);`,
            /CLIENT_ASSISTANT_DISABLED/, 'no drafts while off');
        await fails(`set role service_role; select public.client_assistant_reserve_message('${biz.a}', '${id()}');`, /CLIENT_ASSISTANT_ARGUMENT_INVALID/, 'unknown client');
        for (const actor of [manager, master, client, owners.b, id()]) {
            await fails(`set role service_role; select public.client_assistant_set_enabled('${biz.a}', '${actor}', true);`, /CLIENT_ASSISTANT_FORBIDDEN/,
                'only the owner or a platform admin switches it');
            await fails(`set role service_role; select public.client_assistant_settings('${biz.a}', '${actor}');`, /CLIENT_ASSISTANT_FORBIDDEN/);
        }
        assert.equal((await toggle('a', true)).enabled, true);
        assert.equal((await toggle('a', false, platformAdmin)).enabled, false, 'a platform admin may switch it');
        await toggle('a', true);
        assert.deepEqual(await status('a'), { enabled: true, available: true, guest: true });
        console.log('PASS opt-in: off by default, owner or platform admin only');

        // ---------------------------------------------------------------- prelaunch quota and ledger
        let s = await settings('a');
        assert.deepEqual([s.quota, s.used, s.plan_code, s.exhausted_reason], [100, 0, null, null], 'prelaunch: 100 messages');
        const first = await reserve('a');
        assert.equal(first.allowed, true);
        assert.equal(await settle(first.usage_id, 'a', 'answered', 1200), 't');
        assert.equal(await settle(first.usage_id, 'a', 'failed'), 'f', 'settled once');
        assert.equal(await settle(first.usage_id, 'b'), 'f', 'another business cannot settle it');
        const failed = await reserve('a');
        await settle(failed.usage_id, 'a', 'failed', 300);
        assert.equal((await settings('a')).used, 1, 'a failed message is not counted');
        const stale = await reserve('a');
        await sql(`update public.client_assistant_usage set created_at = now() - interval '11 minutes' where id = '${stale.usage_id}';`);
        const afterStale = await reserve('a');
        assert.equal(afterStale.allowed, true, 'a stale reservation does not block its client');
        assert.equal(await sql(`select status || ':' || error_code from public.client_assistant_usage where id = '${stale.usage_id}';`), 'failed:stale_reservation');
        await settle(afterStale.usage_id, 'a', 'answered', 0);
        await sql(`insert into public.client_assistant_usage(biz_id, client_id, status) select '${biz.a}', '${client}', 'answered' from generate_series(1, 97);`);
        s = await settings('a');
        assert.deepEqual([s.used, s.quota, s.exhausted_reason], [99, 100, null]);
        const hundredth = await reserve('a', client2);
        assert.equal(hundredth.allowed, true, 'the 100th message');
        await settle(hundredth.usage_id, 'a', 'answered', 0);
        assert.deepEqual(await reserve('a'), { allowed: false, reason: 'quota' });
        assert.deepEqual(await status('a'), { enabled: true, available: false, guest: false }, 'exhausted: the page hides the chat');
        assert.equal((await settings('a')).exhausted_reason, 'quota');
        await sql(`update public.client_assistant_usage set created_at = now() - interval '40 days' where biz_id = '${biz.a}';`);
        assert.equal((await settings('a')).used, 0, 'last month does not count');
        console.log('PASS ledger: reserve, settle once, failed not counted, stale swept, monthly quota');

        // ---------------------------------------------------------------- cost cap
        await toggle('b', true);
        const spend = await reserve('b');
        await settle(spend.usage_id, 'b', 'failed', 3_000_000);
        assert.deepEqual(await reserve('b'), { allowed: false, reason: 'cost_cap' }, 'prelaunch cap $3, failed spend counts');
        assert.equal((await settings('b')).exhausted_reason, 'cost_cap');
        assert.equal((await status('b')).available, false);
        console.log('PASS cost cap: the spend of failed messages counts too');

        // ---------------------------------------------------------------- tariffs after launch
        await sql(`update public.billing_settings set launched_at = now() - interval '60 days';
            insert into public.business_subscriptions(biz_id, plan_code, status, current_period_end) values
                ('${biz.studio}', 'studio', 'active', now() + interval '20 days'),
                ('${biz.start}', 'start', 'active', now() + interval '20 days'),
                ('${biz.trial}', 'salon', 'trialing', now() + interval '5 days');
            update public.business_subscriptions set trial_ends_at = now() + interval '5 days' where biz_id = '${biz.trial}';`);
        for (const b of ['studio', 'start', 'trial']) await toggle(b, true);
        s = await settings('studio');
        assert.deepEqual([s.quota, s.plan_code, s.exhausted_reason], [200, 'studio', null], 'studio: 200');
        s = await settings('start');
        assert.deepEqual([s.quota, s.exhausted_reason, s.available], [0, 'not_in_plan', false], 'start: not in the plan');
        assert.deepEqual(await reserve('start'), { allowed: false, reason: 'quota' });
        s = await settings('trial');
        assert.equal(s.quota, 100, 'a trial: min(salon 1000, 100)');
        // The plan that has the chat comes from the catalog: the cheapest public one with quota and cost cap above 0.
        s = await settings('start');
        assert.deepEqual(s.required_plan, { code: 'studio', name_ru: 'Студия', name_ky: 'Студия', name_en: 'Studio' }, 'start: from Studio up');
        await sql(`update public.billing_plans set client_assistant_monthly_cost_cap_micro_usd = 0 where code = 'studio';`);
        s = await settings('start');
        assert.equal(s.required_plan.code, 'salon', 'a plan with cap 0 does not have the chat');
        s = await settings('studio');
        assert.deepEqual([s.exhausted_reason, s.available], ['not_in_plan', false], 'a cost cap of 0 reads not in the plan');
        assert.deepEqual(await reserve('studio'), { allowed: false, reason: 'cost_cap' }, 'and the chat refuses');
        await sql(`update public.billing_plans set is_public = false where code = 'salon';`);
        assert.equal((await settings('start')).required_plan.code, 'network', 'only public plans');
        await sql(`update public.billing_plans set client_assistant_monthly_quota = 0 where code = 'network';`);
        assert.equal((await settings('start')).required_plan, null, 'no plan has it: null');
        await sql(`update public.billing_plans set is_public = true, client_assistant_monthly_cost_cap_micro_usd = case code
                when 'studio' then 4000000 else client_assistant_monthly_cost_cap_micro_usd end,
                client_assistant_monthly_quota = case code when 'network' then 3000 else client_assistant_monthly_quota end;`);
        assert.equal((await settings('studio')).exhausted_reason, null, 'restored');
        assert.equal((await settings('studio')).required_plan.code, 'studio');
        console.log('PASS tariffs: studio 200, start not in plan, trial capped at 100, required_plan from the catalog, cap 0 not in plan');

        // ---------------------------------------------------------------- messages in flight: client, salon, cost
        const r1 = await reserve('studio', client);
        assert.equal(r1.allowed, true);
        assert.deepEqual(await reserve('studio', client), { allowed: false, reason: 'client_busy' }, 'one message in flight per client');
        assert.deepEqual(await reserve('trial', client), { allowed: false, reason: 'client_busy' }, 'across salons too');
        const r2 = await reserve('studio', client2);
        const r3 = await reserve('studio', client3);
        assert.equal(r2.allowed && r3.allowed, true);
        assert.deepEqual(await reserve('studio', client4), { allowed: false, reason: 'salon_busy' }, 'three messages in flight per salon');
        await settle(r1.usage_id, 'studio', 'answered', 3_500_000);
        // Spent $3.50 + 2 in flight x $0.30 >= the studio cap of $4: refused before the third model call starts.
        assert.deepEqual(await reserve('studio', client4), { allowed: false, reason: 'cost_cap' }, 'in-flight messages count against the cap');
        await settle(r2.usage_id, 'studio', 'answered', 0);
        await settle(r3.usage_id, 'studio', 'failed', 0);
        const r4 = await reserve('studio', client4);
        assert.equal(r4.allowed, true, '$3.50 + 0 in flight is under $4');
        await settle(r4.usage_id, 'studio', 'answered', 0);
        const hung = await reserve('studio', client);
        await sql(`update public.client_assistant_usage set created_at = now() - interval '11 minutes' where id = '${hung.usage_id}';`);
        const elsewhere = await reserve('trial', client);
        assert.equal(elsewhere.allowed, true, 'a stale reservation in another salon is swept for its client');
        assert.equal(await sql(`select status from public.client_assistant_usage where id = '${hung.usage_id}';`), 'failed');
        await settle(elsewhere.usage_id, 'trial', 'answered', 0);
        console.log('PASS in flight: one per client across salons, three per salon, pessimistic cost');

        // ---------------------------------------------------------------- 30 messages a month per client per salon
        await sql(`insert into public.client_assistant_usage(biz_id, client_id, status) select '${biz.trial}', '${client}', 'answered' from generate_series(1, 28);
            insert into public.client_assistant_usage(biz_id, client_id, status) values ('${biz.trial}', '${client}', 'failed');`);
        const thirtieth = await reserve('trial', client);
        assert.equal(thirtieth.allowed, true, 'the 30th message (failed ones do not count)');
        await settle(thirtieth.usage_id, 'trial', 'answered', 0);
        assert.deepEqual(await reserve('trial', client), { allowed: false, reason: 'client_month' });
        const other = await reserve('trial', client3);
        assert.equal(other.allowed, true, 'another client of the salon');
        await settle(other.usage_id, 'trial', 'answered', 0);
        const otherSalon = await reserve('studio', client);
        assert.equal(otherSalon.allowed, true, 'the same client in another salon');
        await settle(otherSalon.usage_id, 'studio', 'answered', 0);
        await sql(`update public.client_assistant_usage set created_at = now() - interval '40 days' where biz_id = '${biz.trial}' and client_id = '${client}';`);
        const nextMonth = await reserve('trial', client);
        assert.equal(nextMonth.allowed, true, 'last month does not count');
        await settle(nextMonth.usage_id, 'trial', 'answered', 0);
        console.log('PASS monthly: 30 messages per client per salon');

        // ---------------------------------------------------------------- client drafts: scoping
        const d1 = (await createDraft('a')).id;
        const fresh = await row(d1);
        assert.deepEqual([fresh.kind, fresh.actor_id, fresh.status], ['client', client, 'proposed']);
        assert.deepEqual(await claim(d1, 'a', client2), { outcome: 'not_found' }, 'another client');
        assert.deepEqual(await claim(d1, 'b', client), { outcome: 'not_found' }, 'another business');
        assert.deepEqual(await cancel(d1, 'a', client2), { outcome: 'not_found' });
        const ownerDraft = (await json(`select public.assistant_create_booking_draft('${biz.a}', '${owners.a}', ${q(payload())}::jsonb, ${q(summary)}::jsonb);`)).id;
        assert.deepEqual(await claim(ownerDraft, 'a', owners.a), { outcome: 'not_found' }, 'an owner draft is not a client draft');
        // The owner as a client of the own salon: the dashboard functions (kind = 'owner') never touch that client draft.
        const ownClientDraft = (await createDraft('a', owners.a)).id;
        const ownerFns = [
            `public.assistant_claim_booking_draft('${ownClientDraft}', '${biz.a}', '${owners.a}', null)`,
            `public.assistant_cancel_booking_draft('${ownClientDraft}', '${biz.a}', '${owners.a}')`,
        ];
        for (const call of ownerFns) assert.deepEqual(await json(`select ${call};`), { outcome: 'not_found' }, call);
        assert.equal((await claim(ownClientDraft, 'a', owners.a)).outcome, 'claimed');
        assert.deepEqual(await json(`select public.assistant_finish_booking_draft('${ownClientDraft}', '${biz.a}', '${owners.a}', null);`),
            { outcome: 'not_claimed' }, 'the dashboard finish skips a client draft');
        assert.equal((await row(ownClientDraft)).status, 'confirming');
        assert.deepEqual(await finish(ownClientDraft, null, 'a', owners.a), { outcome: 'released' });
        const ownerClaim = await json(`select public.assistant_claim_booking_draft('${ownerDraft}', '${biz.a}', '${owners.a}', null);`);
        assert.equal(ownerClaim.outcome, 'claimed', 'the dashboard still claims an owner draft');
        console.log('PASS draft scoping: own client, own salon, kind client only');

        // ---------------------------------------------------------------- claim, release, confirm, double confirm
        const booking = id();
        await sql(`insert into public.bookings(id) values ('${booking}');`);
        const c1 = await claim(d1);
        assert.deepEqual([c1.outcome, c1.retry, c1.payload.kind], ['claimed', false, 'client']);
        assert.deepEqual(await claim(d1), { outcome: 'busy' });
        assert.deepEqual(await cancel(d1), { outcome: 'busy' });
        assert.deepEqual(await finish(d1, null), { outcome: 'released' }, 'slot taken: back to proposed');
        assert.equal((await claim(d1)).outcome, 'claimed');
        assert.deepEqual(await finish(d1, booking), { outcome: 'confirmed' });
        assert.deepEqual(await claim(d1), { outcome: 'confirmed', booking_id: booking }, 'a double confirm answers the same booking');
        assert.deepEqual(await cancel(d1), { outcome: 'confirmed', booking_id: booking });
        console.log('PASS confirm: once, busy, release, confirmed, double confirm = same booking');

        // ---------------------------------------------------------------- concurrent claims
        const race = (await createDraft('a')).id;
        const outcomes = await Promise.all([claim(race), claim(race), claim(race)]);
        assert.equal(outcomes.filter((o) => o.outcome === 'claimed').length, 1, 'exactly one claim wins');
        console.log('PASS race: one claim of three');

        // ---------------------------------------------------------------- expiry, cancel, takeover
        const old = (await createDraft('a')).id;
        await sql(`update public.assistant_booking_drafts set expires_at = now() - interval '1 second' where id = '${old}';`);
        assert.deepEqual(await claim(old), { outcome: 'expired' });
        assert.equal((await row(old)).status, 'expired');
        const dropped = (await createDraft('a')).id;
        assert.deepEqual(await cancel(dropped), { outcome: 'cancelled' });
        assert.deepEqual(await claim(dropped), { outcome: 'cancelled' });
        await sql(`update public.assistant_booking_drafts set claimed_at = now() - interval '61 seconds' where id = '${race}';`);
        const retry = await claim(race);
        assert.deepEqual([retry.outcome, retry.retry], ['claimed', true], 'a confirm that died: the same request again');
        // Past expires_at + 10 minutes: settled from the booking receipt. The client's confirm books through
        // create_confirmed_booking, whose receipt hashes user:<client>.
        const lateBooking = id();
        await sql(`insert into public.bookings(id) values ('${lateBooking}');
            insert into public.booking_creation_requests(request_id, caller_hash, payload_hash, booking_id)
                values ('${race}', '${hash(`user:${client}`)}', 'x', '${lateBooking}');
            update public.assistant_booking_drafts set claimed_at = now() - interval '5 minutes', expires_at = now() - interval '11 minutes' where id = '${race}';`);
        assert.deepEqual(await claim(race), { outcome: 'confirmed', booking_id: lateBooking });
        console.log('PASS expiry, cancel, takeover and late settlement from the receipt');

        // ---------------------------------------------------------------- settle by kind: the right caller hash only
        const settleCase = async (draft, receiptHash) => {
            const made = id();
            await sql(`insert into public.bookings(id) values ('${made}');
                insert into public.booking_creation_requests(request_id, caller_hash, payload_hash, booking_id)
                    values ('${draft}', '${receiptHash}', 'x', '${made}');
                update public.assistant_booking_drafts set status = 'confirming', claimed_at = now() - interval '11 minutes' where id = '${draft}';`);
            await svc(`select public.assistant_sweep_booking_drafts(500);`);
            const settled = await row(draft);
            return [settled.status, settled.booking_id === made];
        };
        const ownerOk = (await json(`select public.assistant_create_booking_draft('${biz.a}', '${owners.a}', ${q(payload())}::jsonb, ${q(summary)}::jsonb);`)).id;
        assert.deepEqual(await settleCase(ownerOk, hash(`internal:${owners.a}`)), ['confirmed', true], 'owner draft: internal receipt');
        const ownerWrong = (await json(`select public.assistant_create_booking_draft('${biz.a}', '${owners.a}', ${q(payload())}::jsonb, ${q(summary)}::jsonb);`)).id;
        assert.deepEqual(await settleCase(ownerWrong, hash(`user:${owners.a}`)), ['expired', false], 'owner draft: a user receipt is not its booking');
        const clientOk = (await createDraft('a', client3)).id;
        assert.deepEqual(await settleCase(clientOk, hash(`user:${client3}`)), ['confirmed', true], 'client draft: user receipt');
        const clientWrong = (await createDraft('a', client3)).id;
        assert.deepEqual(await settleCase(clientWrong, hash(`internal:${client3}`)), ['expired', false], 'client draft: an internal receipt is not its booking');
        console.log('PASS settle by kind: owner drafts by the internal hash, client drafts by the user hash');

        // ---------------------------------------------------------------- the global sweep covers client drafts
        const stuck = (await createDraft('a', client2)).id;
        await claim(stuck, 'a', client2);
        const lapsed = (await createDraft('a', client2)).id;
        await sql(`update public.assistant_booking_drafts set claimed_at = now() - interval '11 minutes' where id = '${stuck}';
            update public.assistant_booking_drafts set expires_at = now() - interval '1 minute' where id = '${lapsed}';`);
        await svc(`select public.assistant_sweep_booking_drafts(500);`);
        assert.equal((await row(stuck)).status, 'expired', 'no receipt: expired');
        assert.equal((await row(lapsed)).status, 'expired');
        console.log('PASS global sweep: client drafts too');

        // ---------------------------------------------------------------- guests (20261231370000)
        const guest = hash('guest-1');
        const reserveGuest = (b, who = guest) => json(`select public.client_assistant_reserve_guest_message('${biz[b]}', '${who}');`);
        const guestDraft = (who = guest) => json(`select public.client_assistant_create_guest_draft('${biz.b}', '${who}', ${q(payload())}::jsonb, ${q(summary)}::jsonb);`);
        const adopt = (draft, who, token = guest, b = 'b') => svc(`select public.client_assistant_adopt_guest_draft('${draft}', '${biz[b]}', '${who}', '${token}');`);
        const cancelGuest = (draft, token = guest) => json(`select public.client_assistant_cancel_guest_draft('${draft}', '${biz.b}', '${token}');`);
        await sql(`delete from public.client_assistant_usage where biz_id in ('${biz.b}', '${biz.start}');`);
        await toggle('b', true);
        await sql(`update public.billing_settings set launched_at = null;`);
        assert.equal((await status('b')).guest, true);
        const g1 = await reserveGuest('b');
        assert.equal(g1.allowed, true);
        assert.deepEqual(await reserveGuest('b'), { allowed: false, reason: 'client_busy' });
        assert.equal((await reserveGuest('b', hash('guest-2'))).allowed, true);
        assert.deepEqual(await reserveGuest('b', hash('guest-3')), { allowed: false, reason: 'salon_busy' }, 'the third place in flight is for signed-in clients');
        assert.equal((await reserve('b', client3)).allowed, true);
        await sql(`delete from public.client_assistant_usage where biz_id = '${biz.b}';`);
        const past = (count, who, age, cost = 0) => sql(`insert into public.client_assistant_usage(biz_id, guest_hash, status, created_at, cost_micro_usd)
            select '${biz.b}', '${who}', case when n % 2 = 0 then 'failed' else 'answered' end, ${age}, ${cost} from generate_series(1, ${count}) n;`);
        await past(10, guest, 'now()');
        assert.deepEqual(await reserveGuest('b'), { allowed: false, reason: 'guest_limit' }, '10 messages of one guest, failed ones too');
        assert.equal((await status('b')).guest, true);
        await past(10, hash('guest-4'), 'now()');
        const full = await status('b');
        assert.deepEqual([full.available, full.guest], [true, false], '20 guest messages a day: guests sign in, clients go on');
        assert.deepEqual(await reserveGuest('b', hash('guest-5')), { allowed: false, reason: 'guest_limit' });
        assert.equal((await reserve('b', client3)).allowed, true, 'a signed-in client still writes');
        await sql(`delete from public.client_assistant_usage where biz_id = '${biz.b}';`);
        await past(1, hash('guest-6'), 'now()', 1500000);
        assert.deepEqual(await reserveGuest('b'), { allowed: false, reason: 'guest_limit' }, 'half of the cost cap');
        await sql(`delete from public.client_assistant_usage where biz_id = '${biz.b}';`);
        console.log('PASS guests: own ceilings per guest, day, cost and in flight; signed-in clients unaffected');

        const gd = (await guestDraft()).id;
        assert.equal((await row(gd)).actor_id, null);
        assert.deepEqual(await claim(gd, 'b', client3), { outcome: 'not_found' }, 'a guest draft cannot be claimed');
        assert.equal(await adopt(gd, client3, hash('somebody else')), 'f', 'another token adopts nothing');
        assert.equal(await adopt(gd, client3, guest, 'a'), 'f', 'another business adopts nothing');
        assert.deepEqual(await cancelGuest(gd, hash('somebody else')), { outcome: 'not_found' });
        assert.equal(await adopt(gd, client3), 't');
        assert.equal(await adopt(gd, client4), 'f', 'adopted once');
        assert.deepEqual(await claim(gd, 'b', client4), { outcome: 'not_found' });
        assert.deepEqual(await cancelGuest(gd), { outcome: 'not_found' }, 'the token no longer reaches an adopted draft');
        assert.equal((await claim(gd, 'b', client3)).outcome, 'claimed');
        const gone = (await guestDraft()).id;
        assert.deepEqual(await cancelGuest(gone), { outcome: 'cancelled' });
        assert.equal(await adopt(gone, client3), 't');
        assert.deepEqual(await claim(gone, 'b', client3), { outcome: 'cancelled' });
        const late = (await guestDraft()).id;
        await sql(`update public.assistant_booking_drafts set expires_at = now() - interval '1 minute' where id = '${late}';`);
        await svc(`select public.assistant_sweep_booking_drafts(500);`);
        assert.equal((await row(late)).status, 'expired', 'the global sweep covers guest drafts');
        await fails(`insert into public.assistant_booking_drafts(biz_id, payload, summary) values ('${biz.b}', '{}', '{}');`, /owner_check/);
        await fails(`set role authenticated; select public.client_assistant_adopt_guest_draft('${late}', '${biz.b}', '${client3}', '${guest}');`, /permission denied/);
        await fails(`set role anon; select public.client_assistant_reserve_guest_message('${biz.b}', '${guest}');`, /permission denied/);
        console.log('PASS guest drafts: adopted once, by the token only; cancel, expiry, no client grants');

        // ---------------------------------------------------------------- a draft for someone else (20261231380000)
        {
        await toggle('a', true);
        const named = () => json(`select public.client_assistant_create_booking_draft('${biz.a}', '${client}',
            ${q(payload())}::jsonb || '{"visitor_name":"Айша"}', ${q(summary)}::jsonb || '{"visitor_name":"Айша"}');`);
        const names = async (draft) => { const r = await row(draft); return [r.status, r.payload.visitor_name ?? null, r.summary.visitor_name ?? null, r.summary.services.length]; };
        const [dropped, forgotten, kept] = [(await named()).id, (await named()).id, (await named()).id];
        assert.deepEqual(await names(kept), ['proposed', 'Айша', 'Айша', 1]);
        await cancel(dropped);
        assert.deepEqual(await names(dropped), ['cancelled', null, null, 1]);
        assert.equal((await claim(kept)).payload.visitor_name, 'Айша', 'the confirm still gets the name');
        await finish(kept, null);
        assert.deepEqual(await names(kept), ['proposed', 'Айша', 'Айша', 1], 'a released draft keeps it');
        await sql(`update public.assistant_booking_drafts set expires_at = now() - interval '1 minute' where id = '${forgotten}';`);
        await svc(`select public.assistant_sweep_booking_drafts(500);`);
        assert.deepEqual(await names(forgotten), ['expired', null, null, 1]);
        await claim(kept);
        const visit = id();
        await sql(`insert into public.bookings(id) values ('${visit}') on conflict do nothing;`).catch(() => sql(`alter table public.assistant_booking_drafts drop constraint assistant_booking_drafts_booking_id_fkey;`));
        await finish(kept, visit);
        assert.deepEqual(await names(kept), ['confirmed', null, null, 1]);
        console.log('PASS drafts for someone else: the name is gone once the draft is settled');
        }

        // ---------------------------------------------------------------- switched off: no new drafts
        await toggle('a', false);
        await fails(`set role service_role; select public.client_assistant_create_booking_draft('${biz.a}', '${client}', ${q(payload())}::jsonb, ${q(summary)}::jsonb);`,
            /CLIENT_ASSISTANT_DISABLED/);
        assert.deepEqual(await reserve('a'), { allowed: false, reason: 'disabled' });
        console.log('PASS switched off: no messages, no drafts');

        // ---------------------------------------------------------------- account deleted
        await sql(`delete from auth.users where id = '${client2}';`);
        assert.ok(Number(await sql(`select count(*) from public.client_assistant_usage where client_id is null;`)) >= 1, 'usage kept without the person');
        console.log('PASS account delete: the salon\'s ledger keeps the row without the client');

        await assertLiveFunctions(sql, { suite: 'test-client-assistant-isolated.cjs' });
        console.log('client assistant: ok');
    } finally {
        if (created) await docker(['rm', '--force', container]).catch(() => undefined);
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
