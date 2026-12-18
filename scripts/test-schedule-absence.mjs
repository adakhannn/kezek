// Disposable Docker PostgreSQL only (lib/explicit-schedule-postgres.mjs); no Supabase connection or credentials.
// node scripts/test-schedule-absence.mjs
import assert from 'node:assert/strict';
import { assertLiveFunctions } from './lib/live-schema.cjs';
import { rowsClient, withSchedulePostgres } from './lib/explicit-schedule-postgres.mjs';
import { migration, setupScheduleFixture, staff, biz, branch, owner, other } from './lib/explicit-schedule-fixture.mjs';

await withSchedulePostgres('kezek-schedule-absence', async (sql) => {
const db = rowsClient(sql);
await setupScheduleFixture(sql);
const day = { intervals: [{ start: '09:00', end: '18:00' }], breaks: [] };
const week = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [i + 1, day]));
await db.query('select publish_staff_schedule($1,$2,$3,$4,$5,$6,$7,$8)', [staff,biz,owner,0,'week','2099-01-01',branch,week]);

const insert = () => db.query("insert into staff_time_off(staff_id,biz_id,date_from,date_to,created_by) values($1,$2,'2099-01-05','2099-01-07',$3) returning id",[staff,biz,owner]);
const absence = (date='2099-01-05') => db.query('select schedule_effective_day($1,$2) d',[staff,date]);
const created = (await insert()).rows[0].id;
assert.equal((await absence()).rows[0].d.source,'absence');
assert.equal((await absence('2099-01-07')).rows[0].d.source,'absence');
await assert.rejects(db.query("insert into staff_time_off(staff_id,biz_id,date_from,date_to) values($1,$2,'2099-01-07','2099-01-08')",[staff,biz]),/SCHEDULE_ABSENCE_OVERLAP/);
await assert.rejects(db.query("update staff_time_off set date_to='2099-01-08' where id=$1",[created]),/SCHEDULE_INVALID/);
await db.query('update staff_time_off set cancelled_at=now(),cancelled_by=$2 where id=$1',[created,owner]);
assert.equal((await absence()).rows[0].d.source,'week');
assert.equal((await db.query('select count(*)::int n from staff_time_off where id=$1',[created])).rows[0].n,1);
await assert.rejects(db.query('update staff_time_off set cancelled_at=null where id=$1',[created]),/SCHEDULE_INVALID/);
await db.query("insert into bookings(staff_id,biz_id,branch_id,start_at,end_at,status) values($1,$2,$3,'2099-01-05 09:00+06','2099-01-05 10:00+06','confirmed')",[staff,biz,branch]);
await assert.rejects(insert(),/SCHEDULE_BOOKING_CONFLICT/);
// 20261231280000: over live bookings only with the mark, and only by a manager; the mark goes away when there was nothing to accept.
const over = (who, from='2099-01-05') => db.query('insert into staff_time_off(staff_id,biz_id,date_from,date_to,created_by,open_bookings_accepted) values($1,$2,$3,$3,$4,true) returning open_bookings_accepted ok',[staff,biz,from,who]);
await assert.rejects(over('00000000-0000-0000-0000-000000000005'),/SCHEDULE_FORBIDDEN/); // the master
await assert.rejects(over(null),/SCHEDULE_FORBIDDEN/);
assert.equal((await over(owner)).rows[0].ok,true);
assert.equal((await over(owner,'2099-01-20')).rows[0].ok,false);
const open = (time) => db.query("insert into bookings(staff_id,biz_id,branch_id,start_at,end_at,status) values($1,$2,$3,$4::timestamptz,$4::timestamptz+interval '30 minutes','confirmed')",[staff,biz,branch,time]);
await assert.rejects(open('2099-01-05 15:00+06'),/SCHEDULE_OUTSIDE_WORKING_HOURS/);
// The visit left there may end earlier, not later.
await db.query("update bookings set end_at='2099-01-05 09:40+06' where staff_id=$1",[staff]);
await assert.rejects(db.query("update bookings set end_at='2099-01-05 10:00+06' where staff_id=$1",[staff]),/SCHEDULE_OUTSIDE_WORKING_HOURS/);
// 20261231340100: «Выйти раньше» (20261231340200: its refusal is PT409). The kind column comes from the day-off migration (20261224090000), which this fixture does not build.
await sql(`alter table public.staff_time_off add column kind text not null default 'absence';
${await migration('20261231340100_end_absence_early.sql')}
${await migration('20261231340200_end_absence_early_not_retryable.sql')}`);
const today = (await db.query("select (now() at time zone 'Asia/Bishkek')::date::text d")).rows[0].d;
const shift = async (n) => (await db.query('select ($1::date + $2::int)::text d',[today,n])).rows[0].d;
const endEarly = (who, id) => db.query('select end_staff_absence_early($1,$2,$3,$4) r',[who,biz,staff,id]);
const sick = (await db.query('insert into staff_time_off(staff_id,biz_id,date_from,date_to,reason,created_by) values($1,$2,$3,$4,$5,$6) returning id',
    [staff,biz,await shift(-3),await shift(5),'sick',owner])).rows[0].id;
await assert.rejects(endEarly(other, sick),/SCHEDULE_FORBIDDEN/); // the master
await assert.rejects(endEarly(null, sick),/SCHEDULE_INVALID/);
const ended = (await endEarly(owner, sick)).rows[0].r;
assert.equal(ended.works_from, today);
assert.deepEqual([ended.remainder.date_from, ended.remainder.date_to, ended.remainder.reason], [await shift(-3), await shift(-1), 'sick']);
assert.equal((await db.query('select ended_early_from from staff_time_off where id=$1',[ended.remainder.id])).rows[0].ended_early_from, sick);
assert.notEqual((await db.query('select cancelled_at from staff_time_off where id=$1',[sick])).rows[0].cancelled_at, null);
assert.notEqual((await absence(today)).rows[0].d.source,'absence');
assert.equal((await absence(await shift(-1))).rows[0].d.source,'absence');
// A business refusal, PT409: never 40001, which PostgREST retries without end.
await assert.rejects(endEarly(owner, sick),/ABSENCE_CHANGED/);
await sql(`do $$ begin perform end_staff_absence_early('${owner}','${biz}','${staff}','${sick}'); raise exception 'ended twice';
    exception when sqlstate 'PT409' then null; end $$;`);
await assert.rejects(endEarly(owner, ended.remainder.id),/ABSENCE_OVER/);
const fromToday = (await db.query('insert into staff_time_off(staff_id,biz_id,date_from,date_to,created_by) values($1,$2,$3,$3,$4) returning id',[staff,biz,today,owner])).rows[0].id;
assert.equal((await endEarly(owner, fromToday)).rows[0].r.remainder, null);
const later = (await db.query('insert into staff_time_off(staff_id,biz_id,date_from,date_to,created_by) values($1,$2,$3,$3,$4) returning id',[staff,biz,await shift(2),owner])).rows[0].id;
await assert.rejects(endEarly(owner, later),/SCHEDULE_INVALID/);
for (const role of ['anon','authenticated','service_role']) {
    assert.equal((await db.query("select has_function_privilege($1,'public.end_staff_absence_early(uuid,uuid,uuid,uuid)','execute') ok",[role])).rows[0].ok, role === 'service_role');
}
await assertLiveFunctions(sql, { suite: 'test-schedule-absence.mjs' });
});
console.log('PASS: absence overrides schedule, overlap and booking conflict blocked, immutable cancellation restores schedule, history kept, an absence ends early');
