// Integration fixture for 20261231130000_whatsapp_assistant («Запись через WhatsApp», AI assistant v4,
// docs/assistant/WHATSAPP_ASSISTANT.md). A disposable PostgreSQL with the tables the functions read, the live billing and
// platform-admin predicates, the client chat migrations it builds on, then this migration:
//   * four tables with RLS on and no client grants; every public function is service role only, SECURITY DEFINER with a
//     pinned search_path; anon and authenticated reach nothing;
//   * the platform kill switch: off = no new message is taken (the old inbox keeps them), queued messages are closed at
//     claim, a proposal cannot be confirmed, the salon lookups find nothing; a redelivery of a taken message stays taken;
//   * the salon toggle: owner or platform admin; turning on needs the client chat in the tariff; the link code is made
//     once and kept; status / salon lookups only while on and approved;
//   * receive: the assistant never takes inbox traffic. A valid salon code starts a conversation; free text, START and
//     our buttons only continue a live one (bound, not STOP-ed, last message under 24 hours ago, or a code message
//     still queued); a bare «да» / «отмена» only inside a live one; numbered commands, «напомни», «помощь» and
//     media never, not even during a live conversation; invalid items are skipped, never an error; redelivery answered
//     as taken and stored once, a flood taken but not handled, a message past 24 hours closed unhandled;
//   * claim / begin_reply / finish: one message per number at a time, replies stored once, the 24-hour window, a retry
//     after a reply may have gone out only for "certainly nothing sent", the number and text scrubbed at the end;
//   * reserve: the shared client chat quota (site + WhatsApp in one counter), one in flight per number, 20 a day per number;
//   * drafts: exactly one of account / guest contact, claim once, double confirm, other numbers see nothing, cancel,
//     a late confirm settled from the booking receipt of the guest secret; the client name leaves the summary at the end;
//   * «другой салон» (20261231140000): at most 10 salons that can answer, the account's own past ones first, the search by
//     name, 20 calls an hour per number, the inbox routes while choosing;
//   * forget (account deletion) and the retention sweep; the channel split of the super-admin card.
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
    button_id: null, profile_name: 'Айгерим', provider_timestamp: new Date().toISOString(), route: 'conversation', code: null, ...overrides,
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
const summary = JSON.stringify({ client: 'Айгерим', service: 'Стрижка' });
const contact = (secret = 'a'.repeat(64)) => JSON.stringify({ phone: '+996555000111', name: 'Айгерим', secret });
const createDraft = (hash = phone(1), who = null, b = 'a', secret) => json(`select public.whatsapp_assistant_create_draft('${biz[b]}', '${hash}',
    ${who ? `'${who}'` : 'null'}, ${q(payload)}::jsonb, ${q(summary)}::jsonb, ${who ? 'null' : `${q(contact(secret))}::jsonb`});`);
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
        await sql(read('20261231140000_whatsapp_assistant_salon_choice.sql'));
        // The booking assistant gains a channel (test-telegram-assistant-isolated.cjs): this suite keeps calling without one, as the
        // live WhatsApp code does.
        await sql(read('20261231150000_telegram_assistant.sql'));
        await sql(read('20261231370000_client_assistant_guests.sql'));
        await sql(bookingChatCompletionSql(3));
        await sql(visitorTriggerSql(read, ['assistant_booking_drafts', 'whatsapp_assistant_drafts']));
        // 20261231670000: Telegram asks an account without a number for one; a WhatsApp draft never waits for it. 20261231920000: two more settings.
        await sql(['private.client_contact_phone(uuid)', 'public.whatsapp_assistant_claim_draft(uuid,text)',
            'public.telegram_assistant_share_contact(text,jsonb,uuid)', 'public.update_billing_settings(jsonb,uuid)'].map(liveFunctionSql).join('\n'));
        // 20261231840000: a place that opens only by its link is not offered to strangers.
        await installInCatalog(sql);

        await sql(`insert into auth.users(id) values ${[...Object.values(owners), manager, platformAdmin, account].map((u) => `('${u}')`).join(', ')};
            insert into public.businesses(id, owner_id, tz, name, slug, is_approved) values
                ('${biz.a}', '${owners.a}', 'Asia/Bishkek', 'Тестовый бизнес 1', 'test-1', true),
                ('${biz.b}', '${owners.b}', 'Asia/Bishkek', 'Салон 100% красоты', 'test-2', true),
                ('${biz.hidden}', '${owners.hidden}', 'Asia/Bishkek', 'Тестовый скрытый', 'test-3', false);
            insert into public.roles values ('${R.owner}', 'owner', 'business'), ('${R.manager}', 'admin', 'business') /* the role manager is retired (20261231330100): this person holds admin */,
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
        await fails(`grant execute on function public.whatsapp_assistant_claim(integer, text) to authenticated; set role authenticated;
            select * from public.whatsapp_assistant_claim(1);`, /WHATSAPP_ASSISTANT_FORBIDDEN/);
        await sql(`revoke execute on function public.whatsapp_assistant_claim(integer, text) from authenticated;`);
        console.log('PASS grants: tables closed, service role only, definer functions with a pinned search_path, guard inside');

        // ---------------------------------------------------------------- kill switch and the salon toggle
        assert.equal(await sql(`select whatsapp_assistant_enabled from public.billing_settings;`), 'f', 'platform switch off by default');
        assert.equal(await sql(`select count(*) from public.businesses where whatsapp_assistant_enabled;`), '0', 'salons off by default');
        assert.deepEqual(await receive([message(1, { route: 'code', code: 'abc234' })]), [], 'switch off: nothing is taken, the old inbox keeps it');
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

        // ---------------------------------------------------------------- salons by code
        assert.deepEqual(await json(`select public.whatsapp_assistant_salon_by_code('${code}');`), { biz_id: biz.a, slug: 'test-1', name: 'Тестовый бизнес 1', code });
        assert.equal(await svc(`select public.whatsapp_assistant_salon_by_code('hidd3n') is null;`), 't', 'unapproved: no salon');
        assert.equal(await svc(`select public.whatsapp_assistant_salon_by_code('BAD!') is null;`), 't');
        assert.equal(await sql(`select count(*) from pg_proc where proname = 'whatsapp_assistant_search_salons';`), '0', 'no search by name in v1');
        await toggle('b', false);
        assert.equal(await svc(`select public.whatsapp_assistant_salon('${biz.b}') is null;`), 't', 'off: no salon');
        await toggle('b', true);
        await sql(`update public.billing_settings set whatsapp_assistant_enabled = false;`);
        assert.equal(await svc(`select public.whatsapp_assistant_salon_by_code('${code}') is null;`), 't', 'platform switch off: no salon by code');
        assert.equal(await svc(`select public.whatsapp_assistant_salon('${biz.a}') is null;`), 't', 'platform switch off: no salon');
        await sql(`update public.billing_settings set whatsapp_assistant_enabled = true;`);
        console.log('PASS lookups: by code, only salons that are on and approved, and only while the platform switch is on');

        // ---------------------------------------------------------------- receive: never the inbox's traffic
        const other = { phone_hash: phone(2), sender: '+996555000222' };
        const free = message(2, { ...other, text: 'Здравствуйте' });
        const confirmCmd = message(3, { ...other, route: 'command', text: 'подтвердить 1' });
        assert.deepEqual(await receive([free, confirmCmd]), [], '(a) free text, then «подтвердить 1» from an unknown number: both stay with the inbox');
        assert.deepEqual(await receive([message(4, { ...other, text: 'Спасибо!' })]), [], '(b) a reply to a reminder stays with the inbox');
        assert.deepEqual(await receive([message(40, { ...other, route: 'reply', text: 'да' }), message(401, { ...other, route: 'reply', text: 'отмена' })]), [],
            'outside a live conversation a bare «да» / «отмена» stays with the inbox (it confirms / cancels the booking there)');
        const media = message(41, { ...other, route: 'other', kind: 'other', text: null });
        assert.deepEqual(await receive([media]), [], 'media never');
        assert.deepEqual(await receive([message(42, { ...other, route: 'start', text: 'старт' })]), [], 'START from a number that never sent STOP: the inbox');
        assert.deepEqual(await receive([message(43, { ...other, route: 'button', kind: 'button', text: null, button_id: `wa1:c:${id()}` })]), [],
            'a button from a number the assistant never talked to');
        assert.deepEqual(await receive([message(44, { ...other, route: 'code', code: 'zzzzzz', text: '#k-zzzzzz' })]), [], 'an unknown code');
        assert.deepEqual(await receive([message(45, { ...other, route: 'code', code: 'hidd3n', text: '#k-hidd3n' })]), [], 'the code of an unapproved salon');
        const stranger = { phone_hash: phone(12), sender: '+996555001212' };
        const asks = message(46, { ...stranger, route: 'ask', text: 'Хочу записаться' });
        assert.deepEqual(await receive([message(47, { ...stranger, text: 'Спасибо' })]), [], 'other talk of an unknown number stays with the inbox');
        assert.deepEqual(await receive([asks]), [asks.message_id], 'a wish to book without a code is taken from an unknown number');
        assert.equal((await inbox(asks.message_id)).route, 'ask');
        const withCode = message(5, { ...other, route: 'code', code, text: `Запись в «Тестовый бизнес 1» #k-${code}` });
        assert.deepEqual(await receive([withCode]), [withCode.message_id], '(c) the wa.me message with a salon code starts the assistant');
        assert.deepEqual(await receive([withCode]), [withCode.message_id], 'a redelivery is answered as taken');
        assert.equal(await sql(`select count(*) from public.whatsapp_assistant_inbox where message_id = ${q(withCode.message_id)};`), '1', 'and stored once');
        assert.equal((await inbox(withCode.message_id)).route, 'code', 'the route is kept');
        // The first-message race: the worker has not bound the number yet, the next message must not go to the inbox.
        const racer = { phone_hash: phone(10), sender: '+996555000100' };
        const first = message(50, { ...racer, route: 'code', code, text: `#k-${code}` });
        const next = message(51, { ...racer, text: 'Хочу завтра' });
        const yes = message(52, { ...racer, route: 'reply', text: 'да' });
        assert.deepEqual(await receive([first, next, yes]), [first.message_id, next.message_id, yes.message_id], 'a queued code message makes the number live');
        await sql(`update public.whatsapp_assistant_inbox set created_at = now() - interval '6 minutes' where message_id = ${q(first.message_id)};`);
        assert.deepEqual(await receive([message(53, { ...racer, text: 'Ещё вопрос' })]), [], 'a queued code message older than 5 minutes does not');
        await sql(`update public.whatsapp_assistant_inbox set created_at = now(), status = 'done' where message_id = ${q(first.message_id)};`);
        assert.deepEqual(await receive([message(54, { ...racer, text: 'Ещё вопрос' })]), [], 'a handled one does not either (the contact decides then)');
        await sql(`update public.whatsapp_assistant_inbox set status = 'done' where message_id = ${q(withCode.message_id)};`);
        // The handler binds the number to the salon: a live conversation.
        await sql(`insert into public.whatsapp_assistant_contacts(phone_hash, biz_id, last_inbound_at) values ('${phone(2)}', '${biz.a}', now());`);
        const going = message(6, { ...other, text: 'Завтра после обеда' });
        assert.deepEqual(await receive([going]), [going.message_id], 'free text continues a live conversation');
        const duringCmd = message(61, { ...other, route: 'command', text: 'подтвердить 1' });
        const duringMedia = message(62, { ...other, route: 'other', kind: 'other', text: null });
        assert.deepEqual(await receive([duringCmd, duringMedia]), [], '(d) a command (and media) during a live conversation stays with the inbox');
        const bareYes = message(611, { ...other, route: 'reply', text: 'да' });
        const bareCancel = message(612, { ...other, route: 'reply', text: 'отмена' });
        const numbered = message(613, { ...other, route: 'command', text: 'отмена 1' });
        const remind = message(614, { ...other, route: 'command', text: 'мои записи' });
        assert.deepEqual(await receive([bareYes, bareCancel, numbered, remind]), [bareYes.message_id, bareCancel.message_id],
            'in a live conversation a bare «да» / «отмена» answers the assistant; «отмена 1» and «мои записи» stay with the inbox');
        const ours = message(63, { ...other, route: 'button', kind: 'button', text: null, button_id: `wa1:c:${id()}` });
        assert.deepEqual(await receive([ours]), [ours.message_id], 'our button during a conversation');
        await sql(`update public.whatsapp_assistant_contacts set last_inbound_at = now() - interval '25 hours' where phone_hash = '${phone(2)}';`);
        assert.deepEqual(await receive([message(64, { ...other, text: 'Спасибо!' }), message(641, { ...other, route: 'reply', text: 'да' })]), [],
            'a day later the conversation is over: back to the inbox («да» confirms the booking there again)');
        await sql(`update public.whatsapp_assistant_contacts set last_inbound_at = now(), opted_out_at = now() where phone_hash = '${phone(2)}';`);
        assert.deepEqual(await receive([message(65, { ...other, text: 'Привет' })]), [], 'after STOP free text goes to the inbox');
        assert.deepEqual(await receive([message(651, { ...other, route: 'ask', text: 'Хочу записаться' })]), [], 'and a wish to book');
        assert.deepEqual(await receive([message(66, { ...other, route: 'button', kind: 'button', text: null, button_id: `wa1:c:${id()}` })]), [], 'and buttons');
        const restart = message(67, { ...other, route: 'start', text: 'старт' });
        assert.deepEqual(await receive([restart]), [restart.message_id], 'START after STOP');
        // Invalid items are skipped (they stay with the inbox), the rest of the batch is taken; never an error.
        const valid = message(68, { route: 'code', code, phone_hash: phone(9), sender: '+996555000999' });
        assert.deepEqual(await receive([{ message_id: 'x' }, 'text', message(69, { sender: '996555000111', route: 'code', code }),
            message(70, { route: 'code', code: 'BAD' }), message(71, { route: 'code', code, provider_timestamp: 'yesterday' }),
            message(72, { route: 'code', code, kind: 'button' }), valid]), [valid.message_id], 'only the valid item');
        assert.deepEqual(await json(`select public.whatsapp_assistant_receive('{"a":1}'::jsonb);`), [], 'not a batch: nothing taken');
        assert.deepEqual(await json(`select public.whatsapp_assistant_receive(null);`), [], 'null: nothing taken');
        // The kill switch: no new message, but a redelivery of a taken one stays taken (the inbox never handles it twice).
        await sql(`update public.billing_settings set whatsapp_assistant_enabled = false;`);
        assert.deepEqual(await receive([withCode, message(73, { route: 'code', code })]), [withCode.message_id], 'switch off: redelivery taken, nothing new');
        await sql(`update public.billing_settings set whatsapp_assistant_enabled = true;`);
        const old = message(7, { route: 'code', code, phone_hash: phone(3), sender: '+996555000333', provider_timestamp: new Date(Date.now() - 25 * 3600e3).toISOString() });
        await receive([old]);
        const oldRow = await inbox(old.message_id);
        assert.deepEqual([oldRow.status, oldRow.outcome, oldRow.sender, oldRow.message_text], ['expired', 'window_closed', null, null], 'past 24 hours: closed, nothing kept');
        const flood = Array.from({ length: 11 }, (_, i) => message(100 + i, { route: 'code', code, phone_hash: phone(4), sender: '+996555000444' }));
        for (const m of flood) await receive([m]);
        const last = await inbox(flood[10].message_id);
        assert.deepEqual([last.status, last.outcome, last.sender], ['ignored', 'flood', null], 'the 11th message a minute is taken but not handled');
        console.log('PASS receive: code starts, live conversations continue, commands and media never, invalid skipped, redelivery, STOP, 24 hours, flood');

        // A live conversation for the number of the worker tests.
        await sql(`insert into public.whatsapp_assistant_contacts(phone_hash, biz_id, last_inbound_at) values ('${phone(1)}', '${biz.a}', now());`);
        const m1 = message(1);
        assert.deepEqual(await receive([m1]), [m1.message_id]);

        // ---------------------------------------------------------------- claim, begin_reply, finish
        await sql(`delete from public.whatsapp_assistant_inbox where phone_hash <> '${phone(1)}';`);
        const m1b = message(8);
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
        const late = message(9, { provider_timestamp: new Date(Date.now() - 23.9 * 3600e3).toISOString() });
        await receive([late]);
        assert.deepEqual(await claim(), [], 'a message near the end of the window is closed at claim');
        assert.equal((await inbox(late.message_id)).status, 'expired');
        const tired = message(10);
        await receive([tired]);
        for (let i = 0; i < 5; i += 1) {
            await sql(`update public.whatsapp_assistant_inbox set available_at = now() where message_id = ${q(tired.message_id)};`);
            const l = (await claim())[0];
            await finish(l, 'retry', 'reserve_unavailable', 15);
        }
        row = await inbox(tired.message_id);
        assert.deepEqual([row.status, row.outcome, row.attempts], ['failed', 'attempts_exhausted', 5], 'five attempts at most');
        // The kill switch closes what is queued: no reply after the platform was switched off.
        const queued = message(11);
        await receive([queued]);
        await sql(`update public.billing_settings set whatsapp_assistant_enabled = false;`);
        assert.deepEqual(await claim(), [], 'switch off: nothing is leased');
        row = await inbox(queued.message_id);
        assert.deepEqual([row.status, row.outcome, row.sender, row.message_text], ['ignored', 'disabled', null, null], 'closed as disabled and scrubbed');
        await sql(`update public.billing_settings set whatsapp_assistant_enabled = true;`);
        console.log('PASS worker leases: one per number, replies once, 24-hour window, safe retries, kill switch, scrubbed at the end');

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
        assert.deepEqual(await json(`select public.client_assistant_channel_usage('${biz.a}');`), { web: 98, whatsapp: 1, telegram: 0 }, 'the super-admin split');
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
        assert.deepEqual([(await draftRow(guest.id)).contact, (await draftRow(guest.id)).summary], [null, { service: 'Стрижка' }],
            'the guest contact and the client name go once booked');
        assert.deepEqual(await json(`select public.whatsapp_assistant_claim_draft('${guest.id}', '${phone(1)}');`),
            { outcome: 'confirmed', booking_id: booking, biz_id: biz.a, client_id: null, summary: { service: 'Стрижка' } }, 'a double press: the same booking');
        const offDraft = await createDraft();
        await sql(`update public.billing_settings set whatsapp_assistant_enabled = false;`);
        assert.equal((await json(`select public.whatsapp_assistant_claim_draft('${offDraft.id}', '${phone(1)}');`)).outcome, 'disabled', 'switch off: a proposal cannot be confirmed');
        assert.equal((await draftRow(offDraft.id)).status, 'proposed', 'nothing claimed');
        await sql(`update public.billing_settings set whatsapp_assistant_enabled = true;`);
        await json(`select public.whatsapp_assistant_cancel_draft('${offDraft.id}', '${phone(1)}');`);
        assert.equal((await draftRow(offDraft.id)).summary.client, undefined, 'cancelled: no client name');
        const mine = await createDraft(phone(1), account);
        await json(`select public.whatsapp_assistant_claim_draft('${mine.id}', '${phone(1)}');`);
        assert.equal((await json(`select public.whatsapp_assistant_finish_draft('${mine.id}', '${phone(1)}', null);`)).outcome, 'released', 'slot taken: released');
        assert.equal((await json(`select public.whatsapp_assistant_cancel_draft('${mine.id}', '${phone(1)}');`)).outcome, 'cancelled');
        const open1 = await createDraft();
        const open2 = await createDraft(phone(1), null, 'b');
        assert.equal(await svc(`select public.whatsapp_assistant_cancel_open_drafts('${phone(1)}', '${biz.a}');`), '1', 'a bare «нет»: this salon only');
        assert.equal((await draftRow(open2.id)).status, 'proposed');
        assert.equal(await svc(`select public.whatsapp_assistant_cancel_open_drafts('${phone(1)}', null);`), '1', 'STOP: all salons');
        assert.deepEqual([(await draftRow(open1.id)).status, (await draftRow(open1.id)).summary.client], ['cancelled', undefined]);
        const lapsed = await createDraft();
        await sql(`update public.whatsapp_assistant_drafts set expires_at = now() - interval '1 minute' where id = '${lapsed.id}';`);
        assert.equal((await json(`select public.whatsapp_assistant_claim_draft('${lapsed.id}', '${phone(1)}');`)).outcome, 'expired');
        assert.deepEqual([(await draftRow(lapsed.id)).contact, (await draftRow(lapsed.id)).summary.client], [null, undefined], 'expired: contact and name gone');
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
        assert.deepEqual([settled.status, settled.booking_id, settled.contact, settled.summary.client], ['confirmed', stuckBooking, null, undefined], 'settled from the receipt');
        console.log('PASS drafts: one identity, claim once, double press, release, cancel, STOP, settled from the receipt');

        // ---------------------------------------------------------------- «другой салон»: the list and the search
        const extra = Array.from({ length: 12 }, () => id());
        const names = (result) => result.salons.map((x) => x.name);
        const choose = (opts = {}) => json(`select public.whatsapp_assistant_choose_salons('${opts.hash ?? phone(20)}', ${opts.client ? `'${opts.client}'` : 'null'},
            ${opts.exclude ? `'${opts.exclude}'` : 'null'}, ${opts.query === undefined ? 'null' : q(opts.query)});`);
        assert.deepEqual(names(await choose({ exclude: biz.a })), ['Салон 100% красоты'], 'the others, without the present salon and the unapproved one');
        assert.deepEqual((await choose({ exclude: biz.b })).salons, [{ biz_id: biz.a, name: 'Тестовый бизнес 1', address: null, past: false }]);
        // businesses.address is deprecated: an empty one gives the oldest active branch that has an address.
        const branch = (address, active, days) => `('${id()}', '${biz.a}', 'f', ${address === null ? 'null' : q(address)}, ${active}, now() - interval '${days} days')`;
        await sql(`update public.businesses set address = '  ' where id = '${biz.a}';
            insert into public.branches(id, biz_id, name, address, is_active, created_at) values ${[
        branch('закрытый', false, 9), branch(null, true, 8), branch(' ', true, 7), branch(' ул. Первая 1 ', true, 6), branch('ул. Вторая 2', true, 5)].join(', ')};`);
        assert.equal((await choose({ exclude: biz.b })).salons[0].address, 'ул. Первая 1', 'no business address: the branch');
        await sql(`update public.businesses set address = 'ул. Своя 3' where id = '${biz.a}';`);
        assert.equal((await choose({ exclude: biz.b })).salons[0].address, 'ул. Своя 3', 'the business address first');
        await sql(`update public.businesses set address = null where id = '${biz.a}'; delete from public.branches where biz_id = '${biz.a}' and name = 'f';
            update public.businesses set name = E' \\t' where id = '${biz.b}';`);
        assert.deepEqual(names(await choose({ exclude: biz.a })), [], 'a blank name is not listed');
        await sql(`update public.businesses set name = 'Салон 100% красоты' where id = '${biz.b}';`);
        await toggle('b', false);
        assert.deepEqual(names(await choose({ exclude: biz.a })), [], 'a salon that turned WhatsApp off is gone');
        assert.equal((await json(`select public.whatsapp_assistant_status('${biz.b}');`)).available, false, 'and a tap on an old list is refused by the same rule');
        await toggle('b', true);
        await sql(`insert into public.client_assistant_usage(biz_id, client_id, status) select '${biz.b}', '${owners.a}', 'answered' from generate_series(1, 100);`);
        assert.deepEqual(names(await choose({ exclude: biz.a })), [], 'no messages left this month: it cannot answer');
        await sql(`delete from public.client_assistant_usage where biz_id = '${biz.b}' and client_id = '${owners.a}';`);
        await sql(`update public.billing_settings set client_assistant_prelaunch_quota = 0;`);
        assert.deepEqual(names(await choose()), [], 'no client chat in the tariff');
        await sql(`update public.billing_settings set client_assistant_prelaunch_quota = 100, whatsapp_assistant_enabled = false;`);
        assert.deepEqual(names(await choose()), [], 'platform switch off');
        await sql(`update public.billing_settings set whatsapp_assistant_enabled = true;
            insert into public.businesses(id, owner_id, tz, name, slug, is_approved, whatsapp_assistant_enabled, whatsapp_code, address)
            values ${extra.map((b, i) => `('${b}', '${owners.a}', 'Asia/Bishkek', '${['Айгүл Nails', 'Beauty Box', 'Салон Ёлка'][i] ?? `Мастерская ${i}`}', 'x-${i}', true, true, 'zzzz${'abcdefghijkm'[i]}2', 'ул. ${i}')`).join(', ')};
            insert into public.bookings(biz_id, client_id, status, start_at) values
                ('${extra[10]}', '${account}', 'confirmed', now() - interval '40 days'), ('${extra[11]}', '${account}', 'paid', now() - interval '3 days'),
                ('${extra[9]}', '${account}', 'cancelled', now() - interval '1 day'), ('${extra[8]}', '${owners.b}', 'paid', now() - interval '1 day');`);
        const own = await choose({ client: account, exclude: biz.a });
        assert.equal(own.salons.length, 10, 'more than ten salons: ten rows in all');
        assert.deepEqual(names(own).slice(0, 2), ['Мастерская 11', 'Мастерская 10'], 'own past salons first, the latest first');
        assert.deepEqual(own.salons.filter((x) => x.past).map((x) => x.biz_id), [extra[11], extra[10]], 'a cancelled booking and somebody else\'s do not count');
        const general = await choose({ hash: phone(21) });
        assert.ok(general.salons.every((x) => x.past === false), 'no proven account: nothing about anybody\'s bookings');
        for (const [query, expected] of [['айгул', ['Айгүл Nails']], ['nails АЙГҮЛ', ['Айгүл Nails']], ['beautybox', ['Beauty Box']], ['салон елка', ['Салон Ёлка']],
            ['100', ['Салон 100% красоты']], ['Мастерская 11', ['Мастерская 11']], ['%', []], ['__', []], ['а', []], ['ails', []], ['скрытый', []], ['', []], ['x'.repeat(4000), []]]) {
            assert.deepEqual(names(await choose({ hash: createHash('sha256').update(query).digest('hex'), query })), expected, `search «${query.slice(0, 20)}»`);
        }
        assert.equal((await choose({ hash: phone(22), query: 'мастерская' })).salons.length, 9, 'every match up to ten');
        await sql(`update public.businesses set in_catalog = false where id in ('${extra[1]}', '${extra[11]}');`);
        assert.deepEqual(names(await choose({ hash: phone(26), query: 'beautybox' })), [], 'out of the catalogue: a stranger does not find it by name');
        assert.equal((await choose({ hash: phone(26), query: 'мастерская' })).salons.length, 8, 'nor in the list');
        assert.deepEqual(names(await choose({ hash: phone(26), client: account, query: 'мастерская 11' })), ['Мастерская 11'], 'its own client does');
        await sql(`update public.businesses set in_catalog = true where id in ('${extra[1]}', '${extra[11]}');`);
        let twentieth;
        for (let i = 0; i < 20; i += 1) twentieth = await choose({ hash: phone(23), query: 'beauty' });
        assert.deepEqual([twentieth.limited, names(twentieth)], [false, ['Beauty Box']], 'twenty an hour');
        assert.deepEqual(await choose({ hash: phone(23), query: 'beauty' }), { limited: true, salons: [] }, 'the 21st is refused');
        assert.equal((await choose({ hash: phone(24) })).limited, false, 'per number');
        await sql(`update public.whatsapp_assistant_contacts set choice_window_at = now() - interval '61 minutes' where phone_hash = '${phone(23)}';`);
        assert.equal((await choose({ hash: phone(23) })).limited, false, 'an hour later again');
        await fails(`set role service_role; select public.whatsapp_assistant_choose_salons('bad', null, null, null);`, /WHATSAPP_ASSISTANT_ARGUMENT_INVALID/);
        // The webhook while choosing: the number is still bound, so a name is taken as free text; commands stay with the inbox.
        const picker = { phone_hash: phone(25), sender: '+996555002525' };
        const routes = (n) => [message(n, { ...picker, text: 'Beauty' }), message(n + 1, { ...picker, route: 'reply', text: 'отмена' }),
            message(n + 2, { ...picker, route: 'command', text: 'отмена 1' }), message(n + 3, { ...picker, route: 'command', text: 'мои записи' }),
            message(n + 4, { ...picker, route: 'command', text: 'помощь' }),
            message(n + 5, { ...picker, route: 'button', kind: 'button', text: null, button_id: `wa1:s:${extra[1]}` })];
        assert.deepEqual(await receive(routes(700)), [], 'a number that never talked to the assistant: all to the inbox');
        await sql(`insert into public.whatsapp_assistant_contacts(phone_hash, biz_id, last_inbound_at, choosing_until) values ('${phone(25)}', '${biz.a}', now(), now() + interval '15 minutes');`);
        const picking = routes(710);
        assert.deepEqual(await receive(picking), [picking[0], picking[1], picking[5]].map((m) => m.message_id),
            'choosing: the name, a bare «отмена» and the tap; numbered commands, «мои записи», «помощь» to the inbox');
        await sql(`update public.whatsapp_assistant_contacts set last_inbound_at = now() - interval '3 days', choosing_until = now() - interval '3 days' where phone_hash = '${phone(25)}';`);
        const oldList = routes(720);
        assert.deepEqual(await receive(oldList), [oldList[5].message_id], 'days later only the tap on the old list is taken');
        await sql(`delete from public.bookings where client_id in ('${account}', '${owners.b}');
            delete from public.businesses where id in (${extra.map((b) => `'${b}'`).join(', ')});`);
        console.log('PASS another salon: who can answer, own past first, ten rows, search by name, out of the catalogue only for its own client, hourly limit, inbox routes while choosing');

        // ---------------------------------------------------------------- forget (account deletion only) and sweep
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
