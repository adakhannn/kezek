// Disposable Docker PostgreSQL only (lib/explicit-schedule-postgres.mjs); no Supabase connection or credentials.
// node scripts/test-schedule-planned-days.mjs
//
// private.schedule_planned_days(staff[], from, to) (20261224100000, today's definition in 20261231620000) is the set-based form of
// schedule_planned_day. Over the fixture matrix of test-schedule-planned-day.mjs (week versions and revisions, day exceptions in
// another branch, use_regular, a home transfer, absences incl. cancelled and foreign-business ones, closed and inactive branches,
// an inactive master, a master without a schedule, a business without tz):
//   - it returns, as text, exactly schedule_planned_day for every (master, day);
//   - absences change neither copy: without a single absence row both give the same days;
//   - of the weeks that have started the last saved wins in both copies (20261231340000), a planned week from its date;
//   - a closed branch (20261231310000) changes neither copy: the closure lies over the plan, in schedule_effective_day only;
//   - shift cycles (20261231350100) in both copies alike: 2/2 over a month and across the 2098/2099 year boundary, 3/3 cut to the
//     branch's hours of each date (a closed Sunday, a short Wednesday), a week and a cycle replacing each other by the last save,
//     an absence and a closed branch over a cycle day;
//   - unknown staff gives no row; the function is private (no EXECUTE for anon, authenticated, service_role)
//     with a pinned search_path.
import assert from 'node:assert/strict';
import { assertLiveFunctions, liveFunctionSql } from './lib/live-schema.cjs';
import { withSchedulePostgres } from './lib/explicit-schedule-postgres.mjs';
import { setupScheduleFixture, id, biz, branch, branch2, staff, owner } from './lib/explicit-schedule-fixture.mjs';

const branch3 = id(7), branch4 = id(8), biz2 = id(12), branch5 = id(16);
const movedStaff = id(11), inactiveStaff = id(13), bareStaff = id(14), tzStaff = id(15);
const lockStaffAfter = id(20), lockStaffBefore = id(21), orderStaff = id(22);
const cycleStaff = id(23), clipStaff = id(24), mixStaff = id(25);
const matrixStaff = [staff, movedStaff, inactiveStaff, bareStaff, tzStaff, orderStaff, cycleStaff, clipStaff, mixStaff];

const hours = (start, end, breaks = []) => ({ intervals: [{ start, end }], breaks });
const week = (days) => JSON.stringify(Object.fromEntries(Array.from({ length: 7 }, (_, i) => [i + 1, days[i + 1] ?? hours('09:00', '18:00')])));

