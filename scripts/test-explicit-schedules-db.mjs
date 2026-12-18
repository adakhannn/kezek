// node scripts/test-explicit-schedules-db.mjs
// Disposable Docker PostgreSQL only (lib/explicit-schedule-postgres.mjs). No Supabase connection or credentials.
import assert from 'node:assert/strict';
import { assertLiveFunctions } from './lib/live-schema.cjs';
import { rowsClient, withSchedulePostgres } from './lib/explicit-schedule-postgres.mjs';
import { setupScheduleFixture, id, biz, branch, staff, owner, other, branch2 , BILLING_NOT_LAUNCHED_STUB } from './lib/explicit-schedule-fixture.mjs';
await withSchedulePostgres('kezek-explicit-schedules', async (sql) => {
const db = rowsClient(sql);
await setupScheduleFixture(sql, { bookingWriters: true });
const day = {intervals:[{start:'09:00',end:'18:00'}],breaks:[{start:'13:00',end:'14:00'}]};
const week = Object.fromEntries(Array.from({length:7},(_,i)=>[i+1,day]));
const from='2099-01-05';
const snapshot = async () => (await db.query('select read_staff_schedule($1,$2,$3::date,$3::date+13) as r',[staff,biz,from])).rows[0].r;
const publish = async (days=week,kind='week',date=from,rev=0,actor=owner,toBranch=branch) =>
    (await db.query('select publish_staff_schedule($1,$2,$3,$4,$5,$6,$7,$8) as r',[staff,biz,actor,rev,kind,date,toBranch,days])).rows[0].r;
// SCHEDULE_BOOKING_CONFLICT names the blocking bookings in DETAIL by id, first by time, and nothing about the client.
const blockedBy = rows => error => /SCHEDULE_BOOKING_CONFLICT/.test(error.message) && rows.length>0
    && error.message.includes(`DETAIL:  {"ids": [${rows.map(r=>`"${r.id}"`).join(', ')}], "total": ${rows.length}}`);
assert.equal((await snapshot()).days[0].source,'unconfigured');
assert.equal((await db.query('select count(*)::int as n from staff_schedule_versions')).rows[0].n,0);
await db.query(`insert into staff_schedule_rules(staff_id,biz_id,branch_id,kind,date_on,is_active,tz,intervals,breaks)
values($1,$2,$3,'date',$4,true,'Asia/Bishkek','[]','[]')`,[staff,biz,branch,'2099-01-09']);
await assert.rejects(publish(week,'week',from,0,other),/SCHEDULE_FORBIDDEN/);
await assert.rejects(publish(week,'week','2000-01-01'),/SCHEDULE_INVALID/);
await assert.rejects(publish({...week,1:{intervals:[{start:'18:00',end:'09:00'}],breaks:[]}}),/SCHEDULE_INVALID/);
await assert.rejects(publish({...week,1:{intervals:day.intervals,breaks:[{start:'07:00',end:'08:00'}]}}),/SCHEDULE_INVALID/);
assert.equal((await publish()).revision,1);
const draft = async kind => (await db.query('select read_staff_schedule_draft($1,$2,$3,$4) as r',[staff,biz,'2099-01-09',kind])).rows[0].r;
assert.deepEqual((await draft('week')).days,week); // legacy date off must not overwrite the weekly draft
assert.deepEqual((await draft('day')).days.day.intervals,[]);
await assert.rejects(db.query('select read_staff_schedule_draft($1,$2,$3,$4)',[staff,other,from,'week']),/SCHEDULE_NOT_FOUND/);
await assert.rejects(publish(),/SCHEDULE_STALE/);
assert.deepEqual((await snapshot()).days[0].breaks,day.breaks);
assert.equal((await snapshot()).days[13].source,'week');
// One 60-minute service per branch: 20261118100000 books only the booked branch's own services.
await db.query("insert into services(id,biz_id,branch_id,name_ru,duration_min) values($1,$2,$3,'Cut',60),($4,$2,$5,'Cut',60)",[id(9),biz,branch,id(19),branch2]);
const slots = async () => (await db.query('select * from get_free_slots_service_day_v2($1,$2,$3)',[biz,id(9),from])).rows;
assert.ok((await slots()).length>0);
assert.equal((await db.query('select * from resolve_staff_day($1,$2)',[staff,from])).rows[0].intervals[0].end,'18:00');
await db.query('insert into bookings(staff_id,biz_id,branch_id,start_at,end_at,status) values($1,$2,$3,$4,$5,$6)',
    [staff,biz,branch,`${from}T09:00:00+06:00`,`${from}T10:00:00+06:00`,'confirmed']);
const off={day:{intervals:[],breaks:[]}};
const conflict=await publish(off,'day',from,1);
assert.equal(conflict.ok,false);
assert.equal(conflict.conflicts.length,1);
assert.equal(conflict.total,1); // 20261231240000: the full count next to the first 20
assert.equal((await snapshot()).revision,1); // failed publication is fully rolled back
assert.equal((await snapshot()).days[0].source,'week');
await assert.rejects(db.query('insert into bookings(staff_id,biz_id,branch_id,start_at,end_at,status) values($1,$2,$3,$4,$5,$6)',
    [staff,biz,branch,`${from}T13:00:00+06:00`,`${from}T14:00:00+06:00`,'confirmed']),/SCHEDULE_OUTSIDE_WORKING_HOURS/);
assert.equal((await publish(off,'day','2099-01-06',1)).revision,2);
assert.deepEqual((await snapshot()).days[1].intervals,[]);
assert.equal((await snapshot()).days[2].source,'week');
const split={day:{intervals:[{start:'09:00',end:'12:00'},{start:'15:00',end:'19:00'}],breaks:[]}};
assert.equal((await publish(split,'day','2099-01-07',2,owner,branch2)).revision,3);
assert.equal((await snapshot()).days[2].branch_id,branch2);
assert.equal((await snapshot()).days[2].intervals.length,2);
assert.equal((await db.query('select * from read_staff_work_locations($1,$2,$2)',[biz,'2099-01-07'])).rows[0].branch_id,branch2);
await assert.rejects(db.query('select read_staff_schedule($1,$2,$3,$3)',[staff,id(999),from]),/SCHEDULE_NOT_FOUND/);
await db.query('insert into staff_time_off(staff_id,biz_id,date_from,date_to) values($1,$2,$3,$3)',[staff,biz,'2099-01-08']);
assert.equal((await snapshot()).days[3].source,'absence');
await assert.rejects(db.query('delete from staff_schedule_rules where staff_id=$1',[staff]),/SCHEDULE_USE_PUBLICATION_EDITOR/);
assert.equal((await snapshot()).days[4].source,'legacy');
assert.deepEqual((await snapshot()).days[4].intervals,[]);
// Boundary: a booking ending exactly when a break begins is permitted.
await db.query('insert into bookings(staff_id,biz_id,branch_id,start_at,end_at,status) values($1,$2,$3,$4,$5,$6)',
    [staff,biz,branch,`${from}T12:00:00+06:00`,`${from}T13:00:00+06:00`,'confirmed']);
// Changing a future week never changes the past version.
assert.equal((await publish(Object.fromEntries(Object.keys(week).map(k=>[k,{intervals:[],breaks:[]}])),'week','2099-01-12',3)).revision,4);
assert.equal((await snapshot()).days[0].intervals.length,1);
assert.deepEqual((await snapshot()).days[7].intervals,[]);
// Branch replacement must be atomic and cannot strand confirmed bookings.
const closedBranch=Array.from({length:7},(_,i)=>({day_of_week:i,intervals:[],breaks:[]}));
// The expected ids are read first: a refusal that arrives while its own matcher is still awaited is an unhandled rejection.
const stranded=blockedBy((await db.query('select id from bookings order by start_at,id')).rows);
await assert.rejects(db.query('select replace_branch_schedule($1,$2,$3,$4)',[biz,branch,owner,closedBranch]),stranded);
assert.equal((await db.query('select intervals from branch_working_hours where branch_id=$1 limit 1',[branch])).rows[0].intervals[0].end,'20:00');
// Duplicate attempts serialize and cannot create another booking in occupied time.
await assert.rejects(db.query('insert into bookings(staff_id,biz_id,branch_id,start_at,end_at,status) values($1,$2,$3,$4,$5,$6)',
    [staff,biz,branch,`${from}T09:00:00+06:00`,`${from}T10:00:00+06:00`,'confirmed']),/SCHEDULE_SLOT_TAKEN/);
await db.query('insert into bookings(staff_id,biz_id,branch_id,start_at,end_at,status,expires_at) values($1,$2,$3,$4,$5,$6,now()+interval \'2 minutes\')',
    [staff,biz,branch,`${from}T10:00:00+06:00`,`${from}T11:00:00+06:00`,'hold']);
assert.ok(!(await slots()).some(s=>new Date(s.start_at).toISOString()===`${from}T04:00:00.000Z`));
await db.exec("update bookings set expires_at=now()-interval '1 minute' where status='hold'");
const expiredHold=(await db.query("select id from bookings where status='hold' and expires_at<now()")).rows.map(r=>r.id);
assert.equal(expiredHold.length,1);
assert.ok((await slots()).some(s=>new Date(s.start_at).toISOString()===`${from}T04:00:00.000Z`));
// Actual complex reservation writers agree with slots and support published transfers.
const serviceOf = location => (location===branch2?id(19):id(9));
const guestHold = async (date, time, location=branch, service=serviceOf(location)) => db.query(
    'select hold_complex_slot_guest($1,$2,$3,$4,$5,$6,$7)',
    [biz,location,staff,`${date}T${time}:00+06:00`,[{service_id:service,duration_min:60}],'Test','test-phone']);
// An expired hold no longer blocks the actual writer: the booking trigger cancels it as
// purge_expired_holds would (20261119100000), and no_overlap admits the new hold.
await guestHold(from,'10:00');
assert.deepEqual((await db.query('select status::text as status,expires_at from bookings where id=$1',[expiredHold[0]])).rows[0],{status:'cancelled',expires_at:null});
await assert.rejects(guestHold(from,'10:00'),/already booked|SCHEDULE_SLOT_TAKEN/);
// 20261118100000: the home branch's service is refused in the branch the staff member works in that day.
await assert.rejects(guestHold('2099-01-07','09:00',branch2,id(9)),/service not found or inactive/);
await guestHold('2099-01-07','09:00',branch2);
await assert.rejects(guestHold('2099-01-07','15:00',branch),/SCHEDULE_OUTSIDE_WORKING_HOURS/);
// Transfers move the regular weeks to the new branch (20261231340000) and reject stale membership and unauthorized actors.
const transfer = async (s,expected,target,actor=owner) => (await db.query('select transfer_staff_home($1,$2,$3,$4,$5) as r',[s,biz,actor,expected,target])).rows[0].r;
await assert.rejects(transfer(staff,branch,branch2,other),/SCHEDULE_FORBIDDEN/);
const liveIn = async (who,where) => (await db.query(`select id from bookings where staff_id=$1 and branch_id=$2 and end_at>now()
    and (status in ('confirmed','paid') or (status='hold' and expires_at>now())) order by start_at,id`,[who,where])).rows.map(r=>r.id);
const leftBehind=await liveIn(staff,branch);
const oldWeeks=(await db.query("select count(*)::int n from staff_schedule_versions where staff_id=$1 and kind='week'",[staff])).rows[0].n;
const moved=await transfer(staff,branch,branch2);
assert.equal(moved.note,'HOME_BRANCH_CHANGED_SCHEDULE_MOVED');
// Every week is planned (2099) and saved after none in force: all of them are saved again in branch2, the old rows stay.
assert.equal(moved.moved_weeks,oldWeeks);
assert.equal((await db.query("select count(*)::int n from staff_schedule_versions where staff_id=$1 and kind='week' and branch_id=$2",[staff,branch])).rows[0].n,oldWeeks);
// The bookings in the old branch stay and are named; nothing refuses the transfer any more.
assert.ok(leftBehind.length>0);
assert.deepEqual(moved.left_bookings,{total:leftBehind.length,ids:leftBehind});
assert.deepEqual(await liveIn(staff,branch),leftBehind);
await assert.rejects(db.query('update staff set branch_id=$1 where id=$2',[branch,staff]),/SCHEDULE_USE_TRANSFER_COMMAND/);
assert.equal((await snapshot()).days[0].branch_id,branch2);
assert.deepEqual((await snapshot()).days[0].intervals,[{start:'09:00',end:'18:00'}]);
await assert.rejects(transfer(staff,branch,branch2),/SCHEDULE_STALE/);
// Legacy inherited hours follow the home branch; a booking they no longer cover is listed and kept, the transfer goes through.
const legacyStaff=id(88);
await db.query('insert into staff values($1,$2,$3,$4,true)',[legacyStaff,biz,branch,other]);
await db.query(`insert into working_hours(staff_id,biz_id,day_of_week,intervals,breaks) select $1,$2,d,'[{"start":"09:00","end":"18:00"}]','[]' from generate_series(0,6) d`,[legacyStaff,biz]);
await db.query('insert into bookings(staff_id,biz_id,branch_id,start_at,end_at,status) values($1,$2,$3,$4,$5,$6)',[legacyStaff,biz,branch,`${from}T09:00:00+06:00`,`${from}T10:00:00+06:00`,'confirmed']);
const inherited=await liveIn(legacyStaff,branch);
const legacyMoved=await transfer(legacyStaff,branch,branch2);
assert.equal(legacyMoved.moved_weeks,0);
assert.deepEqual(legacyMoved.left_bookings,{total:1,ids:inherited});
assert.equal((await db.query('select branch_id from staff where id=$1',[legacyStaff])).rows[0].branch_id,branch2);
assert.equal((await db.query('select count(*)::int n from staff_home_branch_changes where staff_id=$1',[legacyStaff])).rows[0].n,1);
assert.deepEqual(await liveIn(legacyStaff,branch),inherited);
assert.equal((await db.query("select * from resolve_staff_day($1,'2020-01-01')",[legacyStaff])).rows[0].branch_id,branch);
assert.equal((await db.query('select * from resolve_staff_day($1,$2)',[legacyStaff,from])).rows[0].branch_id,branch2);
// Shift cycles (20261231350000, 20261231350100): a 2/2 drives the slots and the booking guard, from its own day 1.
const cycleStaff=id(77), offDay={intervals:[],breaks:[]};
await db.query('insert into staff values($1,$2,$3,$4,true)',[cycleStaff,biz,branch,other]);
await db.query('insert into service_staff(service_id,staff_id) values($1,$2)',[id(9),cycleStaff]);
const publishCycle=async(days,length,rev,date='2099-03-01')=>(await db.query('select publish_staff_schedule($1,$2,$3,$4,$5,$6,$7,$8,$9::smallint) as r',
    [cycleStaff,biz,owner,rev,'week',date,branch,days,length])).rows[0].r;
const twoTwo={1:day,2:day,3:offDay,4:offDay};
await assert.rejects(publishCycle(twoTwo,5,0),/SCHEDULE_INVALID/);
await assert.rejects(publishCycle({1:day},1,0),/SCHEDULE_INVALID/);
await assert.rejects(publishCycle(Object.fromEntries(Array.from({length:29},(_,i)=>[i+1,day])),29,0),/SCHEDULE_INVALID/);
await assert.rejects(publishCycle({...twoTwo,1:{intervals:[{start:'07:00',end:'09:00'}],breaks:[]}},4,0),/SCHEDULE_OUTSIDE_BRANCH_HOURS/);
await assert.rejects(db.query('select publish_staff_schedule($1,$2,$3,0,$4,$5,$6,$7,4::smallint)',[cycleStaff,biz,owner,'day','2099-03-01',branch,{day}]),/SCHEDULE_INVALID/);
assert.equal((await publishCycle(twoTwo,4,0)).revision,1);
const dayOf=(n)=>new Date(Date.UTC(2099,2,1+n)).toISOString().slice(0,10);
const cycleSlots=async(date)=>(await db.query('select * from get_free_slots_service_day_v2($1,$2,$3,200,15,$4)',[biz,id(9),date,cycleStaff])).rows.length;
for(let n=0;n<12;n++) {
    const slotsThatDay=await cycleSlots(dayOf(n));
    if(n%4<2) assert.ok(slotsThatDay>0,`2/2 works on ${dayOf(n)}`); else assert.equal(slotsThatDay,0,`2/2 is off on ${dayOf(n)}`);
}
assert.equal((await db.query('select count(*)::int n from read_staff_work_locations($1,$2,$3) where staff_id=$4',[biz,dayOf(0),dayOf(7),cycleStaff])).rows[0].n,4);
await assert.rejects(db.query('insert into bookings(staff_id,biz_id,branch_id,start_at,end_at,status) values($1,$2,$3,$4,$5,$6)',
    [cycleStaff,biz,branch,`${dayOf(2)}T10:00:00+06:00`,`${dayOf(2)}T11:00:00+06:00`,'confirmed']),/SCHEDULE_OUTSIDE_WORKING_HOURS/);
await db.query('insert into bookings(staff_id,biz_id,branch_id,start_at,end_at,status) values($1,$2,$3,$4,$5,$6)',
    [cycleStaff,biz,branch,`${dayOf(5)}T10:00:00+06:00`,`${dayOf(5)}T11:00:00+06:00`,'confirmed']);
// 3/3 from the same day would turn day 5 off: refused with that visit, nothing saved.
const refused=await publishCycle({1:day,2:day,3:day,4:offDay,5:offDay,6:offDay},6,1);
assert.equal(refused.ok,false);
assert.equal(refused.total,1);
assert.equal((await db.query('select count(*)::int n from staff_schedule_versions where staff_id=$1',[cycleStaff])).rows[0].n,1);
// The form gets the cycle and its day 1; a week saved later replaces it (the last save wins).
const cycleDraft=(await db.query('select read_staff_schedule_draft($1,$2,$3,$4) as r',[cycleStaff,biz,dayOf(9),'week'])).rows[0].r;
assert.equal(cycleDraft.cycleLength,4);
assert.equal(cycleDraft.cycleStart,dayOf(0));
assert.deepEqual(cycleDraft.days,twoTwo);
assert.equal((await db.query('select publish_staff_schedule($1,$2,$3,1,$4,$5,$6,$7) as r',[cycleStaff,biz,owner,'week',dayOf(8),branch,week])).rows[0].r.revision,2);
assert.ok(await cycleSlots(dayOf(10))>0,'the week saved after the cycle works every day');
assert.equal(Object.hasOwn((await db.query('select read_staff_schedule_draft($1,$2,$3,$4) as r',[cycleStaff,biz,dayOf(9),'week'])).rows[0].r,'cycleLength'),false);
assert.equal((await db.query('select read_staff_schedule_draft($1,$2,$3,$4) as r',[cycleStaff,biz,dayOf(7),'week'])).rows[0].r.cycleLength,4);
for(const role of ['anon','authenticated']) {
    assert.equal((await db.query(`select has_function_privilege($1,'public.publish_staff_schedule(uuid,uuid,uuid,bigint,text,date,uuid,jsonb,smallint)','execute') as allowed`,[role])).rows[0].allowed,false);
    assert.equal((await db.query(`select has_function_privilege($1,'public.schedule_effective_day(uuid,date)','execute') as allowed`,[role])).rows[0].allowed,false);
}
await assertLiveFunctions(sql, { suite: 'test-explicit-schedules-db.mjs', stubs: BILLING_NOT_LAUNCHED_STUB });
});
console.log('PASS: read-only snapshots, ownership, validation, revision conflicts, rollback, breaks, split intervals, legacy preservation, absence, transfers, boundaries, version history and permissions');
