// Disposable Docker PostgreSQL only (lib/explicit-schedule-postgres.mjs); no Supabase connection or credentials.
// node scripts/test-reception-desk-isolated.mjs
//
// 20261231320000_reception_desk, everything about the laptop, the PIN and the open screen that does not need a booking (the commands, the queue
// and the history on the full chain are in scripts/sql/probe-reception-desk.sql, the races of commands in scripts/test-booking-events-db.mjs):
//   - the tables and the private functions are closed to every API role, the commands are for service_role;
//   - connecting: 10 minutes, once, one branch, two laptops at most, the consent of somebody who is still the owner;
//   - the key: a new one a day, the old one for 60 seconds, a copy disconnects the laptop, 14 days without a visit, 90 days at all;
//   - the PIN: 100 wrong ones at once give five checks and no more, an attempt without an answer counts, the pause, the closed PIN, the day of a laptop;
//   - the screen: 3 minutes, 60 minutes, one person at a time, the clock of the moment and not of the transaction;
//   - a disconnected laptop, a removed person and a new PIN against a command that is already running: whoever commits first wins, nothing after it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { assertLiveFunctions, liveFunctionSql } from './lib/live-schema.cjs';
import { withSchedulePostgres } from './lib/explicit-schedule-postgres.mjs';

