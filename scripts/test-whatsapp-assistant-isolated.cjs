// Integration fixture for 20261231130000_whatsapp_assistant («Запись через WhatsApp», AI assistant v4,
// docs/assistant/WHATSAPP_ASSISTANT.md). A disposable PostgreSQL with the tables the functions read, the live billing and
// platform-admin predicates, the client chat migrations it builds on, then this migration:
//   * four tables with RLS on and no client grants; every public function is service role only, SECURITY DEFINER with a
//     pinned search_path; anon and authenticated reach nothing;
//   * the platform kill switch: off = the webhook's messages are not taken (the old inbox keeps them);
//   * the salon toggle: owner or platform admin; turning on needs the client chat in the tariff; the link code is made
//     once and kept; status / salon lookups only while on and approved; the name search escapes LIKE wildcards;
//   * receive: routes (free text always, inbox commands and media only inside an assistant conversation), redelivery
//     answered as taken and stored once, a flood taken but not handled, a message past 24 hours closed unhandled;
//   * claim / begin_reply / finish: one message per number at a time, replies stored once, the 24-hour window, a retry
//     after a reply may have gone out only for "certainly nothing sent", the number and text scrubbed at the end;
//   * reserve: the shared client chat quota (site + WhatsApp in one counter), one in flight per number, 20 a day per number;
//   * drafts: exactly one of account / guest contact, claim once, double confirm, other numbers see nothing, cancel,
//     a late confirm settled from the booking receipt of the guest secret;
//   * forget (account deletion) and the retention sweep; the channel split of the super-admin card.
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

const container = `kezek-whatsapp-assistant-${randomUUID()}`;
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
const biz = { a: id(), b: id(), hidden: id() };
const owners = { a: id(), b: id(), hidden: id() };
const [manager, platformAdmin, account] = [id(), id(), id()];
const R = { owner: id(), manager: id(), superAdmin: id() };
const q = (value) => `'${String(value).replace(/'/g, "''")}'`;
const phone = (n) => createHash('sha256').update(`phone-${n}`).digest('hex');
let created = false;

const message = (n, overrides = {}) => ({
    message_id: `wamid.${n}.${randomUUID()}`, phone_hash: phone(1), sender: '+996555000111', kind: 'text', text: 'Хочу на стрижку',
    button_id: null, profile_name: 'Айгерим', provider_timestamp: new Date().toISOString(), route: 'assistant', ...overrides,
});
const receive = (messages) => json(`select public.whatsapp_assistant_receive(${q(JSON.stringify(messages))}::jsonb);`);
const claim = async (limit = 4) => JSON.parse(await svc(`select coalesce(json_agg(c), '[]') from public.whatsapp_assistant_claim(${limit}) c;`));
const begin = (lease, replies) => svc(`select public.whatsapp_assistant_begin_reply('${lease.id}', '${lease.lease_token}', ${q(JSON.stringify(replies))}::jsonb);`);
const finish = (lease, status, outcome, after = 0) =>
    svc(`select public.whatsapp_assistant_finish('${lease.id}', '${lease.lease_token}', '${status}', '${outcome}', ${after});`);
const inbox = async (messageId) => JSON.parse(await sql(`select row_to_json(i) from public.whatsapp_assistant_inbox i where message_id = ${q(messageId)};`) || 'null');
const reply = [{ messaging_product: 'whatsapp', to: '996555000111', type: 'text', text: { body: 'Ответ' } }];
const reserve = (b, hash = phone(1)) => json(`select public.whatsapp_assistant_reserve_message('${biz[b]}', '${hash}');`);
const settle = (usage, b, st = 'answered') =>
    svc(`select public.client_assistant_settle_message('${usage}', '${biz[b]}', '${st}', 10, 5, 0, 0, 1, null, 'claude-opus-5-5');`);
const toggle = (b, on, actor = owners[b]) => json(`select public.whatsapp_assistant_set_enabled('${biz[b]}', '${actor}', ${on});`);
const payload = JSON.stringify({ v: 1, kind: 'client', branch_id: id(), staff_id: id(), start_at: '2026-12-17T08:00:00Z',
    services: [{ service_id: id(), duration_min: 60 }] });
