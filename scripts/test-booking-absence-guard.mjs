// Disposable Docker PostgreSQL only (lib/explicit-schedule-postgres.mjs); no Supabase connection or credentials.
// node scripts/test-booking-absence-guard.mjs
//
// 20261223090000_booking_absence_guard: check_explicit_schedule_booking refuses a booking on a master's
// absence day for every master, also one without schedule versions, whom the business-side commands
// (create_internal_booking, create_internal_complex_booking) do not check against a schedule.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { assertLiveFunctions } from './lib/live-schema.cjs';
import { rowsClient, withSchedulePostgres } from './lib/explicit-schedule-postgres.mjs';
import { setupScheduleFixture, id, biz, branch, staff, owner } from './lib/explicit-schedule-fixture.mjs';

const require = createRequire(import.meta.url);
const { liveFunctionSql } = require('./lib/live-schema.cjs');

// _assert_internal_booking_access names the access helpers below; the suite runs as postgres, which the
// helper lets through before it asks them, so they only need to exist.
const ACCESS_HELPERS = ['public.finance_can_manage_business(uuid,uuid)', 'public.has_branch_admin(uuid)', 'public.is_super_admin()'];
const stubs = Object.fromEntries(ACCESS_HELPERS.map((signature) => [signature, {
    reason: 'access helper of _assert_internal_booking_access; the suite calls the commands as postgres, which skips the role checks',
    skip: ['body'],
}]));
const stubSql = (signature) => {
    const definition = liveFunctionSql(signature);
    const body = /^ LANGUAGE plpgsql$/m.test(definition) ? 'begin return false; end;' : 'select false';
    return definition.replace(/\$function\$[\s\S]*?\$function\$/, () => `$function$ ${body} $function$`);
};

const OUTSIDE = /SCHEDULE_OUTSIDE_WORKING_HOURS/;

await withSchedulePostgres('kezek-booking-absence-guard', async (sql) => {
const db = rowsClient(sql);
await setupScheduleFixture(sql);
await sql(ACCESS_HELPERS.map(stubSql).join('\n'));
await sql(['public._assert_internal_booking_access(uuid,uuid,uuid)',
    'public.create_internal_booking(uuid,uuid,uuid,uuid,timestamp with time zone,integer,uuid,text,text)',
    'public.create_internal_complex_booking(uuid,uuid,uuid,timestamp with time zone,jsonb,uuid,text,text,text)',
].map(liveFunctionSql).join('\n'));

const service = id(19), staff2 = id(7), versioned = id(8);
await db.query("insert into services(id,biz_id,branch_id,name_ru,duration_min) values($1,$2,$3,'Cut',60)", [service, biz, branch]);
await db.query('insert into staff(id,biz_id,branch_id,is_active) values($1,$3,$4,true),($2,$3,$4,true)', [staff2, versioned, biz, branch]);
const day = { intervals: [{ start: '09:00', end: '18:00' }], breaks: [] };
const week = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [i + 1, day]));
await db.query("select publish_staff_schedule($1,$2,$3,0,'week','2099-01-01',$4,$5)", [versioned, biz, owner, branch, week]);
const absent = (who, from, to = from) => db.query('insert into staff_time_off(staff_id,biz_id,date_from,date_to,created_by) values($1,$2,$3,$4,$5) returning id', [who, biz, from, to, owner]);
for (const who of [staff, staff2, versioned]) await absent(who, '2099-01-05', '2099-01-06');
assert.equal((await db.query('select count(*)::int n from staff_schedule_versions where staff_id in ($1,$2)', [staff, staff2])).rows[0].n, 0);

const internal = (when, minutes = 60, who = staff) => db.query('select create_internal_booking($1,$2,$3,$4,$5,$6,null,$7,$8) as id',
    [biz, branch, service, who, when, minutes, 'Client', '+996700000000']);
const complex = (when, who = staff) => db.query('select create_internal_complex_booking($1,$2,$3,$4,$5,null,$6,$7) as id',
    [biz, branch, who, when, [{ service_id: service, duration_min: 30 }, { service_id: service, duration_min: 30 }], 'Client', '+996700000000']);

// (a) A master without schedule versions: both business-side commands refuse the absence days.
await assert.rejects(internal('2099-01-05T10:00:00+06:00'), OUTSIDE);
await assert.rejects(complex('2099-01-06T15:00:00+06:00'), OUTSIDE);
// The window is the whole business-tz day: a visit that runs into the absence, or the last minute of it.
await assert.rejects(internal('2099-01-04T23:30:00+06:00'), OUTSIDE);
await assert.rejects(internal('2099-01-06T23:59:00+06:00', 1), OUTSIDE);
// Every active status; a cancelled row (history) is not a visit.
await assert.rejects(db.query("insert into bookings(biz_id,branch_id,staff_id,start_at,end_at,status,expires_at) values($1,$2,$3,'2099-01-05 12:00+06','2099-01-05 13:00+06','hold',now()+interval '5 minutes')", [biz, branch, staff]), OUTSIDE);
await assert.rejects(db.query("insert into bookings(biz_id,branch_id,staff_id,start_at,end_at,status) values($1,$2,$3,'2099-01-05 12:00+06','2099-01-05 13:00+06','paid')", [biz, branch, staff]), OUTSIDE);
await db.query("insert into bookings(biz_id,branch_id,staff_id,start_at,end_at,status) values($1,$2,$3,'2099-01-05 12:00+06','2099-01-05 13:00+06','cancelled')", [biz, branch, staff]);

// (b) The same master on ordinary days, right up to the absence and right after it.
const before = (await internal('2099-01-04T10:00:00+06:00')).rows[0].id;
assert.ok(before);
assert.ok((await internal('2099-01-04T22:30:00+06:00')).rows[0].id);
assert.ok((await internal('2099-01-07T00:00:00+06:00')).rows[0].id);
assert.ok((await complex('2099-01-08T10:00:00+06:00')).rows[0].id);

