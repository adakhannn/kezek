// Integration fixture for 20261231390000_client_chat_staff («Позвать сотрудника», docs/assistant/ASSISTANT.md §v7). A disposable
// PostgreSQL with the tables the functions read and the live access predicates:
//   * RLS on, no table grants at all (service_role included); the functions are for service_role only;
//   * off by default: no conversation until the owner turns it on; only an owner (also a co-owner) or a platform admin has the switch;
//   * one open conversation per client and business, three a day; the history said to the bot is marked before_call;
//   * the owner, a co-owner and an administrator of an open branch answer; a master, a client, another owner, a platform
//     admin and an administrator of a closed branch do not, and a foreign conversation answers as not found;
//   * notices: the team once per 10 minutes until somebody answers, the client only when the answer was not read;
//   * lease, retry, quiet-hours delay; the sweep closes idle conversations and deletes old ones; the account deletion cascades.
// Synthetic data only; no Supabase connection.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { applyMigrationFunctionsWhereExist, assertLiveFunctions, bookingChatCompletionSql, liveFunctionSql } = require('./lib/live-schema.cjs');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', file), 'utf8').replace(/\r/g, '');
const container = `kezek-client-chat-${randomUUID()}`;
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
const json = async (input) => JSON.parse(await sql(`set role service_role; ${input}`) || 'null');
const fails = (input, pattern, message) => assert.rejects(sql(`set role service_role; ${input}`), pattern, message);

const id = () => randomUUID();
const q = (value) => `'${String(value).replace(/'/g, "''")}'`;
const [bizA, bizB, branchOpen, branchClosed] = [id(), id(), id(), id()];
const [ownerA, ownerB, admin, desk, deskClosed, master, platform, client, client2] = [id(), id(), id(), id(), id(), id(), id(), id(), id()];
const R = { owner: id(), admin: id(), staff: id(), superAdmin: id() };
const people = { ownerA, ownerB, admin, desk, deskClosed, master, platform, client, client2 };
let created = false;

const start = (who = client, text = 'Нужен сотрудник', history = [], biz = bizA) =>
    json(`select public.client_chat_start('${biz}', '${who}', ${q(text)}, ${q(JSON.stringify(history))}::jsonb);`);
const own = (who = client, biz = bizA) => json(`select public.client_chat_read_own('${biz}', '${who}');`);
const say = (text, who = client) => json(`select public.client_chat_client_send('${bizA}', '${who}', ${q(text)});`);
const answer = (thread, text, who = desk) => json(`select public.client_chat_staff_send('${who}', '${thread}', ${q(text)});`);
const inbox = (who = ownerA, biz = bizA) => json(`select public.client_chat_inbox('${who}', '${biz}');`);
const claim = () => json(`select coalesce(jsonb_agg(to_jsonb(c)), '[]') from public.client_chat_claim_notices() c;`);
const finish = (notice, outcome, extra = '') => sql(`set role service_role; select public.client_chat_finish_notice('${notice.id}', '${notice.lease_token}', '${outcome}'${extra});`);
const pending = () => sql(`select coalesce(string_agg(audience || ':' || status, ',' order by created_at, audience), '') from public.client_chat_notices where status in ('pending', 'processing');`);

