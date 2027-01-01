// Disposable PostgreSQL only: synthetic fixture, no host ports, mounts or credentials.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { setupFinanceFixture, ids, day, asActor, migration, installPackageSale } from './lib/finance-transaction-fixture.mjs';
import { race as raceSessions } from './lib/finance-race.mjs';
import { POSTGRES_IMAGE } from './lib/isolated-postgres.cjs';
import { applyBookingPrices, applyGiftCertificateFunctions, applyMigrationFunctionsWhereExist, applyOldScheduleRemoval, applyStatusCorrection, assertLiveFunctions, installLiveFunction } from './lib/live-schema.cjs';
const container=`kezek-finance-test-${randomUUID()}`;
function docker(args,input='') {
 return new Promise((resolve,reject)=>{
  const p=spawn('docker',args,{windowsHide:true}); let out='',err='';
  p.stdout.on('data',d=>out+=d); p.stderr.on('data',d=>err+=d); p.on('error',reject);
  p.on('close',code=>code===0?resolve(out.trim()):reject(new Error(err||out||`exit ${code}`))); p.stdin.end(input);
 });
}
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const sql=text=>docker(['exec','-i',container,'psql','-X','-q','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-At'],text);
const lit=value=>`'${JSON.stringify(value).replaceAll("'","''")}'::jsonb`;
const item={clientId:ids.item,bookingId:ids.booking,clientName:'Synthetic',serviceName:'Service',serviceAmount:1000,consumablesAmount:100};
// Defaults read the fixture revision only to prepare an individual test command.
// Race cases always pass a captured literal revision, exactly as a client draft does.
const save=(items=[item],revision=`(select ledger_revision from staff_shifts where id='${ids.shift}')`,shiftId=ids.shift)=>`select save_staff_shift_command('${ids.staff}','${ids.biz}','${day}',${lit(items)},'${ids.owner}',false,${revision??'null'},${shiftId ? `'${shiftId}'` : 'null'})`;
const close=(revision,settings={percent_master:60,percent_salon:40,hourly_rate:null},calc={})=>`select close_staff_shift_command('${ids.shift}','${ids.owner}',${revision},${lit(settings)},${lit({totalAmount:500,totalConsumables:100,normalizedPercentMaster:60,normalizedPercentSalon:40,finalMasterShare:300,finalSalonShare:300,hoursWorked:null,hourlyRate:null,guaranteedAmount:0,topupAmount:0,closedAt:`${day}T12:00:00+06:00`,...calc})})`;
const attendance=(booking,biz,actor)=>`select mark_booking_attendance_command('${booking}','${biz}','${actor}',true)`;
const rev=async()=>Number(await sql(`select ledger_revision from staff_shifts where id='${ids.shift}'`));
// Real overlap: the winner keeps its transaction open until the server sees the loser waiting on
// its locks, then commits (lib/finance-race.mjs). Both sessions are the trusted backend by default.
const race=(winner,loser,expected,options={})=>raceSessions(container,{winner,loser,expected,identity:asActor(),...options});
let created=false;
try {
 await docker(['info','--format','{{.ServerVersion}}']);
 await docker(['run','--detach','--rm','--network','none','--name',container,'-e','POSTGRES_HOST_AUTH_METHOD=trust',POSTGRES_IMAGE]); created=true;
 let ready=false; for(let i=0;i<60;i++){try{assert.equal(await docker(['exec',container,'cat','/proc/1/comm']),'postgres'); await sql('select 1');ready=true;break;}catch{await delay(500);}}
 assert.ok(ready,'PostgreSQL failed to start');
 await setupFinanceFixture(sql);
 console.log('PASS fixture and live finance chain compilation');
 await assert.rejects(sql(`${asActor()} ${save([item],null,null)};`),/SHIFT_STALE/);
 // Another staff member's shift id never addresses this staff member's day (20261110114000).
 await assert.rejects(sql(`${asActor()} ${save([item],0,ids.otherShift)};`),/SHIFT_DATE_MISMATCH/);
 await assert.rejects(sql(`${asActor(ids.owner,'authenticated')} select save_staff_shift_command_internal_v1('${ids.staff}','${ids.biz}','${day}','[]','${ids.owner}',false,null);`),/permission denied/);
 // The direct status and benefit RPCs are closed to every API role (20261110130000); attendance
 // and benefits run through the checked commands.
 for(const role of ['authenticated','service_role']) for(const rpc of [`update_booking_status_no_check('${ids.booking}','paid')`,`update_booking_status_with_promotion('${ids.booking}','paid')`,`apply_visit_package_to_booking('${ids.booking}')`,`apply_promotion_to_booking('${ids.booking}')`])
  await assert.rejects(sql(`${asActor(ids.otherOwner,role)} select ${rpc};`),/permission denied/);
 await assert.rejects(sql(`${asActor(ids.otherOwner,'authenticated')} select get_business_finance_stats('${ids.biz}','${day}','${day}',null,false);`),/FINANCE_FORBIDDEN/);
 await assert.rejects(sql(`${asActor(ids.otherOwner,'authenticated')} select get_staff_finance_stats('${ids.staff}','${ids.biz}','${day}','${day}',false);`),/FINANCE_FORBIDDEN/);
 await assert.rejects(sql(`${asActor(ids.otherOwner,'authenticated')} ${save()};`),/FINANCE_FORBIDDEN/);
 await assert.rejects(sql(`${asActor(ids.owner,'authenticated')} select save_shift_items_atomic('${ids.shift}','[]');`),/permission denied/);
 await assert.rejects(sql(`${asActor(ids.staffUser,'authenticated')} update staff_shifts set status='closed' where id='${ids.shift}';`),/SHIFT_COMMAND_REQUIRED/);
 await assert.rejects(sql(`${asActor(ids.staffUser,'authenticated')} update staff_shifts set master_share=999 where id='${ids.shift}';`),/SHIFT_COMMAND_REQUIRED/);
 await assert.rejects(sql(`${asActor(ids.staffUser,'authenticated')} update staff_shifts set opened_at=opened_at-interval '1 hour' where id='${ids.shift}';`),/SHIFT_COMMAND_REQUIRED/);
 await assert.rejects(sql(`${asActor(ids.staffUser,'authenticated')} insert into staff_shifts(staff_id,biz_id,shift_date,status,opened_at) values('${ids.staff}','${ids.biz}','2026-10-13','open','2026-10-13 00:00+06');`),/SHIFT_COMMAND_REQUIRED/);
 await assert.rejects(sql(`${asActor(ids.staffUser,'authenticated')} insert into staff_shifts(staff_id,biz_id,shift_date,status,total_amount) values('${ids.staff}','${ids.biz}','2026-10-13','closed',999);`),/SHIFT_COMMAND_REQUIRED/);
 await assert.rejects(sql(`${asActor(ids.staffUser,'authenticated')} insert into staff_shift_items(shift_id,service_amount) values('${ids.shift}',1);`),/SHIFT_COMMAND_REQUIRED/);
 await assert.rejects(sql(`${asActor()} ${save([{...item,bookingId:ids.otherBooking}])};`),/SHIFT_BOOKING_SCOPE/);
 await assert.rejects(sql(`${asActor()} ${save([item,{...item,clientId:ids.otherItem}])};`),/SHIFT_BOOKING_DUPLICATE/);
 await sql(`update bookings set status='cancelled' where id='${ids.booking}'`);
 await assert.rejects(sql(`${asActor()} ${save()};`),/SHIFT_BOOKING_CANCELLED/);
 await sql(`update bookings set status='confirmed' where id='${ids.booking}'`);
 assert.equal(await sql(`select status from bookings where id='${ids.booking}'`),'confirmed');
 // Force a failure after booking/package mutation and prove complete rollback.
 await sql(`create function fail_finance_item() returns trigger language plpgsql as $$begin if new.client_name='FAIL_AFTER_STATUS' then raise exception 'INJECTED_ITEM_FAILURE'; end if; return new; end$$; create trigger fail_item before insert on staff_shift_items for each row execute function fail_finance_item();`);
 await assert.rejects(sql(`${asActor()} ${save([{...item,clientName:'FAIL_AFTER_STATUS'}])};`),/INJECTED_ITEM_FAILURE/);
 assert.equal(await sql(`select status from bookings where id='${ids.booking}'`),'confirmed');
 assert.equal(await sql(`select remaining_visits from client_visit_packages where id='${ids.pack}'`),'3');
 assert.equal(await sql('select count(*) from client_visit_package_uses'),'0');
 assert.equal(await sql('select count(*) from staff_shift_items'),'0');
 const receipt=JSON.parse((await sql(`${asActor(ids.staffUser,'authenticated')} ${save()};`)).split('\n').at(-1));
 assert.equal(receipt.shift_id,ids.shift);
 assert.equal(receipt.revision,await rev());
 assert.equal(receipt.items[0].id,ids.item);
 assert.equal(receipt.items[0].serviceAmount,500);
 await assert.rejects(sql(`${asActor(ids.staffUser,'authenticated')} update staff_shift_items set service_amount=999 where id='${ids.item}';`),/SHIFT_COMMAND_REQUIRED/);
 await assert.rejects(sql(`${asActor(ids.owner,'authenticated')} delete from staff_shift_items where id='${ids.item}';`),/SHIFT_COMMAND_REQUIRED/);
 await assert.rejects(sql(`${asActor()} ${save([item],0)};`),/SHIFT_STALE/);
 const createdAt=await sql(`select created_at from staff_shift_items where id='${ids.item}'`);
 await sql(`${asActor()} ${save()};`);
 assert.equal(await sql(`select created_at from staff_shift_items where id='${ids.item}'`),createdAt);
 assert.equal(await sql('select count(*) from staff_shift_items'),'1');
 // Save shows the package price but settles nothing: the close does (20261215090000).
 assert.equal(await sql('select count(*) from client_visit_package_uses'),'0');
 assert.equal(await sql(`select remaining_visits from client_visit_packages where id='${ids.pack}'`),'3');
 assert.equal(await sql(`select status||','||(subscription_applied is null) from bookings where id='${ids.booking}'`),'confirmed,true');
 assert.equal(await sql(`select remaining_visits from client_visit_packages where id='${ids.otherPack}'`),'99');
 // The package benefit (catalog 1000 - price 500) is the row's discount: the master's 60% is taken from
 // 1000, the salon pays for the benefit (20261216090000). A discount card (a package without a price) is not a
 // prepayment: the row keeps the client's method, cash (20261220090000).
 assert.equal(await sql(`select total_amount||','||consumables_amount||','||discount_amount||','||master_share||','||salon_share from staff_shifts where id='${ids.shift}'`),'500.00,100,500.00,600,0.00');
 assert.equal(await sql(`select payment_method||','||discount_amount from staff_shift_items where id='${ids.item}'`),'cash,500.00');
 console.log('PASS tenant guards, package business scope, idempotent save and rollback');
 // A saved booking row can be neither removed nor relinked (20261216090000); a walk-in row can.
 await assert.rejects(sql(`${asActor()} ${save([{...item,bookingId:null}])};`),/SHIFT_BOOKING_ROW_LOCKED/);
 await assert.rejects(sql(`${asActor()} ${save([])};`),/SHIFT_BOOKING_ROW_LOCKED/);
 const walkins=[item,{...item,bookingId:null,clientId:ids.otherItem}];
 await sql(`${asActor()} ${save(walkins)};`);
 assert.equal(await sql('select count(*) from staff_shift_items'),'2');
 await sql(`${asActor()} ${save([item])};`);
 assert.equal(await sql('select count(*) from staff_shift_items'),'1');
 // Test-only reset to an empty ledger: no command removes a booking row any more.
 await sql(`${asActor()} delete from staff_shift_items;`);
 assert.equal(await sql('select count(*) from staff_shift_items'),'0');
 // A cron command must not finalize an empty ledger with confirmed/paid attendance.
 await assert.rejects(sql(`${asActor()} ${close(await rev()).replace(`'${ids.owner}',`,'null,')};`),/SHIFT_NEEDS_REVIEW/);
 await sql(`${asActor()} ${save()};`);
 // Legacy close catches an aggregate failure; the command must rethrow and roll back attendance too.
 const pending='10000000-0000-4000-8000-000000000003';
 await sql(`insert into bookings(id,biz_id,staff_id,start_at,end_at,status) values('${pending}','${ids.biz}','${ids.staff}','${day} 12:00+06','${day} 13:00+06','hold');
 create function fail_finance_aggregate() returns trigger language plpgsql as $$begin raise exception 'INJECTED_AGGREGATE_FAILURE'; end$$;
 create trigger fail_aggregate before insert on staff_shift_aggregates for each row execute function fail_finance_aggregate();`);
 await assert.rejects(sql(`${asActor()} ${close(await rev())};`),/SHIFT_CLOSE_FAILED/);
 assert.equal(await sql(`select status from bookings where id='${pending}'`),'hold');
 assert.equal(await sql(`select status from staff_shifts where id='${ids.shift}'`),'open');
 await sql('drop trigger fail_aggregate on staff_shift_aggregates');
 let revision=await rev(); await race(save([item],revision),close(revision),/SHIFT_STALE/);
 revision=await rev(); await race(save([item],revision),save([item],revision),/SHIFT_STALE/);
 revision=await rev(); await race(`update staff_shift_items set client_name='Direct edit' where id='${ids.item}'`,close(revision),/SHIFT_STALE/);
 revision=await rev();
 await assert.rejects(sql(`${asActor()} ${close(revision,{percent_master:50,percent_salon:50,hourly_rate:null})};`),/SHIFT_SETTINGS_CHANGED/);
 // Close gives up after lock_timeout=2s (20261110114000): a writer holding the staff row longer
 // fails it with 55P03 and the shift stays exactly as it was.
 assert.equal(await sql(`select proconfig@>array['lock_timeout=2s','statement_timeout=10s'] from pg_proc where oid='public.close_staff_shift_command(uuid,uuid,bigint,jsonb,jsonb)'::regprocedure`),'t');
 await race(`select id from staff where id='${ids.staff}' for update`,close(revision),/55P03: canceling statement due to lock timeout/,{holdSeconds:3,loserIdentity:`\\set VERBOSITY verbose\n${asActor()}`});
 assert.equal(await rev(),revision);
 assert.equal(await sql(`select status from staff_shifts where id='${ids.shift}'`),'open');
 // A business refusal is PT409, never 40001: PostgREST re-runs a 40001 transaction without end (20261226090600).
 await race(close(revision),save(),/PT409: SHIFT_CLOSED/,{loserIdentity:`\\set VERBOSITY verbose\n${asActor()}`});
 await sql(`${asActor()} ${close(revision)};`);
 assert.equal(await sql(`select shifts_count from staff_shift_aggregates where period_type='day'`),'1');
 // The close settled the booking and used one package visit, at the price the save showed.
 assert.equal(await sql(`select status||','||(subscription_applied->>'final_amount') from bookings where id='${ids.booking}'`),'paid,500.00');
 assert.equal(await sql('select count(*) from client_visit_package_uses'),'1');
 assert.equal(await sql(`select remaining_visits from client_visit_packages where id='${ids.pack}'`),'2');
 await assert.rejects(sql(`${asActor(ids.staffUser,'authenticated')} insert into staff_shift_items(shift_id,service_amount) values('${ids.shift}',1);`),/SHIFT_COMMAND_REQUIRED/);
 await assert.rejects(sql(`${asActor(ids.staffUser,'authenticated')} update staff_shifts set status='open' where id='${ids.shift}';`),/SHIFT_COMMAND_REQUIRED/);
 console.log('PASS real overlapping Save/Save, Save/Close, direct item/Close, Close/Save locks, Close lock timeout and direct finance/status guards');
 // Reclose changes authoritative totals, not cumulative increments. Guarantee top-up is not deducted twice.
 await assert.rejects(sql(`${asActor(ids.otherOwner,'authenticated')} select open_staff_shift_safe('${ids.staff}','${ids.biz}','${ids.branch}','${day}','${day} 09:00+06');`),/FINANCE_FORBIDDEN/);
 // Reopening a closed shift is a manager operation (20261110114000): the shift's own staff user may not.
 await assert.rejects(sql(`${asActor(ids.staffUser,'authenticated')} select open_staff_shift_safe('${ids.staff}','${ids.biz}','${ids.branch}','${day}','${day} 09:00+06');`),/FINANCE_FORBIDDEN/);
 const reopened=JSON.parse(await sql(`${asActor(ids.owner,'authenticated')} select open_staff_shift_safe('${ids.staff}','${ids.biz}','${ids.branch}','${day}','${day} 09:00+06');`));
 assert.equal(reopened.action,'reopened');
 assert.equal(await sql(`select shifts_count from staff_shift_aggregates where period_type='day'`),'0');
 // A reopened shift keeps the split and hourly rate it was closed with (20261215090000), whatever the
 // staff card says now: the snapshot reports them, save keeps them and the close checks them.
 await sql(`update staff set hourly_rate=200,percent_master=50,percent_salon=50 where id='${ids.staff}';`);
 const reopenedSnapshot=JSON.parse(await sql(`${asActor()} select read_staff_shift_close_snapshot('${ids.biz}','${ids.staff}','${ids.shift}');`));
 assert.deepEqual(reopenedSnapshot.staff,{percent_master:60,percent_salon:40,hourly_rate:null});
 await assert.rejects(sql(`${asActor()} ${close(await rev(),{percent_master:50,percent_salon:50,hourly_rate:200})};`),/SHIFT_SETTINGS_CHANGED/);
 await sql(`${asActor()} ${save()};`);
 assert.equal(await sql(`select percent_master::numeric(5,2)||','||master_share from staff_shifts where id='${ids.shift}'`),'60.00,600');
 // The guarantee and the shares sent here are wrong on purpose: the command computes them from its own terms (no
 // hourly rate, 60 % of the price before the package discount), audit A6.
 await sql(`${asActor()} ${close(await rev(),reopenedSnapshot.staff,{hoursWorked:2,hourlyRate:200,guaranteedAmount:400,topupAmount:100,finalMasterShare:400,finalSalonShare:200})};`);
 assert.equal(await sql(`select shifts_count||','||total_master||','||total_salon from staff_shift_aggregates where period_type='day'`),'1,600.00,0.00');
 console.log('PASS manager-only reopen, guarantee aggregation and reclose idempotence');
 // A tenant reassignment while the attendance command waits for the booking row cannot keep the old
 // authorization: the shared transition helper re-reads the booking under its lock (20261110123000).
 const moved=await sql(`select md5('tenant-race')::uuid`);
 await sql(`insert into bookings(id,biz_id,branch_id,staff_id,service_id,client_id,start_at,end_at,status) values('${moved}','${ids.biz}','${ids.branch}','${ids.staff}','${ids.service}','${ids.client}','${day} 15:00+06','${day} 16:00+06','confirmed')`);
 await race(`update bookings set biz_id='${ids.otherBiz}',staff_id='${ids.otherStaff}',branch_id='${ids.otherBranch}' where id='${moved}'`,attendance(moved,ids.biz,ids.owner),/BOOKING_CHANGED/);
 assert.equal(await sql(`select status||','||(subscription_applied is null)||','||(promotion_applied is null) from bookings where id='${moved}'`),'confirmed,true,true');
 assert.equal(await sql(`select (select count(*) from client_visit_package_uses where booking_id='${moved}')+(select count(*) from client_promotion_usage where booking_id='${moved}')`),'0');
 // Execute the promotion query/calculation through the attendance command, for a client without a
 // package in that business; an exact replay is read-only and returns the identical receipt.
 const promoClient=await sql(`select md5('promotion-client')::uuid`),promoBooking=await sql(`select md5('promotion-booking')::uuid`);
 await sql(`insert into auth.users values('${promoClient}');
 insert into branch_promotions(biz_id,branch_id,promotion_type,title_ru,params) values('${ids.otherBiz}','${ids.otherBranch}','first_visit_discount','Synthetic free visit','{"discount_percent":100}');
 insert into bookings(id,biz_id,branch_id,staff_id,service_id,client_id,start_at,end_at,status) values('${promoBooking}','${ids.otherBiz}','${ids.otherBranch}','${ids.otherStaff}','${ids.otherService}','${promoClient}','${day} 12:00+06','${day} 13:00+06','confirmed');`);
 const promotion=JSON.parse(await sql(`${asActor()} ${attendance(promoBooking,ids.otherBiz,ids.otherOwner)};`));
 assert.equal(promotion.status,'paid'); assert.equal(promotion.promotion_applied,true); assert.equal(promotion.subscription_applied,false);
 assert.deepEqual(promotion.promotion_info,{title:'Synthetic free visit',discount_percent:100,discount_amount:1000,final_amount:0});
 const applied=JSON.parse(await sql(`select promotion_applied from bookings where id='${promoBooking}'`));
 assert.equal(applied.promotion_type,'first_visit_discount'); assert.equal(applied.original_amount,1000); assert.equal(applied.final_amount,0);
 assert.deepEqual(JSON.parse(await sql(`${asActor()} ${attendance(promoBooking,ids.otherBiz,ids.otherOwner)};`)),promotion);
 assert.equal(await sql(`select count(*) from client_promotion_usage where booking_id='${promoBooking}'`),'1');
 console.log('PASS locked tenant recheck and actual promotion calculation/replay through the attendance command');
 // Two managers create the absent shift of the business-local today at once (p_shift_date null,
 // 20261110114000): one ledger is created and the second draft cannot replace it.
 const createCommand=`select save_staff_shift_command('${ids.staff}','${ids.biz}',null,${lit([{...item,clientId:'20000000-0000-4000-8000-000000000099',bookingId:null}])},'${ids.owner}',true,null,null)`;
 const createdShift=JSON.parse((await race(createCommand,createCommand,/SHIFT_STALE/)).split('\n').at(-1)).shift_id;
 assert.equal(await sql(`select count(*) from staff_shifts where staff_id='${ids.staff}' and shift_date=(select shift_date from staff_shifts where id='${createdShift}')`),'1');
 assert.equal(await sql(`select shift_date in ((now() at time zone 'Asia/Bishkek')::date,((now()-interval '10 minutes') at time zone 'Asia/Bishkek')::date) from staff_shifts where id='${createdShift}'`),'t');
 assert.equal(await sql(`select count(*) from staff_shift_items where shift_id='${createdShift}'`),'1');
 console.log('PASS absent-shift create/create overlap on the business-local today, required revision and canonical acknowledgement');
 // 20261215090000: save never settles a booking. It shows the price the close will charge (here the
 // free package visit of business B), the close settles, and a benefit that vanished in between stops it.
 // Switched off after these visits started, a promotion would still apply to them (20261226090400 R6):
 // end its validity before the shift day as well.
 await sql("update branch_promotions set is_active=false,valid_to='2000-01-01'");
 const oItem={clientId:'20000000-0000-4000-8000-0000000000a1',bookingId:ids.otherBooking,clientName:'Synthetic B',serviceName:'Service',serviceAmount:1000,consumablesAmount:0};
 const oRev=async()=>Number(await sql(`select ledger_revision from staff_shifts where id='${ids.otherShift}'`));
 const oSave=async items=>JSON.parse((await sql(`${asActor()} select save_staff_shift_command('${ids.otherStaff}','${ids.otherBiz}','${day}',${lit(items)},'${ids.otherOwner}',false,${await oRev()},'${ids.otherShift}');`)).split('\n').at(-1));
 const oClose=async total=>sql(`${asActor()} select close_staff_shift_command('${ids.otherShift}','${ids.otherOwner}',${await oRev()},${lit({percent_master:60,percent_salon:40,hourly_rate:null})},${lit({totalAmount:total,totalConsumables:0,normalizedPercentMaster:60,normalizedPercentSalon:40,finalMasterShare:total*0.6,finalSalonShare:total*0.4,hoursWorked:null,hourlyRate:null,guaranteedAmount:0,topupAmount:0,closedAt:`${day}T12:00:00+06:00`})});`);
 const otherState=()=>sql(`select b.status||','||(b.subscription_applied is null)||','||p.remaining_visits||','||(select count(*) from client_visit_package_uses u where u.booking_id=b.id) from bookings b,client_visit_packages p where b.id='${ids.otherBooking}' and p.id='${ids.otherPack}'`);
 let oSaved=await oSave([oItem]);
 assert.equal(oSaved.items[0].serviceAmount,0);
 assert.equal(await otherState(),'confirmed,true,99,0');
 assert.equal(await sql(`select benefit_price from staff_shift_items where id='${oItem.clientId}'`),'0.00');
 // The saved booking row stays (20261216090000); the package visit is still unused.
 await assert.rejects(oSave([]),/SHIFT_BOOKING_ROW_LOCKED/);
 assert.equal(await otherState(),'confirmed,true,99,0');
 assert.equal(oSaved.items[0].paymentMethod,'cash'); assert.equal(oSaved.items[0].discountAmount,1000);
 // The last package visit is used elsewhere between save and close: the close refuses and writes nothing.
 await sql(`update client_visit_packages set remaining_visits=0 where id='${ids.otherPack}'`);
 await assert.rejects(oClose(0),/SHIFT_PRICING_CHANGED/);
 assert.equal(await otherState(),'confirmed,true,0,0');
 assert.equal(await sql(`select status from staff_shifts where id='${ids.otherShift}'`),'open');
 // The next save, with the stale free price echoed back, returns the row to the catalog price.
 oSaved=await oSave([{...oItem,serviceAmount:0}]);
 assert.equal(oSaved.items[0].serviceAmount,1000);
 assert.equal(await sql(`select coalesce(benefit_price::text,'NULL') from staff_shift_items where id='${oItem.clientId}'`),'NULL');
 await oClose(1000);
 assert.equal(await otherState(),'paid,true,0,0');
 assert.equal(await sql(`select status||','||total_amount from staff_shifts where id='${ids.otherShift}'`),'closed,1000.00');
 console.log('PASS save previews the benefit price without settling; a saved booking row stays; a vanished benefit stops the close');
 // 20261216090000: terms frozen at open, tips, payment methods, negative salon share, cron flag.
 const cRev=async()=>Number(await sql(`select ledger_revision from staff_shifts where id='${createdShift}'`));
 const cDate=await sql(`select shift_date from staff_shifts where id='${createdShift}'`);
 assert.equal(await sql(`select (terms_frozen_at is not null)||','||percent_master::numeric(5,2)||','||hourly_rate from staff_shifts where id='${createdShift}'`),'true,50.00,200');
 await sql(`update staff set percent_master=70,percent_salon=30,hourly_rate=500 where id='${ids.staff}'`);
 const cSave=async items=>JSON.parse((await sql(`${asActor()} select save_staff_shift_command('${ids.staff}','${ids.biz}','${cDate}',${lit(items)},'${ids.owner}',false,${await cRev()},'${createdShift}');`)).split('\n').at(-1));
 const cItem={clientId:'20000000-0000-4000-8000-000000000099',clientName:'Walk-in',serviceName:'Service',serviceAmount:1000,consumablesAmount:100};
 await assert.rejects(cSave([{...cItem,paymentMethod:'crypto'}]),/SHIFT_ITEMS_INVALID/);
 await assert.rejects(cSave([{...cItem,tipAmount:-1}]),/SHIFT_ITEMS_INVALID/);
 const cSaved=await cSave([{...cItem,paymentMethod:'card',tipAmount:150},{...cItem,clientId:'20000000-0000-4000-8000-0000000000aa',serviceAmount:300,consumablesAmount:0,paymentMethod:'package'}]);
 assert.deepEqual(cSaved.items.map(i=>i.paymentMethod+':'+i.tipAmount+':'+i.discountAmount).sort(),['card:150:0','cash:0:0']);
 // An older app re-saves the rows without the wave 2a fields: the saved method and tip stay.
 const cResaved=await cSave(cSaved.items.map(i=>({id:i.id,clientName:i.clientName,serviceName:i.serviceName,serviceAmount:i.serviceAmount,consumablesAmount:i.consumablesAmount,bookingId:null})));
 assert.deepEqual(cResaved.items.map(i=>i.paymentMethod+':'+i.tipAmount).sort(),['card:150','cash:0']);
 // The staff card changed after the open: the shift keeps 50 / 50 and 200 an hour.
 assert.equal(await sql(`select percent_master::numeric(5,2)||','||master_share||','||salon_share||','||tips_amount from staff_shifts where id='${createdShift}'`),'50.00,650,750,150.00');
 const cSnapshot=JSON.parse(await sql(`${asActor()} select read_staff_shift_close_snapshot('${ids.biz}','${ids.staff}','${createdShift}');`));
 assert.deepEqual(cSnapshot.staff,{percent_master:50,percent_salon:50,hourly_rate:200});
 assert.equal(cSnapshot.ownerId,ids.owner);
 // No schedule in this fixture: the forgotten shift closes at its last line, not at the end of the day.
 assert.ok(Date.parse(cSnapshot.autoCloseAt)>=Date.parse(cSnapshot.shift.opened_at) && Date.parse(cSnapshot.autoCloseAt)<=Date.parse(cSnapshot.closeBoundary));
 assert.equal(Date.parse(cSnapshot.autoCloseAt),Math.max(...cSnapshot.items.map(i=>Date.parse(i.created_at)),Date.parse(cSnapshot.shift.opened_at)));
 // The cron (no actor) closes with a top-up larger than the salon's part: the salon share is negative.
 const cClosed=JSON.parse((await sql(`${asActor()} select close_staff_shift_command('${createdShift}',null,${await cRev()},${lit(cSnapshot.staff)},${lit({totalAmount:1300,totalConsumables:100,totalDiscount:0,normalizedPercentMaster:50,normalizedPercentSalon:50,finalMasterShare:1600,finalSalonShare:-200,hoursWorked:8,hourlyRate:200,guaranteedAmount:1600,topupAmount:950,closedAt:cSnapshot.autoCloseAt})});`)).split('\n').at(-1));
 assert.equal(cClosed.shift.auto_closed,true);
 assert.equal(await sql(`select status||','||salon_share||','||auto_closed from staff_shifts where id='${createdShift}'`),'closed,-200.00,true');
 // An hours adjustment by a manager answers «проверьте часы» and may keep a negative salon share.
 await sql(`${asActor()} select adjust_closed_shift_hours_command('${createdShift}','${ids.biz}','${ids.owner}',${await cRev()},7.5,${lit({totalAmount:1300,totalConsumables:100,totalDiscount:0,guaranteedAmount:1500,topupAmount:850,finalMasterShare:1500,finalSalonShare:-100})});`);
 assert.equal(await sql(`select hours_worked||','||salon_share||','||auto_closed from staff_shifts where id='${createdShift}'`),'7.5,-100.00,false');
 console.log('PASS frozen shift terms, tips and payment methods, booking rows kept, negative salon share and the auto-closed flag');
 // 20261216090100: the daily cash report (managers) and the line export (owner only), one business each.
 const cash=JSON.parse(await sql(`${asActor()} select read_daily_cash_report('${ids.biz}','${ids.owner}','${cDate}',null);`));
 assert.equal(cash.branches.length,1);
 assert.deepEqual([cash.branches[0].cash,cash.branches[0].card,cash.branches[0].nonCash,cash.branches[0].tips,cash.branches[0].expectedCash,cash.branches[0].cashPayouts,cash.branches[0].openShifts],[300,1250,1250,150,300,0,0]);
 await assert.rejects(sql(`${asActor()} select read_daily_cash_report('${ids.biz}','${ids.otherOwner}','${cDate}',null);`),/FINANCE_FORBIDDEN/);
 await assert.rejects(sql(`${asActor()} select read_daily_cash_report('${ids.biz}','${ids.owner}','${cDate}','${ids.otherBranch}');`),/REPORT_SCOPE_INVALID/);
 await assert.rejects(sql(`${asActor(ids.owner,'authenticated')} select read_daily_cash_report('${ids.biz}','${ids.owner}','${cDate}',null);`),/permission denied/);
 const lines=JSON.parse(await sql(`${asActor()} select export_shift_lines('${ids.biz}','${ids.owner}','${day}','${cDate}',null);`));
 assert.ok(lines.length>=3 && lines.every(line=>line.staffName==='Synthetic staff A'));
 assert.ok(lines.some(line=>line.paymentMethod==='card' && line.tipAmount===150));
 await assert.rejects(sql(`${asActor()} select export_shift_lines('${ids.biz}','${ids.staffUser}','${day}','${cDate}',null);`),/FINANCE_FORBIDDEN/);
 await assert.rejects(sql(`${asActor()} select export_shift_lines('${ids.biz}','${ids.otherOwner}','${day}','${cDate}',null);`),/FINANCE_FORBIDDEN/);
 await assert.rejects(sql(`${asActor()} select export_shift_lines('${ids.biz}','${ids.owner}','2025-01-01','${cDate}',null);`),/REPORT_SCOPE_OR_RANGE_INVALID/);
 console.log('PASS daily cash report and owner-only line export stay inside one business');
 // 20261217090000: every close enqueued the letter once per shift (the re-close put it back to pending),
 // for the master and the owner; the worker claims under a lease and retries with a growing delay.
 const lastLine=text=>text.split('\n').at(-1);
 assert.equal(await sql(`select count(*)||','||bool_and(status='pending')||','||bool_and(recipient_user_ids@>array['${ids.staffUser}','${ids.owner}']::uuid[]) from shift_notification_outbox where shift_id in ('${ids.shift}','${createdShift}')`),'2,true,true');
 assert.equal(await sql(`select count(*) from shift_notification_outbox where shift_id='${ids.otherShift}' and recipient_user_ids=array['${ids.otherOwner}']::uuid[]`),'1');
 // RLS without policies: even the fixture's blanket SELECT grant shows a user nothing.
 assert.equal(lastLine(await sql(`${asActor(ids.owner,'authenticated')} select count(*) from shift_notification_outbox;`)),'0');
 await assert.rejects(sql(`${asActor(ids.owner,'authenticated')} select * from claim_shift_notifications(10,90,null);`),/permission denied/);
 const claimed=lastLine(await sql(`${asActor()} select id||' '||lease_token||' '||attempts from claim_shift_notifications(1,90,'${ids.shift}');`)).split(' ');
 assert.equal(claimed[2],'1');
 assert.equal(lastLine(await sql(`${asActor()} select count(*) from claim_shift_notifications(10,90,'${ids.shift}');`)),'0');
 await assert.rejects(sql(`${asActor()} select finish_shift_notification('${claimed[0]}',gen_random_uuid(),'sent',null,'{}');`),/OUTBOX_LEASE_LOST/);
 assert.equal(lastLine(await sql(`${asActor()} select finish_shift_notification('${claimed[0]}','${claimed[1]}','retry','provider_unavailable',array['${ids.staffUser}','${ids.client}']::uuid[]);`)),'pending');
 assert.equal(await sql(`select sent_user_ids=array['${ids.staffUser}']::uuid[] and next_attempt_at>now()+interval '4 minutes' and last_error='provider_unavailable' from shift_notification_outbox where id='${claimed[0]}'`),'t');
 // Eight attempts end in failed.
 await sql(`update shift_notification_outbox set attempts=7,next_attempt_at=now()-interval '1 minute' where id='${claimed[0]}'`);
 const lease=lastLine(await sql(`${asActor()} select lease_token from claim_shift_notifications(1,90,'${ids.shift}');`));
 assert.equal(lastLine(await sql(`${asActor()} select finish_shift_notification('${claimed[0]}','${lease}','retry','provider_unavailable','{}');`)),'failed');
 console.log('PASS shift-close letters enqueued by the close, service-only claim, lease, retry and give-up');
 // 20261218090000: the append-only payouts ledger, its totals and the cash payouts of the cash report.
 const pay=(args,actor=ids.owner,staff=ids.staff,biz=ids.biz)=>sql(`${asActor()} select record_staff_payout('${biz}','${actor}','${staff}',${args});`).then(v=>JSON.parse(lastLine(v)));
 const first=await pay(`'payout',1000,'cash',null,null,null,'50000000-0000-4000-8000-000000000001'`);
 assert.equal(first.replayed,false); assert.equal(first.branchId,ids.branch); assert.equal(first.amount,1000);
 assert.equal((await pay(`'payout',1000,'cash',null,null,null,'50000000-0000-4000-8000-000000000001'`)).replayed,true);
 await assert.rejects(pay(`'payout',999,'cash',null,null,null,'50000000-0000-4000-8000-000000000001'`),/PAYOUT_REQUEST_CONFLICT/);
 await pay(`'advance',300,'card'`);
 await assert.rejects(pay(`'correction',-100,'cash','  '`),/PAYOUT_REASON_REQUIRED/);
 await pay(`'correction',-100,'cash','Recorded twice'`);
 for(const bad of [`'payout',0,'cash'`,`'payout',-5,'cash'`,`'advance',10.005,'cash'`,`'payout',10,'crypto'`,`'bonus',10,'cash'`]) await assert.rejects(pay(bad),/PAYOUT_INVALID/);
 await assert.rejects(pay(`'payout',10,'cash',null,now()+interval '1 day'`),/PAYOUT_DATE_INVALID/);
 await assert.rejects(pay(`'payout',10,'cash'`,ids.otherOwner),/FINANCE_FORBIDDEN/);
 await assert.rejects(pay(`'payout',10,'cash'`,ids.staffUser),/FINANCE_FORBIDDEN/);
 await assert.rejects(pay(`'payout',10,'cash'`,ids.owner,ids.otherStaff),/PAYOUT_SCOPE_INVALID/);
 await assert.rejects(pay(`'payout',10,'cash',null,null,'${ids.otherBranch}'`),/PAYOUT_SCOPE_INVALID/);
 await assert.rejects(sql(`${asActor(ids.owner,'authenticated')} select record_staff_payout('${ids.biz}','${ids.owner}','${ids.staff}','payout',10,'cash');`),/permission denied/);
 await assert.rejects(sql(`update staff_payouts set amount=1`),/PAYOUT_APPEND_ONLY/);
 await assert.rejects(sql(`delete from staff_payouts`),/PAYOUT_APPEND_ONLY/);
 assert.equal(await sql('select count(*) from staff_payouts'),'3');
 const accrued=Number(await sql(`select coalesce(sum(master_share+tips_amount),0) from staff_shifts where staff_id='${ids.staff}' and status='closed' and shift_date between '${day}' and '${cDate}'`));
 const own=JSON.parse(lastLine(await sql(`${asActor()} select read_staff_payouts('${ids.biz}','${ids.staffUser}','${ids.staff}','${day}','${cDate}');`)));
 assert.deepEqual([own.totals.accrued,own.totals.paid,own.totals.toPay,own.totals.outstanding,own.payouts.length],[accrued,1200,accrued-1200,accrued-1200,3]);
 assert.deepEqual(own.totals.byKind,{payout:1000,advance:300,correction:-100});
 await assert.rejects(sql(`${asActor()} select read_staff_payouts('${ids.biz}','${ids.otherOwner}','${ids.staff}','${day}','${cDate}');`),/FINANCE_FORBIDDEN/);
 await assert.rejects(sql(`${asActor()} select read_staff_payouts('${ids.otherBiz}','${ids.otherOwner}','${ids.staff}','${day}','${cDate}');`),/FINANCE_FORBIDDEN/);
 await assert.rejects(sql(`${asActor()} select read_staff_payouts('${ids.biz}','${ids.owner}','${ids.staff}','2025-01-01','${cDate}');`),/REPORT_SCOPE_OR_RANGE_INVALID/);
 const summary=JSON.parse(lastLine(await sql(`${asActor()} select read_business_payouts_summary('${ids.biz}','${ids.owner}','${day}','${cDate}',null);`)));
 assert.deepEqual(summary.staff.map(r=>[r.staffId,r.paid,r.outstanding]),[[ids.staff,1200,accrued-1200]]);
 await assert.rejects(sql(`${asActor()} select read_business_payouts_summary('${ids.biz}','${ids.staffUser}','${day}','${cDate}',null);`),/FINANCE_FORBIDDEN/);
 // Cash payouts and advances of the day leave the register (the card advance does not); the cash correction is a
 // separate line and leaves expectedCash alone (20261220090100).
 const cashAfter=JSON.parse(await sql(`${asActor()} select read_daily_cash_report('${ids.biz}','${ids.owner}','${cDate}',null);`)).branches[0];
 assert.deepEqual([cashAfter.cash,cashAfter.cashPayouts,cashAfter.cashCorrections,cashAfter.expectedCash],[300,1000,-100,-700]);
 console.log('PASS append-only payouts: validation, idempotency, tenant scope, totals and cash payouts');
 // 20261219090000: a package sold for 1000 som for 3 visits. Each visit is 333.33 of turnover with payment
 // "package" and no discount; the last one takes the remainder; the sale counts in the cash report of its day.
 const pDay='2026-10-20', pShift='e0000000-0000-4000-8000-0000000000f1', pPlan='e0000000-0000-4000-8000-0000000000f2', pPack='e0000000-0000-4000-8000-0000000000f3';
 const pBookings=['e0000000-0000-4000-8000-0000000000b1','e0000000-0000-4000-8000-0000000000b2','e0000000-0000-4000-8000-0000000000b3'];
 const client2='e0000000-0000-4000-8000-0000000000c2', pPack2='e0000000-0000-4000-8000-0000000000f4';
 await sql(`insert into staff_shifts(id,staff_id,biz_id,branch_id,shift_date,opened_at) values('${pShift}','${ids.staff}','${ids.biz}','${ids.branch}','${pDay}','${pDay} 09:00+06');
  insert into visit_package_plans(id,biz_id,name_ru,visit_count,validity_days,discount_type,discount_value,price) values('${pPlan}','${ids.biz}','Prepaid 3',3,30,'percent',0,1000);
  insert into client_visit_packages(id,client_id,plan_id,remaining_visits,valid_until,purchased_at,sale_price,payment_method,branch_id,visits_total,client_name)
   values('${pPack}','${ids.client}','${pPlan}',3,'2050-01-01','${pDay} 08:00+06',1000,'cash','${ids.branch}',3,'Synthetic client');
  insert into bookings(id,biz_id,branch_id,staff_id,service_id,client_id,start_at,end_at) values
   ${pBookings.map((b,i)=>`('${b}','${ids.biz}','${ids.branch}','${ids.staff}','${ids.service}','${ids.client}','${pDay} 1${i}:00+06','${pDay} 1${i}:30+06')`).join(',')};`);
 await assert.rejects(sql(`insert into client_visit_packages(client_id,plan_id,remaining_visits,valid_until,sale_price) values('${ids.client}','${pPlan}',3,'2050-01-01',1000)`),/client_visit_packages_prepaid_complete/);
 await assert.rejects(sql(`update visit_package_plans set price=0 where id='${pPlan}'`),/visit_package_plans_price_range/);
 const pRev=async()=>Number(await sql(`select ledger_revision from staff_shifts where id='${pShift}'`));
 const pItem={clientId:'e0000000-0000-4000-8000-0000000000a1',bookingId:pBookings[0],clientName:'Synthetic client',serviceName:'Service',serviceAmount:1000,consumablesAmount:0};
 const pSaved=JSON.parse(lastLine(await sql(`${asActor()} select save_staff_shift_command('${ids.staff}','${ids.biz}','${pDay}',${lit([pItem])},'${ids.owner}',false,${await pRev()},'${pShift}');`)));
 assert.deepEqual([pSaved.items[0].serviceAmount,pSaved.items[0].paymentMethod,pSaved.items[0].discountAmount],[333.33,'package',0]);
 // The save only previewed the visit: the package is untouched until the close.
 assert.equal(await sql(`select remaining_visits from client_visit_packages where id='${pPack}'`),'3');
 // The master's percent (70 / 30 frozen at open) is taken from 333.33, not from the catalog 1000.
 assert.equal(await sql(`select total_amount||','||discount_amount||','||master_share from staff_shifts where id='${pShift}'`),'333.33,0.00,233');
 const pSnapshot=JSON.parse(await sql(`${asActor()} select read_staff_shift_close_snapshot('${ids.biz}','${ids.staff}','${pShift}');`));
 await sql(`${asActor()} select close_staff_shift_command('${pShift}','${ids.owner}',${await pRev()},${lit(pSnapshot.staff)},${lit({totalAmount:333.33,totalConsumables:0,totalDiscount:0,normalizedPercentMaster:70,normalizedPercentSalon:30,finalMasterShare:233,finalSalonShare:100.33,hoursWorked:null,hourlyRate:null,guaranteedAmount:0,topupAmount:0,closedAt:`${pDay}T12:00:00+06:00`})});`);
 assert.equal(await sql(`select b.status||','||(b.subscription_applied->>'final_amount')||','||(b.subscription_applied->>'prepaid')||','||u.visit_amount from bookings b join client_visit_package_uses u on u.booking_id=b.id where b.id='${pBookings[0]}'`),'paid,333.33,true,333.33');
 // The other two visits settle outside a shift; the last one takes the remainder: 333.33 + 333.33 + 333.34 = 1000.
 for(const b of pBookings.slice(1)) await sql(`set request.jwt.claim.role='service_role'; set request.jwt.claim.sub='${ids.owner}'; select update_booking_status_with_promotion('${b}','paid');`);
 assert.equal(await sql(`select string_agg(visit_amount::text,',' order by used_at,visit_amount) from client_visit_package_uses where client_visit_package_id='${pPack}'`),'333.33,333.33,333.34');
 assert.equal(await sql(`select remaining_visits from client_visit_packages where id='${pPack}'`),'0');
 const revert=(use,reason='Debited by mistake',actor=ids.owner,biz=ids.biz)=>sql(`${asActor()} select revert_visit_package_use('${biz}','${actor}','${use}',${reason===null?'null':`'${reason}'`});`).then(v=>JSON.parse(lastLine(v)));
 const useOf=b=>sql(`select id from client_visit_package_uses where booking_id='${b}'`);
 // A visit counted by a closed shift is not undone; a reason is required; another business cannot touch it.
 await assert.rejects(revert(await useOf(pBookings[0])),/PACKAGE_USE_SHIFT_CLOSED/);
 await assert.rejects(revert(await useOf(pBookings[2]),'  '),/PACKAGE_REVERT_REASON_REQUIRED/);
 await assert.rejects(revert(await useOf(pBookings[2]),'Mistake',ids.otherOwner),/FINANCE_FORBIDDEN/);
 await assert.rejects(revert(await useOf(pBookings[2]),'Mistake',ids.otherOwner,ids.otherBiz),/PACKAGE_USE_NOT_FOUND/);
 await assert.rejects(revert(await useOf(pBookings[2]),'Mistake',ids.staffUser),/FINANCE_FORBIDDEN/);
 await assert.rejects(sql(`${asActor(ids.owner,'authenticated')} select revert_visit_package_use('${ids.biz}','${ids.owner}','${await useOf(pBookings[2])}','Mistake');`),/permission denied/);
 const thirdUse=await useOf(pBookings[2]);
 const reverted=await revert(thirdUse);
 assert.deepEqual([reverted.remainingVisits,reverted.alreadyReverted],[1,false]);
 assert.equal((await revert(thirdUse)).alreadyReverted,true);
 assert.equal(await sql(`select (subscription_applied is null)||','||(select reverted_at is not null and revert_reason='Debited by mistake' and reverted_by='${ids.owner}' from client_visit_package_uses where id='${thirdUse}') from bookings where id='${pBookings[2]}'`),'true,true');
 // History outlives a deleted booking and a deleted client account.
 await sql(`delete from bookings where id='${pBookings[2]}'`);
 assert.equal(await sql(`select coalesce(booking_id::text,'NULL')||','||visit_amount from client_visit_package_uses where id='${thirdUse}'`),'NULL,333.34');
 await sql(`insert into auth.users values('${client2}'); insert into profiles values('${client2}','Second client');
  insert into client_visit_packages(id,client_id,plan_id,remaining_visits,valid_until,purchased_at,sale_price,payment_method,branch_id,visits_total,client_name)
   values('${pPack2}','${client2}','${pPlan}',3,'2000-01-01','${pDay} 09:00+06',900,'card',null,3,'Second client'); delete from auth.users where id='${client2}';`);
 assert.equal(await sql(`select coalesce(client_id::text,'NULL')||','||client_name from client_visit_packages where id='${pPack2}'`),'NULL,Second client');
 await assert.rejects(sql(`delete from client_visit_packages where id='${pPack}'`),/client_visit_package_uses_client_visit_package_id_fkey/);
 // The owner report: sales of the period by method, uses, the advance still owed and what expired unused.
 // Visits are dated by when they were debited (today here), sales by the sale day.
 const pToday=await sql("select (now() at time zone 'Asia/Bishkek')::date");
 const pkg=JSON.parse(lastLine(await sql(`${asActor()} select read_visit_package_finance('${ids.biz}','${ids.owner}','${pDay}','${pToday}',null);`)));
 assert.deepEqual(pkg.sales,{count:2,total:1900,cash:1000,card:900,transfer:0});
 assert.deepEqual([pkg.advanceRemaining,pkg.advancePackages,pkg.expiredUnused],[333.34,1,900]);
 // The discount-card visit of the earlier shift is listed too, with the price the client paid at the visit.
 assert.equal(pkg.uses.filter(u=>u.prepaid).length,3); assert.equal(pkg.uses.filter(u=>u.revertedAt).length,1);
 assert.ok(pkg.uses.some(u=>!u.prepaid && u.visitAmount===500));
 assert.equal(pkg.salesList.find(s=>s.id===pPack2).clientName,'Second client');
 const pkgBranch=JSON.parse(lastLine(await sql(`${asActor()} select read_visit_package_finance('${ids.biz}','${ids.owner}','${pDay}','${pDay}','${ids.branch}');`)));
 assert.deepEqual(pkgBranch.sales,{count:1,total:1000,cash:1000,card:0,transfer:0});
 await assert.rejects(sql(`${asActor()} select read_visit_package_finance('${ids.biz}','${ids.otherOwner}','${pDay}','${pDay}',null);`),/FINANCE_FORBIDDEN/);
 await assert.rejects(sql(`${asActor()} select read_visit_package_finance('${ids.biz}','${ids.staffUser}','${pDay}','${pDay}',null);`),/FINANCE_FORBIDDEN/);
 await assert.rejects(sql(`${asActor()} select read_visit_package_finance('${ids.biz}','${ids.owner}','${pDay}','${pDay}','${ids.otherBranch}');`),/REPORT_SCOPE_INVALID/);
 // The cash report of the sale day: package visits are not cash; the cash sale is; the card sale without a branch is apart.
 const pCash=JSON.parse(await sql(`${asActor()} select read_daily_cash_report('${ids.biz}','${ids.owner}','${pDay}',null);`));
 assert.deepEqual([pCash.branches[0].cash,pCash.branches[0].packageAmount,pCash.branches[0].packageVisits,pCash.branches[0].packageSales,pCash.branches[0].packageSalesCash,pCash.branches[0].expectedCash],[0,333.33,1,1000,1000,1000]);
 assert.deepEqual(pCash.unassignedPackageSales,{total:900,cash:0,count:1});
 console.log('PASS prepaid packages: visit price, no discount, last-visit remainder, undo with a reason, kept history, owner report and cash');
 // 20261220090000/20261220090100: the architect's review fixes of the finance overhaul.
 // A settled discount-card visit of a closed shift stays cash (P1-1).
 assert.equal(await sql(`select payment_method from staff_shift_items where id='${ids.item}'`),'cash');
 // Two bookings of one client compete for the last visit of a prepaid package (P1-2): the save previews them
 // together in the close's order (booking id), so only the first gets the visit and the close does not refuse.
 const rDay='2026-10-21', rShift='e1000000-0000-4000-8000-0000000000f1', rPack='e1000000-0000-4000-8000-0000000000f3', rClient='e1000000-0000-4000-8000-0000000000c1';
 const [rbA,rbB]=['e1000000-0000-4000-8000-0000000000b1','e1000000-0000-4000-8000-0000000000b2'];
 const [rA,rB,rW]=['e1000000-0000-4000-8000-0000000000a1','e1000000-0000-4000-8000-0000000000a2','e1000000-0000-4000-8000-0000000000a3'];
 await sql(`insert into auth.users values('${rClient}');
  insert into staff_shifts(id,staff_id,biz_id,branch_id,shift_date,opened_at) values('${rShift}','${ids.staff}','${ids.biz}','${ids.branch}','${rDay}','${rDay} 09:00+06');
  insert into client_visit_packages(id,client_id,plan_id,remaining_visits,valid_until,purchased_at,sale_price,payment_method,branch_id,visits_total,client_name)
   values('${rPack}','${rClient}','${pPlan}',1,'2050-01-01','${rDay} 08:00+06',900,'card','${ids.branch}',3,'Review client');
  insert into bookings(id,biz_id,branch_id,staff_id,service_id,client_id,start_at,end_at) values
   ('${rbA}','${ids.biz}','${ids.branch}','${ids.staff}','${ids.service}','${rClient}','${rDay} 10:00+06','${rDay} 10:30+06'),
   ('${rbB}','${ids.biz}','${ids.branch}','${ids.staff}','${ids.service}','${rClient}','${rDay} 11:00+06','${rDay} 11:30+06');`);
 const shiftRev=async shiftId=>Number(await sql(`select ledger_revision from staff_shifts where id='${shiftId}'`));
 const saveOn=async(shiftId,shiftDay,items,staff=ids.staff)=>JSON.parse(lastLine(await sql(`${asActor()} select save_staff_shift_command('${staff}','${ids.biz}','${shiftDay}',${lit(items)},'${ids.owner}',false,${await shiftRev(shiftId)},'${shiftId}');`)));
 const closeOn=async(shiftId,actor,closedAt)=>{
  const snap=JSON.parse(await sql(`${asActor()} select read_staff_shift_close_snapshot('${ids.biz}','${ids.staff}','${shiftId}');`));
  const t=JSON.parse(await sql(`select row_to_json(s) from (select total_amount,consumables_amount,discount_amount,master_share,salon_share from staff_shifts where id='${shiftId}') s`));
  return sql(`${asActor()} select close_staff_shift_command('${shiftId}',${actor?`'${actor}'`:'null'},${await shiftRev(shiftId)},${lit(snap.staff)},${lit({totalAmount:t.total_amount,totalConsumables:t.consumables_amount,totalDiscount:t.discount_amount,normalizedPercentMaster:70,normalizedPercentSalon:30,finalMasterShare:t.master_share,finalSalonShare:t.salon_share,hoursWorked:null,hourlyRate:null,guaranteedAmount:0,topupAmount:0,closedAt:closedAt??snap.autoCloseAt})});`);
 };
 const rSaved=await saveOn(rShift,rDay,[
  {clientId:rA,bookingId:rbA,clientName:'Review client',serviceName:'Service',serviceAmount:1000,consumablesAmount:100,tipAmount:50,paymentMethod:'cash'},
  {clientId:rB,bookingId:rbB,clientName:'Review client',serviceName:'Service',serviceAmount:1000,consumablesAmount:0,tipAmount:30,paymentMethod:'cash'},
  {clientId:rW,clientName:'Walk-in',serviceName:'Service',serviceAmount:500,consumablesAmount:50,tipAmount:70,paymentMethod:'card'}]);
 const rItem=Object.fromEntries(rSaved.items.map(i=>[i.id,i]));
 assert.deepEqual([rItem[rA].serviceAmount,rItem[rA].paymentMethod,rItem[rA].discountAmount],[900,'package',0]);
 assert.deepEqual([rItem[rB].serviceAmount,rItem[rB].paymentMethod,rItem[rB].discountAmount],[1000,'cash',0]);
 assert.equal(await sql(`select remaining_visits from client_visit_packages where id='${rPack}'`),'1');
 assert.equal(await sql(`select total_amount||','||consumables_amount||','||master_share||','||salon_share||','||tips_amount from staff_shifts where id='${rShift}'`),'2400.00,150,1680,870.00,150.00');
 await closeOn(rShift,ids.owner,`${rDay}T18:00:00+06:00`);
 assert.equal(await sql(`select string_agg(b.status||':'||coalesce(b.subscription_applied->>'prepaid','none'),',' order by b.id) from bookings b where b.id in ('${rbA}','${rbB}')`),'paid:true,paid:none');
 assert.equal(await sql(`select status||','||(select remaining_visits from client_visit_packages where id='${rPack}') from staff_shifts where id='${rShift}'`),'closed,0');
 console.log('PASS two bookings share the last package visit: one preview per save, in the close order; a discount card stays cash');
 // A payout of a master without a home branch keeps the business's only branch (P2-6); payouts and a cash
 // correction of the day in the cash report (P2-2); tips by the method of their line (P1-4).
 const payOn=(args,actor=ids.owner)=>sql(`${asActor()} select record_staff_payout('${ids.biz}','${actor}','${ids.staff}',${args});`).then(v=>JSON.parse(lastLine(v)));
 await sql(`update staff set branch_id=null where id='${ids.staff}'`);
 assert.equal((await payOn(`'payout',10,'cash',null,'${rDay} 17:00+06'`)).branchId,ids.branch);
 await sql(`update staff set branch_id='${ids.branch}' where id='${ids.staff}'`);
 await payOn(`'payout',200,'cash',null,'${rDay} 18:00+06'`);
 await payOn(`'correction',-50,'cash','Counted twice','${rDay} 18:05+06'`);
 await payOn(`'advance',100,'card',null,'${rDay} 18:10+06'`);
 const rCash=JSON.parse(await sql(`${asActor()} select read_daily_cash_report('${ids.biz}','${ids.owner}','${rDay}',null);`));
 assert.equal(rCash.branches.length,1);
 const rb=rCash.branches[0];
 // Cash: the cash line 1000 + the consumables of the package line 100; card: 500 + 50 + the card tip 70.
 assert.deepEqual([rb.cash,rb.card,rb.nonCash,rb.packageAmount,rb.packageVisits,rb.tips,rb.tipsCash,rb.tipsNonCash],[1100,620,620,900,1,150,80,70]);
 assert.deepEqual([rb.cashPayouts,rb.cashCorrections,rb.packageSales,rb.packageSalesCash,rb.expectedCash],[210,-50,900,0,890]);
 // Accrued: master share + the card tip; the cash tips were handed over on the spot.
 const rOwn=JSON.parse(lastLine(await sql(`${asActor()} select read_staff_payouts('${ids.biz}','${ids.owner}','${ids.staff}','${rDay}','${rDay}');`)));
 assert.deepEqual([rOwn.totals.masterShare,rOwn.totals.tips,rOwn.totals.tipsCash,rOwn.totals.accrued,rOwn.totals.paid,rOwn.totals.toPay],[1680,70,80,1750,260,1490]);
 const rSummary=JSON.parse(lastLine(await sql(`${asActor()} select read_business_payouts_summary('${ids.biz}','${ids.owner}','${rDay}','${rDay}','${ids.branch}');`)));
 assert.deepEqual(rSummary.staff.filter(r=>r.staffId===ids.staff).map(r=>[r.masterShare,r.tips,r.tipsCash,r.accrued,r.paid]),[[1680,70,80,1750,260]]);
 console.log('PASS tips by line method in the cash report and payouts, cash corrections apart, payouts keep the recorded branch');
 // Payout idempotency (P2-5): a concurrent request with the same id waits for the first and returns its record.
 const reqId='e1000000-0000-4000-8000-0000000000d1';
 const payCall=`record_staff_payout('${ids.biz}','${ids.owner}','${ids.staff}','advance',40,'card',null,'${rDay} 19:00+06',null,'${reqId}')`;
 await race(`select ${payCall}`,`do $race_loser$ declare r jsonb; begin r:=${payCall}; if r->>'replayed'='true' then raise exception 'PAYOUT_REPLAYED_AFTER_WAIT'; end if; end $race_loser$`,/PAYOUT_REPLAYED_AFTER_WAIT/);
 assert.equal(await sql(`select count(*) from staff_payouts where request_id='${reqId}'`),'1');
 // A replay must state the same payout: another method, reason or time is a conflict, not a replay.
 for(const other of [`'advance',40,'cash',null,'${rDay} 19:00+06',null,'${reqId}'`,`'advance',40,'card','Other reason','${rDay} 19:00+06',null,'${reqId}'`,`'advance',40,'card',null,'${rDay} 19:01+06',null,'${reqId}'`])
  await assert.rejects(payOn(other),/PAYOUT_REQUEST_CONFLICT/);
 assert.equal((await payOn(`'advance',40,'card',null,'${rDay} 19:00+06',null,'${reqId}'`)).replayed,true);
 console.log('PASS payout idempotency race and strict replay');
 // A package and a promotion valid only on the shift day, closed by the cron the next day or later (P1-3).
 const xDay='2026-10-22', xShift='e2000000-0000-4000-8000-0000000000f1', xPack='e2000000-0000-4000-8000-0000000000f3', xPromo='e2000000-0000-4000-8000-0000000000e1';
 const [xClient,xClient2]=['e2000000-0000-4000-8000-0000000000c1','e2000000-0000-4000-8000-0000000000c2'];
 const [xb1,xb2]=['e2000000-0000-4000-8000-0000000000b1','e2000000-0000-4000-8000-0000000000b2'];
 await sql(`insert into auth.users values('${xClient}'),('${xClient2}');
  insert into staff_shifts(id,staff_id,biz_id,branch_id,shift_date,opened_at) values('${xShift}','${ids.staff}','${ids.biz}','${ids.branch}','${xDay}','${xDay} 09:00+06');
  insert into client_visit_packages(id,client_id,plan_id,remaining_visits,valid_until,purchased_at,sale_price,payment_method,branch_id,visits_total,client_name)
   values('${xPack}','${xClient}','${pPlan}',3,'${xDay}','${xDay} 08:00+06',600,'cash','${ids.branch}',3,'Expiring client');
  insert into branch_promotions(id,biz_id,branch_id,promotion_type,title_ru,params,valid_from,valid_to) values('${xPromo}','${ids.biz}','${ids.branch}','first_visit_discount','Synthetic first visit','{"discount_percent":10}','${xDay}','${xDay}');
  insert into bookings(id,biz_id,branch_id,staff_id,service_id,client_id,start_at,end_at) values
   ('${xb1}','${ids.biz}','${ids.branch}','${ids.staff}','${ids.service}','${xClient}','${xDay} 10:00+06','${xDay} 10:30+06'),
   ('${xb2}','${ids.biz}','${ids.branch}','${ids.staff}','${ids.service}','${xClient2}','${xDay} 11:00+06','${xDay} 11:30+06');`);
 const xSaved=await saveOn(xShift,xDay,[
  {clientId:'e2000000-0000-4000-8000-0000000000a1',bookingId:xb1,clientName:'Expiring client',serviceName:'Service',serviceAmount:1000,consumablesAmount:0},
  {clientId:'e2000000-0000-4000-8000-0000000000a2',bookingId:xb2,clientName:'First visit',serviceName:'Service',serviceAmount:1000,consumablesAmount:0}]);
 assert.deepEqual(xSaved.items.map(i=>`${i.bookingId===xb1?'package':'promo'}:${i.serviceAmount}:${i.paymentMethod}:${i.discountAmount}`).sort(),['package:200:package:0','promo:900:cash:100']);
 await closeOn(xShift,null);
 assert.equal(await sql(`select auto_closed||','||status from staff_shifts where id='${xShift}'`),'true,closed');
 assert.equal(await sql(`select (select (subscription_applied->>'final_amount')::numeric::int from bookings where id='${xb1}')||','||(select (promotion_applied->>'final_amount')::numeric::int from bookings where id='${xb2}')`),'200,900');
 // The promotion is valid on its booking's day, not today; without a booking, today decides.
 assert.equal(await sql(`select can_use_promotion('${xClient2}','${ids.branch}','${xPromo}','${xb2}')||','||can_use_promotion('${xClient2}','${ids.branch}','${xPromo}',null)`),'true,false');
 await sql(`update branch_promotions set is_active=false where id='${xPromo}'`);
 console.log('PASS a package and a promotion valid on the visit day survive the cron close after midnight');
 // The data fix of 20261220090000 (re-run): a discount-card line the old save marked "package" becomes cash;
 // a prepaid visit stays "package".
 await sql(`alter table staff_shift_items disable trigger staff_shift_items_lock_parent; update staff_shift_items set payment_method='package' where id='${ids.item}'; alter table staff_shift_items enable trigger staff_shift_items_lock_parent;`);
 await sql(await migration('20261220090000_finance_review_fixes.sql'));
 await applyOldScheduleRemoval(sql);
 // Its functions are superseded by the promotions fix pack (20261226090400, 20261226090500): restore the chain's end state.
 await sql(`set check_function_bodies=off;\n${await migration('20261226090400_promotions_fix_pack.sql')}`);
 await sql(`set check_function_bodies=off;\n${await migration('20261226090500_promotions_review_fixes.sql')}`);
 await applyMigrationFunctionsWhereExist(sql,'20261226090600_business_refusals_not_retryable.sql');
 // 20261231160000 redefined it last (the booking history names who marked the visit).
 await installLiveFunction(sql,'public.mark_booking_attendance_command(uuid,uuid,uuid,boolean)');
 // 20261231210000 (applied by the fixture) is later than these re-runs: its body again.
 await installLiveFunction(sql,'public.can_use_promotion(uuid,uuid,uuid,uuid)');
 await applyMigrationFunctionsWhereExist(sql,'20261228105900_client_erasure_shift_triggers.sql');
 await installLiveFunction(sql,'public.log_shift_items_trigger()');
 // And the visit packages fix pack (20261227090000, 20261227090100) after them; both migrations re-run cleanly.
 await sql(`set check_function_bodies=off;
${await migration('20261227090000_visit_package_terms.sql')}`);
 await sql(`set check_function_bodies=off;
${await migration('20261227090100_visit_package_cancel_and_reports.sql')}`);
 await sql(`set check_function_bodies=off;
${await migration('20261227090200_visit_package_review_fixes.sql')}`);
 // 20261231660000 redefined the package lookup and the guard of a shift's lines last (the owner corrects a status), 20261231770000 the sale.
 await applyStatusCorrection(sql);
 await installPackageSale(sql);
 // The one money formula (20261231560000) after them: those migrations put the earlier bodies back.
 await sql(`set check_function_bodies=off;\n${await migration('20261231560000_shift_money_one_formula.sql')}`);
 // 20261231200000 redefined it last (the booking history names who closed the shift).
 await installLiveFunction(sql,'public.close_staff_shift_command(uuid,uuid,bigint,jsonb,jsonb)');
 // The files above put back the bodies from before the gift certificates.
 await applyGiftCertificateFunctions(sql);
 assert.equal(await sql(`select string_agg(payment_method,',' order by id) from staff_shift_items where id in ('${ids.item}','${rA}')`),'cash,package');
 console.log('PASS data fix: discount-card lines are cash, prepaid visits stay package');
 // The outbox gives up on a row whose worker crashed during the last attempt (P2-3).
 const crashed=await sql(`select id from shift_notification_outbox where shift_id='${createdShift}'`);
 await sql(`update shift_notification_outbox set status='processing',attempts=8,lease_token=gen_random_uuid(),lease_expires_at=now()-interval '1 minute',last_error=null where id='${crashed}'`);
 assert.equal(lastLine(await sql(`${asActor()} select count(*) from claim_shift_notifications(10,90,'${createdShift}');`)),'0');
 assert.equal(await sql(`select status||','||last_error||','||(lease_token is null) from shift_notification_outbox where id='${crashed}'`),'failed,worker_lease_expired,true');
 // With attempts left, the expired lease is simply claimed again.
 await sql(`update shift_notification_outbox set status='processing',attempts=3,lease_token=gen_random_uuid(),lease_expires_at=now()-interval '1 minute' where id='${crashed}'`);
 assert.equal(lastLine(await sql(`${asActor()} select attempts from claim_shift_notifications(10,90,'${createdShift}');`)),'4');
 console.log('PASS outbox fails a crashed last attempt');
 // The package advance as of the end of the period (P2-8): on the sale day nothing was debited yet.
 const asOfPkg=JSON.parse(lastLine(await sql(`${asActor()} select read_visit_package_finance('${ids.biz}','${ids.owner}','${pDay}','${pDay}',null);`)));
 assert.deepEqual([asOfPkg.asOf,asOfPkg.advanceRemaining,asOfPkg.advancePackages,asOfPkg.expiredUnused],[pDay,1000,1,900]);
 await assert.rejects(sql(`${asActor()} select read_visit_package_finance('${ids.biz}','${ids.owner}','2025-10-19','${pDay}',null);`),/REPORT_SCOPE_OR_RANGE_INVALID/);
 // A shift with neither a shift nor a staff branch is in the «Без филиала» entry (P2-13).
 const nDay='2026-10-23', nStaff='e3000000-0000-4000-8000-000000000001', nShift='e3000000-0000-4000-8000-0000000000f1';
 await sql(`insert into staff(id,biz_id,branch_id,user_id,full_name) values('${nStaff}','${ids.biz}',null,null,'No-branch staff');
  insert into staff_shifts(id,staff_id,biz_id,branch_id,shift_date,opened_at) values('${nShift}','${nStaff}','${ids.biz}',null,'${nDay}','${nDay} 09:00+06');`);
 await saveOn(nShift,nDay,[{clientId:'e3000000-0000-4000-8000-0000000000a1',clientName:'Walk-in',serviceName:'Service',serviceAmount:400,consumablesAmount:0,paymentMethod:'cash'}],nStaff);
 const nCash=JSON.parse(await sql(`${asActor()} select read_daily_cash_report('${ids.biz}','${ids.owner}','${nDay}',null);`));
 assert.deepEqual(nCash.branches.map(b=>[b.branchId,b.branchName,b.noBranch,b.cash,b.shiftsCount,b.expectedCash]),[[ids.branch,'A',false,0,0,0],[null,null,true,400,1,400]]);
 assert.equal(JSON.parse(await sql(`${asActor()} select read_daily_cash_report('${ids.biz}','${ids.owner}','${nDay}','${ids.branch}');`)).branches.length,1);
 // The export filters and names a branch like the cash report and stops at 5 000 lines (P2-7).
 const eDay='2026-10-24', eShift='e4000000-0000-4000-8000-0000000000f1';
 await sql(`insert into staff_shifts(id,staff_id,biz_id,branch_id,shift_date,opened_at) values('${eShift}','${ids.staff}','${ids.biz}',null,'${eDay}','${eDay} 09:00+06');
  alter table staff_shift_items disable trigger user;
  insert into staff_shift_items(shift_id,client_name,service_amount) select '${eShift}','Line '||g,10 from generate_series(1,5000) g;
  alter table staff_shift_items enable trigger user;`);
 const eLines=JSON.parse(lastLine(await sql(`${asActor()} select export_shift_lines('${ids.biz}','${ids.owner}','${eDay}','${eDay}','${ids.branch}');`)));
 assert.equal(eLines.length,5000); assert.ok(eLines.every(line=>line.branchName==='A'));
 await sql(`alter table staff_shift_items disable trigger user; insert into staff_shift_items(shift_id,client_name,service_amount) values('${eShift}','Line 5001',10); alter table staff_shift_items enable trigger user;`);
 await assert.rejects(sql(`${asActor()} select export_shift_lines('${ids.biz}','${ids.owner}','${eDay}','${eDay}','${ids.branch}');`),/REPORT_TOO_LARGE/);
 console.log('PASS package advance as of the period end, the no-branch cash entry and the 5 000-line export');
 await applyBookingPrices(sql);
 await assertLiveFunctions(sql, { suite: 'test-finance-transactions.mjs' });
 console.log('PASS all isolated finance transaction regressions');
} finally { if(created) await docker(['rm','--force',container]); }
