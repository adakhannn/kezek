// Disposable Docker PostgreSQL only (lib/explicit-schedule-postgres.mjs); no Supabase connection or credentials.
// node scripts/test-branch-closures.mjs
//
// 20261231310000_branch_closures, the commands and the booking guard (the parity of the day calculation is in test-schedule-planned-day.mjs
// and test-schedule-planned-days.mjs; the list, the reminders, the slots and the queue on the full chain in scripts/sql/probe-branch-closures.sql):
//   - who may close, open and read; the table itself is closed to every API role;
//   - one branch, all branches, a range that overlaps an older closure, nothing left to close, dates in the zone of the business;
//   - bookings refuse a closure unless they are accepted; nothing new, no move and no confirmed hold lands in a closed branch, for a master
//     with days of his own and for one with a week only; what stayed may end earlier, be completed and be cancelled;
//   - a master with days in two branches works in the open one;
//   - opening gives every day back as it was, also for a closure that has already started;
//   - races: closing against a new booking, a move, a hold being confirmed, another closure. Whoever is first wins, nothing lands unseen.
import assert from 'node:assert/strict';
import { assertLiveFunctions, liveFunctionSql } from './lib/live-schema.cjs';
import { withSchedulePostgres } from './lib/explicit-schedule-postgres.mjs';
import { setupScheduleFixture, id, biz, branch, branch2, staff, owner, other } from './lib/explicit-schedule-fixture.mjs';

