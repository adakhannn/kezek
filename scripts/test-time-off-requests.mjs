// Disposable Docker PostgreSQL only (lib/explicit-schedule-postgres.mjs); no Supabase connection or credentials.
// node scripts/test-time-off-requests.mjs
//
// 20261231360000_staff_time_off_requests (step 9 of docs/design/SCHEDULE_SIMPLIFICATION.md) on the explicit-schedule fixture with
// the day-off tables (20261224090000/090100) and create_staff_absence of 20261231280000:
//   - grants: the table is read by the API roles only through RLS and written by nobody; the commands are service role only;
//   - RLS: a master reads his own requests, never another master's; the owner and the old role admin read the business's;
//   - request: only the master of the card; dates; a duplicate or overlapping request, days already off, the limit;
//   - decline, withdraw, decided twice; approval through create_staff_absence: refused over a booking (the request stays pending),
//     «Закрыть и решить позже», approval of a shift-cycle master, a request that has started (from today) or ended;
//   - the outbox rows: the owner hears of a request, the master of the answer and of every change of his schedule by someone
//     else (week, day, absence, cancel), merged while not tried, never for his own change, the system or past days;
//   - races: two decisions of one request, an approval against a new booking: one wins, nothing deadlocks.
// The test clock is private.day_off_now() (stubbed below): today is Monday 2099-01-05 in Asia/Bishkek.
import assert from 'node:assert/strict';
import { applyMigrationFunctionsWhereExist, applyOldScheduleRemoval, assertLiveFunctions, liveFunctionSql } from './lib/live-schema.cjs';
import { withSchedulePostgres } from './lib/explicit-schedule-postgres.mjs';
import { closeDayCommand, setupScheduleFixture, migration, id, biz, branch, staff as M0, owner, other } from './lib/explicit-schedule-fixture.mjs';