(async () => {
    try {
        await docker(['run', '--detach', '--rm', '--network', 'none', '--tmpfs', '/var/lib/postgresql/data', '--name', container, '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', POSTGRES_IMAGE]);
        created = true;
        let ready = false;
        for (let i = 0; i < 120 && !ready; i += 1) {
            try {
                if (await docker(['exec', container, 'cat', '/proc/1/comm']) === 'postgres') {
                    await docker(['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']);
                    ready = true;
                }
            } catch { /* still starting */ }
            if (!ready) await new Promise((r) => setTimeout(r, 500));
        }
        assert.ok(ready, 'PostgreSQL did not start');

        await sql(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema private;
            grant usage on schema public to anon, authenticated, service_role;
            alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
            create table auth.users(id uuid primary key);
            create table public.businesses(id uuid primary key, owner_id uuid, name text, is_approved boolean default true, client_assistant_enabled boolean not null default false);
            create table public.branches(id uuid primary key, biz_id uuid, is_active boolean);
            create table public.branch_admins(branch_id uuid, user_id uuid);
            create table public.roles(id uuid primary key, key text, scope text);
            create table public.user_roles(user_id uuid, role_id uuid, biz_id uuid);
            create table public.user_global_roles(user_id uuid, role_id uuid);
            create table public.super_admins_legacy(user_id uuid);
            create table public.profiles(id uuid primary key, full_name text);`);
        await sql(['public.finance_is_platform_admin(uuid)', 'private.client_assistant_service_guard()', 'private.client_assistant_manager_guard(uuid,uuid)']
            .map(liveFunctionSql).join('\n'));
        await sql(read('20261231390000_client_chat_staff.sql'));
        await sql(bookingChatCompletionSql(2));
        // 20261231520000 (audit A11 step 2): the functions without the retired keys admin and manager.
        await applyMigrationFunctionsWhereExist(sql, '20261231520000_retire_admin_manager_functions.sql');
        await sql(`insert into auth.users values ${Object.values(people).map((u) => `('${u}')`).join(', ')};
            insert into public.profiles values ('${client}', 'Айша'), ('${client2}', 'Нурлан'), ('${desk}', 'Айгуль');
            insert into public.businesses(id, owner_id, name) values ('${bizA}', '${ownerA}', 'A'), ('${bizB}', '${ownerB}', 'B');
            insert into public.branches values ('${branchOpen}', '${bizA}', true), ('${branchClosed}', '${bizA}', false);
            insert into public.branch_admins values ('${branchOpen}', '${desk}'), ('${branchClosed}', '${deskClosed}');
            insert into public.roles values ('${R.owner}', 'owner', 'business'), ('${R.admin}', 'admin', 'business'), ('${R.staff}', 'staff', 'business'), ('${R.superAdmin}', 'super_admin', 'platform');
            insert into public.user_roles values ('${admin}', '${R.owner}', '${bizA}') /* a co-owner: the role admin is retired (A11) */, ('${master}', '${R.staff}', '${bizA}');
            insert into public.user_global_roles values ('${platform}', '${R.superAdmin}');`);

        // ---------------------------------------------------------------- grants
        assert.equal(await sql(`select count(*) from information_schema.role_table_grants where table_name like 'client\\_chat\\_%'
            and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC');`), '0', 'no table grants');
        assert.equal(await sql(`select bool_and(relrowsecurity) from pg_class where relname in ('client_chat_threads', 'client_chat_messages', 'client_chat_notices');`), 't', 'RLS on');
        const fns = (await sql(`select string_agg(p.oid::regprocedure::text || '#' || p.prosecdef || '#' || array_to_string(p.proconfig, ';'), '|') from pg_proc p
            join pg_namespace n on n.oid = p.pronamespace where p.proname like 'client\\_chat\\_%';`)).split('|');
        assert.equal(fns.length, 21, 'eighteen public and three private functions');
        for (const entry of fns) {
            const [fn, definer, config] = entry.split('#');
            assert.equal(`${definer};${config}`, 'true;search_path=pg_catalog, public', fn);
            const expected = fn.startsWith('private.') ? 'false,false' : 'false,false,true';
            assert.equal(await sql(`select concat_ws(',', has_function_privilege('anon', '${fn}', 'execute')::text, has_function_privilege('authenticated', '${fn}', 'execute')::text${
                fn.startsWith('private.') ? '' : `, has_function_privilege('service_role', '${fn}', 'execute')::text`});`), expected, fn);
        }
        console.log('PASS grants');

        // ---------------------------------------------------------------- the switch
        assert.deepEqual(await json(`select public.client_chat_status('${bizA}', '${client}');`), { enabled: false, open: false });
        await fails(`select public.client_chat_start('${bizA}', '${client}', 'x');`, /CLIENT_CHAT_DISABLED/);
        // "admin" is a co-owner (the role owner; the role admin is retired, A11): like the owner, not refused here.
        for (const who of [desk, master, client, ownerB]) {
            await fails(`select public.client_chat_set_enabled('${bizA}', '${who}', true);`, /CLIENT_ASSISTANT_FORBIDDEN/);
        }
        assert.deepEqual(await json(`select public.client_chat_set_enabled('${bizA}', '${ownerA}', true);`), { enabled: true });
        assert.equal((await json(`select public.client_chat_status('${bizA}');`)).enabled, false, 'the booking chat itself is off');
        await sql(`update public.businesses set client_assistant_enabled = true;`);
        assert.equal((await json(`select public.client_chat_status('${bizA}');`)).enabled, true);
        assert.equal((await json(`select public.client_chat_status('${bizB}');`)).enabled, false, 'another business stays off');
        console.log('PASS the owner\'s switch');

        // ---------------------------------------------------------------- one conversation
        assert.equal(await own(), null);
        const first = await start(client, '  Позовите человека ', [
            { role: 'user', content: 'Сколько стоит?' }, { role: 'assistant', content: 'a'.repeat(1500) }, { role: 'system', content: 'no' }, { role: 'user', content: ' ' },
        ]);
        assert.deepEqual(first.messages.map((m) => [m.author, m.before_call, m.text.length]), [['client', true, 14], ['assistant', true, 1000], ['client', false, 17]]);
        assert.equal(first.client_name, undefined, 'the client\'s copy names nobody');
        assert.equal((await start(client, 'ещё раз')).id, first.id, 'the open one is returned');
        assert.equal((await say('Я жду')).messages.length, 4);
        await fails(`select public.client_chat_client_send('${bizA}', '${client2}', 'x');`, /CLIENT_CHAT_CLOSED/, 'no conversation of their own');
        await fails(`select public.client_chat_client_send('${bizA}', '${client}', '${'x'.repeat(1001)}');`, /CLIENT_CHAT_ARGUMENT_INVALID/);
        await fails(`select public.client_chat_start('${bizA}', '${client}', 'x', '{}'::jsonb);`, /CLIENT_CHAT_ARGUMENT_INVALID/);

        // ---------------------------------------------------------------- who answers
        for (const who of [ownerA, admin, desk]) {
            const list = await inbox(who);
            assert.deepEqual([list.enabled, list.waiting, list.threads.length], [true, 1, 1]);
            assert.deepEqual([list.threads[0].client_name, list.threads[0].preview, list.threads[0].waiting], ['Айша', 'Я жду', true]);
            assert.equal((await json(`select public.client_chat_read('${who}', '${first.id}');`)).client_name, 'Айша');
        }
        for (const who of [ownerB, deskClosed, master, platform, client]) {
            await fails(`select public.client_chat_inbox('${who}', '${bizA}');`, /CLIENT_CHAT_FORBIDDEN/);
            await fails(`select public.client_chat_read('${who}', '${first.id}');`, /CLIENT_CHAT_NOT_FOUND/);
            await fails(`select public.client_chat_staff_send('${who}', '${first.id}', 'x');`, /CLIENT_CHAT_NOT_FOUND/);
            await fails(`select public.client_chat_staff_close('${who}', '${first.id}');`, /CLIENT_CHAT_NOT_FOUND/);
        }
        console.log('PASS one conversation, the right people');

        // ---------------------------------------------------------------- notices to the team
        assert.equal(await pending(), 'staff:pending', 'several messages, one notice');
        let [notice, ...rest] = await claim();
        assert.equal(rest.length, 0);
        assert.deepEqual([notice.audience, notice.biz_id, notice.client_id], ['staff', bizA, client]);
        assert.deepEqual(await claim(), [], 'leased');
        assert.equal(await finish({ ...notice, lease_token: id() }, 'sent'), 'lost');
        assert.equal(await finish(notice, 'retry', `, array['${admin}']::uuid[], 'down'`), 'pending');
        assert.deepEqual(await claim(), [], 'the pause after a failure');
        await sql(`update public.client_chat_notices set due_at = now();`);
        [notice] = await claim();
        assert.deepEqual(notice.sent_user_ids, [admin], 'who already got it is kept');
        assert.equal(await finish(notice, 'retry', `, '{}', null, now() + interval '9 hours'`), 'pending');
        assert.equal(await sql(`select attempts || ',' || (due_at > now() + interval '8 hours') from public.client_chat_notices;`), '1,true', 'the quiet hours are not an attempt');
        await sql(`update public.client_chat_notices set due_at = now();`);
        [notice] = await claim();
        assert.equal(await finish(notice, 'sent', `, array['${desk}']::uuid[]`), 'sent');
        await say('Алло');
        assert.equal(await pending(), '', 'nobody answered yet: no second notice within 10 minutes');
        await sql(`update public.client_chat_notices set created_at = created_at - interval '11 minutes';`);
        await say('Есть кто?');
        assert.equal(await pending(), 'staff:pending');

        // ---------------------------------------------------------------- the answer and the client's notice
        const answered = await answer(first.id, 'Здравствуйте!');
        assert.deepEqual([answered.messages.at(-1).author, answered.messages.at(-1).name, answered.client_name], ['staff', 'Айгуль', 'Айша']);
        assert.equal(await pending(), 'client:pending', 'the team is not told after an answer');
        assert.equal((await inbox()).waiting, 0);
        assert.deepEqual(await claim(), [], 'a minute to read it in the open chat');
        const seen = await own();
        assert.deepEqual([seen.unread, seen.messages.at(-1).text, seen.messages.at(-1).name], [true, 'Здравствуйте!', undefined]);
        assert.equal((await own()).unread, false);
        await sql(`update public.client_chat_notices set due_at = now() where status = 'pending';`);
        assert.deepEqual(await claim(), [], 'read: nothing to send');
        assert.equal(await pending(), '');
        await answer(first.id, 'Приходите в 15:00', ownerA);
        await sql(`update public.client_chat_notices set due_at = now() where status = 'pending';`);
        [notice] = await claim();
        assert.equal(notice.audience, 'client');
        assert.equal(await finish(notice, 'sent'), 'sent');
        await say('Спасибо');
        assert.equal(await pending(), 'staff:pending', 'a new question after an answer tells the team at once');
        console.log('PASS notices');

        // ---------------------------------------------------------------- closing, limits
        assert.equal((await json(`select public.client_chat_staff_close('${desk}', '${first.id}');`)).closed_by, 'staff');
        assert.equal(await pending(), '');
        await fails(`select public.client_chat_staff_send('${desk}', '${first.id}', 'x');`, /CLIENT_CHAT_CLOSED/);
        assert.equal((await own()).status, 'closed', 'the client sees that it ended');
        assert.notEqual((await start()).id, first.id);
        assert.equal(await sql(`set role service_role; select public.client_chat_client_close('${bizA}', '${client}');`), 't');
        assert.equal(await sql(`set role service_role; select public.client_chat_client_close('${bizA}', '${client}');`), 'f');
        assert.equal(await pending(), '');
        const third = await start();
        await sql(`insert into public.client_chat_messages(thread_id, author, body) select '${third.id}', 'client', 'x' from generate_series(1, 199);`);
        await fails(`select public.client_chat_client_send('${bizA}', '${client}', 'x');`, /CLIENT_CHAT_LIMIT/);
        await json(`select public.client_chat_client_close('${bizA}', '${client}');`.replace('select ', 'select to_jsonb(').replace(/\);$/, '));'));
        await fails(`select public.client_chat_start('${bizA}', '${client}', 'x');`, /CLIENT_CHAT_LIMIT/, 'three a day');
        const race = await Promise.all([start(client2), start(client2), start(client2)]);
        assert.equal(new Set(race.map((t) => t.id)).size, 1, 'pressed three times at once: one conversation');
        console.log('PASS closing and limits');

        // ---------------------------------------------------------------- sweep and deletion
        await sql(`update public.client_chat_threads set last_client_at = now() - interval '4 days' where id = '${race[0].id}';
            update public.client_chat_threads set closed_at = now() - interval '31 days' where id = '${first.id}';`);
        assert.equal(await sql('set role service_role; select public.client_chat_sweep();'), '2');
        assert.equal(await sql(`select closed_by from public.client_chat_threads where id = '${race[0].id}';`), 'auto');
        assert.equal(await sql(`select count(*) from public.client_chat_messages where thread_id = '${first.id}';`), '0');
        // ---------------------------------------------------------------- the conversation held in Telegram (20261231440000)
        const tg = (fn, args) => json(`select to_jsonb(public.client_chat_telegram_${fn}(${args}));`);
        assert.equal(await tg('open', `'${bizA}', '${client2}'`), false);
        const site = await start(client2, 'С сайта');
        await answer(site.id, 'Ответ на сайте');
        assert.equal(await tg('open', `'${bizA}', '${client2}'`), false, 'a conversation of the site is not Telegram\'s');
        assert.equal(await tg('unsent', `'${site.id}'`), null);
        const moved = await tg('start', `'${bizA}', '${client2}', 'Из Telegram'`);
        assert.equal(moved.id, site.id, 'one open conversation, wherever the client writes');
        assert.equal(await tg('open', `'${bizA}', '${client2}'`), true);
        assert.deepEqual(await tg('unsent', `'${site.id}'`), { ended: false, messages: [] }, 'what was answered on the site is not repeated');
        await sql(`update public.client_chat_notices set status = 'skipped' where status in ('pending', 'processing');`);
        await answer(site.id, 'Первый');
        await answer(site.id, 'Второй');
        [notice, ...rest] = await claim();
        assert.deepEqual([notice.audience, rest.length], ['client', 0], 'due at once, one notice for both');
        const unsent = await tg('unsent', `'${site.id}'`);
        assert.deepEqual([unsent.ended, unsent.messages.map((m) => m.text)], [false, ['Первый', 'Второй']]);
        await sql(`set role service_role; select public.client_chat_telegram_sent('${site.id}', ${unsent.messages[0].id});`);
        assert.deepEqual((await tg('unsent', `'${site.id}'`)).messages.map((m) => m.text), ['Второй'], 'a repeat goes on from the next one');
        assert.equal((await own(client2)).unread, true, 'not all of it has reached the client');
        await sql(`set role service_role; select public.client_chat_telegram_sent('${site.id}', ${unsent.messages[1].id});`);
        assert.equal(await finish(notice, 'sent'), 'sent');
        await json(`select public.client_chat_staff_close('${desk}', '${site.id}');`);
        [notice] = await claim();
        assert.equal(notice?.audience, 'client', 'the end is told in Telegram');
        assert.deepEqual(await tg('unsent', `'${site.id}'`), { ended: true, messages: [] });
        assert.equal(await finish(notice, 'sent'), 'sent');
        assert.equal(await tg('open', `'${bizA}', '${client2}'`), false);
        for (const role of ['anon', 'authenticated']) {
            await assert.rejects(sql(`set role ${role}; select public.client_chat_telegram_unsent('${site.id}');`), /permission denied/);
        }
        console.log('PASS the conversation held in Telegram');

        await sql(`delete from auth.users where id in ('${client}', '${client2}');`);
        assert.equal(await sql(`select (select count(*) from public.client_chat_threads) + (select count(*) from public.client_chat_messages) + (select count(*) from public.client_chat_notices);`), '0', 'the account takes its conversations along');
        console.log('PASS sweep and account deletion');
        await assertLiveFunctions(sql, { suite: 'test-client-chat-staff-isolated.cjs' });
        console.log('client chat staff: all checks passed');
    } finally {
        if (created) await docker(['rm', '--force', container]).catch(() => undefined);
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