// A cancelled absence no longer blocks.
const cancelled = (await absent(staff2, '2099-01-12')).rows[0].id;
await assert.rejects(internal('2099-01-12T10:00:00+06:00', 60, staff2), OUTSIDE);
await db.query('update staff_time_off set cancelled_at=now(),cancelled_by=$2 where id=$1', [cancelled, owner]);
assert.ok((await internal('2099-01-12T10:00:00+06:00', 60, staff2)).rows[0].id);

// The day is the business's: in UTC the same instant is still 4 January, in Bishkek it is 5 January.
await db.query("update businesses set tz='UTC' where id=$1", [biz]);
assert.ok((await internal('2099-01-04T20:00:00+00:00', 30)).rows[0].id);
await db.query("update businesses set tz='' where id=$1", [biz]);
await assert.rejects(internal('2099-01-04T19:00:00+00:00', 30), OUTSIDE);
await db.query("update businesses set tz='Asia/Bishkek' where id=$1", [biz]);

// (c) A master with schedule versions: unchanged, the schedule decides as before.
await assert.rejects(internal('2099-01-05T10:00:00+06:00', 60, versioned), /booking is outside effective schedule/);
await assert.rejects(db.query("insert into bookings(biz_id,branch_id,staff_id,start_at,end_at,status) values($1,$2,$3,'2099-01-05 10:00+06','2099-01-05 11:00+06','confirmed')", [biz, branch, versioned]), OUTSIDE);
await assert.rejects(internal('2099-01-07T19:00:00+06:00', 60, versioned), /booking is outside effective schedule/);
const regular = (await internal('2099-01-07T10:00:00+06:00', 60, versioned)).rows[0].id;
assert.ok(regular);
await assert.rejects(db.query("update bookings set start_at='2099-01-07 10:30+06',end_at='2099-01-07 18:30+06' where id=$1", [regular]), OUTSIDE);

// (d) Moving an existing booking onto an absence day: by time, or to an absent master.
await assert.rejects(db.query("update bookings set start_at='2099-01-05 10:00+06',end_at='2099-01-05 11:00+06' where id=$1", [before]), OUTSIDE);
await assert.rejects(db.query("update bookings set end_at='2099-01-05 00:30+06' where id=(select id from bookings where staff_id=$1 and start_at='2099-01-04 22:30+06')", [staff]), OUTSIDE);
await absent(staff, '2099-01-10');
const movable = (await internal('2099-01-10T10:00:00+06:00', 60, staff2)).rows[0].id;
await assert.rejects(db.query('update bookings set staff_id=$2 where id=$1', [movable, staff]), OUTSIDE);
// A cancelled booking moved onto the absence stays history; making it active again is refused.
await db.query("update bookings set start_at='2099-01-05 10:00+06',end_at='2099-01-05 11:00+06',status='cancelled' where id=$1", [movable]);
await assert.rejects(db.query("update bookings set status='confirmed' where id=$1", [movable]), OUTSIDE);
const kept = (await db.query('select staff_id,status from bookings where id in ($1,$2) order by id', [before, movable])).rows;
assert.deepEqual(kept.map((row) => row.staff_id).sort(), [staff, staff2].sort());

// (e) A booking already on an absence day (the absence was recorded afterwards: past visits do not
// block it) can still be edited, confirmed or closed, as long as its time and master stay.
const past = (await internal('2020-01-05T10:00:00+06:00')).rows[0].id;
await absent(staff, '2020-01-05');
await db.query("update bookings set client_name='Renamed', client_phone='+996700000001' where id=$1", [past]);
await db.query("update bookings set status='paid' where id=$1", [past]);
await db.query("update bookings set branch_id=branch_id where id=$1", [past]);
assert.equal((await db.query('select client_name,status from bookings where id=$1', [past])).rows[0].status, 'paid');
await assert.rejects(db.query("update bookings set start_at=start_at+interval '1 hour',end_at=end_at+interval '1 hour' where id=$1", [past]), OUTSIDE);
await db.query("update bookings set status='cancelled' where id=$1", [past]);

// (f) 20261231280000, a day closed over bookings: a hold made just before is not confirmed there, a visit only gets shorter.
const held = (await db.query("insert into bookings(biz_id,branch_id,staff_id,start_at,end_at,status,expires_at) values($1,$2,$3,'2099-01-20 12:00+06','2099-01-20 13:00+06','hold',now()+interval '2 minutes') returning id", [biz, branch, staff2])).rows[0].id;
const left = (await internal('2099-01-20T10:00:00+06:00', 60, staff2)).rows[0].id;
await assert.rejects(absent(staff2, '2099-01-20'), /SCHEDULE_BOOKING_CONFLICT/);
await db.query("insert into staff_time_off(staff_id,biz_id,date_from,date_to,created_by,open_bookings_accepted) values($1,$2,'2099-01-20','2099-01-20',$3,true)", [staff2, biz, owner]);
await assert.rejects(db.query("update bookings set status='confirmed',expires_at=null where id=$1", [held]), OUTSIDE);
await db.query("update bookings set end_at='2099-01-20 10:45+06' where id=$1", [left]);
await assert.rejects(db.query("update bookings set end_at='2099-01-20 11:00+06' where id=$1", [left]), OUTSIDE);
await db.query("update bookings set status='paid' where id=$1", [left]);

await assertLiveFunctions(sql, { suite: 'test-booking-absence-guard.mjs', stubs });
});
console.log('PASS: absence days refuse internal, complex and direct bookings for masters without versions in the business time zone, versioned masters unchanged, moves onto an absence refused, other edits allowed');