const contact = (secret = 'a'.repeat(64)) => JSON.stringify({ phone: '+996555000111', name: 'Айгерим', secret });
const createDraft = (hash = phone(1), who = null, b = 'a', secret) => json(`select public.whatsapp_assistant_create_draft('${biz[b]}', '${hash}',
    ${who ? `'${who}'` : 'null'}, ${q(payload)}::jsonb, '{}'::jsonb, ${who ? 'null' : `${q(contact(secret))}::jsonb`});`);
const draftRow = async (draft) => JSON.parse(await sql(`select row_to_json(d) from public.whatsapp_assistant_drafts d where id = '${draft}';`) || 'null');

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

        // The tables the client chat migrations and this one read (as test-client-assistant-isolated.cjs, plus the
        // salon's slug and approval).
        await sql(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema private;
            grant usage on schema public to anon, authenticated, service_role;
            create table auth.users(id uuid primary key, phone text, phone_confirmed_at timestamptz, deleted_at timestamptz);
            create type public.booking_status as enum ('hold', 'confirmed', 'paid', 'cancelled', 'no_show');
            create table public.businesses(id uuid primary key, owner_id uuid, tz text, name text, slug text, is_approved boolean);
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
                grace_days integer not null default 7);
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
        // Recreated by later migrations (20261231110000, 20261231120000): the live ones.
        await sql(liveFunctionSql('public.client_assistant_settings(uuid,uuid)'));
        await sql(liveFunctionSql('public.assistant_lapsed_clients(uuid,uuid,integer,integer)'));
        // update_billing_settings is recreated by this migration with create or replace: the live one first, so its grants
        // are the live ones (test-billing-isolated.cjs calls it with the kill switch key).
        await sql(liveFunctionSql('public.update_billing_settings(jsonb,uuid)'));
        await sql(read('20261231130000_whatsapp_assistant.sql'));

        await sql(`insert into auth.users(id) values ${[...Object.values(owners), manager, platformAdmin, account].map((u) => `('${u}')`).join(', ')};
            insert into public.businesses(id, owner_id, tz, name, slug, is_approved) values
                ('${biz.a}', '${owners.a}', 'Asia/Bishkek', 'Тестовый бизнес 1', 'test-1', true),
                ('${biz.b}', '${owners.b}', 'Asia/Bishkek', 'Салон 100% красоты', 'test-2', true),
                ('${biz.hidden}', '${owners.hidden}', 'Asia/Bishkek', 'Тестовый скрытый', 'test-3', false);
            insert into public.roles values ('${R.owner}', 'owner', 'business'), ('${R.manager}', 'manager', 'business'),
                ('${R.superAdmin}', 'super_admin', 'platform');
            insert into public.user_roles values ('${manager}', '${R.manager}', '${biz.a}');
            insert into public.user_global_roles values ('${platformAdmin}', '${R.superAdmin}');`);

        // ---------------------------------------------------------------- grants
        for (const table of ['whatsapp_assistant_inbox', 'whatsapp_assistant_contacts', 'whatsapp_assistant_conversations', 'whatsapp_assistant_drafts']) {
            const grants = await sql(`select coalesce(string_agg(grantee || ':' || privilege_type, ','), '') from information_schema.role_table_grants
                where table_name = '${table}' and grantee in ('anon', 'authenticated', 'PUBLIC');`);
            assert.equal(grants, '', `${table}: no client grants`);
            assert.equal(await sql(`select relrowsecurity from pg_class where oid = 'public.${table}'::regclass;`), 't', `${table}: RLS on`);
            await fails(`set role authenticated; select * from public.${table};`, /permission denied/);
        }
        const fns = (await sql(`select string_agg(p.oid::regprocedure::text, '|' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and (p.proname like 'whatsapp\\_assistant\\_%' or p.proname = 'client_assistant_channel_usage');`)).split('|');
        assert.equal(fns.length, 19, 'nineteen public functions');
        for (const fn of fns) {
            const access = await sql(`select has_function_privilege('anon', '${fn}', 'execute') || ',' || has_function_privilege('authenticated', '${fn}', 'execute')
                || ',' || has_function_privilege('service_role', '${fn}', 'execute');`);
            assert.equal(access, 'false,false,true', `${fn}: service role only`);
        }
        const definers = await sql(`select string_agg(p.proname || ':' || p.prosecdef || ':' || coalesce(array_to_string(p.proconfig, ';'), ''), '|' order by p.proname)
            from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('public', 'private') and (p.proname like 'whatsapp\\_assistant\\_%' or p.proname = 'client_assistant_channel_usage')
              and p.proname <> 'whatsapp_assistant_service_guard';`);
        for (const entry of definers.split('|')) assert.match(entry, /:true:search_path=pg_catalog, public(;statement_timeout=4s)?$/, `definer with pinned path: ${entry}`);
        for (const role of ['anon', 'authenticated']) {
            await fails(`set role ${role}; select public.whatsapp_assistant_receive('[]'::jsonb);`, /permission denied/);
            await fails(`set role ${role}; select public.whatsapp_assistant_reserve_message('${biz.a}', '${phone(1)}');`, /permission denied/);
        }
        // A definer function called by a role that slipped past the grants still refuses.
        await fails(`grant execute on function public.whatsapp_assistant_claim(integer) to authenticated; set role authenticated;
            select * from public.whatsapp_assistant_claim(1);`, /WHATSAPP_ASSISTANT_FORBIDDEN/);
        await sql(`revoke execute on function public.whatsapp_assistant_claim(integer) from authenticated;`);
        console.log('PASS grants: tables closed, service role only, definer functions with a pinned search_path, guard inside');

        // ---------------------------------------------------------------- kill switch and the salon toggle
        assert.equal(await sql(`select whatsapp_assistant_enabled from public.billing_settings;`), 'f', 'platform switch off by default');
        assert.equal(await sql(`select count(*) from public.businesses where whatsapp_assistant_enabled;`), '0', 'salons off by default');
        assert.deepEqual(await receive([message(1)]), [], 'switch off: nothing is taken, the old inbox keeps it');
        assert.equal(await sql(`select count(*) from public.whatsapp_assistant_inbox;`), '0');

        await fails(`set role service_role; select public.whatsapp_assistant_set_enabled('${biz.a}', '${manager}', true);`, /CLIENT_ASSISTANT_FORBIDDEN/, 'a manager cannot');
        await fails(`set role service_role; select public.whatsapp_assistant_set_enabled('${biz.a}', '${owners.b}', true);`, /CLIENT_ASSISTANT_FORBIDDEN/, 'another owner cannot');
        await sql(`update public.billing_settings set client_assistant_prelaunch_quota = 0;`);
        await fails(`set role service_role; select public.whatsapp_assistant_set_enabled('${biz.a}', '${owners.a}', true);`, /WHATSAPP_ASSISTANT_NOT_IN_PLAN/,
            'turning on needs the client chat in the tariff');
        await sql(`update public.billing_settings set client_assistant_prelaunch_quota = 100;`);
        let s = await toggle('a', true);
        assert.match(s.code, /^[a-z2-9]{6}$/, 'a link code is made');
        assert.deepEqual([s.enabled, s.in_plan, s.global, s.available], [true, true, false, false], 'on, but the platform switch is off');
        const code = s.code;
        assert.equal((await toggle('a', false, platformAdmin)).enabled, false, 'a platform admin may switch it');
        assert.equal((await toggle('a', true)).code, code, 'the code is kept');
        assert.equal((await toggle('b', true)).enabled, true);
        await sql(`update public.businesses set whatsapp_assistant_enabled = true, whatsapp_code = 'hidd3n' where id = '${biz.hidden}';`);
        assert.equal((await json(`select public.whatsapp_assistant_status('${biz.a}');`)).available, false, 'not available while the platform switch is off');
        await sql(`update public.billing_settings set whatsapp_assistant_enabled = true;`);
        assert.deepEqual(await json(`select public.whatsapp_assistant_status('${biz.a}');`), { global: true, enabled: true, available: true, code });
        assert.equal((await json(`select public.whatsapp_assistant_status('${biz.hidden}');`)).available, false, 'an unapproved salon is never offered');
        console.log('PASS switches: platform off by default, owner or platform admin, tariff needed, code kept');

        // ---------------------------------------------------------------- salons by code and by name
        assert.deepEqual(await json(`select public.whatsapp_assistant_salon_by_code('${code}');`), { biz_id: biz.a, slug: 'test-1', name: 'Тестовый бизнес 1', code });
        assert.equal(await svc(`select public.whatsapp_assistant_salon_by_code('hidd3n') is null;`), 't', 'unapproved: no salon');
        assert.equal(await svc(`select public.whatsapp_assistant_salon_by_code('BAD!') is null;`), 't');
        assert.deepEqual((await json(`select public.whatsapp_assistant_search_salons('тестовый');`)).map((x) => x.code), [code], 'by name, approved and on only');
        assert.deepEqual(await json(`select public.whatsapp_assistant_search_salons('%');`), [], 'one character: nothing');
        assert.deepEqual((await json(`select public.whatsapp_assistant_search_salons('100%');`)).length, 1, 'a % in the name is literal');
        assert.deepEqual(await json(`select public.whatsapp_assistant_search_salons('_%');`), [], 'wildcards are escaped');
        await toggle('b', false);
        assert.equal(await svc(`select public.whatsapp_assistant_salon('${biz.b}') is null;`), 't', 'off: no salon');
        await toggle('b', true);
        console.log('PASS lookups: by code and by escaped name, only salons that are on and approved');

        // ---------------------------------------------------------------- receive: routes, redelivery, flood, old messages
        const m1 = message(1);
        assert.deepEqual(await receive([m1, message(2, { route: 'command', text: 'да', phone_hash: phone(2), sender: '+996555000222' })]), [m1.message_id],
            'free text taken; an inbox command of a number outside an assistant conversation stays with the inbox');
        assert.deepEqual(await receive([m1]), [m1.message_id], 'a redelivery is answered as taken');
        assert.equal(await sql(`select count(*) from public.whatsapp_assistant_inbox where message_id = ${q(m1.message_id)};`), '1', 'and stored once');
        await sql(`insert into public.whatsapp_assistant_contacts(phone_hash, biz_id, last_inbound_at) values ('${phone(2)}', '${biz.a}', now() - interval '1 hour');`);
        const command = message(3, { route: 'command', text: 'да', phone_hash: phone(2), sender: '+996555000222' });
        assert.deepEqual(await receive([command]), [command.message_id], 'inside an assistant conversation the assistant takes commands too');
        await sql(`update public.whatsapp_assistant_contacts set opted_out_at = now() where phone_hash = '${phone(2)}';`);
        const afterStop = message(4, { route: 'other', kind: 'other', text: null, phone_hash: phone(2), sender: '+996555000222' });
        assert.deepEqual(await receive([afterStop]), [], 'after STOP media goes back to the inbox');
        const old = message(5, { phone_hash: phone(3), sender: '+996555000333', provider_timestamp: new Date(Date.now() - 25 * 3600e3).toISOString() });
        await receive([old]);
        const oldRow = await inbox(old.message_id);
        assert.deepEqual([oldRow.status, oldRow.outcome, oldRow.sender, oldRow.message_text], ['expired', 'window_closed', null, null], 'past 24 hours: closed, nothing kept');
        const flood = Array.from({ length: 11 }, (_, i) => message(100 + i, { phone_hash: phone(4), sender: '+996555000444' }));
        for (const m of flood) await receive([m]);
        const last = await inbox(flood[10].message_id);
        assert.deepEqual([last.status, last.outcome, last.sender], ['ignored', 'flood', null], 'the 11th message a minute is taken but not handled');
        await fails(`set role service_role; select public.whatsapp_assistant_receive('[{"message_id":"x"}]'::jsonb);`, /WHATSAPP_ASSISTANT_ARGUMENT_INVALID/);
        await fails(`set role service_role; select public.whatsapp_assistant_receive(${q(JSON.stringify([message(6, { sender: '996555000111' })]))}::jsonb);`,
            /WHATSAPP_ASSISTANT_ARGUMENT_INVALID/, 'a sender must be E.164');
        console.log('PASS receive: routes, redelivery once, STOP, 24 hours, flood');

        // ---------------------------------------------------------------- claim, begin_reply, finish
        await sql(`delete from public.whatsapp_assistant_inbox where phone_hash <> '${phone(1)}';`);
        const m1b = message(7);
        await receive([m1b]);
        let leases = await claim();
        assert.deepEqual(leases.map((l) => l.id).length, 1, 'one message per number at a time');
        let lease = leases[0];
        assert.equal(lease.sender, '+996555000111');
        assert.equal(lease.attempts, 1);
        assert.deepEqual(await claim(), [], 'the next message of the number waits for this one');
        assert.deepEqual(JSON.parse(await begin(lease, reply)), reply, 'replies stored');
        await fails(`set role service_role; select public.whatsapp_assistant_begin_reply('${lease.id}', '${lease.lease_token}', ${q(JSON.stringify(reply))}::jsonb);`,
            /WHATSAPP_ASSISTANT_REPLY_STARTED/, 'begun once');
        await fails(`set role service_role; select public.whatsapp_assistant_finish('${lease.id}', '${id()}', 'done', 'replied', 0);`, /WHATSAPP_ASSISTANT_LEASE_LOST/);
        // A rate limit on the first send: nothing went out, the stored replies are sent later, the model is not asked again.
        await finish(lease, 'retry', 'provider_rate_limited', 30);
        let row = await inbox(m1.message_id);
        assert.deepEqual([row.status, row.reply_started_at, row.sender !== null], ['pending', null, true], 'back in the queue, still with the number');
        assert.deepEqual(row.replies, reply, 'with the stored replies');
        await sql(`update public.whatsapp_assistant_inbox set available_at = now() where id = '${lease.id}';`);
        lease = (await claim())[0];
        assert.deepEqual(lease.replies, reply, 'the retry carries the stored replies');
        assert.deepEqual(JSON.parse(await begin(lease, [{ ...reply[0], text: { body: 'другой' } }])), reply, 'the stored replies win');
        await finish(lease, 'retry', 'provider_outcome_unknown', 30);
        row = await inbox(m1.message_id);
        assert.deepEqual([row.status, row.sender, row.message_text, row.profile_name, row.replies], ['ambiguous', null, null, null, null],
            'a send that may have gone out is never repeated; the number and text are scrubbed');
        lease = (await claim())[0];
        assert.equal(lease.sender, '+996555000111', 'the next message of the number');
        await finish(lease, 'retry', 'client_busy', 30);
        assert.equal((await inbox(m1b.message_id)).status, 'pending', 'a retry before any reply goes back');
        await sql(`update public.whatsapp_assistant_inbox set available_at = now(), provider_timestamp = now() - interval '23 hours 56 minutes' where message_id = ${q(m1b.message_id)};`);
        await sql(`update public.whatsapp_assistant_inbox set provider_timestamp = now() - interval '23 hours 45 minutes' where message_id = ${q(m1b.message_id)};`);
        lease = (await claim())[0];
        await sql(`update public.whatsapp_assistant_inbox set provider_timestamp = now() - interval '23 hours 56 minutes' where id = '${lease.id}';`);
        assert.equal(await begin(lease, reply), '', 'outside the 24-hour window: no reply (null)');
        await finish(lease, 'ignored', 'window_closed');
        row = await inbox(m1b.message_id);
        assert.deepEqual([row.status, row.sender], ['ignored', null]);
        const late = message(8, { provider_timestamp: new Date(Date.now() - 23.9 * 3600e3).toISOString() });
        await receive([late]);
        assert.deepEqual(await claim(), [], 'a message near the end of the window is closed at claim');
        assert.equal((await inbox(late.message_id)).status, 'expired');
        const tired = message(9);
        await receive([tired]);
        for (let i = 0; i < 5; i += 1) {
            await sql(`update public.whatsapp_assistant_inbox set available_at = now() where message_id = ${q(tired.message_id)};`);
            const l = (await claim())[0];
            await finish(l, 'retry', 'reserve_unavailable', 15);
        }
        row = await inbox(tired.message_id);
        assert.deepEqual([row.status, row.outcome, row.attempts], ['failed', 'attempts_exhausted', 5], 'five attempts at most');
        console.log('PASS worker leases: one per number, replies once, 24-hour window, safe retries, scrubbed at the end');

        // ---------------------------------------------------------------- reserve: one quota for the site and WhatsApp
        const r1 = await reserve('a');
        assert.equal(r1.allowed, true);
        assert.equal(await sql(`select channel || ':' || (client_id is null) || ':' || phone_hash from public.client_assistant_usage where id = '${r1.usage_id}';`),
            `whatsapp:true:${phone(1)}`, 'a WhatsApp row: no account, the number hash');
        assert.deepEqual(await reserve('b'), { allowed: false, reason: 'client_busy' }, 'one message in flight per number, across salons');
        assert.equal(await settle(r1.usage_id, 'a'), 't', 'settled through the client chat settle');
        assert.deepEqual(await reserve('hidden'), { allowed: false, reason: 'disabled' }, 'an unapproved salon');
        await sql(`update public.billing_settings set whatsapp_assistant_enabled = false;`);
        assert.deepEqual(await reserve('a'), { allowed: false, reason: 'disabled' }, 'the kill switch stops the next message');
        await sql(`update public.billing_settings set whatsapp_assistant_enabled = true;`);
        await sql(`insert into public.client_assistant_usage(biz_id, channel, phone_hash, status) select '${biz.b}', 'whatsapp', '${phone(5)}', 'answered' from generate_series(1, 20);`);
        assert.deepEqual(await reserve('a', phone(5)), { allowed: false, reason: 'client_day' }, '20 messages a day per number, all salons');
        await sql(`insert into public.client_assistant_usage(biz_id, client_id, status) select '${biz.a}', '${owners.b}', 'answered' from generate_series(1, 98);`);
        assert.deepEqual(await json(`select public.client_assistant_channel_usage('${biz.a}');`), { web: 98, whatsapp: 1 }, 'the super-admin split');
        const hundredth = await reserve('a', phone(6));
        assert.equal(hundredth.allowed, true, 'the 100th message of the month (site and WhatsApp together)');
        await settle(hundredth.usage_id, 'a');
        assert.deepEqual(await reserve('a', phone(7)), { allowed: false, reason: 'quota' }, 'the shared quota');
        assert.equal((await json(`select public.whatsapp_assistant_status('${biz.a}');`)).available, false, 'exhausted: no WhatsApp button');
        await sql(`update public.client_assistant_usage set created_at = now() - interval '40 days' where biz_id = '${biz.a}';`);
        console.log('PASS reserve: shared quota, one in flight per number, 20 a day, kill switch, channel split');

        // ---------------------------------------------------------------- drafts
        await fails(`set role service_role; select public.whatsapp_assistant_create_draft('${biz.a}', '${phone(1)}', null, ${q(payload)}::jsonb, '{}'::jsonb, null);`,
            /WHATSAPP_ASSISTANT_ARGUMENT_INVALID/, 'a guest draft needs the contact');
        await fails(`set role service_role; select public.whatsapp_assistant_create_draft('${biz.a}', '${phone(1)}', '${account}', ${q(payload)}::jsonb, '{}'::jsonb, ${q(contact())}::jsonb);`,
            /WHATSAPP_ASSISTANT_ARGUMENT_INVALID/, 'not both');
        await fails(`set role service_role; select public.whatsapp_assistant_create_draft('${biz.hidden}', '${phone(1)}', '${account}', ${q(payload)}::jsonb, '{}'::jsonb, null);`,
            /WHATSAPP_ASSISTANT_DISABLED/);
        const secret = 'b'.repeat(64);
        const guest = await createDraft(phone(1), null, 'a', secret);
        assert.equal((await json(`select public.whatsapp_assistant_claim_draft('${guest.id}', '${phone(2)}');`)).outcome, 'not_found', 'another number sees nothing');
        const claimed = await json(`select public.whatsapp_assistant_claim_draft('${guest.id}', '${phone(1)}');`);
        assert.deepEqual([claimed.outcome, claimed.retry, claimed.contact.secret, claimed.client_id], ['claimed', false, secret, null]);
        assert.equal((await json(`select public.whatsapp_assistant_claim_draft('${guest.id}', '${phone(1)}');`)).outcome, 'busy', 'a second press while booking');
        assert.equal((await json(`select public.whatsapp_assistant_cancel_draft('${guest.id}', '${phone(1)}');`)).outcome, 'busy');
        const booking = id();
        await sql(`insert into public.bookings(id, biz_id) values ('${booking}', '${biz.a}');`);
        assert.equal((await json(`select public.whatsapp_assistant_finish_draft('${guest.id}', '${phone(1)}', '${booking}');`)).outcome, 'confirmed');
        assert.equal((await draftRow(guest.id)).contact, null, 'the guest contact goes once booked');
        assert.deepEqual(await json(`select public.whatsapp_assistant_claim_draft('${guest.id}', '${phone(1)}');`),
            { outcome: 'confirmed', booking_id: booking, biz_id: biz.a, client_id: null, summary: {} }, 'a double press: the same booking');
        const mine = await createDraft(phone(1), account);
        await json(`select public.whatsapp_assistant_claim_draft('${mine.id}', '${phone(1)}');`);
        assert.equal((await json(`select public.whatsapp_assistant_finish_draft('${mine.id}', '${phone(1)}', null);`)).outcome, 'released', 'slot taken: released');
        assert.equal((await json(`select public.whatsapp_assistant_cancel_draft('${mine.id}', '${phone(1)}');`)).outcome, 'cancelled');
        const open1 = await createDraft();
        const open2 = await createDraft(phone(1), null, 'b');
        assert.equal(await svc(`select public.whatsapp_assistant_cancel_open_drafts('${phone(1)}', '${biz.a}');`), '1', 'a bare «отмена»: this salon only');
        assert.equal((await draftRow(open2.id)).status, 'proposed');
        assert.equal(await svc(`select public.whatsapp_assistant_cancel_open_drafts('${phone(1)}', null);`), '1', 'STOP: all salons');
        assert.equal((await draftRow(open1.id)).status, 'cancelled');
        const lapsed = await createDraft();
        await sql(`update public.whatsapp_assistant_drafts set expires_at = now() - interval '1 minute' where id = '${lapsed.id}';`);
        assert.equal((await json(`select public.whatsapp_assistant_claim_draft('${lapsed.id}', '${phone(1)}');`)).outcome, 'expired');
        // A confirm that never finished: the booking command's receipt of the guest secret settles it.
        const stuckSecret = 'c'.repeat(64);
        const stuck = await createDraft(phone(1), null, 'a', stuckSecret);
        await json(`select public.whatsapp_assistant_claim_draft('${stuck.id}', '${phone(1)}');`);
        const stuckBooking = id();
        await sql(`insert into public.bookings(id, biz_id) values ('${stuckBooking}', '${biz.a}');
            insert into public.booking_creation_requests(request_id, caller_hash, payload_hash, booking_id)
            values ('${stuck.id}', encode(sha256(convert_to('guest:${stuckSecret}', 'UTF8')), 'hex'), 'x', '${stuckBooking}');
            update public.whatsapp_assistant_drafts set claimed_at = now() - interval '11 minutes' where id = '${stuck.id}';`);
        await svc(`select public.whatsapp_assistant_sweep(500);`);
        const settled = await draftRow(stuck.id);
        assert.deepEqual([settled.status, settled.booking_id, settled.contact], ['confirmed', stuckBooking, null], 'settled from the receipt');
        console.log('PASS drafts: one identity, claim once, double press, release, cancel, STOP, settled from the receipt');

        // ---------------------------------------------------------------- forget and sweep
        await sql(`insert into public.whatsapp_assistant_contacts(phone_hash, biz_id) values ('${phone(1)}', '${biz.a}') on conflict do nothing;
            insert into public.whatsapp_assistant_conversations(phone_hash, biz_id, messages) values ('${phone(1)}', '${biz.a}', '[{"role":"user","content":"x"}]');`);
        const open3 = await createDraft();
        const forgotten = Number(await svc(`select public.whatsapp_assistant_forget(array['${phone(1)}']);`));
        assert.ok(forgotten >= 3, 'conversation, contact and drafts');
        assert.equal(await sql(`select count(*) from public.whatsapp_assistant_conversations where phone_hash = '${phone(1)}';`), '0');
        assert.equal(await sql(`select count(*) from public.whatsapp_assistant_contacts where phone_hash = '${phone(1)}';`), '0');
        assert.equal(await draftRow(open3.id), null);
        assert.equal(await sql(`select count(*) from public.client_assistant_usage where phone_hash = '${phone(1)}' and status <> 'reserved';`), '0', 'the ledger keeps the count, not the number');
        assert.equal(await sql(`select count(*) from public.whatsapp_assistant_inbox where phone_hash = '${phone(1)}' and (sender is not null or message_text is not null)
            and status not in ('pending', 'processing');`), '0', 'no handled text of the number is left');
        await fails(`set role service_role; select public.whatsapp_assistant_forget(array['not-a-hash']);`, /WHATSAPP_ASSISTANT_ARGUMENT_INVALID/);

        await sql(`insert into public.whatsapp_assistant_conversations(phone_hash, biz_id, updated_at) values ('${phone(8)}', '${biz.a}', now() - interval '8 days');
            insert into public.whatsapp_assistant_contacts(phone_hash, last_inbound_at) values ('${phone(8)}', now() - interval '181 days');
            update public.whatsapp_assistant_inbox set completed_at = now() - interval '31 days' where completed_at is not null;
            update public.whatsapp_assistant_drafts set created_at = now() - interval '31 days' where status in ('confirmed', 'cancelled', 'expired');`);
        assert.ok(Number(await svc(`select public.whatsapp_assistant_sweep(500);`)) > 0);
        assert.equal(await sql(`select count(*) from public.whatsapp_assistant_conversations where phone_hash = '${phone(8)}';`), '0', 'conversations: 7 days');
        assert.equal(await sql(`select count(*) from public.whatsapp_assistant_contacts where phone_hash = '${phone(8)}';`), '0', 'contacts: 180 days');
        assert.equal(await sql(`select count(*) from public.whatsapp_assistant_inbox where completed_at is not null;`), '0', 'handled inbox rows: 30 days');
        assert.equal(await sql(`select count(*) from public.whatsapp_assistant_drafts where status in ('confirmed', 'cancelled', 'expired');`), '0', 'finished drafts: 30 days');
        console.log('PASS privacy: forget by number hash, retention sweep');

        // ---------------------------------------------------------------- deletions
        await sql(`delete from public.businesses where id = '${biz.b}';`);
        assert.equal(await sql(`select count(*) from public.whatsapp_assistant_drafts where biz_id = '${biz.b}';`), '0', 'a deleted salon takes its drafts');
        await sql(`delete from auth.users where id = '${account}';`);
        assert.equal(await sql(`select count(*) from public.whatsapp_assistant_drafts where client_id = '${account}';`), '0', 'a deleted account takes its drafts');
        console.log('PASS deletions: salon and account cascade');

        await assertLiveFunctions(sql, { suite: 'test-whatsapp-assistant-isolated.cjs' });
        console.log('whatsapp assistant: ok');
    } finally {
        if (created) await docker(['rm', '--force', container]).catch(() => undefined);
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
