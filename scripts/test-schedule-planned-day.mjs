// Disposable Docker PostgreSQL only (lib/explicit-schedule-postgres.mjs); no Supabase connection or credentials.
// node scripts/test-schedule-planned-day.mjs
//
// 20261223100000_schedule_planned_day:
// 1. Parity: schedule_effective_day after the split returns, as text, exactly what the prod-baseline
//    definition returns over a fixture matrix (week versions and revisions, day exceptions in another
//    branch, use_regular, legacy weekly rules with per-day branches and priorities, legacy date and range
//    rules, working_hours with home-branch history, absences incl. cancelled and foreign-business ones,
//    closed and inactive branches, an inactive master, a master without a schedule, a business without tz,
//    unknown staff). schedule_planned_day equals it wherever the master is active and not absent, and
//    keeps the planned day under an absence.
// 3. 20261231310000, closed branches over the same matrix: the planned day never changes; the effective day is the planned one with the hours
//    taken away and the closure named, exactly where the branch of that day is closed and the master is active and not absent; open
//    again, every day is what it was.
// 2. Lock cycle: a booking holds its staff row and then takes KEY SHARE on a branch (bookings.branch_id
//    FK) while transfer_staff_home / replace_branch_schedule hold that branch and wait for the staff row.
//    With the prod-baseline FOR UPDATE this deadlocks (40P01); with FOR NO KEY UPDATE both commit.
import assert from 'node:assert/strict';
import { assertLiveFunctions } from './lib/live-schema.cjs';
import { withSchedulePostgres } from './lib/explicit-schedule-postgres.mjs';
import { setupScheduleFixture, baselineFunction, migration, id, biz, branch, branch2, staff, owner } from './lib/explicit-schedule-fixture.mjs';

const branch3 = id(7), branch4 = id(8), biz2 = id(12), branch5 = id(16);
const legacyStaff = id(10), hoursStaff = id(11), inactiveStaff = id(13), bareStaff = id(14), tzStaff = id(15);
const lockStaffAfter = id(20), lockStaffBefore = id(21);
const matrixStaff = [staff, legacyStaff, hoursStaff, inactiveStaff, bareStaff, tzStaff];

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hours = (start, end, breaks = []) => ({ intervals: [{ start, end }], breaks });
const week = (days) => JSON.stringify(Object.fromEntries(Array.from({ length: 7 }, (_, i) => [i + 1, days[i + 1] ?? hours('09:00', '18:00')])));

