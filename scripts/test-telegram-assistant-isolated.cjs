// Integration fixture for 20261231150000_telegram_assistant («Запись через Telegram», docs/assistant/TELEGRAM_ASSISTANT.md):
// the booking assistant of 20261231130000 gains a channel. A disposable PostgreSQL, the migrations it builds on, then this one:
//   * grants: the nine recreated functions and the new ones are service role only again, SECURITY DEFINER with a pinned
//     search_path, one overload each, their grants and settings equal to what they were before the migration;
//   * the live WhatsApp calls (no channel argument) answer exactly as before the migration;
//   * channel isolation: a worker claims only its own channel, a platform switch closes only its own queue, the business
//     toggles are separate, the monthly quota is one for the site, WhatsApp and Telegram;
//   * receive: private-chat updates by route, duplicates, the switch, STOP, media, strangers' contacts, flood, bad input;
//   * order: one person's queue by update_id, one at a time;
//   * guests: contact_required, the shared number only on the sender's own latest draft that asked for it, never twice, never
//     late, never across people or channels; an account is asked only when it has no number (20261231670000); cancel and STOP;
//   * forget and the sweep take Telegram rows; the search by name drops the generic words of docs/GLOSSARY.md.
// Synthetic data only; no Supabase connection.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { assertLiveFunctions, bookingChatCompletionSql, installInCatalog, liveFunctionSql } = require('./lib/live-schema.cjs');
const { visitorTriggerSql } = require('./lib/visitor-drafts.cjs');

const migrations = path.join(__dirname, '..', 'supabase', 'migrations');
const read = (file) => fs.readFileSync(path.join(migrations, file), 'utf8').replace(/\r/g, '');

const container = `kezek-telegram-assistant-${randomUUID()}`;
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
const biz = { a: id(), b: id() };
const owners = { a: id(), b: id() };
const [manager, account] = [id(), id()];
const R = { owner: id(), manager: id(), superAdmin: id() };
const q = (value) => `'${String(value).replace(/'/g, "''")}'`;
const hash = (n) => createHash('sha256').update(`person-${n}`).digest('hex');
let created = false;
let seq = 1000;

const update = (n, overrides = {}) => {
    seq += 1;
    return {
        message_id: `tg:42:${seq}`, provider_seq: seq, phone_hash: hash(n), sender: `tg:${9000 + n}`, kind: 'text', text: 'Хочу на стрижку',
        button_id: null, profile_name: 'Айгерим', provider_timestamp: new Date().toISOString(), route: 'conversation', ...overrides,
    };
};
const receive = async (message) => (await json(`select public.telegram_assistant_receive(${q(JSON.stringify(message))}::jsonb);`)).outcome;
const claim = async (channel = 'telegram', limit = 10) => JSON.parse(await svc(`select coalesce(json_agg(c), '[]') from public.whatsapp_assistant_claim(${limit}${channel === null ? '' : `, '${channel}'`}) c;`));
const finish = (lease, status = 'done', outcome = 'replied', after = 0) =>
    svc(`select public.whatsapp_assistant_finish('${lease.id}', '${lease.lease_token}', '${status}', '${outcome}', ${after});`);
const row = async (messageId) => JSON.parse(await sql(`select row_to_json(i) from public.whatsapp_assistant_inbox i where message_id = ${q(messageId)};`) || 'null');
const draftRow = async (draft) => JSON.parse(await sql(`select row_to_json(d) from public.whatsapp_assistant_drafts d where id = '${draft}';`) || 'null');
const payload = JSON.stringify({ v: 1, kind: 'client', branch_id: id(), staff_id: id(), start_at: '2026-12-17T08:00:00Z', services: [{ service_id: id(), duration_min: 60 }] });
const summary = JSON.stringify({ client: { name: 'Айгерим', new: true }, service: 'Стрижка' });
const contact = (phone = '+996555000111', secret = 'a'.repeat(64)) => ({ phone, name: 'Айгерим', secret });
const draft = (n, { who = null, b = 'a', number = null, channel = 'telegram' } = {}) => json(`select public.whatsapp_assistant_create_draft('${biz[b]}', '${hash(n)}',
    ${who ? `'${who}'` : 'null'}, ${q(payload)}::jsonb, ${q(summary)}::jsonb, ${number ? `${q(JSON.stringify(number))}::jsonb` : 'null'}${channel === null ? '' : `, '${channel}'`});`);
const press = (draftId, n) => json(`select public.whatsapp_assistant_claim_draft('${draftId}', '${hash(n)}');`);
/** Every contact is a message of its own; the same `message` = the worker handling it again. */
const share = (n, value = contact(), message = id()) => json(`select public.telegram_assistant_share_contact('${hash(n)}', ${q(JSON.stringify(value))}::jsonb, '${message}');`);
const reserve = (b, n, channel) => json(`select public.whatsapp_assistant_reserve_message('${biz[b]}', '${hash(n)}'${channel ? `, '${channel}'` : ''});`);
const settle = (usage, b) => svc(`select public.client_assistant_settle_message('${usage}', '${biz[b]}', 'answered', 10, 5, 0, 0, 1, null, 'claude-opus-5-5');`);
const talk = (n, b = 'a', ago = '1 minute') => sql(`insert into public.whatsapp_assistant_contacts(phone_hash, biz_id, last_inbound_at)
    values ('${hash(n)}', ${b ? `'${biz[b]}'` : 'null'}, now() - interval '${ago}') on conflict (phone_hash) do update
    set biz_id = excluded.biz_id, last_inbound_at = excluded.last_inbound_at, opted_out_at = null;`);

