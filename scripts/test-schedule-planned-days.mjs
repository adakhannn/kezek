// Disposable Docker PostgreSQL only (lib/explicit-schedule-postgres.mjs); no Supabase connection or credentials.
// node scripts/test-schedule-planned-days.mjs
//
// 20261224100000_day_off_perf: private.schedule_planned_days(staff[], from, to, ignore_absence) is the
// set-based form of schedule_planned_day. Over the fixture matrix of test-schedule-planned-day.mjs (week
// versions and revisions, day exceptions in another branch, use_regular, legacy weekly rules with per-day
// branches and priorities, legacy date and range rules, working_hours with home-branch history, absences
// incl. cancelled and foreign-business ones, closed and inactive branches, an inactive master, a master
// without a schedule, a business without tz):
//   - ignore_absence = false returns, as text, exactly schedule_planned_day for every (master, day);
//   - ignore_absence = true returns exactly what schedule_planned_day returns with no absence rows at all
//     (legacy masters keep their legacy day under an absence);
//   - of the weeks that have started the last saved wins in both copies (20261231340000), a planned week from its date;
//   - a closed branch (20261231310000) changes neither copy: the closure lies over the plan, in schedule_effective_day only;
//   - shift cycles (20261231350100) in both copies alike: 2/2 over a month and across the 2098/2099 year boundary, 3/3 cut to the
//     branch's hours of each date (a closed Sunday, a short Wednesday), a week and a cycle replacing each other by the last save,
//     an absence and a closed branch over a cycle day;
//   - unknown staff gives no row; the function is private (no EXECUTE for anon, authenticated, service_role)
//     with a pinned search_path.
import assert from 'node:assert/strict';
import { applyMigrationFunctionsWhereExist, assertLiveFunctions } from './lib/live-schema.cjs';
import { withSchedulePostgres } from './lib/explicit-schedule-postgres.mjs';
import { setupScheduleFixture, migration, id, biz, branch, branch2, staff, owner } from './lib/explicit-schedule-fixture.mjs';

const branch3 = id(7), branch4 = id(8), biz2 = id(12), branch5 = id(16);
const legacyStaff = id(10), hoursStaff = id(11), inactiveStaff = id(13), bareStaff = id(14), tzStaff = id(15);
const lockStaffAfter = id(20), lockStaffBefore = id(21), orderStaff = id(22);
const cycleStaff = id(23), clipStaff = id(24), mixStaff = id(25);
const matrixStaff = [staff, legacyStaff, hoursStaff, inactiveStaff, bareStaff, tzStaff, orderStaff, cycleStaff, clipStaff, mixStaff];

const hours = (start, end, breaks = []) => ({ intervals: [{ start, end }], breaks });
const week = (days) => JSON.stringify(Object.fromEntries(Array.from({ length: 7 }, (_, i) => [i + 1, days[i + 1] ?? hours('09:00', '18:00')])));

