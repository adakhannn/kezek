// Synthetic PostgreSQL only; no ports, mounted files, remote URLs or credentials.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { applyMigrationFunctionsWhereExist, assertLiveFunctions } = require('./lib/live-schema.cjs');
const container=`kezek-cron-test-${randomUUID()}`;
const docker=(args,input='')=>new Promise((resolve,reject)=>{
 const child=spawn('docker',args,{windowsHide:true});let out='',err='';
 child.stdout.on('data',data=>out+=data);child.stderr.on('data',data=>err+=data);
 child.on('error',reject);child.on('close',code=>code===0?resolve(out.trim()):reject(new Error(err||out||`exit ${code}`)));
 child.stdin.end(input);
});
const sql=input=>docker(['exec','-i',container,'psql','-X','-q','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-At'],input);
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let created=false;
(async()=>{
 try {
  await docker(['run','--detach','--rm','--network','none','--name',container,'-e','POSTGRES_HOST_AUTH_METHOD=trust',POSTGRES_IMAGE]);created=true;
  let ready=false;for(let i=0;i<120;i++){try{if((await docker(['exec',container,'cat','/proc/1/comm'])).trim()==='postgres'){await sql('select 1');ready=true;break;}}catch{/* starting */}await pause(500);}
  assert.ok(ready,'PostgreSQL did not start');
  await sql('create role anon; create role authenticated; create role service_role;');
  await sql(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261110113500_cron_execution_tracking.sql'),'utf8'));
  // 20261226090600: the refusal is PT409, not 40001 (PostgREST re-runs a 40001 transaction without end).
  await applyMigrationFunctionsWhereExist(sql,'20261226090600_business_refusals_not_retryable.sql');
  // 20261229120000: partial index on running rows for the abandoned-run sweep.
  await sql(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261229120000_cron_execution_running_index.sql'),'utf8'));
  // 20261229140000: the clock is read once into a variable, so retention and sweep bounds are index conditions.
  await sql(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261229140000_cron_execution_retention_cutoff.sql'),'utf8'));
  const id=randomUUID(),second=randomUUID();
  await Promise.all(Array.from({length:8},()=>sql(`set role service_role; select start_cron_execution('${id}','close-shifts');`)));
  assert.equal(await sql('select count(*) from cron_executions'),'1');
  await sql(`set role service_role; select start_cron_execution('${second}','close-shifts'); select finish_cron_execution('${second}','succeeded',200);`);
  await sql(`set role service_role; select finish_cron_execution('${id}','failed',500,'handler_failed'); select finish_cron_execution('${id}','failed',500,'handler_failed');`);
  const health=JSON.parse(await sql('set role service_role; select read_cron_execution_health();'));
  assert.equal(health.length,1);assert.ok(health[0].last_success_at);assert.ok(health[0].last_failure_at);assert.equal(health[0].running_count,0);
  await assert.rejects(sql(`\\set VERBOSITY verbose\nset role service_role; select finish_cron_execution('${id}','succeeded',200);`),/PT409: CRON_EXECUTION_ALREADY_FINISHED/);
  await assert.rejects(sql(`set role service_role; select start_cron_execution('${id}','data-retention');`),/CRON_EXECUTION_CONFLICT/);
  await assert.rejects(sql(`set role service_role; select finish_cron_execution('${second}','succeeded',500);`),/CRON_EXECUTION_INVALID/);
  await assert.rejects(sql(`set role authenticated; select start_cron_execution('${randomUUID()}','close-shifts');`),/permission denied/);
  await assert.rejects(sql('set role anon; select read_cron_execution_health();'),/permission denied/);
  await assert.rejects(sql(`set role service_role; update cron_executions set outcome='succeeded';`),/permission denied/);
  const abandoned=randomUUID();
  await sql(`insert into cron_executions(id,job,started_at) values('${abandoned}','close-shifts',now()-interval '16 minutes');
    insert into cron_executions(id,job,started_at) select gen_random_uuid(),'old-job',now()-interval '31 days' from generate_series(1,250);
    set role service_role;select start_cron_execution('${randomUUID()}','close-shifts');`);
  assert.equal(await sql(`select outcome||':'||error_code from cron_executions where id='${abandoned}'`),'failed:execution_expired');
  assert.equal(await sql("select count(*) from cron_executions where job='old-job'"),'50');
  // The sweep must not walk the job history (prod: 18 778 rows per call, 4.6 s max, orphaned receipts).
  await sql(`insert into cron_executions(id,job,started_at,completed_at,outcome,http_status)
    select gen_random_uuid(),'whatsapp-inbox',now()-make_interval(mins=>g*2),now()-make_interval(mins=>g*2),'succeeded',200 from generate_series(10,20009) g;
    analyze cron_executions;`);
  const sweepPlan=await sql(`set plan_cache_mode=force_generic_plan;
    prepare sweep(text) as update public.cron_executions set outcome='failed',completed_at=clock_timestamp(),error_code='execution_expired'
      where job=$1 and outcome='running' and started_at<clock_timestamp()-interval '15 minutes';
    explain (analyze, buffers, costs off) execute sweep('whatsapp-inbox');`);
  assert.match(sweepPlan,/cron_executions_running/,sweepPlan);
  assert.doesNotMatch(sweepPlan,/Rows Removed by Filter: [1-9]/,sweepPlan);
  // Retention removes at most 200 rows older than 30 days per start.
  await sql(`insert into cron_executions(id,job,started_at,completed_at,outcome,http_status)
    select gen_random_uuid(),'old-job',now()-interval '31 days'-make_interval(mins=>g),now()-interval '31 days','succeeded',200 from generate_series(1,300) g;`);
  const oldCount=()=>sql("select count(*) from cron_executions where started_at<now()-interval '30 days'").then(Number);
  const removedBefore=await oldCount();
  await sql(`set role service_role;select start_cron_execution('${randomUUID()}','data-retention');`);
  assert.equal(await oldCount(),removedBefore-200);
  // With nothing old left (the usual state), the retention scan must stop at the bound instead of
  // filtering the whole index (prod 2026-12-13: 46 377 rows removed by Filter, 7 570 buffers).
  // Same statement as in the function; $1 stands for v_now, as plpgsql passes it.
  await sql("delete from cron_executions where started_at<now()-interval '30 days'; analyze cron_executions;");
  const retentionPlan=await sql(`set plan_cache_mode=force_generic_plan;
    prepare retention(timestamptz) as select id from public.cron_executions where started_at<$1-interval '30 days' order by started_at limit 200;
    explain (analyze, buffers, costs off) execute retention(clock_timestamp());`);
  assert.match(retentionPlan,/Index Cond: \(started_at < /,retentionPlan);
  assert.doesNotMatch(retentionPlan,/Rows Removed by Filter: [1-9]/,retentionPlan);
  if(process.env.CRON_SUITE_SHOW_PLANS){
    console.log(retentionPlan);
    console.log(await sql(`explain (analyze, buffers, costs off) select id from public.cron_executions where started_at<clock_timestamp()-interval '30 days' order by started_at limit 200;`));
  }
  const stuck=randomUUID();
  await sql(`insert into cron_executions(id,job,started_at) values('${stuck}','whatsapp-inbox',now()-interval '17 minutes');
    set role service_role;select start_cron_execution('${randomUUID()}','whatsapp-inbox');`);
  assert.equal(await sql(`select outcome||':'||error_code from cron_executions where id='${stuck}'`),'failed:execution_expired');
  await assertLiveFunctions(sql, { suite: 'test-cron-execution-isolated.cjs' });
  console.log('PASS cron: concurrent idempotent starts, independent overlapping receipts, failure persistence, invalid transitions, ACL, bounded retention, abandoned-run recovery, indexed sweep over a long history, index-bounded retention cut-off');
 }finally{if(created){await docker(['rm','--force',container]);console.log('Removed owned isolated cron container');}}
})().catch(error=>{console.error(error.message);process.exitCode=1;});