const RECREATED = ['whatsapp_assistant_claim', 'whatsapp_assistant_salon_by_code', 'whatsapp_assistant_salon', 'whatsapp_assistant_status',
    'whatsapp_assistant_settings', 'whatsapp_assistant_set_enabled', 'whatsapp_assistant_reserve_message', 'whatsapp_assistant_create_draft',
    'whatsapp_assistant_choose_salons'];
/** Who may call a function and how it runs, by name: compared before and after the migration. */
const surface = async () => JSON.parse(await sql(`select json_object_agg(n.nspname || '.' || p.proname, json_build_object(
        'overloads', (select count(*) from pg_proc o where o.proname = p.proname and o.pronamespace = p.pronamespace),
        'public', exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0),
        'anon', has_function_privilege('anon', p.oid, 'execute'), 'authenticated', has_function_privilege('authenticated', p.oid, 'execute'),
        'service', has_function_privilege('service_role', p.oid, 'execute'), 'definer', p.prosecdef, 'volatile', p.provolatile, 'config', p.proconfig,
        'owner', pg_get_userbyid(p.proowner), 'commented', obj_description(p.oid, 'pg_proc') is not null) order by p.proname)
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and (p.proname like '%whatsapp\\_assistant\\_%' or p.proname like '%telegram\\_assistant\\_%'
        or p.proname like 'booking\\_chat\\_%' or p.proname in ('client_assistant_channel_usage', 'update_billing_settings', 'salon_name_words'));`));