const M1 = id(30), M2 = id(31), M3 = id(32);
const U1 = id(130), U2 = id(131), U3 = id(132), ADMIN = id(140), STRANGER = id(141);
const SERVICE = id(50);
const ZERO = '00000000-0000-0000-0000-000000000000';
const day = (n) => new Date(Date.UTC(2099, 0, 5 + n)).toISOString().slice(0, 10);
const TODAY = day(0);
const hours = { intervals: [{ start: '09:00', end: '18:00' }], breaks: [] };
const off = { intervals: [], breaks: [] };
const week = JSON.stringify(Object.fromEntries(Array.from({ length: 7 }, (_, i) => [i + 1, hours])));
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await withSchedulePostgres('kezek-time-off-requests', async (sql) => {
    await setupScheduleFixture(sql);
    await sql(`
alter table businesses add column name text default 'Biz';
alter table branches add column name text;
alter table staff add column full_name text;
alter table staff add constraint staff_biz_id_fkey foreign key (biz_id) references businesses(id) on delete cascade;
alter table staff_time_off add constraint staff_time_off_staff_id_fkey foreign key (staff_id) references staff(id) on delete cascade;
`);
    await sql(liveFunctionSql('private.tenant_reference_guard()'));
    await sql(await migration('20261224090000_staff_day_off.sql'));
    await sql(await migration('20261224090100_staff_day_off_rpcs.sql'));
    await sql(await migration('20261224100000_day_off_perf.sql'));
    await sql(await closeDayCommand());
    await applyMigrationFunctionsWhereExist(sql, '20261226090600_business_refusals_not_retryable.sql');
    await applyMigrationFunctionsWhereExist(sql, '20261231330000_retire_manager_role_rights.sql');
    // 20261231520000 (audit A11 step 2): the functions without the retired keys admin and manager.
    await applyMigrationFunctionsWhereExist(sql, '20261231520000_retire_admin_manager_functions.sql');
    await applyMigrationFunctionsWhereExist(sql, '20261231340000_schedule_last_save_wins.sql');
    await applyMigrationFunctionsWhereExist(sql, '20261231350100_schedule_cycle_days.sql');
    // 20261231620000: the plan and the day-off links without the old schedule model.
    await applyOldScheduleRemoval(sql);
    await sql(await migration('20261231360000_staff_time_off_requests.sql'));
    await sql(`create table private.test_clock(t timestamptz);
insert into private.test_clock values ('${TODAY} 12:00+06');
create or replace function private.day_off_now() returns timestamptz
    language sql stable set search_path = pg_catalog as $$ select coalesce((select t from private.test_clock), now()) $$;
insert into roles(key) values ('owner'), ('admin'), ('client');
insert into user_roles(user_id, biz_id, role_id) select '${ADMIN}', '${biz}', id from roles where key = 'owner'; -- a co-owner: admin is retired (A11)
insert into staff(id, biz_id, branch_id, user_id, is_active, full_name) values
    ('${M1}', '${biz}', '${branch}', '${U1}', true, 'Айбек'), ('${M2}', '${biz}', '${branch}', '${U2}', true, 'Бека'),
    ('${M3}', '${biz}', '${branch}', '${U3}', true, 'Сменный');
insert into services(id, biz_id, branch_id, name_ru, duration_min) values ('${SERVICE}', '${biz}', '${branch}', 'Стрижка', 60);
grant select on public.staff, public.businesses, public.user_roles, public.roles to authenticated;
`);

    const value = async (query) => (await sql(query)).split(/\r?\n/).pop();
    const one = async (expression) => JSON.parse((await sql(`set role service_role; select (${expression})::text;`)).split(/\r?\n/).pop());
    const raises = (statement, code, message) =>
        assert.rejects(sql(`\\set VERBOSITY verbose\nset role service_role; ${statement};`), new RegExp(`${code}: ${message}`));
    const q = (v) => (v === null ? 'null' : `'${v}'`);
    const request = (actor, who, from, to, comment = null) => `request_staff_time_off(${q(actor)}, '${biz}', '${who}', ${q(from)}, ${q(to)}, ${q(comment)})`;
    const decide = (actor, req, approve, { note = null, close = false, over = false } = {}) =>
        `decide_staff_time_off_request(${q(actor)}, '${biz}', '${req}', ${approve}, ${q(note)}, ${close}, ${over})`;
    const cancel = (actor, req) => `cancel_staff_time_off_request(${q(actor)}, '${biz}', '${req}')`;
    const outbox = async (event) => JSON.parse(await value(`select coalesce(jsonb_agg(jsonb_build_object('to', recipient_user_ids, 'payload', payload, 'status', status)
        order by created_at, dedupe_key), '[]')::text from day_off_notification_outbox where event = '${event}'`));
    const publish = (who, revision, kind, from, days, cycle = null) =>
        one(`publish_staff_schedule('${who}', '${biz}', '${owner}', ${revision}, '${kind}', '${from}', '${branch}', '${days}', ${cycle === null ? 'null' : `${cycle}::smallint`})`);
    const visible = (user) => value(`set role authenticated; set request.jwt.claims = '{"sub":"${user}"}'; select string_agg(staff_id::text, ',' order by staff_id) from staff_time_off_requests;`);
    const book = (who, n, status = 'confirmed') => `insert into bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status)
        values ('${biz}', '${branch}', '${SERVICE}', '${who}', '${day(n)} 10:00+06', '${day(n)} 11:00+06', '${status}')`;
    const tried = () => sql(`update day_off_notification_outbox set status = 'sent', attempts = 1, sent_at = now()`);

    // ------------------------------------------------------------ grants
    for (const role of ['anon', 'authenticated', 'service_role']) {
        assert.equal(await value(`select has_table_privilege('${role}', 'public.staff_time_off_requests', 'insert,update,delete,truncate')`), 'f', role);
        assert.equal(await value(`select has_table_privilege('${role}', 'public.staff_time_off_requests', 'select')`), role === 'anon' ? 'f' : 't', role);
        for (const signature of ['request_staff_time_off(uuid,uuid,uuid,date,date,text)', 'cancel_staff_time_off_request(uuid,uuid,uuid)',
            'decide_staff_time_off_request(uuid,uuid,uuid,boolean,text,boolean,boolean)']) {
            assert.equal(await value(`select has_function_privilege('${role}', 'public.${signature}', 'execute')`), role === 'service_role' ? 't' : 'f', `${role} ${signature}`);
        }
        assert.equal(await value(`select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private'
            and p.proname in ('schedule_change_notice', 'schedule_notice_on_version', 'schedule_notice_on_time_off') and has_function_privilege('${role}', p.oid, 'execute')`), '0');
    }
    assert.equal(await value(`select count(*) from pg_proc p where p.proname in ('request_staff_time_off', 'cancel_staff_time_off_request', 'decide_staff_time_off_request',
        'schedule_change_notice', 'schedule_notice_on_version', 'schedule_notice_on_time_off')
        and p.prosecdef and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')`), '6');
    await assert.rejects(sql(`set role authenticated; insert into staff_time_off_requests(biz_id, staff_id, date_from, date_to, created_by) values ('${biz}', '${M1}', '${TODAY}', '${TODAY}', '${U1}')`), /permission denied/);

    // ------------------------------------------------------------ schedule changes tell the master, once per untried notice
    assert.equal((await publish(M1, 0, 'week', TODAY, week)).ok, true);
    assert.equal((await publish(M2, 0, 'week', TODAY, week)).ok, true);
    assert.equal((await publish(M1, 1, 'day', day(2), JSON.stringify({ day: hours }))).ok, true);
    let notices = await outbox('schedule_changed');
    assert.deepEqual(notices.map((n) => [n.to[0], n.payload.from, n.payload.to]).sort(), [[U1, TODAY, null], [U2, TODAY, null]].sort());
    // A master without an account (M0 has one: other), an inactive one, the master himself and the system are not told.
    await sql(`update staff set user_id = null where id = '${M0}'`);
    assert.equal((await publish(M0, 0, 'week', TODAY, week)).ok, true);
    await sql(`update staff set user_id = '${other}' where id = '${M0}'`);
    await sql(`insert into staff_time_off(biz_id, staff_id, date_from, date_to, created_by) values ('${biz}', '${M0}', '${day(1)}', '${day(1)}', '${other}')`);
    await sql(`update staff_time_off set cancelled_at = now(), cancelled_by = '${ZERO}' where staff_id = '${M0}'`);
    assert.equal((await outbox('schedule_changed')).length, 2);
    await tried();
    // An absence and its cancel by the owner: one notice, merged; then a past absence says nothing.
    await sql(`insert into staff_time_off(biz_id, staff_id, date_from, date_to, created_by) values ('${biz}', '${M2}', '${day(3)}', '${day(4)}', '${owner}')`);
    await sql(`update staff_time_off set cancelled_at = now(), cancelled_by = '${owner}' where staff_id = '${M2}' and cancelled_at is null`);
    await sql(`insert into staff_time_off(biz_id, staff_id, date_from, date_to, created_by) values ('${biz}', '${M2}', '${day(6)}', '${day(8)}', '${owner}')`);
    notices = (await outbox('schedule_changed')).filter((n) => n.status === 'pending');
    assert.deepEqual(notices.map((n) => [n.to[0], n.payload.from, n.payload.to]), [[U2, day(3), day(8)]]);
    await sql(`update staff_time_off set cancelled_at = now(), cancelled_by = '${owner}' where staff_id = '${M2}' and cancelled_at is null`);
    await sql(`delete from staff_time_off; delete from day_off_notification_outbox;`);
    await sql(`update private.test_clock set t = '${day(10)} 12:00+06'`);
    await sql(`insert into staff_time_off(biz_id, staff_id, date_from, date_to, created_by) values ('${biz}', '${M2}', '${day(3)}', '${day(4)}', '${owner}')`);
    assert.equal((await outbox('schedule_changed')).length, 0, 'past days are not announced');
    await sql(`delete from staff_time_off; update private.test_clock set t = '${TODAY} 12:00+06'`);
    // Quiet hours: a change at 23:00 local waits until 09:00.
    await sql(`update private.test_clock set t = '${TODAY} 23:00+06'`);
    assert.equal((await publish(M1, 2, 'day', day(3), JSON.stringify({ day: off }))).ok, true);
    assert.equal(await value(`select (next_attempt_at - now() > interval '9 hours')::text from day_off_notification_outbox where event = 'schedule_changed'`), 'true');
    await sql(`delete from day_off_notification_outbox; update private.test_clock set t = '${TODAY} 12:00+06'`);

    // ------------------------------------------------------------ request: who, dates, duplicates
    await raises(`select ${request(U2, M1, day(5), day(6))}`, '42501', 'TIME_OFF_REQUEST_FORBIDDEN');
    await raises(`select ${request(owner, M1, day(5), day(6))}`, '42501', 'TIME_OFF_REQUEST_FORBIDDEN');
    await raises(`select ${request(U1, id(99), day(5), day(6))}`, 'P0002', 'TIME_OFF_REQUEST_NOT_FOUND');
    for (const [from, to, comment] of [[day(-1), day(1), null], [day(3), day(2), null], [TODAY, day(93), null], [day(1), day(1), 'x'.repeat(241)], [null, day(1), null], [day(360), day(370), null]]) {
        await raises(`select ${request(U1, M1, from, to, comment)}`, '22023', 'TIME_OFF_REQUEST_INVALID');
    }
    const first = await one(request(U1, M1, day(5), day(7), '  Свадьба  '));
    assert.equal(first.status, 'pending');
    assert.equal(first.comment, 'Свадьба');
    await raises(`select ${request(U1, M1, day(5), day(7))}`, 'PT409', 'TIME_OFF_REQUEST_OVERLAP');
    await raises(`select ${request(U1, M1, day(7), day(9))}`, 'PT409', 'TIME_OFF_REQUEST_OVERLAP');
    const asked = await outbox('time_off_requested');
    assert.equal(asked.length, 1);
    assert.deepEqual(asked[0].to, [owner, ADMIN].sort());
    assert.deepEqual([asked[0].payload.requestId, asked[0].payload.staffId, asked[0].payload.from, asked[0].payload.to], [first.id, M1, day(5), day(7)]);
    const other2 = await one(request(U2, M2, day(10), day(10)));

    // ------------------------------------------------------------ RLS
    assert.equal(await visible(U1), M1);
    assert.equal(await visible(U2), M2);
    assert.equal(await visible(owner), [M1, M2].sort().join(','));
    assert.equal(await visible(ADMIN), [M1, M2].sort().join(','));
    assert.equal(await visible(STRANGER), '');

    // ------------------------------------------------------------ decline, withdraw, decided twice
    for (const who of [U2, STRANGER, null]) await raises(`select ${decide(who, other2.id, false)}`, who ? '42501' : '22023', who ? 'TIME_OFF_REQUEST_FORBIDDEN' : 'TIME_OFF_REQUEST_INVALID');
    const declined = await one(decide(owner, other2.id, false, { note: 'Занят день' }));
    assert.equal(declined.request.status, 'declined');
    assert.equal(declined.request.decided_by, owner);
    const answer = await outbox('time_off_request_declined');
    assert.deepEqual([answer.length, answer[0].to, answer[0].payload.note], [1, [U2], 'Занят день']);
    await raises(`select ${decide(owner, other2.id, true)}`, 'PT409', 'TIME_OFF_REQUEST_DECIDED');
    await raises(`select ${cancel(U2, other2.id)}`, 'PT409', 'TIME_OFF_REQUEST_DECIDED');
    await raises(`select ${cancel(U2, first.id)}`, '42501', 'TIME_OFF_REQUEST_FORBIDDEN');
    const withdrawn = await one(request(U2, M2, day(11), day(11)));
    assert.equal((await one(cancel(U2, withdrawn.id))).status, 'cancelled');
    // A withdrawn or declined request no longer blocks the same days.
    assert.equal((await one(request(U2, M2, day(11), day(11)))).status, 'pending');

    // ------------------------------------------------------------ approval over a booking
    await sql(book(M1, 6));
    await raises(`select ${decide(owner, first.id, true)}`, 'P0001', 'SCHEDULE_BOOKING_CONFLICT');
    assert.equal(await value(`select status from staff_time_off_requests where id = '${first.id}'`), 'pending');
    assert.equal(await value(`select count(*) from staff_time_off`), '0');
    assert.equal((await outbox('time_off_request_approved')).length, 0);
    const approved = await one(decide(owner, first.id, true, { close: true }));
    assert.equal(approved.request.status, 'approved');
    assert.equal(approved.absence.open_bookings, 1);
    assert.equal(await value(`select date_from || '..' || date_to || ' ' || open_bookings_accepted || ' ' || reason || ' ' || kind from staff_time_off where id = '${approved.request.time_off_id}'`),
        `${day(5)}..${day(7)} true Свадьба absence`);
    assert.equal(await value(`select schedule_effective_day('${M1}', '${day(6)}') ->> 'source'`), 'absence');
    assert.equal(await value(`select count(*) from bookings where staff_id = '${M1}' and status = 'confirmed'`), '1');
    const approvedNotice = await outbox('time_off_request_approved');
    assert.deepEqual([approvedNotice.length, approvedNotice[0].to], [1, [U1]]);
    assert.equal((await outbox('schedule_changed')).length, 0, 'an approval is announced once, as an approval');
    await raises(`select ${request(U1, M1, day(7), day(8))}`, 'PT409', 'TIME_OFF_REQUEST_ALREADY_OFF');

    // ------------------------------------------------------------ a shift cycle (2/2), a request that has started, one that has ended
    const cycle = JSON.stringify({ 1: hours, 2: hours, 3: off, 4: off });
    assert.equal((await publish(M3, 0, 'week', TODAY, cycle, 4)).ok, true);
    await sql(`delete from day_off_notification_outbox`);
    const onCycle = await one(request(U3, M3, day(1), day(4)));
    await sql(`update private.test_clock set t = '${day(2)} 12:00+06'`);
    const cycleApproved = await one(decide(owner, onCycle.id, true));
    assert.equal(await value(`select date_from || '..' || date_to from staff_time_off where id = '${cycleApproved.request.time_off_id}'`), `${day(2)}..${day(4)}`);
    assert.equal(await value(`select string_agg(schedule_effective_day('${M3}', '${day(0)}'::date + i) ->> 'source', ',' order by i) from generate_series(2, 5) i`),
        'absence,absence,absence,week');
    assert.equal(await value(`select jsonb_array_length(schedule_effective_day('${M3}', '${day(5)}') -> 'intervals')`), '1', 'day 2 of the next cycle works');
    assert.equal(await value(`select jsonb_array_length(schedule_effective_day('${M3}', '${day(6)}') -> 'intervals')`), '0', 'day 3 of the cycle is off');
    await sql(`update private.test_clock set t = '${day(12)} 12:00+06'`);
    await raises(`select ${decide(owner, (await value(`select id from staff_time_off_requests where staff_id = '${M2}' and status = 'pending'`)), true)}`, 'PT409', 'TIME_OFF_REQUEST_PAST');
    await sql(`update private.test_clock set t = '${TODAY} 12:00+06'`);
    // The limit of ten pending requests.
    await sql(`delete from staff_time_off_requests where staff_id = '${M2}'`);
    for (let i = 0; i < 10; i += 1) await one(request(U2, M2, day(20 + i), day(20 + i)));
    await raises(`select ${request(U2, M2, day(40), day(40))}`, 'PT409', 'TIME_OFF_REQUEST_LIMIT');
    await sql(`delete from staff_time_off_requests where staff_id = '${M2}'`);

    // ------------------------------------------------------------ races
    // Two decisions of one request: one wins, the other is told it is decided.
    let race = await one(request(U2, M2, day(14), day(14)));
    let results = await Promise.allSettled([
        sql(`\\set VERBOSITY verbose\nset role service_role; begin; select ${decide(owner, race.id, true)}; select pg_sleep(0.5); commit;`),
        delay(150).then(() => sql(`\\set VERBOSITY verbose\nset role service_role; select ${decide(ADMIN, race.id, false)};`)),
    ]);
    assert.equal(results[0].status, 'fulfilled');
    assert.match(String(results[1].reason), /PT409: TIME_OFF_REQUEST_DECIDED/);
    assert.equal(await value(`select status from staff_time_off_requests where id = '${race.id}'`), 'approved');
    // An approval against a new booking of that day, both orders: exactly one lands, no deadlock.
    for (const approvalFirst of [true, false]) {
        await sql(`delete from bookings; delete from staff_time_off; delete from staff_time_off_requests;`);
        race = await one(request(U2, M2, day(15), day(15)));
        const approve = `\\set VERBOSITY verbose\nset role service_role; begin; select ${decide(owner, race.id, true)}; select pg_sleep(0.5); commit;`;
        const visit = `begin; ${book(M2, 15)}; select pg_sleep(0.5); commit;`;
        results = await Promise.allSettled(approvalFirst ? [sql(approve), delay(150).then(() => sql(visit))] : [delay(150).then(() => sql(approve)), sql(visit)]);
        const landed = results.filter((r) => r.status === 'fulfilled').length;
        assert.equal(landed, 1, results.map((r) => r.reason).join(' | '));
        assert.ok(results.every((r) => r.status === 'fulfilled' || !/deadlock|40P01|40001/.test(String(r.reason))));
        const state = await value(`select (select count(*) from bookings) || ' ' || (select count(*) from staff_time_off where cancelled_at is null) || ' ' || (select status from staff_time_off_requests where id = '${race.id}')`);
        assert.equal(state, approvalFirst ? '0 1 approved' : '1 0 pending');
    }

    // ------------------------------------------------------------ cascades
    assert.equal(await value(`delete from staff where id = '${M3}' returning 'deleted'`), 'deleted');
    assert.equal(await value(`select count(*) from staff_time_off_requests where staff_id = '${M3}'`), '0');

    await sql(`drop table private.test_clock cascade;
create or replace function private.day_off_now() returns timestamptz language sql stable set search_path = pg_catalog as $$ select now() $$;
revoke all on function private.day_off_now() from public, anon, authenticated, service_role;`);
    await assertLiveFunctions(sql, { suite: 'test-time-off-requests.mjs' });
});
console.log('PASS: time-off requests: grants, RLS, request refusals, decline/withdraw, approval through create_staff_absence (bookings, close later, cycle, started, ended), notices to the owner and the master, races');
