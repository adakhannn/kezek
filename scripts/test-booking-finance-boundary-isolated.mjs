// Genuine finance/cancellation races. Disposable synthetic PostgreSQL only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { setupFinanceFixture, ids, day, asActor, migration, migrationPart, dropRetiredFunctions, installPackageSale } from './lib/finance-transaction-fixture.mjs';
import { race as raceSessions } from './lib/finance-race.mjs';
import { POSTGRES_IMAGE } from './lib/isolated-postgres.cjs';
import { applyBookingPrices, applyGiftCertificateFunctions, applyMigrationFunctionsWhereExist, applyStatusCorrection, applyTeamDeliveryRecipients, assertLiveFunctions, installCancelBooking, installLiveFunction } from './lib/live-schema.cjs';
const container=`kezek-booking-finance-${randomUUID()}`;
function docker(args,input='') { return new Promise((resolve,reject)=>{
 const p=spawn('docker',args,{windowsHide:true});let out='',err='';
 p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>err+=d);p.on('error',reject);
 p.on('close',code=>code===0?resolve(out.trim()):reject(new Error(err||out)));p.stdin.end(input);
}); }
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const sql=text=>docker(['exec','-i',container,'psql','-X','-qAt','-U','postgres','-v','ON_ERROR_STOP=1'],text);
const lit=value=>`'${JSON.stringify(value).replaceAll("'","''")}'::jsonb`;
const item={clientId:ids.item,bookingId:ids.booking,clientName:'Synthetic',serviceName:'Service',serviceAmount:1000,consumablesAmount:100};
const save=revision=>`select save_staff_shift_command('${ids.staff}','${ids.biz}','${day}',${lit([item])},'${ids.owner}',false,${revision},'${ids.shift}')`;
// The business cancels through the server, without a session of its own (20261231170000).
const cancel=`select set_config('request.jwt.claim.sub','',false); select cancel_booking('${ids.booking}')`;
const revision=async()=>Number(await sql(`select ledger_revision from staff_shifts where id='${ids.shift}'`));
// The winner keeps its transaction open until the loser is seen waiting on its row locks
// (lib/finance-race.mjs): a real overlap, not a sequential test or a fixed sleep.
const race=(winner,loser,rejection)=>raceSessions(container,{winner,loser,expected:rejection,identity:asActor()});
let created=false;
try {
 await docker(['image','inspect',POSTGRES_IMAGE]);
 await docker(['run','--detach','--rm','--network','none','--tmpfs','/var/lib/postgresql/data','--name',container,'-e','POSTGRES_HOST_AUTH_METHOD=trust',POSTGRES_IMAGE]);created=true;
 let ready=false;for(let i=0;i<60;i++){try{assert.equal(await docker(['exec',container,'cat','/proc/1/comm']),'postgres');await sql('select 1');ready=true;break;}catch{await delay(250);}}assert(ready);
 // The fixture runs the live finance chain with the shared transition helper of 20261110123000.
 await setupFinanceFixture(sql);
 // The outbox counts cancellations; its old claim function was dropped later (20261119020000).
 await sql(await migration('20261110090000_booking_notification_outbox.sql'));
 await dropRetiredFunctions(sql);
 // Checked cancellation with its ACL and the bookings write revokes, from the production migration;
 // booking creation helpers are exercised by the separate booking-request runner.
 await sql(await migrationPart('20261110123000_service_only_booking_commands.sql','create or replace function public.cancel_booking(','-- Deprecated internal wrappers'));
 // R25-10: cancel_booking as 20261125150000 redefines it (client cut-off at the start).
 await sql(await migration('20261125150000_client_cancel_cutoff.sql'));
 // 20261231170000: a session cancels only its own booking; 20261231690000: a place in the live queue is left, not cancelled.
 await installCancelBooking(sql);
 // 20261226090600: the outbox lease refusals are PT409, not 40001 (PostgREST re-runs a 40001 transaction without end).
 await applyMigrationFunctionsWhereExist(sql,'20261226090600_business_refusals_not_retryable.sql');
 await applyTeamDeliveryRecipients(sql);
 await applyMigrationFunctionsWhereExist(sql,'20261228105900_client_erasure_shift_triggers.sql');
 await installLiveFunction(sql,'public.log_shift_items_trigger()');
 // The visit packages fix pack redefines the shift save/close and the status command after it; both migrations re-run cleanly.
 for(const name of ['20261227090000_visit_package_terms.sql','20261227090100_visit_package_cancel_and_reports.sql','20261227090200_visit_package_review_fixes.sql']) await sql(`set check_function_bodies=off;\n${await migration(name)}`);
 // 20261231660000 after them: the package lookup and the guard of a shift's lines know a corrected status; 20261231770000: the sale.
 await applyStatusCorrection(sql);
 await installPackageSale(sql);
 await race(cancel,save(await revision()),/SHIFT_BOOKING_CANCELLED/);
 assert.equal(await sql(`select status from bookings where id='${ids.booking}'`),'cancelled');
 assert.equal(await sql('select count(*) from staff_shift_items'),'0');
 assert.equal(await sql('select count(*) from client_visit_package_uses'),'0');
 await sql(`update bookings set status='confirmed' where id='${ids.booking}'`);
 // A saved row still blocks cancellation, but the save itself settles nothing (20261215090000):
 // the booking stays confirmed and its package visit unused until the close.
 await race(save(await revision()),cancel,/BOOKING_FINANCIAL_REVERSAL_REQUIRED/);
 assert.equal(await sql(`select status from bookings where id='${ids.booking}'`),'confirmed');
 assert.equal(await sql('select count(*) from staff_shift_items'),'1');
 assert.equal(await sql('select count(*) from client_visit_package_uses'),'0');
 assert.equal(await sql(`select remaining_visits from client_visit_packages where id='${ids.pack}'`),'3');
 const snapshot=await sql(`select row_to_json(i) from staff_shift_items i where id='${ids.item}'`);
 const calculation={totalAmount:500,totalConsumables:100,normalizedPercentMaster:60,normalizedPercentSalon:40,
  finalMasterShare:300,finalSalonShare:300,hoursWorked:null,hourlyRate:null,guaranteedAmount:0,topupAmount:0,closedAt:`${day}T12:00:00+06:00`};
 // 20261231200000: the booking history names who closed the shift.
 await installLiveFunction(sql, 'public.close_staff_shift_command(uuid,uuid,bigint,jsonb,jsonb)');
 const close=`select close_staff_shift_command('${ids.shift}','${ids.owner}',${await revision()},${lit({percent_master:60,percent_salon:40,hourly_rate:null})},${lit(calculation)})`;
 await race(close,cancel,/BOOKING_FINANCIAL_REVERSAL_REQUIRED/);
 assert.equal(await sql(`select status from staff_shifts where id='${ids.shift}'`),'closed');
 assert.equal(await sql(`select status from bookings where id='${ids.booking}'`),'paid');
 assert.equal(await sql(`select row_to_json(i) from staff_shift_items i where id='${ids.item}'`),snapshot);
 assert.equal(await sql('select count(*) from client_visit_package_uses'),'1');
 assert.equal(await sql(`select remaining_visits from client_visit_packages where id='${ids.pack}'`),'2');
 assert.equal(await sql(`select count(*) from booking_notification_outbox where booking_id='${ids.booking}' and event_type='cancel'`),'1','only the first successful cancellation enqueued');
 // The walk-in queue (20261213090100) changed only which sources the trigger skips; this chain has no queue.
 await installLiveFunction(sql, 'public.booking_notification_enqueue_trigger()');
 // 20261231160000: the booking history names who marked the visit; 20261226090600 above put the earlier body back.
 await installLiveFunction(sql, 'public.mark_booking_attendance_command(uuid,uuid,uuid,boolean)');
 // 20261231560000: the older migrations re-run above put the earlier save and hours bodies back.
 await installLiveFunction(sql, 'public.save_staff_shift_command_internal_v1(uuid,uuid,date,jsonb,uuid,boolean,bigint)');
 await installLiveFunction(sql, 'public.adjust_closed_shift_hours_command(uuid,uuid,uuid,bigint,numeric,jsonb)');
 // 20261231930000: the older migrations above put the earlier save and reports back.
 await applyGiftCertificateFunctions(sql);
 await applyBookingPrices(sql);
 await assertLiveFunctions(sql, { suite: 'test-booking-finance-boundary-isolated.mjs' });
 console.log('PASS actual cancellation vs Save/Close: real concurrent row-lock waits; cancel-first save rollback; save/close-first cancellation conflict; ledger/package/status/outbox invariants preserved on the live finance chain. Synthetic records only.');
} finally {
 if(created&&/^kezek-booking-finance-[0-9a-f-]{36}$/.test(container))await docker(['rm','-f','-v',container]);
}
