// Disposable Docker PostgreSQL only (lib/explicit-schedule-postgres.mjs); no Supabase connection or credentials.
// node scripts/test-schedule-absence.mjs
import assert from 'node:assert/strict';
import { assertLiveFunctions } from './lib/live-schema.cjs';
import { rowsClient, withSchedulePostgres } from './lib/explicit-schedule-postgres.mjs';
import { setupScheduleFixture, staff, biz, branch, owner } from './lib/explicit-schedule-fixture.mjs';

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
await assertLiveFunctions(sql, { suite: 'test-schedule-absence.mjs' });
});
console.log('PASS: absence overrides schedule, overlap and booking conflict blocked, immutable cancellation restores schedule, history kept');