const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const hash = (text) => createHash('sha256').update(text).digest('hex');
const owner = id(1), administrator = id(2), master = id(3), second = id(4), third = id(5), stranger = id(6), platform = id(7), biz = id(11), branch = id(21), south = id(22);
const PIN = `scrypt$${'a'.repeat(60)}`;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await withSchedulePostgres('kezek-reception-desk', async (sql) => {
    const value = async (query) => (await sql(query)).split(/\r?\n/).pop();
    const json = async (query) => JSON.parse(await value(query));
    const refused = (query, message) => assert.rejects(sql(query), (error) => { assert.match(error.message, message, query); return true; });
    await sql(`
create role anon; create role authenticated; create role service_role;
create schema private; create schema auth;
grant usage on schema public, private to service_role;
create table auth.users(id uuid primary key, banned_until timestamptz);
create table profiles(id uuid primary key, full_name text);
create table businesses(id uuid primary key, owner_id uuid, name text, tz text, walk_in_queue_mode text not null default 'off');
create table branches(id uuid primary key, biz_id uuid references businesses, name text, is_active boolean not null default true);
create table branch_admins(branch_id uuid references branches, user_id uuid references auth.users, primary key (branch_id, user_id));
create table staff(id uuid primary key, biz_id uuid, branch_id uuid, user_id uuid, full_name text, is_active boolean not null default true);
create table roles(id uuid primary key default gen_random_uuid(), key text, scope text);
create table user_roles(user_id uuid, biz_id uuid, role_id uuid);
create table user_global_roles(user_id uuid, role_id uuid);
create table super_admins_legacy(user_id uuid);
create table user_suspensions(user_id uuid primary key);
create table user_lifecycle_commands(user_id uuid primary key, completed boolean not null default false);
create type booking_status as enum ('hold', 'confirmed', 'paid', 'cancelled', 'no_show');
create table bookings(id uuid primary key, biz_id uuid, branch_id uuid, staff_id uuid, client_id uuid, client_phone text, start_at timestamptz, end_at timestamptz, status booking_status, expires_at timestamptz);
create table booking_events(id uuid primary key default gen_random_uuid(), booking_id uuid, biz_id uuid, actor_id uuid, via text constraint booking_events_via_check check (via in ('client', 'cabinet')));
create table branch_closures(branch_id uuid, date_from date, date_to date, public_note text, cancelled_at timestamptz);
create table walk_in_queue_entries(id uuid primary key, branch_id uuid, staff_id uuid, queue_day date, status text);`);
    const catalog = JSON.parse(fs.readFileSync(new URL('../supabase/generated/function-catalog.json', import.meta.url), 'utf8')).functions;
    for (const name of ['private.business_owner', 'private.branch_administrator', 'private.booking_actor_name', 'private.booking_own_master',
        'finance_business_timezone', 'finance_is_platform_admin', 'finance_can_manage_business']) {
        for (const signature of Object.keys(catalog).filter((key) => key.replace(/^public\./, '').startsWith(`${name}(`))) await sql(liveFunctionSql(signature));
    }
    // The functions the migration only replaces, with their grants; their bodies name what it creates.
    for (const signature of ['private.booking_team_access(uuid,uuid,uuid)', 'private.online_hidden_staff(uuid,uuid)', '_internal_booking_actor_allowed(uuid,uuid,uuid,uuid)']) {
        await sql(`set check_function_bodies = off; ${liveFunctionSql(Object.keys(catalog).find((name) => name.replace(/^public\./, '') === signature))}`);
    }
    await sql(fs.readFileSync(new URL('../supabase/migrations/20261231320000_reception_desk.sql', import.meta.url), 'utf8').replace(/\r/g, ''));
    await sql(`
insert into auth.users(id) select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1, 7) n;
insert into businesses values ('${biz}', '${owner}', 'Salon', 'Asia/Bishkek', 'staff');
insert into branches values ('${branch}', '${biz}', 'Centre'), ('${south}', '${biz}', 'South');
insert into branch_admins values ('${branch}', '${administrator}');
insert into staff values ('${id(31)}', '${biz}', '${branch}', '${master}', 'Master'), ('${id(32)}', '${biz}', '${branch}', '${second}', 'Second'), ('${id(33)}', '${biz}', '${branch}', '${third}', 'Third');
insert into roles(key, scope) values ('super_admin', 'platform');
insert into user_global_roles select '${platform}', id from roles;`);

    // ---- Who may call what
    const tables = "pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname ~ '^desk_'";
    assert.equal(await value(`select count(*) from ${tables}`), '8');
    assert.equal(await value(`select count(*) from ${tables} and (not c.relrowsecurity or exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r
        where has_table_privilege(r, c.oid, 'select,insert,update,delete,truncate')))`), '0');
    for (const role of ['anon', 'authenticated']) await refused(`set role ${role}; select desk_session('${hash('x')}', null)`, /permission denied/);
    await refused(`set role service_role; select private.desk_device('${hash('x')}')`, /permission denied/);
    await refused('set role service_role; select * from desk_pins', /permission denied/);

    // ---- Connecting
    let codes = 0;
    const ask = async () => {
        codes += 1;
        const pair = { claim: hash(`claim${codes}`), code: hash(`code${codes}`) };
        await sql(`select desk_pair_start('${pair.claim}', '${pair.code}')`);
        return pair;
    };
    const approve = ({ code }, where = branch, who = owner) => `select desk_pair_approve('${biz}', '${who}', '${code}', '${where}', ' Laptop ')`;
    const claim = (pair, key) => value(`select desk_pair_claim('${pair.claim}', '${key}')`);
    let pair = await ask();
    await refused(approve(pair), /DESK_OFF/);
    await refused(`select set_desk_enabled('${biz}', '${owner}', true)`, /DESK_FORBIDDEN/);
    await sql(`select set_desk_enabled('${biz}', '${platform}', true)`);
    await refused(approve(pair, branch, administrator), /DESK_OWNER_ONLY/);
    await refused(approve({ code: hash('another code') }), /DESK_CODE/);
    assert.equal(await claim(pair, hash('key1')), 'waiting');
    await sql(approve(pair));
    await refused(approve(pair), /DESK_CODE/); // once
    await refused(`select desk_pair_preview('${biz}', '${owner}', '${pair.code}')`, /DESK_CODE/);
    assert.equal(await claim(pair, hash('key1')), 'connected');
    assert.equal(await claim(pair, hash('key1')), 'connected'); // the answer was lost on the way
    assert.equal(await claim(pair, hash('key of somebody else')), 'expired');
    // The code lives for 10 minutes, and so does the consent; the one who agreed must still be the owner and the flag must be on.
    const old = await ask();
    await sql(`update desk_pairings set expires_at = now() - interval '1 second' where claim_hash = '${old.claim}'`);
    await refused(approve(old), /DESK_CODE/);
    assert.equal(await claim(old, hash('old')), 'expired');
    pair = await ask();
    await sql(approve(pair));
    for (const [change, undo] of [
        [`update desk_pairings set approved_at = approved_at - interval '11 minutes' where claim_hash = '${pair.claim}'`, `update desk_pairings set approved_at = approved_at + interval '11 minutes' where claim_hash = '${pair.claim}'`],
        [`update businesses set owner_id = '${stranger}'`, `update businesses set owner_id = '${owner}'`], ['delete from desk_businesses', `insert into desk_businesses(biz_id) values ('${biz}')`],
    ]) {
        await sql(change);
        assert.equal(await claim(pair, hash('key2')), 'expired', change);
        await sql(undo);
    }
    // Two laptops for a branch, a consent that is not used yet counts, the other branch has its own two. Four presses at once too.
    await refused(approve(await ask()), /DESK_DEVICES_LIMIT/);
    assert.equal(await claim(pair, hash('key2')), 'connected');
    await refused(approve(await ask()), /DESK_DEVICES_LIMIT/);
    const many = [await ask(), await ask(), await ask(), await ask()];
    const pressed = await Promise.allSettled(many.map((one) => sql(approve(one, south))));
    assert.equal(pressed.filter((one) => one.status === 'fulfilled').length, 2);
    assert.ok(pressed.filter((one) => one.status === 'rejected').every((one) => /DESK_DEVICES_LIMIT/.test(one.reason.message)));
    await sql(`delete from desk_pairings where branch_id = '${south}'`);

    // ---- The key
    const key = hash('key1');
    const session = (one, next = null) => json(`select desk_session('${one}', ${next ? `'${next}'` : 'null'})`);
    const setPin = (who) => sql(`select set_desk_pin('${biz}', '${who}', '${PIN}')`);
    const device = await value(`select device_id from desk_device_keys where key_hash = '${key}'`);
    assert.deepEqual(await session(hash('nothing')), { status: 'none' });
    let seen = await session(key, hash('next1'));
    assert.deepEqual([seen.status, seen.rotate, seen.branch_name, seen.people], ['ready', false, 'Centre', [{ user_id: administrator, name: null, pin: 'none' }]]);
    assert.equal(await value(`select count(*) from desk_device_keys where key_hash = '${hash('next1')}'`), '0'); // not yet a day
    const aged = (one) => sql(`update desk_device_keys set used_at = used_at - interval '25 hours' where key_hash = '${one}'`);
    await aged(key);
    // Two tabs ask at the same moment: one new key, not two.
    const both = await Promise.all([session(key, hash('next1')), session(key, hash('next2'))]);
    assert.equal(both.filter((one) => one.rotate).length, 1);
    const offered = both[0].rotate ? hash('next1') : hash('next2');
    assert.equal((await session(key, hash('next3'))).rotate, false); // the offered one is on its way
    // It never came (no answer for a minute): another one.
    await sql(`update desk_device_keys set issued_at = issued_at - interval '61 seconds' where key_hash = '${offered}'`);
    assert.equal((await session(key, hash('next3'))).rotate, true);
    const current = hash('next3');
    assert.equal((await session(current)).status, 'ready');
    assert.equal((await session(key)).status, 'ready'); // a second tab, for a minute
    assert.equal(await value(`select replaced_at is null from desk_device_keys where key_hash = '${current}'`), 't');
    await refused(`begin; update desk_device_keys set replaced_at = replaced_at - interval '61 seconds' where key_hash = '${key}'; select private.desk_device('${key}');`, /DESK_KEY_OLD/);

    // ---- The PIN
    await sql(`select set_desk_people('${biz}', '${owner}', '${branch}', array['${master}', '${second}', '${third}', '${owner}']::uuid[], true)`);
    for (const who of [administrator, master, second, third, owner]) await setPin(who);
    await refused(`select set_desk_pin('${biz}', '${stranger}', '${PIN}')`, /DESK_PIN_NOT_YOURS/);
    const attempt = (who, one = current) => json(`select desk_pin_attempt('${one}', '${who}')`);
    const result = (unlock, ok, one = current) => json(`select desk_pin_result('${one}', '${unlock}', ${ok})`);
    const open = async (who, one = current) => (await result((await attempt(who, one)).unlock, true, one)).unlock;
    const pinOf = (who) => value(`select failures || ' ' || coalesce((paused_until > clock_timestamp())::text, '-') || ' ' || (closed_at is not null)::text from desk_pins where user_id = '${who}'`);
    const count = () => value(`select wrong_count from desk_devices where id = '${device}'`);
    const forget = () => sql('update desk_pins set failures = 0, paused_until = null, closed_at = null; update desk_devices set wrong_count = 0');
    assert.deepEqual(await attempt(stranger), { status: 'person' });
    assert.equal((await attempt(master)).pin_hash, PIN);
    assert.equal(await pinOf(master), '1 - false'); // no answer yet, and it is counted
    await forget();

    // 100 wrong PINs at the same moment, each with its answer: five reach the check, ninety-five hear of the pause. A hundred clients inside the
    // container (one may wait for a free connection of the server), a transaction for the attempt and one for the answer, as the site does it.
    await sql(`create table heard(word text);
create procedure guess_wrong() language plpgsql as $$
declare a jsonb;
begin
    a := public.desk_pin_attempt('${current}', '${master}');
    commit;
    if a ->> 'unlock' is not null then perform public.desk_pin_result('${current}', (a ->> 'unlock')::uuid, false); end if;
    insert into heard values (a ->> 'status');
end;
$$;`);
    await sql(String.raw`\! for i in $(seq 100); do (until psql -X -q -U postgres -d postgres -v ON_ERROR_STOP=1 -c 'call guess_wrong()' 2>/dev/null; do sleep 0.1; done) & done; wait`);
    assert.equal(await value("select string_agg(word || ' ' || n, ', ' order by word) from (select word, count(*) n from heard group by word) x"), 'check 5, paused 95');
    assert.equal(await pinOf(master), '5 true false');
    assert.equal(await count(), '5');
    // The right PIN does not pass during the pause; after it five more, then only the owner helps.
    assert.equal((await attempt(master)).status, 'paused');
    await sql("update desk_pins set paused_until = now() - interval '1 second' where paused_until is not null");
    for (let left = 4; left >= 1; left -= 1) assert.deepEqual(await result((await attempt(master)).unlock, false), { status: 'wrong', left });
    assert.deepEqual(await result((await attempt(master)).unlock, false), { status: 'closed' });
    assert.equal((await attempt(master)).status, 'closed');
    assert.equal(await value(`select private.desk_pin_state('${biz}', '${master}')`), 'closed');
    assert.equal(await value(`select reset_desk_pin('${biz}', '${owner}', '${master}')`), 't');
    assert.equal((await attempt(master)).status, 'none');
    await setPin(master);
    // The tenth attempt may be the right one: it opens, and the counters are gone.
    await sql(`update desk_pins set failures = 9 where user_id = '${second}'`);
    assert.equal((await result((await attempt(second)).unlock, true)).status, 'open');
    assert.equal(await pinOf(second), '0 - false');
    // The laptop: 20 wrong ones a day for everybody together, then no PIN at all, until the owner allows it. A new day starts again.
    await sql("update desk_devices set wrong_count = 18, wrong_day = (now() at time zone 'Asia/Bishkek')::date");
    assert.equal((await result((await attempt(second)).unlock, false)).status, 'wrong');
    assert.equal((await result((await attempt(third)).unlock, false)).status, 'blocked');
    await refused(`select desk_pin_attempt('${current}', '${owner}')`, /DESK_BLOCKED/);
    assert.equal((await session(current)).status, 'blocked');
    assert.equal(await value(`select desk_device_change('${biz}', '${owner}', '${device}', 'unblock')`), 't');
    await sql(`update desk_devices set wrong_count = 19, wrong_day = wrong_day - 1 where id = '${device}'`);
    assert.equal((await result((await attempt(third)).unlock, false)).status, 'wrong');
    assert.equal(await count(), '1');
    await forget();
    // An answer is taken once, within 30 seconds, for the PIN that was read, on the same laptop.
    let tried = (await attempt(third)).unlock;
    await result(tried, false);
    await refused(`select desk_pin_result('${current}', '${tried}', true)`, /DESK_LOCKED/);
    tried = (await attempt(third)).unlock;
    await refused(`select desk_pin_result('${hash('key2')}', '${tried}', true)`, /DESK_LOCKED/);
    await sql(`update desk_unlocks set requested_at = requested_at - interval '31 seconds' where id = '${tried}'`);
    await refused(`select desk_pin_result('${current}', '${tried}', true)`, /DESK_LOCKED/);
    tried = (await attempt(third)).unlock;
    await setPin(third);
    assert.equal((await result(tried, true)).status, 'none');
    tried = (await attempt(third)).unlock;
    await sql(`select set_desk_people('${biz}', '${owner}', '${branch}', array['${third}']::uuid[], false)`);
    assert.equal(await value(`select count(*) from desk_pins where user_id = '${third}'`), '0');
    assert.equal((await result(tried, true)).status, 'none');

    // ---- The open screen
    const act = (unlock, one = current) => `select desk_activity('${one}', '${unlock}')`;
    const look = (unlock, one = current) => `select desk_context('${one}', '${unlock}')`;
    const shift = (unlock, what, by) => sql(`update desk_unlocks set ${what} = ${what} - interval '${by}' where id = '${unlock}'`);
    let unlock = await open(master);
    await sql(act(unlock));
    await refused(look(unlock, hash('key2')), /DESK_LOCKED/); // another laptop of the same branch
    await shift(unlock, 'last_action_at', '170 seconds');
    await sql(look(unlock)); // a look does not move the term
    assert.equal(await value(`select clock_timestamp() - last_action_at > interval '170 seconds' from desk_unlocks where id = '${unlock}'`), 't');
    await sql(act(unlock)); // a touch does
    await shift(unlock, 'last_action_at', '180 seconds');
    await refused(look(unlock), /DESK_LOCKED/);
    await refused(act(unlock), /DESK_LOCKED/);
    unlock = await open(master);
    await shift(unlock, 'opened_at', '60 minutes');
    await refused(act(unlock), /DESK_LOCKED/);
    // Another person, or another tab: the first screen closes.
    unlock = await open(master);
    const other = await open(second);
    await refused(look(unlock), /DESK_LOCKED/);
    await sql(`select desk_lock('${current}', '${other}')`);
    await refused(look(other), /DESK_LOCKED/);
    // The term is looked at again at the end, by the clock of that moment.
    unlock = await open(master);
    await refused(`begin; select private.desk_begin('${current}', '${unlock}'); update desk_unlocks set last_action_at = clock_timestamp() - interval '179 seconds' where id = '${unlock}';
        select pg_sleep(1.2); select private.desk_end('${current}', '${unlock}', true); commit;`, /DESK_LOCKED/);

    // ---- A revocation against a command that is running. The command holds its locks, the revocation waits for it and the next command is refused;
    //      the other way round the command is refused at its end and nothing of it stays.
    //      No clocks: the command stops where `stop` says, shows it by an advisory lock, and goes on when a row appears in «go».
    await sql('create table go(n integer)');
    const stopped = 'select pg_advisory_xact_lock(77); do $$ begin while not exists (select 1 from go) loop perform pg_sleep(0.05); end loop; end; $$;';
    const running = async (one, stop) => {
        const ended = sql(`begin; select private.desk_begin('${current}', '${one}'); insert into booking_events(biz_id, actor_id, via) values ('${biz}', '${master}', 'cabinet');
            ${stop === 'before the end' ? stopped : ''} select private.desk_end('${current}', '${one}', true); ${stop === 'before the commit' ? stopped : ''} commit;`).then(() => 'done', (error) => error.message);
        while (await value("select count(*) from pg_locks where locktype = 'advisory' and objid = 77 and granted") === '0') await wait(50);
        return { ended };
    };
    const restore = async () => {
        await sql(`update desk_devices set revoked_at = null, revoke_reason = null, revoked_by = null where id = '${device}'; update staff set is_active = true, user_id = '${master}' where id = '${id(31)}';
            delete from user_suspensions; insert into desk_businesses(biz_id) values ('${biz}') on conflict do nothing; truncate booking_events; truncate go;
            select set_desk_people('${biz}', '${owner}', '${branch}', array['${master}']::uuid[], true);`);
        await setPin(master);
        return open(master);
    };
    const revocations = {
        'the laptop is disconnected': () => `select desk_device_change('${biz}', '${owner}', '${device}', 'disconnect')`,
        'the person is unmarked': () => `select set_desk_people('${biz}', '${owner}', '${branch}', array['${master}']::uuid[], false)`,
        'the person is dismissed': () => `update staff set is_active = false where id = '${id(31)}'`,
        'the card is given away': () => `update staff set user_id = null where id = '${id(31)}'`,
        'a new PIN': () => `select set_desk_pin('${biz}', '${master}', '${PIN}')`,
        'the PIN is reset': () => `select reset_desk_pin('${biz}', '${owner}', '${master}')`,
        'the flag is off': () => `select set_desk_enabled('${biz}', '${platform}', false)`,
        'the account is blocked': () => `insert into user_suspensions values ('${master}')`,
        'the screen is closed': () => `select desk_lock('${current}', '${unlock}')`,
    };
    for (const [what, change] of Object.entries(revocations)) {
        unlock = await restore();
        let command = await running(unlock, 'before the end');
        await sql(change());
        await sql('insert into go values (1)');
        assert.match(await command.ended, /DESK_(LOCKED|DEVICE|OFF)/, what);
        assert.equal(await value('select count(*) from booking_events'), '0', `${what}: the work of a refused command is gone`);
        unlock = await restore();
        command = await running(unlock, 'before the commit');
        const revoked = sql(change());
        await wait(300);
        await sql('insert into go values (1)');
        await revoked;
        assert.equal(await command.ended, 'done', what);
        assert.equal(await value(`select via || ' ' || (desk_device_id = '${device}') from booking_events`), 'desk true', what);
        await refused(act(unlock), /DESK_(LOCKED|DEVICE|OFF)/);
    }
    unlock = await restore();

    // ---- A copy of the key: whichever of the two is left behind gives the laptop away, once, and the owner sees it for a week.
    await aged(current);
    assert.equal((await session(current, hash('thief'))).rotate, true);
    assert.equal((await session(hash('thief'))).status, 'ready'); // the copy took the new key first
    await sql(`update desk_device_keys set replaced_at = now() - interval '61 seconds' where key_hash = '${current}'`);
    seen = await session(current);
    assert.deepEqual(seen, { status: 'disconnected', reason: 'key_copied', tell: biz });
    assert.deepEqual(await session(current), { status: 'disconnected', reason: 'key_copied' });
    assert.equal((await session(hash('thief'))).status, 'disconnected');
    await refused(act(unlock, hash('thief')), /DESK_DEVICE/);
    const overview = () => json(`select desk_overview('${biz}', '${owner}')`);
    assert.equal((await overview()).devices.filter((one) => one.copied_at).length, 1);
    await sql("update desk_devices set revoked_at = revoked_at - interval '8 days' where revoke_reason = 'key_copied'");
    assert.equal((await overview()).devices.length, 1);
    // The terms of the second laptop.
    const last = hash('key2');
    assert.equal((await session(last)).status, 'ready');
    for (const [column, days] of [['last_seen_at', 14], ['connected_at', 90]]) {
        await sql(`update desk_devices set ${column} = now() - interval '${days} days 1 minute' where revoked_at is null`);
        await refused(`select desk_pin_attempt('${last}', '${master}')`, /DESK_DEVICE/);
        assert.deepEqual(await session(last), { status: 'disconnected', reason: 'expired' });
        await sql("update desk_devices set revoked_at = null, revoke_reason = null, last_seen_at = now(), connected_at = now() where revoke_reason = 'expired'");
    }
    // Nothing that can open a desk is told to anybody.
    assert.doesNotMatch(JSON.stringify([await overview(), await session(last), await json(`select desk_pin_places('${master}')`)]), /scrypt|[0-9a-f]{64}/);

    await assertLiveFunctions(sql, { suite: 'test-reception-desk-isolated.mjs' });
});
console.log('The reception desk: connecting, the key, the PIN, the open screen and the revocations passed.');