const second = id(10), manager = id(20), stranger = id(21), owner2 = id(22), biz2 = id(12), branch5 = id(16), shut = id(17);
const OUTSIDE = /SCHEDULE_OUTSIDE_WORKING_HOURS/;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await withSchedulePostgres('kezek-branch-closures', async (sql) => {
    await setupScheduleFixture(sql);
    // A visit left on a closed day is checked against the plan under the closure (private.schedule_keeps_booking).
    await sql(liveFunctionSql('private.schedule_planned_days(uuid[],date,date)'));
    const value = async (query) => (await sql(query)).split(/\r?\n/).pop();
    const json = async (query) => JSON.parse(await value(query));
    await sql(`
alter table branches add column name text;
update branches set name = case id when '${branch}' then 'Centre' else 'South' end;
insert into businesses values ('${biz2}', '${owner2}', 'America/New_York');
insert into branches values ('${branch5}', '${biz2}', true, 'Far'), ('${shut}', '${biz}', false, 'Gone');
insert into staff values ('${second}', '${biz}', '${branch}', null, true);
insert into roles(key) values ('owner'), ('staff'); -- the manager is a co-owner: admin is retired (A11)
insert into user_roles(user_id, biz_id, role_id) select '${manager}', '${biz}', id from roles where key = 'owner';
insert into user_roles(user_id, biz_id, role_id) select '${other}', '${biz}', id from roles where key = 'staff';
-- The second master works the same week from a month ago (the first one's is published below, from today).
insert into staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
    select '${second}', '${biz}', '${branch}', 'week', current_date - 30, jsonb_object_agg(d, '{"intervals":[{"start":"08:00","end":"20:00"}],"breaks":[]}'::jsonb), 1, '${owner}' from generate_series(1, 7) d;`);
    // Days counted from today in the zone of the business; the master works in the centre, and in the south on day 4.
    const day = async (shift, tz = 'Asia/Bishkek') => value(`select ((now() at time zone '${tz}')::date + ${shift})::text`);
    const D = await Promise.all(Array.from({ length: 12 }, (_, i) => day(i)));
    const hours = { intervals: [{ start: '08:00', end: '20:00' }], breaks: [] };
    const week = JSON.stringify(Object.fromEntries(Array.from({ length: 7 }, (_, i) => [i + 1, hours])));
    const publish = (revision, kind, from, where, days) => json(`select publish_staff_schedule('${staff}', '${biz}', '${owner}', ${revision}, '${kind}', '${from}', '${where}', '${days}')::text`);
    assert.equal((await publish(0, 'week', D[0], branch, week)).ok, true);
    assert.equal((await publish(1, 'day', D[4], branch2, JSON.stringify({ day: hours }))).ok, true);

    const list = (ids) => (ids ? `array[${ids.map((x) => `'${x}'`).join(',')}]::uuid[]` : 'null');
    const close = (who, where, from, to, { note = null, accept = false, business = biz } = {}) =>
        `select close_branches(${who ? `'${who}'` : 'null'}, '${business}', ${list(where)}, ${from ? `'${from}'` : 'null'}, ${to ? `'${to}'` : 'null'}, ${note === null ? 'null' : `'${note}'`}, ${accept})::text`;
    const open = (who, ids, business = biz) => `select open_branch_closures(${who ? `'${who}'` : 'null'}, '${business}', ${list(ids)})::text`;
    const book = (who, where, date, from, to, status = 'confirmed') => `insert into bookings(staff_id, biz_id, branch_id, start_at, end_at, status, expires_at)
        values ('${who}', '${biz}', '${where}', '${date} ${from}+06', '${date} ${to}+06', '${status}', ${status === 'hold' ? "now() + interval '2 minutes'" : 'null'})`;
    const days = () => value(`select string_agg(schedule_effective_day(s, '${D[0]}'::date + i)::text, '|' order by s, i) from unnest(array['${staff}', '${second}']::uuid[]) s, generate_series(0, 11) i`);
    const rows = () => value(`select coalesce(string_agg(b.name || ' ' || (c.date_from - '${D[0]}'::date) || '..' || (c.date_to - '${D[0]}'::date), ', ' order by b.name, c.date_from), '')
        from branch_closures c join branches b on b.id = c.branch_id where c.cancelled_at is null`);
    const clear = () => sql('delete from branch_closures; delete from bookings;');
    const untouched = await days();

    // ---- Who
    for (const who of [other, stranger, owner2, null]) {
        await assert.rejects(sql(close(who, [branch], D[1], D[1])), /SCHEDULE_FORBIDDEN/);
        await assert.rejects(sql(open(who, [branch])), /SCHEDULE_FORBIDDEN/);
        await assert.rejects(sql(`select branch_closures_for_manager(${who ? `'${who}'` : 'null'}, '${biz}')`), /SCHEDULE_FORBIDDEN/);
    }
    // The branch of another business, an inactive one, an unknown one, none.
    await assert.rejects(sql(close(owner, [branch5], D[1], D[1])), /SCHEDULE_INVALID_BRANCH/);
    await assert.rejects(sql(close(owner, [branch, shut], D[1], D[1])), /SCHEDULE_INVALID_BRANCH/);
    await assert.rejects(sql(close(owner2, [branch], D[1], D[1], { business: biz2 })), /SCHEDULE_INVALID_BRANCH/);
    await assert.rejects(sql(close(owner, [], D[1], D[1])), /SCHEDULE_INVALID/);
    for (const [from, to] of [[D[2], D[1]], [await day(-1), D[1]], [null, D[1]], [D[1], null], [D[1], await day(367)]]) {
        await assert.rejects(sql(close(owner, [branch], from, to)), /SCHEDULE_INVALID/);
    }
    await assert.rejects(sql(close(owner, [branch], D[1], D[1], { note: 'x'.repeat(241) })), /SCHEDULE_INVALID/);
    assert.equal(await rows(), '');
    // Not even the service role reads or writes the table: the commands are the only way.
    for (const role of ['anon', 'authenticated', 'service_role']) {
        assert.equal(await value(`select has_table_privilege('${role}', 'public.branch_closures', 'select, insert, update, delete, truncate')`), 'f');
        await assert.rejects(sql(`set role ${role}; select * from branch_closures`), /permission denied/);
        for (const signature of ['close_branches(uuid,uuid,uuid[],date,date,text,boolean)', 'open_branch_closures(uuid,uuid,uuid[])', 'branch_closures_for_manager(uuid,uuid)', 'branch_closures_ahead(uuid[],date)']) {
            assert.equal(await value(`select has_function_privilege('${role}', 'public.${signature}', 'execute')`), role === 'service_role' ? 't' : 'f', `${role} ${signature}`);
        }
    }
    assert.equal(await value("select relrowsecurity from pg_class where oid = 'public.branch_closures'::regclass"), 't');

    // ---- What: overlaps, all branches, the words
    const first = await json(close(manager, [branch], D[2], D[3], { note: '  Repair  ' }));
    assert.deepEqual([first.ids.length, first.open_bookings], [1, 0]);
    await assert.rejects(sql(close(owner, [branch], D[2], D[3])), /BRANCH_ALREADY_CLOSED/);
    // All branches over an older closure: only the days that were open are added, the inactive branch stays out.
    const all = await json(close(owner, null, D[1], D[5], { note: 'Holiday' }));
    assert.equal(all.ids.length, 3);
    assert.equal(await rows(), 'Centre 1..1, Centre 2..3, Centre 4..5, South 1..5');
    await assert.rejects(sql(`insert into branch_closures(biz_id, branch_id, date_from, date_to) values ('${biz}', '${branch}', '${D[3]}', '${D[7]}')`), /branch_closures_no_overlap/);
    await assert.rejects(sql(`insert into branch_closures(biz_id, branch_id, date_from, date_to) values ('${biz}', '${branch5}', '${D[3]}', '${D[7]}')`), /TENANT_REFERENCE_MISMATCH/);
    const seen = await json(`select branch_closures_for_manager('${manager}', '${biz}')::text`);
    assert.equal(seen.today, D[0]);
    assert.deepEqual(seen.items.map((x) => [x.branch_name, x.date_from, x.date_to, x.note]),
        [['Centre', D[1], D[1], 'Holiday'], ['South', D[1], D[5], 'Holiday'], ['Centre', D[2], D[3], 'Repair'], ['Centre', D[4], D[5], 'Holiday']]);
    const ahead = await json(`select branch_closures_ahead(array['${branch}']::uuid[], '${D[3]}')::text`);
    assert.deepEqual(ahead, [{ branch_id: branch, date_from: D[2], date_to: D[3], note: 'Repair' }, { branch_id: branch, date_from: D[4], date_to: D[5], note: 'Holiday' }]);
    const closedDay = await json(`select schedule_effective_day('${staff}', '${D[2]}')::text`);
    assert.deepEqual([closedDay.intervals, closedDay.branch_closed_until, closedDay.branch_closed_note, closedDay.source], [[], D[5], 'Repair', 'week']);
    // The form of that day still gets the plan, so saving it cannot turn the closure into a day off.
    assert.deepEqual((await json(`select read_staff_schedule_draft('${staff}', '${biz}', '${D[2]}', 'day')::text`)).days.day, hours);
    // Another business opens nothing here.
    await assert.rejects(sql(open(owner2, all.ids, biz2)), /BRANCH_CLOSURE_NOT_FOUND/);
    assert.equal((await json(open(owner, [...all.ids, ...first.ids]))).opened, 4);
    await assert.rejects(sql(open(owner, all.ids)), /BRANCH_CLOSURE_NOT_FOUND/);
    assert.equal(await days(), untouched, 'open again, every day is what it was');
    await clear();

    // ---- Two branches: the master is in the south on day 4
    await sql(close(owner, [branch], D[4], D[5]));
    await sql(book(staff, branch2, D[4], '10:00', '11:00'));
    await assert.rejects(sql(book(staff, branch, D[5], '10:00', '11:00')), OUTSIDE);
    await clear();
    await sql(close(owner, [branch2], D[4], D[5]));
    await assert.rejects(sql(book(staff, branch2, D[4], '10:00', '11:00')), OUTSIDE);
    await sql(book(staff, branch, D[5], '10:00', '11:00'));
    await clear();

    // ---- Bookings: with versions and without
    for (const who of [staff, second]) {
        await sql(`${book(who, branch, D[2], '10:00', '11:00')}; ${book(who, branch, D[3], '10:00', '11:00')}; ${book(who, branch, D[2], '15:00', '16:00', 'hold')}`);
        await assert.rejects(sql(close(owner, [branch], D[2], D[2])), (error) => /SCHEDULE_BOOKING_CONFLICT/.test(error.message) && /"total": 2/.test(error.message));
        assert.equal(await rows(), '', 'a refused closure leaves nothing');
        const before = await value("select string_agg(md5(b::text), ',' order by id) from bookings b");
        assert.equal((await json(close(owner, [branch], D[2], D[2], { accept: true }))).open_bookings, 2);
        assert.equal(await value("select string_agg(md5(b::text), ',' order by id) from bookings b"), before, 'closing touches no booking');
        assert.equal(await value('select bool_and(open_bookings_accepted) from branch_closures'), 't');
        await assert.rejects(sql(book(who, branch, D[2], '17:00', '18:00')), OUTSIDE);
        await assert.rejects(sql(book(who, branch, D[2], '17:00', '18:00', 'hold')), OUTSIDE);
        await assert.rejects(sql("update bookings set status = 'confirmed', expires_at = null where status = 'hold'"), OUTSIDE);
        await assert.rejects(sql(`update bookings set start_at = start_at - interval '1 day', end_at = end_at - interval '1 day' where status = 'confirmed' and start_at >= '${D[3]} 00:00+06'`), /SCHEDULE_OUTSIDE_WORKING_HOURS|no_overlap/);
        await assert.rejects(sql(`update bookings set end_at = end_at + interval '15 minutes' where status = 'confirmed' and start_at < '${D[3]} 00:00+06'`), OUTSIDE);
        await sql(`update bookings set end_at = end_at - interval '15 minutes' where status = 'confirmed' and start_at < '${D[3]} 00:00+06'`);
        await sql(`update bookings set status = 'paid' where status = 'confirmed' and start_at < '${D[3]} 00:00+06'`);
        await sql("update bookings set status = 'cancelled' where status = 'hold'");
        await clear();
    }
    // The visit left there does not stop the same week; a plan that would lose it is refused, so the day opened again contains it.
    await sql(book(staff, branch, D[2], '10:00', '11:00'));
    await sql(close(owner, [branch], D[2], D[2], { accept: true }));
    assert.equal((await publish(2, 'week', D[0], branch, week)).ok, true);
    assert.equal((await publish(3, 'day', D[2], branch, JSON.stringify({ day: { intervals: [], breaks: [] } }))).error, 'SCHEDULE_BOOKING_CONFLICT');
    await clear();

    // ---- The zone of the business: New York is a calendar day behind for a part of the day
    const far = await json(`select branch_closures_for_manager('${owner2}', '${biz2}')::text`);
    assert.equal(far.today, await day(0, 'America/New_York'));
    await sql(`insert into branch_closures(biz_id, branch_id, date_from, date_to) values ('${biz2}', '${branch5}', '2099-01-05', '2099-01-05')`);
    const inFar = (from, to) => value(`select private.booking_in_closed_branch('${branch5}', '${biz2}', '${from}', '${to}')`);
    assert.equal(await inFar('2099-01-05 04:30+00', '2099-01-05 05:00+00'), 'f', '23:30 on the 4th in New York');
    assert.equal(await inFar('2099-01-05 04:30+00', '2099-01-05 05:30+00'), 't');
    assert.equal(await inFar('2099-01-06 04:00+00', '2099-01-06 05:00+00'), 't');
    assert.equal(await inFar('2099-01-06 05:00+00', '2099-01-06 06:00+00'), 'f');
    await clear();

    // ---- A closure that has already started: opened from today, the days before stay closed
    const past = await day(-3);
    await sql(`insert into branch_closures(id, biz_id, branch_id, date_from, date_to, public_note, created_by) values ('${id(90)}', '${biz}', '${branch}', '${past}', '${D[4]}', 'Repair', '${owner}')`);
    assert.equal((await json(`select schedule_effective_day('${second}', '${D[0]}')::text`)).branch_closed, true);
    assert.equal((await json(open(manager, [id(90)]))).opened, 1);
    assert.equal(await value("select string_agg((date_to - date_from) || ' ' || public_note || ' ' || (cancelled_at is null), ', ' order by date_to) from branch_closures"), '2 Repair true, 7 Repair false');
    assert.equal(await days(), untouched);
    assert.equal((await json(`select schedule_effective_day('${second}', '${past}')::text`)).branch_closed, true);
    await assert.rejects(sql(open(owner, [await value('select id from branch_closures where cancelled_at is null')])), /BRANCH_CLOSURE_NOT_FOUND/);
    await clear();

    // ---- Races. The winner holds its locks until it sees the loser waiting for them, however slow the machine is.
    async function race(winner, loser) {
        const key = Math.floor(Math.random() * 1000000000) + 1;
        const one = sql(`begin; set local statement_timeout = '40s'; ${winner}; select pg_advisory_xact_lock(${key});
do $seen$ begin
    for i in 1..600 loop
        perform pg_stat_clear_snapshot();
        if exists (select 1 from pg_stat_activity where application_name = 'racer_${key}' and wait_event_type = 'Lock') then return; end if;
        perform pg_sleep(0.05);
    end loop;
    raise exception 'the second command never waited';
end $seen$; commit;`).then(() => 'ok', (error) => error.message);
        let held = false;
        for (let i = 0; i < 150 && !held; i += 1) {
            held = await sql(`select count(*) from pg_locks where locktype = 'advisory' and objid = ${key} and granted`) === '1';
            if (!held) await delay(20);
        }
        assert.ok(held, `the first command did not reach its marker: ${winner}`);
        const two = await sql(`set application_name = 'racer_${key}'; set statement_timeout = '15s'; ${loser};`).then(() => 'ok', (error) => error.message);
        assert.equal(await one, 'ok', loser);
        return two;
    }
    const shutting = close(owner, [branch], D[2], D[2]);
    for (const who of [staff, second]) {
        const landing = {
            'a new booking': ['', book(who, branch, D[2], '12:00', '13:00')],
            'a move': [book(who, branch, D[3], '12:00', '13:00'), "update bookings set start_at = start_at - interval '1 day', end_at = end_at - interval '1 day'"],
        };
        for (const [what, [seed, write]] of Object.entries(landing)) {
            if (seed) await sql(seed);
            assert.match(await race(shutting, write), OUTSIDE, `closing first, then ${what}`);
            await clear();
            if (seed) await sql(seed);
            assert.match(await race(write, shutting), /SCHEDULE_BOOKING_CONFLICT/, `${what} first, then closing`);
            assert.equal(await rows(), '');
            await clear();
        }
        // A hold taken before the closure that accepts it: never confirmed there, or confirmed first and counted.
        const confirm = "update bookings set status = 'confirmed', expires_at = null where status = 'hold'";
        const accepting = close(owner, [branch], D[2], D[2], { accept: true });
        await sql(book(who, branch, D[2], '12:00', '13:00', 'hold'));
        assert.match(await race(accepting, confirm), OUTSIDE);
        await clear();
        await sql(book(who, branch, D[2], '12:00', '13:00', 'hold'));
        assert.equal(await race(confirm, accepting), 'ok');
        assert.equal(await value("select bool_and(open_bookings_accepted) || ' ' || (select status from bookings) from branch_closures"), 'true confirmed');
        await clear();
    }
    assert.match(await race(shutting, shutting), /BRANCH_ALREADY_CLOSED/);
    assert.equal(await rows(), 'Centre 2..2');
    await clear();

    // The list and the reminders of the full chain need other tables; their text is the chain's, so is the rest of this suite.
    await sql(liveFunctionSql('public.booking_day_closed(uuid)'));
    await assertLiveFunctions(sql, { suite: 'test-branch-closures.mjs' });
});
console.log('PASS: branches closed for dates: rights, overlaps, two branches, time zone, bookings kept and refused, opening restores every day, races with bookings, moves and holds');