await withSchedulePostgres('kezek-schedule-planned-days', async (sql) => {
    await setupScheduleFixture(sql);
    await sql(liveFunctionSql('private.schedule_planned_days(uuid[],date,date)'));

    // Seed with the guard triggers off (as postgres).
    const version = (who, where, kind, from, days, revision) =>
        `insert into staff_schedule_versions(staff_id,biz_id,branch_id,kind,effective_from,days,revision,created_by) values('${who}','${who === tzStaff ? biz2 : biz}','${where}','${kind}','${from}','${days}',${revision},'${owner}');`;
    const day = (value) => JSON.stringify({ day: value });
    const off = { intervals: [], breaks: [] };
    const cycle = (who, where, from, days, revision) =>
        `insert into staff_schedule_versions(staff_id,biz_id,branch_id,kind,effective_from,days,revision,created_by,cycle_length) values('${who}','${biz}','${where}','week','${from}','${JSON.stringify(Object.fromEntries(days.map((d, i) => [i + 1, d])))}',${revision},'${owner}',${days.length});`;
    await sql(`
set session_replication_role = replica;
insert into businesses values ('${biz2}', '${owner}', null);
insert into branches values ('${branch3}', '${biz}', false), ('${branch4}', '${biz}', true), ('${branch5}', '${biz2}', true);
insert into branch_working_hours(biz_id,branch_id,day_of_week,intervals,breaks)
    select '${biz}','${branch3}',d,'[{"start":"08:00","end":"20:00"}]','[]' from generate_series(0,6) d;
insert into branch_working_hours(biz_id,branch_id,day_of_week,intervals,breaks)
    select '${biz2}','${branch5}',d,'[{"start":"10:00","end":"16:00"}]','[{"start":"13:00","end":"13:30"}]' from generate_series(1,5) d;
update branch_working_hours set intervals='[]' where branch_id='${branch2}' and day_of_week=0;
update branch_working_hours set intervals='[{"start":"10:00","end":"14:00"}]', breaks='[{"start":"12:00","end":"12:15"}]' where branch_id='${branch2}' and day_of_week=3;
insert into staff values ('${movedStaff}','${biz}','${branch}',null,true),
    ('${inactiveStaff}','${biz}','${branch}',null,false), ('${bareStaff}','${biz}','${branch2}',null,true),
    ('${tzStaff}','${biz2}','${branch5}',null,true),
    ('${lockStaffAfter}','${biz}','${branch}',null,true), ('${lockStaffBefore}','${biz}','${branch}',null,true),
    ('${orderStaff}','${biz}','${branch}',null,true);
-- Versions: two week templates from the same day (the higher revision wins), a later one in another
-- branch, one in the inactive branch; day exceptions (another branch, use_regular, off, two revisions).
${version(staff, branch, 'week', '2099-01-01', week({ 1: hours('09:00', '18:00', [{ start: '13:00', end: '14:00' }]), 6: { intervals: [], breaks: [] }, 7: hours('07:00', '22:00') }), 1)}
${version(staff, branch2, 'week', '2099-01-15', week({ 3: hours('08:00', '12:00') }), 2)}
${version(staff, branch, 'week', '2099-01-15', week({ 2: hours('11:00', '19:00') }), 3)}
${version(staff, branch3, 'week', '2099-01-29', week({}), 4)}
${version(staff, branch2, 'day', '2099-01-06', day(hours('10:00', '15:00')), 5)}
${version(staff, branch, 'day', '2099-01-07', day({ intervals: [], breaks: [], use_regular: true }), 6)}
${version(staff, branch, 'day', '2099-01-08', day({ intervals: [], breaks: [] }), 7)}
${version(staff, branch, 'day', '2099-01-09', day(hours('09:00', '10:00')), 8)}
${version(staff, branch2, 'day', '2099-01-09', day(hours('12:00', '16:00')), 9)}
${version(staff, branch2, 'day', '2098-12-30', day(hours('09:00', '11:00')), 10)}
${version(movedStaff, branch, 'week', '2099-01-01', week({ 3: off, 7: off }), 1)}
${version(inactiveStaff, branch, 'week', '2099-01-01', week({}), 1)}
${version(tzStaff, branch5, 'week', '2099-01-01', week({}), 1)}
-- 20261231340000, the last save wins: saved first from the 12th (never in force: the week saved next starts earlier), then from the
-- 1st, then planned from the 25th in another branch (in force from its date), then a single day inside the planned week.
${version(orderStaff, branch, 'week', '2099-01-12', week({ 1: hours('10:00', '11:00') }), 1)}
${version(orderStaff, branch, 'week', '2099-01-01', week({ 1: hours('14:00', '16:00') }), 2)}
${version(orderStaff, branch2, 'week', '2099-01-25', week({ 1: hours('09:00', '10:00') }), 3)}
${version(orderStaff, branch, 'day', '2099-01-27', day({ intervals: [], breaks: [], use_regular: true }), 4)}
-- Transfers of the home branch: the plan reads the published weeks only.
insert into staff_home_branch_changes(staff_id,biz_id,from_branch_id,to_branch_id,effective_on,created_by) values
    ('${movedStaff}','${biz}','${branch}','${branch2}','2099-01-05','${owner}'),
    ('${movedStaff}','${biz}','${branch2}','${branch4}','2099-01-20','${owner}'),
    ('${movedStaff}','${biz}','${branch4}','${branch}','2099-01-20','${owner}');
-- Absences: active, cancelled, of an inactive master, and one recorded under another business.
insert into staff_time_off(biz_id,staff_id,date_from,date_to,created_by,cancelled_at) values
    ('${biz}','${staff}','2099-01-20','2099-01-21','${owner}',null),
    ('${biz}','${staff}','2099-01-16','2099-01-16','${owner}',now()),
    ('${biz}','${inactiveStaff}','2099-01-05','2099-01-09','${owner}',null),
    ('${biz2}','${movedStaff}','2099-01-27','2099-01-27','${owner}',null),
    ('${biz2}','${tzStaff}','2099-01-12','2099-01-12','${owner}',null);
-- Shift cycles (20261231350000): 2/2 from 2098-12-27 over the new year; 3/3 in branch2 (closed on Sundays, 10:00-14:00 on Wednesdays);
-- a week, then a cycle saved later from the 10th, then a week saved last from the 20th.
insert into staff values ('${cycleStaff}','${biz}','${branch}',null,true), ('${clipStaff}','${biz}','${branch2}',null,true), ('${mixStaff}','${biz}','${branch}',null,true);
${cycle(cycleStaff, branch, '2098-12-27', [hours('09:00', '18:00'), hours('09:00', '18:00'), off, off], 1)}
${cycle(clipStaff, branch2, '2099-01-02', [hours('08:00', '20:00', [{ start: '15:00', end: '15:15' }]), hours('08:00', '20:00'), hours('08:00', '20:00'), off, off, off], 1)}
${version(mixStaff, branch, 'week', '2099-01-01', week(Object.fromEntries(Array.from({ length: 7 }, (_, i) => [i + 1, hours('10:00', '11:00')]))), 1)}
${cycle(mixStaff, branch, '2099-01-10', [hours('09:00', '18:00'), off], 2)}
${version(mixStaff, branch, 'week', '2099-01-20', week(Object.fromEntries(Array.from({ length: 7 }, (_, i) => [i + 1, hours('12:00', '13:00')]))), 3)}
insert into staff_time_off(biz_id,staff_id,date_from,date_to,created_by) values ('${biz}','${cycleStaff}','2099-01-04','2099-01-04','${owner}');
set session_replication_role = origin;
`);

    const value = async (query) => (await sql(query)).split(/\r?\n/).pop();
    const staffList = `array['${matrixStaff.join("','")}', '${id(99)}']::uuid[]`;
    const compare = (table) => `select jsonb_build_object('total', count(*), 'differ', count(*) filter (where r.planned is distinct from p.planned),
        'missing', count(*) filter (where p.planned is null),
        'sample', (jsonb_agg(jsonb_build_object('staff', r.s, 'day', r.d, 'reference', r.planned, 'set', p.planned))
                   filter (where r.planned is distinct from p.planned)) -> 0)::text
        from ${table} r left join set_${table} p on p.s = r.s and p.d = r.d`;
    const reference = (table) => `create table ${table} as
select s, g::date d, schedule_planned_day(s, g::date)::text planned
from unnest(array['${matrixStaff.join("','")}']::uuid[]) s cross join generate_series('2098-12-26'::date, '2099-02-08'::date, '1 day') g;`;
    const setBased = (table) => `create table set_${table} as
select staff_id s, day d, planned::text planned from private.schedule_planned_days(${staffList}, '2098-12-26', '2099-02-08');`;

    // 1. schedule_planned_day for every (master, day), as text.
    await sql(reference('ref_absent') + setBased('ref_absent'));
    const withAbsence = JSON.parse(await value(compare('ref_absent')));
    assert.equal(withAbsence.total, matrixStaff.length * 45);
    assert.equal(withAbsence.missing, 0);
    assert.equal(withAbsence.differ, 0, `schedule_planned_days differs from schedule_planned_day: ${JSON.stringify(withAbsence.sample)}`);
    assert.equal(await value(`select count(*) from set_ref_absent`), String(matrixStaff.length * 45), 'unknown staff gives no row');
    const sources = JSON.parse(await value(`select jsonb_object_agg(src, n)::text from (select planned::jsonb->>'source' src, count(*) n from set_ref_absent group by 1) x`));
    for (const source of ['unconfigured', 'day', 'week']) assert.ok(sources[source] > 0, `the matrix covers ${source}: ${JSON.stringify(sources)}`);

    // The order of weeks (20261231340000): Monday the 19th is in the week saved second (the first starts later but was saved earlier), Monday the 26th in the week planned last.
    const plannedOf = (who, day) => value(`select (planned::jsonb->>'branch_id') || ' ' || (planned::jsonb->'intervals') from set_ref_absent where s = '${who}' and d = '${day}'`);
    assert.equal(await plannedOf(orderStaff, '2099-01-19'), `${branch} [{"end": "16:00", "start": "14:00"}]`);
    assert.equal(await plannedOf(orderStaff, '2099-01-26'), `${branch2} [{"end": "10:00", "start": "09:00"}]`);

    // Shift cycles. 2/2: every day from its start works exactly when (day - start) % 4 < 2, over the month and the year boundary.
    assert.equal(await value(`select count(*) from set_ref_absent where s = '${cycleStaff}' and d >= '2098-12-27'
        and (jsonb_array_length(planned::jsonb->'intervals') > 0) <> ((d - '2098-12-27'::date) % 4 < 2)`), '0');
    assert.equal(await value(`select count(*) from set_ref_absent where s = '${cycleStaff}' and d >= '2098-12-27' and jsonb_array_length(planned::jsonb->'intervals') > 0`), '22');
    assert.equal(await plannedOf(cycleStaff, '2098-12-31'), `${branch} [{"end": "18:00", "start": "09:00"}]`);
    assert.equal(await plannedOf(cycleStaff, '2099-01-01'), `${branch} [{"end": "18:00", "start": "09:00"}]`);
    assert.equal(await plannedOf(cycleStaff, '2099-01-02'), `${branch} []`);
    assert.equal(await value(`select planned::jsonb->>'source' from set_ref_absent where s = '${cycleStaff}' and d = '2098-12-26'`), 'unconfigured');
    // An absence on a cycle day: the plan keeps the hours, the day in force does not.
    assert.equal(await plannedOf(cycleStaff, '2099-01-04'), `${branch} [{"end": "18:00", "start": "09:00"}]`);
    assert.equal(await value(`select schedule_effective_day('${cycleStaff}', '2099-01-04')->>'source'`), 'absence');
    // 3/3 in branch2, cut to the branch of each date: Wednesday 2099-01-07 (cycle day 6, off), Wednesday 2099-01-14 (day 1) 10:00-14:00
    // with both breaks, Sunday 2099-01-04 (day 3) closed.
    assert.equal(await plannedOf(clipStaff, '2099-01-02'), `${branch2} [{"end": "20:00", "start": "08:00"}]`);
    assert.equal(await plannedOf(clipStaff, '2099-01-04'), `${branch2} []`);
    assert.equal(await plannedOf(clipStaff, '2099-01-07'), `${branch2} []`);
    assert.equal(await plannedOf(clipStaff, '2099-01-14'), `${branch2} [{"end": "14:00", "start": "10:00"}]`);
    assert.equal(await value(`select planned::jsonb->>'breaks' from set_ref_absent where s = '${clipStaff}' and d = '2099-01-14'`),
        '[{"end": "15:15", "start": "15:00"}, {"end": "12:15", "start": "12:00"}]');
    // The last save wins between a week and a cycle.
    assert.equal(await plannedOf(mixStaff, '2099-01-09'), `${branch} [{"end": "11:00", "start": "10:00"}]`);
    assert.equal(await plannedOf(mixStaff, '2099-01-10'), `${branch} [{"end": "18:00", "start": "09:00"}]`);
    assert.equal(await plannedOf(mixStaff, '2099-01-11'), `${branch} []`);
    assert.equal(await plannedOf(mixStaff, '2099-01-18'), `${branch} [{"end": "18:00", "start": "09:00"}]`);
    assert.equal(await plannedOf(mixStaff, '2099-01-20'), `${branch} [{"end": "13:00", "start": "12:00"}]`);
    assert.equal(await plannedOf(mixStaff, '2099-01-21'), `${branch} [{"end": "13:00", "start": "12:00"}]`);

    // 2. Absences never change the plan: without a single absence row both copies give the same days, while the day in force does change.
    assert.equal(await value(`select schedule_effective_day('${staff}', '2099-01-20')->>'source'`), 'absence');
    await sql(`create table kept_time_off as select * from staff_time_off;
set session_replication_role = replica; delete from staff_time_off; set session_replication_role = origin;
${reference('ref_free')}${setBased('ref_free')}
set session_replication_role = replica; insert into staff_time_off select * from kept_time_off; set session_replication_role = origin;`);
    assert.equal(await value('select count(*) from staff_time_off'), '6');
    for (const table of ['ref_free', 'set_ref_free']) {
        assert.equal(await value(`select count(*) || ' ' || count(*) filter (where f.planned is distinct from a.planned) from ${table} f join ref_absent a using (s, d)`),
            `${matrixStaff.length * 45} 0`, table);
    }

    // Closed branches: both copies still give the plan (the day-off links and a visit kept under a closure read it).
    await sql(`insert into branch_closures(biz_id, branch_id, date_from, date_to) select '${biz}', b, '2099-01-01', '2099-01-31' from unnest(array['${branch}', '${branch2}']::uuid[]) b;
${reference('ref_closed')}${setBased('ref_closed')}`);
    assert.equal(JSON.parse(await value(compare('ref_closed'))).differ, 0);
    assert.equal(await value('select count(*) from ref_closed c join ref_absent a using (s, d) where c.planned is distinct from a.planned'), '0');
    assert.notEqual(await value(`select count(*) from ref_closed where schedule_effective_day(s, d) ? 'branch_closed'`), '0');
    // A cycle's working day under the closure: closed in force, the plan kept.
    assert.equal(await value(`select (schedule_effective_day('${cycleStaff}', '2099-01-05')->>'branch_closed') || ' ' || (schedule_effective_day('${cycleStaff}', '2099-01-05')->'intervals')
        || ' ' || (select planned::jsonb->'intervals' from set_ref_closed where s = '${cycleStaff}' and d = '2099-01-05')`), 'true [] [{"end": "18:00", "start": "09:00"}]');
    await sql('delete from branch_closures; drop table ref_closed, set_ref_closed;');

    // 3. Private: no EXECUTE for the API roles, search_path pinned, not SECURITY DEFINER (called by the RPCs).
    assert.equal(await value(`select string_agg(r||'='||has_function_privilege(r,'private.schedule_planned_days(uuid[],date,date)','execute'),',' order by r)
        from unnest(array['anon','authenticated','service_role']) r`), 'anon=false,authenticated=false,service_role=false');
    assert.equal(await value(`select proconfig::text || ' ' || prosecdef from pg_proc where oid='private.schedule_planned_days(uuid[],date,date)'::regprocedure`),
        '{"search_path=pg_catalog, public",jit=off} false');

    await sql("drop table ref_absent, set_ref_absent, ref_free, set_ref_free, kept_time_off");
    await assertLiveFunctions(sql, { suite: 'test-schedule-planned-days.mjs' });
});
console.log('PASS: schedule_planned_days equals schedule_planned_day over the fixture matrix, absences change neither');