/** The calls of the live WhatsApp code, without a channel: their answers must not change with the migration. */
const whatsAppAnswers = async (n) => {
    const at = (value) => ({ ...value, usage_id: undefined, id: undefined, expires_at: undefined });
    const code = await sql(`select whatsapp_code from public.businesses where id = '${biz.a}';`);
    const answers = {
        settings: await json(`select public.whatsapp_assistant_settings('${biz.a}', '${owners.a}');`),
        toggled: await json(`select public.whatsapp_assistant_set_enabled('${biz.a}', '${owners.a}', true);`),
        status: await json(`select public.whatsapp_assistant_status('${biz.a}');`),
        byCode: await json(`select public.whatsapp_assistant_salon_by_code('${code}');`),
        salon: await json(`select public.whatsapp_assistant_salon('${biz.a}');`),
        list: await json(`select public.whatsapp_assistant_choose_salons('${hash(n)}', null, '${biz.b}', null);`),
    };
    const reserved = await json(`select public.whatsapp_assistant_reserve_message('${biz.a}', '${hash(n)}');`);
    answers.reserved = at(reserved);
    await settle(reserved.usage_id, 'a');
    await fails(`set role service_role; select public.whatsapp_assistant_create_draft('${biz.a}', '${hash(n)}', null, '{}'::jsonb, '{}'::jsonb, null);`,
        /WHATSAPP_ASSISTANT_ARGUMENT_INVALID/, 'WhatsApp: an account or a number, always');
    const proposal = await draft(n, { number: contact(), channel: null });
    const claimed = await press(proposal.id, n);
    answers.claimed = { ...claimed, payload: undefined };
    await svc(`select public.whatsapp_assistant_cancel_open_drafts('${hash(n)}', null);`);
    const wa = { message_id: `wamid.${randomUUID()}`, phone_hash: hash(n), sender: '+996555000111', kind: 'text', text: 'Запись', button_id: null,
        code, profile_name: 'Айгерим', provider_timestamp: new Date().toISOString(), route: 'code' };
    answers.taken = (await json(`select public.whatsapp_assistant_receive(${q(JSON.stringify([wa]))}::jsonb);`)).length;
    const leases = await claim(null);
    answers.leases = leases.map((lease) => ({ ...lease, id: undefined, lease_token: undefined, provider_timestamp: undefined }));
    for (const lease of leases) await finish(lease);
    return JSON.parse(JSON.stringify(answers).replaceAll(hash(n), 'HASH'));
};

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

        // The tables the migrations read (as test-whatsapp-assistant-isolated.cjs).
        await sql(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema private;
            grant usage on schema public to anon, authenticated, service_role;
            create table auth.users(id uuid primary key, phone text, phone_confirmed_at timestamptz, deleted_at timestamptz);
            create type public.booking_status as enum ('hold', 'confirmed', 'paid', 'cancelled', 'no_show');
            create table public.businesses(id uuid primary key, owner_id uuid, tz text, name text, slug text, is_approved boolean, address text);
            create table public.branches(id uuid primary key, biz_id uuid, name text, address text, is_active boolean default true, created_at timestamptz default now());
            create table public.roles(id uuid primary key, key text, scope text);
            create table public.user_roles(user_id uuid, role_id uuid, biz_id uuid);
            create table public.user_global_roles(user_id uuid, role_id uuid);
            create table public.super_admins_legacy(user_id uuid);
            create table public.profiles(id uuid primary key, full_name text, phone text, whatsapp_phone text, whatsapp_verified boolean default false);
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
        await sql(['public.normalize_booking_phone(text)', 'public.finance_is_platform_admin(uuid)', 'public.finance_can_manage_business(uuid,uuid)',
            'private.billing_launched()', 'private.billing_tz(uuid)', 'private.business_effective_plan(uuid)', 'private.report_client_keys(uuid)'].map(liveFunctionSql).join('\n'));
        await sql(read('20261230090000_assistant_quota.sql'));
        await sql(read('20261231090000_assistant_booking_drafts.sql'));
        await sql(read('20261231100000_client_assistant.sql'));
        await sql(liveFunctionSql('public.client_assistant_settings(uuid,uuid)'));
        await sql(liveFunctionSql('public.assistant_lapsed_clients(uuid,uuid,integer,integer)'));
        await sql(liveFunctionSql('public.update_billing_settings(jsonb,uuid)'));
        await sql(read('20261231130000_whatsapp_assistant.sql'));
        await sql(read('20261231140000_whatsapp_assistant_salon_choice.sql'));
        await sql(`insert into auth.users(id) values ${[...Object.values(owners), manager, account].map((u) => `('${u}')`).join(', ')};
            insert into public.businesses(id, owner_id, tz, name, slug, is_approved) values
                ('${biz.a}', '${owners.a}', 'Asia/Bishkek', 'Тестовый бизнес 1', 'test-1', true), ('${biz.b}', '${owners.b}', 'Asia/Bishkek', 'Тестовый бизнес 2', 'test-2', true);
            insert into public.roles values ('${R.owner}', 'owner', 'business'), ('${R.manager}', 'admin', 'business') /* the role manager is retired (20261231330100): this person holds admin */, ('${R.superAdmin}', 'super_admin', 'platform');
            insert into public.user_roles values ('${manager}', '${R.manager}', '${biz.a}');
            update public.billing_settings set client_assistant_prelaunch_quota = 100, whatsapp_assistant_enabled = true;`);
        for (const b of ['a', 'b']) await svc(`select public.whatsapp_assistant_set_enabled('${biz[b]}', '${owners[b]}', true);`);
        const before = { surface: await surface(), answers: await whatsAppAnswers(1) };
        await sql(`delete from public.client_assistant_usage;`);

        await sql(read('20261231150000_telegram_assistant.sql'));
        await sql(read('20261231370000_client_assistant_guests.sql'));
        await installInCatalog(sql);
        await sql(bookingChatCompletionSql(3));
        await sql(visitorTriggerSql(read, ['assistant_booking_drafts', 'whatsapp_assistant_drafts']));
        // 20261231670000: an account without a number for the business to call is asked for one too. 20261231920000: two more settings.
        await sql(['private.client_contact_phone(uuid)', 'public.whatsapp_assistant_claim_draft(uuid,text)',
            'public.telegram_assistant_share_contact(text,jsonb,uuid)', 'public.update_billing_settings(jsonb,uuid)'].map(liveFunctionSql).join('\n'));

        // ---------------------------------------------------------------- grants, restored on every recreated function
        const after = await surface();
        for (const [name, was] of Object.entries(before.surface)) assert.deepEqual(after[name], was, `${name}: the same callers, owner and settings as before`);
        for (const name of RECREATED) {
            const { overloads, public: everyone, anon, authenticated, service, definer, commented } = after[`public.${name}`];
            assert.deepEqual({ overloads, everyone, anon, authenticated, service, definer, commented },
                { overloads: 1, everyone: false, anon: false, authenticated: false, service: true, definer: true, commented: true }, name);
        }
        for (const name of ['public.telegram_assistant_receive', 'public.telegram_assistant_share_contact']) {
            assert.deepEqual([after[name].public, after[name].anon, after[name].authenticated, after[name].service, after[name].definer], [false, false, false, true, true], name);
            assert.equal(after[name].config[0], 'search_path=pg_catalog, public', name);
        }
        for (const name of ['private.booking_chat_global', 'private.booking_chat_state', 'private.whatsapp_assistant_global', 'private.whatsapp_assistant_state']) {
            assert.deepEqual([after[name].public, after[name].anon, after[name].authenticated], [false, false, false], name);
        }
        for (const role of ['anon', 'authenticated']) {
            await fails(`set role ${role}; select * from public.whatsapp_assistant_claim(1, 'telegram');`, /permission denied/);
            await fails(`set role ${role}; select public.telegram_assistant_receive('{}'::jsonb);`, /permission denied/);
            await fails(`set role ${role}; select public.telegram_assistant_share_contact('${hash(1)}', '{}'::jsonb, '${id()}');`, /permission denied/);
        }
        await fails(`grant execute on function public.telegram_assistant_receive(jsonb) to authenticated; set role authenticated; select public.telegram_assistant_receive('{}'::jsonb);`, /WHATSAPP_ASSISTANT_FORBIDDEN/);
        await sql(`revoke execute on function public.telegram_assistant_receive(jsonb) from authenticated;`);
        console.log('PASS grants: service role only on every recreated and new function, one overload each, as before the migration');

        // ---------------------------------------------------------------- live WhatsApp: the same calls, the same answers
        assert.deepEqual(await whatsAppAnswers(2), before.answers, 'calls without a channel answer as before the migration');
        for (const bad of ["'web'", "''", 'null']) {
            await fails(`set role service_role; select * from public.whatsapp_assistant_claim(1, ${bad});`, /WHATSAPP_ASSISTANT_ARGUMENT_INVALID/);
            await fails(`set role service_role; select public.whatsapp_assistant_set_enabled('${biz.a}', '${owners.a}', true, ${bad});`, /WHATSAPP_ASSISTANT_ARGUMENT_INVALID/);
        }
        await sql(`delete from public.client_assistant_usage;`);
        console.log('PASS WhatsApp: calls without a channel answer exactly as before');

        // ---------------------------------------------------------------- switches and toggles by channel
        const state = async (channel) => json(`select public.whatsapp_assistant_status('${biz.a}', '${channel}');`);
        assert.equal(await sql(`select telegram_assistant_enabled from public.billing_settings;`), 'f', 'platform switch off by default');
        assert.equal(await sql(`select count(*) from public.businesses where telegram_assistant_enabled;`), '0', 'businesses off by default');
        assert.equal(await receive(update(10)), 'off', 'switch off: nothing is stored');
        assert.equal(await sql(`select count(*) from public.whatsapp_assistant_inbox where channel = 'telegram';`), '0');
        await fails(`select public.update_billing_settings('{"telegram_assistant_enabled": "yes"}'::jsonb, null);`, /BILLING_INVALID_INPUT:telegram_assistant_enabled/);
        await sql(`update public.billing_settings set telegram_assistant_enabled = true;`);
        assert.deepEqual([(await state('telegram')).available, (await state('whatsapp')).available], [false, true], 'the business chose only WhatsApp');
        assert.equal(await sql(`select public.whatsapp_assistant_salon('${biz.a}', 'telegram') is null;`), 't');
        await fails(`set role service_role; select public.whatsapp_assistant_set_enabled('${biz.a}', '${manager}', true, 'telegram');`, /CLIENT_ASSISTANT_FORBIDDEN/, 'a manager cannot');
        await fails(`set role service_role; select public.whatsapp_assistant_set_enabled('${biz.a}', '${owners.b}', true, 'telegram');`, /CLIENT_ASSISTANT_FORBIDDEN/, 'another owner cannot');
        await sql(`update public.billing_settings set client_assistant_prelaunch_quota = 0;`);
        await fails(`set role service_role; select public.whatsapp_assistant_set_enabled('${biz.a}', '${owners.a}', true, 'telegram');`, /WHATSAPP_ASSISTANT_NOT_IN_PLAN/);
        await sql(`update public.billing_settings set client_assistant_prelaunch_quota = 100;`);
        const code = (await json(`select public.whatsapp_assistant_settings('${biz.a}', '${owners.a}');`)).code;
        const on = await json(`select public.whatsapp_assistant_set_enabled('${biz.a}', '${owners.a}', true, 'telegram');`);
        assert.deepEqual([on.enabled, on.available, on.code], [true, true, code], 'on, with the business code it already has');
        await svc(`select public.whatsapp_assistant_set_enabled('${biz.a}', '${owners.a}', false);`);
        assert.deepEqual([(await state('telegram')).available, (await state('whatsapp')).available], [true, false], 'WhatsApp off, Telegram stays');
        await svc(`select public.whatsapp_assistant_set_enabled('${biz.a}', '${owners.a}', true);`);
        await sql(`update public.businesses set whatsapp_code = null, whatsapp_assistant_enabled = false where id = '${biz.b}';`);
        assert.match((await json(`select public.whatsapp_assistant_set_enabled('${biz.b}', '${owners.b}', true, 'telegram');`)).code, /^[a-z2-9]{6}$/, 'a Telegram-only business gets its code');
        const listed = async (channel) => (await json(`select public.whatsapp_assistant_choose_salons('${hash(11)}', null, null, null, '${channel}');`)).salons.map((x) => x.name);
        assert.deepEqual([await listed('telegram'), await listed('whatsapp')], [['Тестовый бизнес 1', 'Тестовый бизнес 2'], ['Тестовый бизнес 1']], 'each list has the businesses of its channel');
        assert.equal((await json(`select public.whatsapp_assistant_salon_by_code('${code}', 'telegram');`)).biz_id, biz.a);
        console.log('PASS switches: platform and business by channel, one code, lists by channel');

        // ---------------------------------------------------------------- receive
        const start = update(12, { route: 'code', text: `/start kb1_${code}_ru` });
        assert.equal(await receive(start), 'taken');
        assert.equal(await receive(start), 'duplicate', 'a redelivered update is stored once');
        const stored = await row(start.message_id);
        assert.deepEqual([stored.channel, stored.sender, stored.provider_seq, stored.status], ['telegram', 'tg:9012', start.provider_seq, 'pending']);
        assert.equal(await receive(update(12)), 'taken', 'free text always');
        assert.equal(await receive(update(13, { route: 'media', kind: 'other', text: null })), 'ignored', 'media from a stranger');
        assert.equal(await receive(update(13, { route: 'contact', kind: 'contact', text: '+996555000111' })), 'ignored', 'a contact from a stranger');
        await talk(13);
        assert.equal(await receive(update(13, { route: 'media', kind: 'other', text: null })), 'taken', 'media in a live conversation');
        await talk(13, 'a', '25 hours');
        assert.equal(await receive(update(13, { route: 'media', kind: 'other', text: null })), 'ignored', 'media a day later');
        assert.equal(await receive(update(13, { route: 'contact', kind: 'contact', text: null })), 'taken', 'a foreign contact is stored without its number');
        await sql(`update public.whatsapp_assistant_contacts set opted_out_at = now() where phone_hash = '${hash(13)}';`);
        for (const route of ['conversation', 'media', 'contact', 'button']) {
            assert.equal(await receive(update(13, { route, kind: { conversation: 'text', media: 'other', contact: 'contact', button: 'button' }[route],
                text: route === 'conversation' ? 'x' : null, button_id: route === 'button' ? `kb1:s:${biz.a}` : null })), 'ignored', `STOP: ${route}`);
        }
        assert.equal(await receive(update(13, { route: 'command', text: '/start' })), 'taken', 'STOP: a command or a link still works');
        for (const bad of [{ message_id: 'wamid.1' }, { sender: '+996555000111' }, { sender: 'tg:abc' }, { phone_hash: 'x' }, { route: 'reply' }, { kind: 'button' },
            { route: 'button', kind: 'button', text: null, button_id: 'wa1:c:abc' }, { route: 'button', kind: 'button', text: null, button_id: 'kw1:ok:abc' },
            { button_id: 'kb1:l:list' }, { route: 'contact', kind: 'contact', text: '0555 00' }, { text: '' }, { text: 'x'.repeat(4097) },
            { profile_name: 'x'.repeat(121) }, { provider_seq: null }, { provider_timestamp: 'now' }, { provider_timestamp: new Date(Date.now() + 3_600_000).toISOString() }]) {
            assert.equal(await receive(update(14, bad)), 'invalid', JSON.stringify(bad).slice(0, 60));
        }
        const late = update(14, { provider_timestamp: new Date(Date.now() - 25 * 3_600_000).toISOString() });
        assert.equal(await receive(late), 'ignored');
        assert.deepEqual([(await row(late.message_id)).status, (await row(late.message_id)).sender, (await row(late.message_id)).message_text], ['expired', null, null], 'a day-old update is closed, nothing kept');
        for (let i = 0; i < 10; i += 1) assert.equal(await receive(update(15)), 'taken');
        const flood = update(15);
        assert.equal(await receive(flood), 'flood', 'more than ten a minute');
        assert.deepEqual([(await row(flood.message_id)).status, (await row(flood.message_id)).message_text], ['ignored', null]);
        // The WhatsApp intake does not take Telegram values, the table neither.
        assert.deepEqual(await json(`select public.whatsapp_assistant_receive(${q(JSON.stringify([{ ...update(12), route: 'conversation' }]))}::jsonb);`), []);
        await fails(`insert into public.whatsapp_assistant_inbox(message_id, phone_hash, sender, kind, provider_timestamp) values ('x', '${hash(1)}', 'tg:1', 'text', now());`, /sender_check/);
        await fails(`insert into public.whatsapp_assistant_inbox(message_id, phone_hash, kind, provider_timestamp) values ('x', '${hash(1)}', 'contact', now());`, /kind_check/);
        await fails(`insert into public.whatsapp_assistant_inbox(message_id, phone_hash, kind, button_id, provider_timestamp) values ('x', '${hash(1)}', 'button', 'kb1:c:1', now());`, /button_id_check/);
        await sql(`delete from public.whatsapp_assistant_inbox;`);
        console.log('PASS receive: routes, duplicates, STOP, strangers, media, bad input, flood, a day-old update');

        // ---------------------------------------------------------------- each worker only its own rows
        const wa = (n) => ({ message_id: `wamid.${randomUUID()}`, phone_hash: hash(n), sender: '+996555000111', kind: 'text', text: 'x', button_id: null, code,
            profile_name: null, provider_timestamp: new Date().toISOString(), route: 'code' });
        const takeWhatsApp = (message) => json(`select public.whatsapp_assistant_receive(${q(JSON.stringify([message]))}::jsonb);`);
        const queued = wa(30);
        assert.equal((await takeWhatsApp(queued)).length, 1);
        const second = update(31);
        // Out of order: the later update arrives first; the same second, so only update_id tells the order.
        const later = { ...update(31), provider_timestamp: second.provider_timestamp };
        await receive(later);
        await receive(second);
        const whatsapp = await claim(null);
        assert.deepEqual(whatsapp.map((lease) => lease.sender), ['+996555000111'], 'the live WhatsApp worker (no channel) leases only WhatsApp');
        const first = await claim('telegram');
        assert.deepEqual(first.map((lease) => [lease.sender, lease.attempts]), [['tg:9031', 1]], 'the Telegram worker leases only Telegram, one per person');
        assert.deepEqual(await claim('telegram'), [], 'nothing more of this person while one is handled');
        assert.equal(first[0].id, (await row(second.message_id)).id, 'by update_id');
        await finish(first[0]);
        const rest = await claim('telegram');
        assert.equal(rest[0].id, (await row(later.message_id)).id);
        await finish(rest[0]);
        const done = await row(second.message_id);
        assert.deepEqual([done.status, done.sender, done.message_text, done.profile_name], ['done', null, null, null], 'scrubbed when handled');
        await finish(whatsapp[0], 'retry', 'handler_failed', 15);
        // One switch off closes only its own queue, in both directions.
        await receive(update(32));
        await sql(`update public.billing_settings set whatsapp_assistant_enabled = false;`);
        assert.deepEqual(await claim(null), []);
        assert.equal((await row(queued.message_id)).outcome, 'disabled');
        assert.equal(await sql(`select count(*) from public.whatsapp_assistant_inbox where channel = 'telegram' and status = 'pending';`), '1', 'WhatsApp off: the Telegram queue waits for its worker');
        const alive = await claim('telegram');
        assert.equal(alive.length, 1);
        await finish(alive[0]);
        await sql(`update public.billing_settings set whatsapp_assistant_enabled = true, telegram_assistant_enabled = false;`);
        await takeWhatsApp(wa(33));
        await sql(`insert into public.whatsapp_assistant_inbox(message_id, channel, phone_hash, sender, kind, message_text, provider_timestamp) values ('tg:42:1', 'telegram', '${hash(34)}', 'tg:9034', 'text', 'x', now());`);
        assert.deepEqual(await claim('telegram'), []);
        assert.deepEqual([(await row('tg:42:1')).outcome, (await row('tg:42:1')).sender], ['disabled', null]);
        const still = await claim(null);
        assert.equal(still.length, 1, 'Telegram off: WhatsApp goes on');
        await finish(still[0]);
        // An expired lease and spent attempts of the other channel are not closed either.
        await sql(`update public.billing_settings set telegram_assistant_enabled = true;
            insert into public.whatsapp_assistant_inbox(message_id, channel, phone_hash, sender, kind, message_text, provider_timestamp) values
                ('tg:42:2', 'telegram', '${hash(35)}', 'tg:9035', 'text', 'x', now() - interval '23 hours 55 minutes');`);
        await claim(null);
        assert.equal((await row('tg:42:2')).status, 'pending', 'closing old messages is the own worker\'s work');
        await claim('telegram');
        assert.equal((await row('tg:42:2')).status, 'expired');
        console.log('PASS workers: each claims and closes only its channel, one per person, by update_id');

        // ---------------------------------------------------------------- one quota for the three channels
        await sql(`delete from public.client_assistant_usage; update public.billing_settings set client_assistant_prelaunch_quota = 3;
            insert into public.client_assistant_usage(biz_id, client_id, status) values ('${biz.a}', '${account}', 'answered');`);
        const onWhatsApp = await reserve('a', 40);
        await settle(onWhatsApp.usage_id, 'a');
        const onTelegram = await reserve('a', 41, 'telegram');
        await settle(onTelegram.usage_id, 'a');
        assert.deepEqual(await reserve('a', 42, 'telegram'), { allowed: false, reason: 'quota' }, 'site 1 + WhatsApp 1 + Telegram 1 = 3');
        assert.deepEqual(await reserve('a', 43), { allowed: false, reason: 'quota' });
        assert.deepEqual(await json(`select public.client_assistant_channel_usage('${biz.a}');`), { web: 1, whatsapp: 1, telegram: 1 });
        await sql(`update public.billing_settings set client_assistant_prelaunch_quota = 100;`);
        const flying = await reserve('a', 41, 'telegram');
        assert.deepEqual(await reserve('a', 41, 'telegram'), { allowed: false, reason: 'client_busy' });
        await settle(flying.usage_id, 'a');
        await sql(`update public.billing_settings set telegram_assistant_enabled = false;`);
        assert.equal((await reserve('a', 41, 'telegram')).reason, 'disabled');
        assert.equal((await reserve('a', 40)).allowed, true, 'WhatsApp reserves as before');
        await fails(`set role service_role; select public.whatsapp_assistant_create_draft('${biz.a}', '${hash(50)}', null, ${q(payload)}::jsonb, ${q(summary)}::jsonb, null, 'telegram');`, /WHATSAPP_ASSISTANT_DISABLED/);
        await sql(`update public.billing_settings set telegram_assistant_enabled = true;`);
        console.log('PASS quota: site, WhatsApp and Telegram in one counter, the split for the super-admin card');

        // ---------------------------------------------------------------- strangers do not drain the quota
        const strangers = async (count, from = 1000) => sql(`delete from public.client_assistant_usage;
            insert into public.client_assistant_usage(biz_id, channel, phone_hash, status)
            select '${biz.a}', 'telegram', encode(sha256(('stranger-' || g)::bytea), 'hex'), 'answered' from generate_series(${from}, ${from + count - 1}) g;`);
        const tried = async (n, channel = 'telegram', b = 'a') => {
            const result = await reserve(b, n, channel);
            if (result.usage_id) await sql(`delete from public.client_assistant_usage where id = '${result.usage_id}';`);
            return result.reason ?? 'allowed';
        };
        await strangers(19);
        assert.equal(await tried(81), 'allowed', 'quota 100: 20 messages a day for people who have not booked');
        await strangers(20);
        assert.equal(await tried(81), 'new_chats');
        assert.deepEqual([await tried(81, 'whatsapp'), await tried(81, 'telegram', 'b')], ['allowed', 'allowed'], 'WhatsApp and another business are not touched');
        await sql(`insert into public.whatsapp_assistant_drafts(biz_id, phone_hash, payload, summary, channel, status, finished_at) values
            ('${biz.a}', '${hash(82)}', '{}', '{}', 'telegram', 'confirmed', now()), ('${biz.b}', '${hash(83)}', '{}', '{}', 'telegram', 'confirmed', now());`);
        assert.deepEqual([await tried(82), await tried(83)], ['allowed', 'new_chats'], 'who has booked here goes on; a booking elsewhere does not count');
        await sql(`insert into public.client_assistant_usage(biz_id, channel, phone_hash, status) select '${biz.a}', 'telegram', '${hash(82)}', 'answered' from generate_series(1, 5);
            delete from public.client_assistant_usage where id = (select id from public.client_assistant_usage where phone_hash <> '${hash(82)}' limit 1);`);
        assert.equal(await tried(81), 'allowed', 'messages of those who have booked are not counted');
        await sql(`update public.billing_settings set client_assistant_prelaunch_quota = 1000;`);
        await strangers(199);
        assert.equal(await tried(81), 'allowed', 'a fifth of a larger quota');
        await strangers(200);
        assert.equal(await tried(81), 'new_chats');
        await sql(`update public.client_assistant_usage set created_at = now() - interval '25 hours';`);
        assert.equal(await tried(81), 'allowed', 'a day later');
        await sql(`delete from public.client_assistant_usage; delete from public.whatsapp_assistant_drafts where phone_hash in ('${hash(82)}', '${hash(83)}');
            update public.billing_settings set client_assistant_prelaunch_quota = 100;`);
        console.log('PASS strangers: a fifth of the quota a day for Telegram people who have not booked here, nobody else is limited');

        // ---------------------------------------------------------------- guests share their number, accounts that have one do not
        const one = await draft(51);
        assert.deepEqual(await share(51), { outcome: 'none' }, 'a number before the press goes nowhere');
        assert.deepEqual(await press(one.id, 52), { outcome: 'not_found' }, 'another person\'s draft');
        assert.deepEqual(await press(one.id, 51), { outcome: 'contact_required', biz_id: biz.a, client_id: null });
        assert.deepEqual([(await draftRow(one.id)).status, (await draftRow(one.id)).channel], ['proposed', 'telegram'], 'still only proposed');
        assert.deepEqual(await share(52), { outcome: 'none' }, 'another person\'s number does not reach it');
        const firstContact = id();
        assert.deepEqual(await share(51, contact(), firstContact), { outcome: 'attached', id: one.id });
        assert.deepEqual(await share(51, contact('+996555999999', 'b'.repeat(64))), { outcome: 'none' }, 'a second contact changes nothing');
        const claimed = await press(one.id, 51);
        assert.deepEqual([claimed.outcome, claimed.client_id, claimed.contact], ['claimed', null, contact()]);
        assert.deepEqual(await share(51, contact('+996555000111', 'c'.repeat(64)), firstContact), { outcome: 'attached', id: one.id }, 'a retry of the same message finds its draft');
        assert.equal((await draftRow(one.id)).contact.secret, 'a'.repeat(64), 'and keeps the first secret: the idempotency identity');
        const booking = id();
        await sql(`insert into public.bookings(id, biz_id) values ('${booking}', '${biz.a}');`);
        await svc(`select public.whatsapp_assistant_finish_draft('${one.id}', '${hash(51)}', '${booking}');`);
        assert.deepEqual([(await draftRow(one.id)).status, (await draftRow(one.id)).contact, (await draftRow(one.id)).summary.client], ['confirmed', null, undefined], 'booked: the number and the name are gone');
        assert.equal((await press(one.id, 51)).outcome, 'confirmed', 'a double press');
        assert.deepEqual(await share(51, contact(), firstContact), { outcome: 'attached', id: one.id }, 'a late retry finds the booked draft (the confirm answers «already booked»)');
        assert.deepEqual(await share(51), { outcome: 'none' }, 'a new contact does not');
        // A contact whose first attempt failed before the number was attached comes back as if new (nothing was stored under its id).
        // 1. A visit booked minutes ago does not swallow the number meant for the second one.
        const nextVisit = await draft(51);
        assert.equal((await press(nextVisit.id, 51)).outcome, 'contact_required');
        const retried = id();
        assert.deepEqual(await share(51, contact(), retried), { outcome: 'attached', id: nextVisit.id }, 'the draft that waits, not the booked one');
        assert.deepEqual(await share(51, contact(), firstContact), { outcome: 'attached', id: one.id }, 'the earlier message still finds only its own');
        assert.equal((await press(nextVisit.id, 51)).outcome, 'claimed');
        // 2. An older draft whose booking failed keeps its number; the one asked about last gets the new contact.
        const failed = await draft(61);
        await press(failed.id, 61);
        await share(61);
        await press(failed.id, 61);
        await svc(`select public.whatsapp_assistant_finish_draft('${failed.id}', '${hash(61)}', null);`);
        const wanted = await draft(61);
        await press(wanted.id, 61);
        const wantedContact = id();
        assert.deepEqual(await share(61, contact(), wantedContact), { outcome: 'attached', id: wanted.id }, 'not the failed draft');
        assert.deepEqual(await share(61, contact(), wantedContact), { outcome: 'attached', id: wanted.id }, 'and again after a crash');
        assert.equal((await draftRow(failed.id)).status, 'proposed', 'the failed one is not booked');
        // 3. The other way round: attached to an older draft while a newer one already has the same number.
        const [older, newer] = [await draft(62), await draft(62)];
        await press(older.id, 62);
        await press(newer.id, 62);
        await share(62);
        const lateContact = id();
        assert.deepEqual(await share(62, contact(), lateContact), { outcome: 'attached', id: older.id });
        assert.deepEqual(await share(62, contact(), lateContact), { outcome: 'attached', id: older.id }, 'a retry does not jump to the newer draft');
        // 4. The draft asked about last ran out: the number does not book an older visit instead.
        const [other, ran] = [await draft(63), await draft(63)];
        await press(other.id, 63);
        await press(ran.id, 63);
        await sql(`update public.whatsapp_assistant_drafts set expires_at = now() - interval '1 minute' where id = '${ran.id}';`);
        assert.deepEqual(await share(63), { outcome: 'expired' });
        assert.equal((await draftRow(other.id)).contact, null);
        await press(other.id, 63);
        assert.deepEqual(await share(63), { outcome: 'attached', id: other.id }, 'pressed again, it takes the number');
        await fails(`set role service_role; select public.telegram_assistant_share_contact('${hash(63)}', ${q(JSON.stringify(contact()))}::jsonb, null);`, /ARGUMENT_INVALID/);
        // Two open drafts: the one asked about last.
        const [two, three] = [await draft(53), await draft(53)];
        await press(three.id, 53);
        await press(two.id, 53);
        assert.equal((await share(53)).id, two.id);
        assert.equal((await draftRow(three.id)).contact, null);
        // A failed booking releases the draft: it keeps its number for the same button, a new contact does not repeat it.
        await press(two.id, 53);
        await svc(`select public.whatsapp_assistant_finish_draft('${two.id}', '${hash(53)}', null);`);
        assert.equal((await share(53)).id, three.id, 'the number goes to the draft still waiting for one');
        assert.deepEqual(await share(53), { outcome: 'none' });
        // Expired and cancelled drafts take no number.
        const gone = await draft(54);
        await press(gone.id, 54);
        await sql(`update public.whatsapp_assistant_drafts set expires_at = now() - interval '1 minute' where id = '${gone.id}';`);
        assert.deepEqual(await share(54), { outcome: 'expired' });
        assert.equal((await press(gone.id, 54)).outcome, 'expired');
        assert.deepEqual([(await draftRow(gone.id)).contact, await share(54)], [null, { outcome: 'expired' }]);
        const refused = await draft(55);
        await press(refused.id, 55);
        await svc(`select public.whatsapp_assistant_cancel_draft('${refused.id}', '${hash(55)}');`);
        assert.deepEqual(await share(55), { outcome: 'none' }, '«Отмена»: the number books nothing');
        const stopped = await draft(56);
        await press(stopped.id, 56);
        await svc(`select public.whatsapp_assistant_cancel_open_drafts('${hash(56)}', null);`);
        assert.deepEqual(await share(56), { outcome: 'none' }, 'STOP: the same');
        // An account books as itself. With a number of its own (in the profile, the one it signs in with, or a confirmed WhatsApp) none is asked.
        await sql(`insert into public.profiles(id, full_name) values ('${account}', 'Айгерим');`);
        for (const known of ["update public.profiles set phone = '0555 000 111'", "update auth.users set phone = '996555000111'",
            "update public.profiles set whatsapp_phone = '+996555000111', whatsapp_verified = true"]) {
            await sql(`update public.profiles set phone = null, whatsapp_phone = null, whatsapp_verified = false where id = '${account}';
                update auth.users set phone = null where id = '${account}'; ${known} where id = '${account}';`);
            const own = await draft(57, { who: account });
            assert.deepEqual([(await press(own.id, 57)).outcome, (await draftRow(own.id)).contact_requested_at], ['claimed', null], known);
            assert.deepEqual(await share(57), { outcome: 'none' });
        }
        // Without one it is asked like a guest, the draft stays the account's, and the number leaves with the booking.
        await sql(`update public.profiles set phone = 'уточнить', whatsapp_phone = '+996555000111', whatsapp_verified = false where id = '${account}';`);
        const nobodyToCall = await draft(64, { who: account });
        assert.deepEqual(await press(nobodyToCall.id, 64), { outcome: 'contact_required', biz_id: biz.a, client_id: account });
        assert.deepEqual(await share(64), { outcome: 'attached', id: nobodyToCall.id });
        const asked = await press(nobodyToCall.id, 64);
        assert.deepEqual([asked.outcome, asked.client_id, asked.contact], ['claimed', account, contact()]);
        const itsBooking = id();
        await sql(`insert into public.bookings(id, biz_id, client_id) values ('${itsBooking}', '${biz.a}', '${account}');`);
        await svc(`select public.whatsapp_assistant_finish_draft('${nobodyToCall.id}', '${hash(64)}', '${itsBooking}');`);
        assert.deepEqual([(await draftRow(nobodyToCall.id)).status, (await draftRow(nobodyToCall.id)).contact], ['confirmed', null]);
        await fails(`set role service_role; select public.whatsapp_assistant_create_draft('${biz.a}', '${hash(57)}', '${account}', ${q(payload)}::jsonb, ${q(summary)}::jsonb, ${q(JSON.stringify(contact()))}::jsonb, 'telegram');`, /ARGUMENT_INVALID/);
        // The switch of the draft's own channel.
        const waiting = await draft(58);
        await sql(`update public.billing_settings set telegram_assistant_enabled = false;`);
        assert.equal((await press(waiting.id, 58)).outcome, 'disabled');
        const whatsAppDraft = await draft(59, { number: contact(), channel: null });
        assert.equal((await press(whatsAppDraft.id, 59)).outcome, 'claimed', 'a WhatsApp draft does not look at the Telegram switch');
        assert.deepEqual(await share(59), { outcome: 'none' }, 'and takes no shared number');
        await sql(`update public.billing_settings set telegram_assistant_enabled = true;`);
        for (const bad of [{ phone: '0555' }, { secret: 'x' }, { name: '' }, { name: 'x'.repeat(61) }]) {
            await fails(`set role service_role; select public.telegram_assistant_share_contact('${hash(58)}', ${q(JSON.stringify({ ...contact(), ...bad }))}::jsonb, '${id()}');`, /ARGUMENT_INVALID/);
        }
        console.log('PASS guests: the number is asked after the press, lands once on the own latest draft, never late, never across people; an account without a number is asked too');

        // ---------------------------------------------------------------- privacy
        await talk(58);
        await sql(`insert into public.whatsapp_assistant_conversations(phone_hash, biz_id) values ('${hash(58)}', '${biz.a}');`);
        assert.ok(Number(await svc(`select public.whatsapp_assistant_forget(array['${hash(58)}']);`)) >= 3);
        assert.equal(await sql(`select count(*) from public.whatsapp_assistant_contacts where phone_hash = '${hash(58)}';`), '0');
        assert.equal(await draftRow(waiting.id), null, 'forget: the Telegram draft is gone');
        const unused = await draft(60);
        await press(unused.id, 60);
        await share(60);
        await sql(`update public.whatsapp_assistant_drafts set expires_at = now() - interval '1 minute' where id = '${unused.id}';`);
        await svc(`select public.whatsapp_assistant_sweep(500);`);
        assert.deepEqual([(await draftRow(unused.id)).status, (await draftRow(unused.id)).contact], ['expired', null], 'the sweep drops an unused number');
        console.log('PASS privacy: forget and the sweep take Telegram rows');

        // ---------------------------------------------------------------- the search by name: generic words
        await sql(`update public.whatsapp_assistant_contacts set choice_count = 0;`);
        const names = { a: 'Заведение Айгүл', b: 'Beauty Place' };
        const search = async (query) => (await json(`select public.whatsapp_assistant_choose_salons('${createHash('sha256').update(query).digest('hex')}', null, null, ${q(query)}, 'telegram');`)).salons.map((x) => x.name);
        await sql(`update public.businesses set name = ${q(names.a)} where id = '${biz.a}'; update public.businesses set name = ${q(names.b)} where id = '${biz.b}';`);
        for (const word of ['салон', 'заведение', 'Заведения', 'тейлөө жайы', 'тейлоо', 'жер', 'жай', 'business', 'place']) {
            assert.deepEqual(await search(`${word} айгүл`), [names.a], `«${word}» does not narrow the search`);
        }
        assert.deepEqual(await search('beauty business'), [names.b]);
        assert.deepEqual(await search('жер'), [], 'a query of generic words alone searches for them');
        await sql(`update public.businesses set name = 'Тейлөө жайы' where id = '${biz.a}'; update public.businesses set name = 'Place' where id = '${biz.b}';`);
        assert.deepEqual([await search('тейлөө жайы'), await search('place')], [['Тейлөө жайы'], ['Place']], 'a name made only of such words is still found');
        console.log('PASS search: generic words are dropped after the letter folding, a name made only of them is still found');

        await assertLiveFunctions(sql, { suite: 'test-telegram-assistant-isolated.cjs' });
        console.log('telegram assistant: ok');
    } finally {
        if (created) await docker(['rm', '--force', container]).catch(() => undefined);
    }
})().catch((error) => { console.error(error); process.exitCode = 1; });