await withSchedulePostgres('kezek-schedule-planned-days', async (sql) => {
    await setupScheduleFixture(sql);
    const perf = await migration('20261224100000_day_off_perf.sql');
    const start = perf.indexOf('create function private.schedule_planned_days(');
    const end = perf.indexOf('\n$$;\n', start);
    assert.ok(start > 0 && end > start, 'the migration defines private.schedule_planned_days');
    await sql(perf.slice(start, end + 5) + '\nrevoke all on function private.schedule_planned_days(uuid[], date, date, boolean) from public, anon, authenticated, service_role;');
    // 20261231340000: of the weeks that have started the last saved wins, in both copies.
    await applyMigrationFunctionsWhereExist(sql, '20261231340000_schedule_last_save_wins.sql');
    // 20261231350100: both copies count a shift cycle's days from its start.
    await applyMigrationFunctionsWhereExist(sql, '20261231350100_schedule_cycle_days.sql');

    // Seed with the guard triggers off (as postgres): legacy rules next to versions are not writable
    // through the guards any more, but production still holds such rows.
    const version = (who, where, kind, from, days, revision) =>
        `insert into staff_schedule_versions(staff_id,biz_id,branch_id,kind,effective_from,days,revision,created_by) values('${who}','${who === tzStaff ? biz2 : biz}','${where}','${kind}','${from}','${days}',${revision},'${owner}');`;
    const day = (value) => JSON.stringify({ day: value });
    const off = { intervals: [], breaks: [] };
    const cycle = (who, where, from, days, revision) =>
        `insert into staff_schedule_versions(staff_id,biz_id,branch_id,kind,effective_from,days,revision,created_by,cycle_length) values('${who}','${biz}','${where}','week','${from}','${JSON.stringify(Object.fromEntries(days.map((d, i) => [i + 1, d])))}',${revision},'${owner}',${days.length});`;
    const rule = (who, where, kind, fields, intervals, extra = '') =>
        `insert into staff_schedule_rules(biz_id,staff_id,branch_id,kind,${Object.keys(fields).join(',')},intervals,breaks${extra ? ',priority,is_active' : ''}) values('${biz}','${who}','${where}','${kind}',${Object.values(fields).map((v) => `'${v}'`).join(',')},'${JSON.stringify(intervals.intervals)}','${JSON.stringify(intervals.breaks)}'${extra ? `,${extra}` : ''});`;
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
insert into staff values ('${legacyStaff}','${biz}','${branch}',null,true), ('${hoursStaff}','${biz}','${branch}',null,true),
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
${version(inactiveStaff, branch, 'week', '2099-01-01', week({}), 1)}
${version(tzStaff, branch5, 'week', '2099-01-01', week({}), 1)}
-- 20261231340000, the last save wins: saved first from the 12th (never in force: the week saved next starts earlier), then from the
-- 1st, then planned from the 25th in another branch (in force from its date), then a single day inside the planned week.
${version(orderStaff, branch, 'week', '2099-01-12', week({ 1: hours('10:00', '11:00') }), 1)}
${version(orderStaff, branch, 'week', '2099-01-01', week({ 1: hours('14:00', '16:00') }), 2)}
${version(orderStaff, branch2, 'week', '2099-01-25', week({ 1: hours('09:00', '10:00') }), 3)}
${version(orderStaff, branch, 'day', '2099-01-27', day({ intervals: [], breaks: [], use_regular: true }), 4)}
-- Legacy rules beside versions: a date rule on the use_regular day and on a plain day, a range.
${rule(staff, branch2, 'date', { date_on: '2099-01-07' }, hours('06:00', '07:00'))}
${rule(staff, branch2, 'date', { date_on: '2099-01-10' }, hours('06:00', '08:00'))}
${rule(staff, branch4, 'range', { date_from: '2099-01-12', date_to: '2099-01-13' }, hours('10:00', '12:00'))}
${rule(staff, branch4, 'date', { date_on: '2099-01-14' }, hours('10:00', '12:00'), '0, false')}
-- Legacy master: weekly rules in different branches per weekday, two competing rules on Wednesday,
-- an inactive one, a date rule, a range; working_hours for days without a rule; a home transfer.
${rule(legacyStaff, branch, 'weekly', { day_of_week: 1 }, hours('09:00', '17:00', [{ start: '12:00', end: '13:00' }]))}
${rule(legacyStaff, branch2, 'weekly', { day_of_week: 2 }, hours('10:00', '18:00'))}
${rule(legacyStaff, branch2, 'weekly', { day_of_week: 3 }, hours('08:00', '12:00'), '1, true')}
${rule(legacyStaff, branch4, 'weekly', { day_of_week: 3 }, hours('13:00', '20:00'), '5, true')}
${rule(legacyStaff, branch3, 'weekly', { day_of_week: 6 }, hours('09:00', '12:00'), '9, false')}
${rule(legacyStaff, branch4, 'date', { date_on: '2099-01-14' }, hours('15:00', '16:00'))}
${rule(legacyStaff, branch2, 'range', { date_from: '2099-01-17', date_to: '2099-01-19' }, hours('11:00', '13:00'))}
insert into working_hours(biz_id,staff_id,day_of_week,intervals,breaks) values
    ('${biz}','${legacyStaff}',4,'[{"start":"09:00","end":"15:00"}]','[]'),
    ('${biz}','${legacyStaff}',5,'[{"start":"14:00","end":"21:00"}]','[{"start":"17:00","end":"17:30"}]'),
    ('${biz}','${hoursStaff}',1,'[{"start":"09:00","end":"18:00"}]','[]'),
    ('${biz}','${hoursStaff}',2,'[{"start":"09:00","end":"18:00"}]','[]'),
    ('${biz}','${hoursStaff}',3,'[]','[]'),
    ('${biz}','${hoursStaff}',5,'[{"start":"12:00","end":"20:00"}]','[]'),
    ('${biz}','${hoursStaff}',6,'[{"start":"10:00","end":"14:00"}]','[]');
insert into staff_home_branch_changes(staff_id,biz_id,from_branch_id,to_branch_id,effective_on,created_by) values
    ('${legacyStaff}','${biz}','${branch}','${branch2}','2099-01-10','${owner}'),
    ('${hoursStaff}','${biz}','${branch}','${branch2}','2099-01-05','${owner}'),
    ('${hoursStaff}','${biz}','${branch2}','${branch4}','2099-01-20','${owner}'),
    ('${hoursStaff}','${biz}','${branch4}','${branch}','2099-01-20','${owner}');
-- Absences: active, cancelled, of an inactive master, and one recorded under another business.
insert into staff_time_off(biz_id,staff_id,date_from,date_to,created_by,cancelled_at) values
    ('${biz}','${staff}','2099-01-20','2099-01-21','${owner}',null),
    ('${biz}','${staff}','2099-01-16','2099-01-16','${owner}',now()),
    ('${biz}','${legacyStaff}','2099-01-13','2099-01-14','${owner}',null),
    ('${biz}','${inactiveStaff}','2099-01-05','2099-01-09','${owner}',null),
    ('${biz2}','${hoursStaff}','2099-01-27','2099-01-27','${owner}',null),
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
    const setBased = (table, ignore) => `create table set_${table} as
select staff_id s, day d, planned::text planned from private.schedule_planned_days(${staffList}, '2098-12-26', '2099-02-08', ${ignore});`;

    // 1. With absences honoured: schedule_planned_day for every (master, day), as text.
    await sql(reference('ref_absent') + setBased('ref_absent', false));
    const withAbsence = JSON.parse(await value(compare('ref_absent')));
    assert.equal(withAbsence.total, matrixStaff.length * 45);
    assert.equal(withAbsence.missing, 0);
    assert.equal(withAbsence.differ, 0, `schedule_planned_days differs from schedule_planned_day: ${JSON.stringify(withAbsence.sample)}`);
    assert.equal(await value(`select count(*) from set_ref_absent`), String(matrixStaff.length * 45), 'unknown staff gives no row');
    const sources = JSON.parse(await value(`select jsonb_object_agg(src, n)::text from (select planned::jsonb->>'source' src, count(*) n from set_ref_absent group by 1) x`));
    for (const source of ['unconfigured', 'day', 'legacy', 'week']) assert.ok(sources[source] > 0, `the matrix covers ${source}: ${JSON.stringify(sources)}`);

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

    // 2. Absences ignored: schedule_planned_day with no absence rows at all.
    await sql(`create table kept_time_off as select * from staff_time_off;
set session_replication_role = replica; delete from staff_time_off; set session_replication_role = origin;
${reference('ref_free')}
set session_replication_role = replica; insert into staff_time_off select * from kept_time_off; set session_replication_role = origin;
${setBased('ref_free', true)}`);
    assert.equal(await value('select count(*) from staff_time_off'), '7');
    const ignored = JSON.parse(await value(compare('ref_free')));
    assert.equal(ignored.total, matrixStaff.length * 45);
    assert.equal(ignored.differ, 0, `schedule_planned_days(ignore) differs from schedule_planned_day without absences: ${JSON.stringify(ignored.sample)}`);
    // The legacy master's absence (2099-01-13..14) hides his legacy day only when absences count.
    for (const day of ['2099-01-13', '2099-01-14']) {
        assert.equal(await value(`select planned::jsonb->>'source' from set_ref_absent where s = '${legacyStaff}' and d = '${day}'`), 'unconfigured');
        assert.equal(await value(`select planned::jsonb->>'source' from set_ref_free where s = '${legacyStaff}' and d = '${day}'`), 'legacy');
    }
    assert.equal(await value(`select planned::jsonb->>'branch_id' from set_ref_free where s = '${legacyStaff}' and d = '2099-01-14'`), branch4);

    // Closed branches: both copies still give the plan (the day-off links and a visit kept under a closure read it).
    await sql(`insert into branch_closures(biz_id, branch_id, date_from, date_to) select '${biz}', b, '2099-01-01', '2099-01-31' from unnest(array['${branch}', '${branch2}']::uuid[]) b;
${reference('ref_closed')}${setBased('ref_closed', false)}`);
    assert.equal(JSON.parse(await value(compare('ref_closed'))).differ, 0);
    assert.equal(await value('select count(*) from ref_closed c join ref_absent a using (s, d) where c.planned is distinct from a.planned'), '0');
    assert.notEqual(await value(`select count(*) from ref_closed where schedule_effective_day(s, d) ? 'branch_closed'`), '0');
    // A cycle's working day under the closure: closed in force, the plan kept.
    assert.equal(await value(`select (schedule_effective_day('${cycleStaff}', '2099-01-05')->>'branch_closed') || ' ' || (schedule_effective_day('${cycleStaff}', '2099-01-05')->'intervals')
        || ' ' || (select planned::jsonb->'intervals' from set_ref_closed where s = '${cycleStaff}' and d = '2099-01-05')`), 'true [] [{"end": "18:00", "start": "09:00"}]');
    await sql('delete from branch_closures; drop table ref_closed, set_ref_closed;');

    // 3. Private: no EXECUTE for the API roles, search_path pinned, not SECURITY DEFINER (called by the RPCs).
    assert.equal(await value(`select string_agg(r||'='||has_function_privilege(r,'private.schedule_planned_days(uuid[],date,date,boolean)','execute'),',' order by r)
        from unnest(array['anon','authenticated','service_role']) r`), 'anon=false,authenticated=false,service_role=false');
    assert.equal(await value(`select proconfig::text || ' ' || prosecdef from pg_proc where oid='private.schedule_planned_days(uuid[],date,date,boolean)'::regprocedure`),
        '{"search_path=pg_catalog, public",jit=off} false');

    await sql("drop table ref_absent, set_ref_absent, ref_free, set_ref_free, kept_time_off");
    await assertLiveFunctions(sql, { suite: 'test-schedule-planned-days.mjs' });
});
console.log('PASS: schedule_planned_days equals schedule_planned_day over the fixture matrix, with absences honoured and ignored');