await withSchedulePostgres('kezek-schedule-planned-day', async (sql) => {
    await setupScheduleFixture(sql);
    const baseline = await migration('20261009110000_prod_baseline.sql');
    // The prod-baseline definitions under *_before names: the reference the new ones are compared with.
    const before = (name) => baselineFunction(baseline, name).replaceAll(`"public"."${name}"`, `"public"."${name}_before"`);
    await sql(['schedule_effective_day', 'transfer_staff_home', 'replace_branch_schedule'].map(before).join('\n'));

    // Seed with the guard triggers off (as postgres): legacy rules next to versions are not writable
    // through the guards any more, but production still holds such rows.
    const version = (who, where, kind, from, days, revision) =>
        `insert into staff_schedule_versions(staff_id,biz_id,branch_id,kind,effective_from,days,revision,created_by) values('${who}','${who === tzStaff ? biz2 : biz}','${where}','${kind}','${from}','${days}',${revision},'${owner}');`;
    const day = (value) => JSON.stringify({ day: value });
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
    ('${lockStaffAfter}','${biz}','${branch}',null,true), ('${lockStaffBefore}','${biz}','${branch}',null,true);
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
set session_replication_role = origin;
`);

    // 1. Parity over every (master, day) of the matrix, compared as text.
    const matrix = JSON.parse((await sql(`
create temp table runs as
select s, d, st.is_active staff_active,
    schedule_effective_day(s, d)::text after,
    schedule_effective_day_before(s, d)::text reference,
    schedule_planned_day(s, d)::text planned
from unnest(array['${matrixStaff.join("','")}']::uuid[]) s
join staff st on st.id = s
cross join lateral generate_series('2098-12-26'::date, '2099-02-08'::date, '1 day') g
cross join lateral (select g::date d) dd;
select jsonb_build_object(
    'total', count(*),
    'differ', count(*) filter (where after is distinct from reference),
    'sample', (jsonb_agg(jsonb_build_object('staff', s, 'day', d, 'after', after, 'before', reference)) filter (where after is distinct from reference)) -> 0,
    'plannedDiffers', count(*) filter (where after::jsonb->>'source' <> 'absence' and staff_active and planned is distinct from after),
    'absencePlanned', count(*) filter (where after::jsonb->>'source' = 'absence' and planned::jsonb->>'source' <> 'absence'),
    'sources', (select jsonb_object_agg(source, n) from (select after::jsonb->>'source' source, count(*) n from runs group by 1) x)
)::text
from runs;`)).split(/\r?\n/).pop());
    // 3. Closures of three branches (rows as close_branches writes them; 2099 is beyond what the command takes).
    const closed = JSON.parse((await sql(`
create table before_closures as select s, g::date d, schedule_effective_day(s, g::date)::text effective, schedule_planned_day(s, g::date)::text planned
from unnest(array['${matrixStaff.join("','")}']::uuid[]) s cross join generate_series('2098-12-26'::date, '2099-02-08'::date, '1 day') g;
insert into branch_closures(biz_id, branch_id, date_from, date_to, public_note, cancelled_at) values
    ('${biz}', '${branch}', '2099-01-05', '2099-01-12', 'Repair', null), ('${biz}', '${branch}', '2099-01-13', '2099-01-14', null, null),
    ('${biz}', '${branch}', '2099-01-20', '2099-01-24', null, now()), ('${biz}', '${branch2}', '2099-01-08', '2099-01-20', null, null),
    ('${biz2}', '${branch5}', '2099-01-06', '2099-01-06', null, null);
create temp table seen as select b.*, schedule_effective_day(b.s, b.d) e, schedule_planned_day(b.s, b.d)::text planned_now,
    (select min(c.date_from)::text from branch_closures c where c.branch_id = (b.effective::jsonb ->> 'branch_id')::uuid and c.cancelled_at is null and b.d between c.date_from and c.date_to) closes
from before_closures b;
select jsonb_build_object(
    'planChanged', count(*) filter (where planned_now is distinct from planned),
    'openChanged', count(*) filter (where closes is null and e::text is distinct from effective),
    'closedDays', count(*) filter (where e ? 'branch_closed'),
    'withHours', count(*) filter (where e ? 'branch_closed' and jsonb_array_length(effective::jsonb -> 'intervals') > 0),
    'missed', count(*) filter (where closes is not null and effective::jsonb ->> 'source' <> 'absence' and (select is_active from staff where id = s) and not e ? 'branch_closed'),
    'wrong', count(*) filter (where e ? 'branch_closed' and (e - 'branch_closed' - 'branch_closed_until' - 'branch_closed_note')
        is distinct from (effective::jsonb || '{"intervals":[],"breaks":[]}')),
    'absenceTouched', count(*) filter (where effective::jsonb ->> 'source' = 'absence' and e::text is distinct from effective),
    'branches', count(distinct e ->> 'branch_id') filter (where e ? 'branch_closed'))::text from seen;`)).split(/\r?\n/).pop());
    assert.deepEqual([closed.planChanged, closed.openChanged, closed.missed, closed.wrong, closed.absenceTouched], [0, 0, 0, 0, 0], JSON.stringify(closed));
    assert.ok(closed.withHours >= 10 && closed.branches === 3, `the closures take hours away in every branch: ${JSON.stringify(closed)}`);
    // Closures that follow each other are one for the reader; the words are those of the day.
    const shut = JSON.parse(await sql(`select schedule_effective_day('${staff}', '2099-01-05')::text`));
    assert.deepEqual([shut.source, shut.branch_id, shut.intervals, shut.branch_closed, shut.branch_closed_until, shut.branch_closed_note],
        ['week', branch, [], true, '2099-01-14', 'Repair']);
    // Sent to the other branch that day (2099-01-06), he works while his own branch is closed.
    assert.deepEqual(JSON.parse(await sql(`select schedule_effective_day('${staff}', '2099-01-06')::text`)).intervals, [{ start: '10:00', end: '15:00' }]);
    await sql('update branch_closures set cancelled_at = now() where cancelled_at is null');
    assert.equal(await sql("select count(*) from before_closures where schedule_effective_day(s, d)::text is distinct from effective"), '0');
    await sql('delete from branch_closures; drop table before_closures;');

    assert.equal(matrix.differ, 0, `schedule_effective_day differs from the baseline: ${JSON.stringify(matrix.sample)}`);
    assert.equal(matrix.total, matrixStaff.length * 45);
    assert.equal(matrix.plannedDiffers, 0, 'schedule_planned_day differs from schedule_effective_day for an active master without absence');
    assert.ok(matrix.absencePlanned >= 4, 'schedule_planned_day keeps the planned day under an absence');
    for (const source of ['unconfigured', 'day', 'legacy', 'week', 'absence']) {
        assert.ok(matrix.sources[source] > 0, `the matrix covers source ${source}: ${JSON.stringify(matrix.sources)}`);
    }
    // Under an absence the planned day is the template day (2099-01-20 is a Tuesday of revision 3); a cancelled absence changes nothing.
    const one = async (fn, who, date) => JSON.parse(await sql(`select ${fn}('${who}','${date}')::text`));
    assert.equal((await one('schedule_effective_day', staff, '2099-01-20')).source, 'absence');
    assert.deepEqual(await one('schedule_planned_day', staff, '2099-01-20'),
        { date: '2099-01-20', branch_id: branch, tz: 'Asia/Bishkek', source: 'week', intervals: [{ start: '11:00', end: '19:00' }], breaks: [] });
    assert.equal((await one('schedule_planned_day', inactiveStaff, '2099-01-06')).source, 'week');
    assert.equal((await one('schedule_effective_day', inactiveStaff, '2099-01-06')).source, 'unconfigured');
    // Unknown staff raises the same error in both.
    for (const fn of ['schedule_effective_day', 'schedule_effective_day_before', 'schedule_planned_day']) {
        await assert.rejects(sql(`select ${fn}('${id(99)}','2099-01-05')`), /SCHEDULE_NOT_FOUND/);
    }
    // Grants: service role only, as schedule_effective_day.
    assert.equal(await sql(`select string_agg(r||'='||has_function_privilege(r,'public.schedule_planned_day(uuid,date)','execute'),',' order by r)
        from unnest(array['anon','authenticated','service_role']) r`), 'anon=false,authenticated=false,service_role=true');
    assert.equal(await sql(`select (select proconfig::text from pg_proc where oid='public.schedule_planned_day(uuid,date)'::regprocedure)
        || ' ' || (select proconfig::text from pg_proc where oid='public.schedule_effective_day(uuid,date)'::regprocedure)`),
    '{search_path=public} {search_path=public}');

    // 2. Lock cycle. Production has bookings.branch_id -> branches; the fixture adds that FK here.
    await sql('alter table bookings add constraint bookings_branch_id_fkey foreign key (branch_id) references branches(id)');
    let slot = 0;
    const pastBooking = (who, where) => {
        slot += 1;
        const start = `2000-01-01 ${String(slot).padStart(2, '0')}:00+06`;
        const end = `2000-01-01 ${String(slot).padStart(2, '0')}:30+06`;
        return `insert into bookings(staff_id,biz_id,branch_id,start_at,end_at,status) values('${who}','${biz}','${where}','${start}','${end}','confirmed')`;
    };
    // The booking side: holds the master's row (a first booking through the trigger), waits until the
    // command is blocked on that row, then books in the command's branch (KEY SHARE through the FK).
    async function cycle(command, who) {
        const key = Math.floor(Math.random() * 1000000000) + 1;
        const booking = sql(`set application_name='booking_${key}'; set statement_timeout='20s';
begin;
${pastBooking(who, branch)};
select pg_advisory_xact_lock(${key});
do $wait$ begin
    for i in 1..400 loop
        perform pg_stat_clear_snapshot();
        exit when exists(select 1 from pg_stat_activity where application_name='command_${key}' and wait_event_type='Lock');
        perform pg_sleep(0.025);
    end loop;
    perform pg_stat_clear_snapshot();
    if not exists(select 1 from pg_stat_activity where application_name='command_${key}' and wait_event_type='Lock')
        then raise exception 'the command never waited for the master row'; end if;
end $wait$;
${pastBooking(who, branch2)};
commit;`);
        booking.catch(() => {});
        let held = false;
        for (let i = 0; i < 200 && !held; i += 1) {
            held = await sql(`select count(*) from pg_locks where locktype='advisory' and objid=${key} and granted`) === '1';
            if (!held) await delay(20);
        }
        assert.ok(held, 'the booking did not take the master row');
        const commandRun = sql(`set application_name='command_${key}'; set statement_timeout='20s'; ${command};`);
        commandRun.catch(() => {});
        return Promise.allSettled([booking, commandRun]);
    }
    const deadlocked = (results) => results.some((r) => r.status === 'rejected' && /deadlock detected/.test(String(r.reason?.message)));
    const allCommitted = (results) => results.every((r) => r.status === 'fulfilled');
    const openDays = JSON.stringify(Array.from({ length: 7 }, (_, d) => ({ day_of_week: d, intervals: [{ start: '08:00', end: '21:00' }], breaks: [] })));

    // Prod baseline: both commands deadlock against the booking.
    let results = await cycle(`select transfer_staff_home_before('${lockStaffBefore}','${biz}','${owner}','${branch}','${branch2}')`, lockStaffBefore);
    assert.ok(deadlocked(results), `baseline transfer_staff_home should deadlock: ${results.map((r) => r.reason?.message ?? 'ok').join(' | ')}`);
    results = await cycle(`select replace_branch_schedule_before('${biz}','${branch2}','${owner}','${openDays}')`, lockStaffBefore);
    assert.ok(deadlocked(results), `baseline replace_branch_schedule should deadlock: ${results.map((r) => r.reason?.message ?? 'ok').join(' | ')}`);

    // After the migration: the booking commits, then the command takes the master row and commits.
    results = await cycle(`select transfer_staff_home('${lockStaffAfter}','${biz}','${owner}','${branch}','${branch2}')`, lockStaffAfter);
    assert.ok(allCommitted(results), `transfer_staff_home: ${results.map((r) => r.reason?.message ?? 'ok').join(' | ')}`);
    assert.equal(await sql(`select branch_id from staff where id='${lockStaffAfter}'`), branch2);
    results = await cycle(`select replace_branch_schedule('${biz}','${branch2}','${owner}','${openDays}')`, lockStaffAfter);
    assert.ok(allCommitted(results), `replace_branch_schedule: ${results.map((r) => r.reason?.message ?? 'ok').join(' | ')}`);
    assert.equal(await sql(`select count(*) from branch_working_hours where branch_id='${branch2}' and intervals='[{"start":"08:00","end":"21:00"}]'`), '7');
    assert.equal(await sql(`select count(*) from bookings where staff_id='${lockStaffAfter}'`), '4');

    // The branch lock still conflicts with every other row lock and update of the branch, only not
    // with KEY SHARE.
    const key = Math.floor(Math.random() * 1000000000) + 1;
    const holder = sql(`set application_name='holder_${key}'; begin; select replace_branch_schedule('${biz}','${branch2}','${owner}','${openDays}'); select pg_advisory_xact_lock(${key}); select pg_sleep(60); commit;`);
    holder.catch(() => {});
    let held = false;
    for (let i = 0; i < 200 && !held; i += 1) {
        held = await sql(`select count(*) from pg_locks where locktype='advisory' and objid=${key} and granted`) === '1';
        if (!held) await delay(20);
    }
    assert.ok(held, 'the branch hours replacement did not start');
    for (const mode of ['no key update', 'share', 'update']) {
        await assert.rejects(sql(`select 1 from branches where id='${branch2}' for ${mode} nowait`), /could not obtain lock/);
    }
    await assert.rejects(sql(`set lock_timeout='200ms'; update branches set is_active=false where id='${branch2}'`), /lock timeout/);
    assert.equal(await sql(`select id from branches where id='${branch2}' for key share nowait`), branch2);
    // End the holder (its sleep) instead of waiting for it.
    await sql(`select pg_cancel_backend(pid) from pg_stat_activity where application_name='holder_${key}'`);
    await assert.rejects(holder, /canceling statement/);

    await sql(`drop function schedule_effective_day_before(uuid,date); drop function transfer_staff_home_before(uuid,uuid,uuid,uuid,uuid);
drop function replace_branch_schedule_before(uuid,uuid,uuid,jsonb); alter table bookings drop constraint bookings_branch_id_fkey;`);
    await assertLiveFunctions(sql, { suite: 'test-schedule-planned-day.mjs' });
});
console.log('PASS: schedule_effective_day output unchanged over the fixture matrix, schedule_planned_day keeps the plan under absences, branch locks no longer deadlock with bookings');
