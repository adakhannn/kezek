// Local-only inbox regressions. Uses production hold/confirm/request/outbox
// SQL in a synthetic minimal schema; schedule availability itself is not tested.
// Never reads .env/connection URLs or sends provider messages.
const { spawnSync, spawn } = require('node:child_process');
const { readFileSync, existsSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const path = require('node:path');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { applyMigrationFunctionsWhereExist, applyTeamDeliveryRecipients, assertLiveFunctions, installCancelBooking, installClientBooking, installLiveFunction, installOnlineRules, SUPABASE_DEFAULT_PRIVILEGES } = require('./lib/live-schema.cjs');
const { deskAccessSql } = require('./lib/reception-desk-access.cjs');
const root = path.resolve(__dirname, '..');
const name = 'kezek-whatsapp-inbox-' + randomUUID();
const run = (args, input, allowError = false) => {
  const result = spawnSync('docker', args, { input, encoding: 'utf8' });
  if (!allowError && result.status !== 0) throw new Error(result.stderr || result.stdout);
  return result;
};
const psqlArgs = ['exec', '-i', name, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres'];
const sql = text => run(psqlArgs, text).stdout.trim();
const asyncSql = text => new Promise((resolve, reject) => {
  const child = spawn('docker', psqlArgs);
  let out = '', err = '';
  child.stdout.on('data', chunk => out += chunk);
  child.stderr.on('data', chunk => err += chunk);
  child.on('error', reject);
  child.on('close', code => code === 0 ? resolve(out.trim()) : reject(new Error(err)));
  child.stdin.end(text);
});
const source = filename => readFileSync(path.join(root, existsSync(path.join(root, 'supabase/migrations', filename)) ? 'supabase/migrations' : 'supabase/migrations_archive', filename), 'utf8');
const baseline = source('20261009110000_prod_baseline.sql').replace(/\r\n/g, '\n');
// A function as production had it on 2026-10-09 (definition, owner and grants from the prod
// baseline): the predecessor that the migrations under test replace or revoke.
const baselineFunction = name => {
  const marker = `CREATE OR REPLACE FUNCTION "public"."${name}"(`;
  const start = baseline.indexOf(marker);
  assert(start >= 0 && baseline.indexOf(marker, start + 1) < 0, name);
  const owner = baseline.indexOf('\nALTER FUNCTION ', start) + 1;
  const identity = baseline.slice(owner + 'ALTER FUNCTION '.length, baseline.indexOf(' OWNER TO ', owner));
  assert(identity.startsWith(`"public"."${name}"(`), identity);
  const acl = baseline.split('\n').filter(line => /^(GRANT|REVOKE) ALL ON FUNCTION /.test(line) && line.includes(` ON FUNCTION ${identity} `));
  return [baseline.slice(start, baseline.indexOf(';\n', owner) + 1), ...acl].join('\n');
};
const quote = value => "'" + String(value).replaceAll("'", "''") + "'";
const id = digit => '00000000-0000-4000-8000-' + String(digit).padStart(12, '0');
const user = id(1), other = id(2), biz = id(3), branch = id(4), staff = id(5), service = id(6), service2 = id(7);
const expectFailure = (statement, pattern) => {
  const result = run(psqlArgs, statement, true);
  assert.notEqual(result.status, 0, 'statement must fail');
  assert.match(result.stderr, pattern);
};

(async () => {
  try {
    // Existing image only. No network, published ports, mounts or project data.
    run(['image', 'inspect', POSTGRES_IMAGE]);
    run(['run', '-d', '--name', name, '--network', 'none', '--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', POSTGRES_IMAGE]);
    let ready = false;
    for (let i = 0; i < 60; i++) {
      if (run(['exec', name, 'cat', '/proc/1/comm'], undefined, true).stdout.trim() === 'postgres' &&
        run(['exec', name, 'pg_isready', '-U', 'postgres'], undefined, true).status === 0) { ready = true; break; }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert(ready, 'disposable Postgres startup');
    sql(`
      create role anon; create role authenticated; create role service_role bypassrls;
      ${SUPABASE_DEFAULT_PRIVILEGES}
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create table auth.users(id uuid primary key, email text, phone text, phone_confirmed_at timestamptz, deleted_at timestamptz, raw_user_meta_data jsonb default '{}');
      create table profiles(id uuid primary key references auth.users, full_name text, phone text, whatsapp_phone text, whatsapp_verified boolean default false);
      create table businesses(id uuid primary key,owner_id uuid,is_approved boolean default true,tz text);
      create table branches(id uuid primary key, biz_id uuid references businesses, is_active boolean default true);
      create table staff(id uuid primary key, biz_id uuid references businesses, branch_id uuid references branches, is_active boolean default true,user_id uuid);
      create table roles(id uuid primary key,key text,scope text);
      create table user_roles(user_id uuid,biz_id uuid,role_id uuid);
      create table branch_admins(branch_id uuid,user_id uuid);
      create table user_global_roles(user_id uuid,role_id uuid);
      create table super_admins_legacy(user_id uuid);
      create table staff_schedule_versions(staff_id uuid references staff);
      create table services(id uuid primary key, biz_id uuid references businesses, branch_id uuid references branches, name_ru text, active boolean default true, duration_min integer);
      create table service_staff(service_id uuid references services, staff_id uuid references staff, is_active boolean not null default true);
      create type booking_status as enum ('hold','confirmed','paid','cancelled','completed','no_show');
      create table bookings(id uuid primary key default gen_random_uuid(), biz_id uuid not null references businesses,
        branch_id uuid not null references branches, staff_id uuid not null references staff, service_id uuid not null references services,
        client_id uuid references auth.users, client_name text, client_phone text, client_email text,
        start_at timestamptz not null, end_at timestamptz not null, status booking_status not null, expires_at timestamptz,
        source text default 'public', created_at timestamptz default now(),promotion_applied jsonb,subscription_applied jsonb);
      create table staff_shift_items(booking_id uuid references bookings);
      create table booking_services(booking_id uuid references bookings on delete cascade, service_id uuid references services,
        duration_min integer not null, order_index integer not null);
      insert into auth.users(id,email) values('${user}','one@example.invalid'),('${other}','two@example.invalid');
      insert into profiles(id,full_name) values('${user}','Synthetic One'),('${other}','Synthetic Two');
      insert into businesses(id) values('${biz}'); insert into branches(id,biz_id) values('${branch}','${biz}');
      insert into staff(id,biz_id,branch_id) values('${staff}','${biz}','${branch}');
      insert into services(id,biz_id,branch_id,duration_min) values('${service}','${biz}','${branch}',30),('${service2}','${biz}','${branch}',20);
    `);
    // The booking commands production had before the inbox (prod baseline), browser-callable.
    for (const predecessor of ['hold_slot','hold_complex_slot','hold_slot_guest','hold_complex_slot_guest','confirm_booking','cancel_booking']) {
      sql(baselineFunction(predecessor));
    }
    sql(source('20261110090000_booking_notification_outbox.sql'));
    sql(source('20261110101000_atomic_booking_requests.sql'));
    // Authorization helpers as the migration chain leaves them (20261110131000, 20261110132000, the baseline).
    for (const signature of ['public.finance_is_platform_admin(uuid)','public.finance_can_manage_business(uuid,uuid)',
      'public.is_super_admin()','public.has_branch_admin(uuid)']) installLiveFunction(sql, signature);
    expectFailure(source('20261110124000_whatsapp_inbox.sql'),/INBOX_REQUIRES_PROTECTED_BOOKING_COMMANDS/);
    assert.equal(sql("select to_regclass('public.whatsapp_inbox') is null;"),'t','unsafe predecessor fails before schema mutation');
    sql(source('20261110123000_service_only_booking_commands.sql'));

    sql(source('20260218000000_create_whatsapp_messages.sql'));
    sql(source('20261110124000_whatsapp_inbox.sql'));
    // The rest of the chain for the booking functions created above: internal creation closed to client
    // roles (20261110133000), the holds' service_staff checks (20261118100000; the slots function it also
    // redefines comes from 20261110121000 with grants for the client roles) and the old outbox claim
    // dropped (20261119020000). The inbox only confirms and cancels, so no schedule is needed.
    sql(source('20261110133000_internal_booking_requests.sql'));
    // 20261231300000: an administrator of a branch may book only while the branch is open.
    // 20261231320000: or whoever has the reception desk of the branch open.
    sql(deskAccessSql());
    for (const signature of ['private.branch_administrator(uuid,uuid)', 'public._internal_booking_actor_allowed(uuid,uuid,uuid,uuid)']) installLiveFunction(sql, signature);
    installLiveFunction(sql, 'public.get_free_slots_service_day_v2(uuid,uuid,date,integer,integer,uuid)');
    sql(source('20261118100000_booking_service_staff_checks.sql'));
    sql(source('20261125110100_booking_requires_approved_business.sql'));
    // R25-10: the client cancellation cut-off; the inbox cancels as the trusted worker, without a JWT.
    sql(source('20261125150000_client_cancel_cutoff.sql'));
    // 20261231170000: a session cancels only its own booking. The file needs 20261231160000, which this chain has not.
    installCancelBooking(sql);
    // pg_cron is not installed here; besides the drops, 20261119020000 only schedules two cleanup jobs.
    sql("create schema cron; create function cron.schedule(text,text,text) returns bigint language sql as 'select 1::bigint';");
    sql(source('20261119020000_dead_functions_and_cleanup_jobs.sql'));
    sql(source('20261125120100_whatsapp_inbox_health_window.sql'));
    // 20261226090600: business refusals are PT409, not 40001 (PostgREST re-runs a 40001 transaction without end).
    applyMigrationFunctionsWhereExist(sql, '20261226090600_business_refusals_not_retryable.sql');
    applyTeamDeliveryRecipients(sql);
    // 20261231430000: the answers in the person's language.
    sql('create schema if not exists private;' + source('20261231430000_whatsapp_reply_language.sql'));
    // 20261231810000: a person is known by a confirmed number only.
    sql(source('20261231810000_whatsapp_commands_by_confirmed_number.sql'));
    const receiver='123456789';
    const incoming=(overrides={})=>({ receiver,message_id:'wamid.'+randomUUID(),sender:'+996555000000',
      provider_timestamp:new Date().toISOString(),message_type:'text',text:'подтвердить',command:'confirm',booking_number:null,payload_hash:'a'.repeat(64),...overrides });
    const receive=(message)=>`set role service_role; select receive_whatsapp_inbox('${receiver}',${quote(JSON.stringify([message]))}::jsonb);`;
    const call=statement=>sql('set role service_role; '+statement);
    const claim=()=>JSON.parse(call(`select row_to_json(i) from claim_whatsapp_inbox('${receiver}',1) i;`));
    const args=event=>`'${event.id}','${event.lease_token}'`;
    const processEvent=event=>JSON.parse(call(`select process_whatsapp_inbox(${args(event)},'${receiver}');`));
    const expireLease=event=>sql(`update whatsapp_inbox set lease_until=clock_timestamp()-interval '1 second' where id='${event.id}';`);
    const reset=()=>sql('truncate whatsapp_inbox; truncate bookings cascade;');
    const booking=(clientId=null,phone='+996555000000',status='hold')=>{
      const bookingId=randomUUID();
      sql(`insert into bookings(id,biz_id,branch_id,staff_id,service_id,client_id,client_phone,start_at,end_at,status,expires_at)
        values('${bookingId}','${biz}','${branch}','${staff}','${service}',${clientId?quote(clientId):'null'},${quote(phone)},
        now()+interval '2 days',now()+interval '2 days 30 minutes','${status}',now()+interval '5 minutes');`);
      return bookingId;
    };
    let message=incoming();
    const receipts=await Promise.all(Array.from({length:12},()=>asyncSql(receive(message))));
    assert.equal(receipts.reduce((sum,value)=>sum+Number(value),0),1,'concurrent receives persist once');
    assert.equal(sql('select count(*) from whatsapp_inbox;'),'1');
    expectFailure(receive({...message,payload_hash:'b'.repeat(64)}),/INBOX_PAYLOAD_CONFLICT/);
    expectFailure(receive({...message,receiver:'987'}),/INBOX_INVALID_INPUT/);
    const beforeBatch=sql('select count(*) from whatsapp_inbox;');
    expectFailure(`set role service_role; select receive_whatsapp_inbox('${receiver}',${quote(JSON.stringify([incoming(),incoming({sender:'invalid'})]))}::jsonb);`,/INBOX_INVALID_INPUT/);
    assert.equal(sql('select count(*) from whatsapp_inbox;'),beforeBatch,'one invalid member rolls back the entire batch');
    for(let n=0;n<11;n++)sql(receive(incoming()));
    const leases=(await Promise.all(Array.from({length:8},()=>asyncSql(`set role service_role; select id from claim_whatsapp_inbox('${receiver}',4);`))))
      .flatMap(value=>value.split('\n').filter(Boolean));
    assert.equal(leases.length,12);assert.equal(new Set(leases).size,12,'SKIP LOCKED disjoint claims');
    assert.equal(call("select count(*) from claim_whatsapp_inbox('987',4);"),'0','receiver-scoped claim');

    reset();let bookingId=booking();message=incoming();sql(receive(message));let event=claim();
    const parallelProcesses=await Promise.all(Array.from({length:8},()=>asyncSql(`set role service_role; select process_whatsapp_inbox(${args(event)},'${receiver}');`)));
    const confirmed=JSON.parse(parallelProcesses[0]);assert.equal(confirmed.outcome,'confirmed');
    parallelProcesses.forEach(result=>assert.deepEqual(JSON.parse(result),confirmed,'one immutable result under concurrent process retries'));
    assert.equal(sql(`select status from bookings where id='${bookingId}';`),'confirmed');
    assert.equal(sql(`select count(*) from booking_notification_outbox where booking_id='${bookingId}' and event_type='confirm';`),'1');
    assert.deepEqual(processEvent(event),confirmed,'lost process receipt replays immutable result, not transition');
    assert.equal(sql(`select count(*) from booking_notification_outbox where booking_id='${bookingId}' and event_type='confirm';`),'1');
    expectFailure(`set role service_role; select process_whatsapp_inbox(${args(event)},'987');`,/INBOX_INVALID_INPUT/);
    call(`select begin_whatsapp_inbox_reply(${args(event)});`);
    expectFailure(`set role service_role; select begin_whatsapp_inbox_reply(${args(event)});`,/INBOX_REPLY_NOT_SENDABLE/);
    expectFailure(`set role service_role; select fail_whatsapp_inbox(${args(event)},'retry','provider_outcome_unknown',0);`,/INBOX_UNSAFE_RETRY/);
    expireLease(event);
    assert.equal(call(`select count(*) from claim_whatsapp_inbox('${receiver}',4);`),'0');
    assert.equal(sql(`select status from whatsapp_inbox where id='${event.id}';`),'ambiguous','uncertain reply never resent');
    expectFailure(`set role service_role; select record_whatsapp_inbox_reply(${args(event)},'late');`,/INBOX_LEASE_LOST/);

    // Who the sender is: only the account that has confirmed the number.
    const cancelFrom=(reason,outcome,status)=>{
      reset();const own=booking(user,'+996999999999');sql(receive(incoming({command:'cancel',text:'отмена'})));
      assert.equal(processEvent(claim()).outcome,outcome,reason);
      assert.equal(sql(`select status from bookings where id='${own}';`),status,reason);
      return own;
    };
    sql(`update profiles set phone='+996555000000' where id='${user}';`);
    cancelFrom('a phone typed in a profile selects nobody','no_active_bookings','hold');
    sql(`update profiles set phone=null, whatsapp_phone='+996555000000' where id='${user}';`);
    cancelFrom('a WhatsApp number without the code selects nobody','no_active_bookings','hold');
    sql(`update profiles set whatsapp_verified=true where id='${user}';`);
    bookingId=cancelFrom('WhatsApp linked with a code, not the stale booking phone','cancelled','cancelled');
    assert.equal(sql(`select count(*) from booking_notification_outbox where booking_id='${bookingId}' and event_type='cancel';`),'1');
    sql(`update auth.users set phone='996555000000' where id='${other}';`);
    cancelFrom('an unconfirmed phone of a sign-in does not make it ambiguous','cancelled','cancelled');
    sql(`update auth.users set phone_confirmed_at=now() where id='${other}';`);
    cancelFrom('two accounts confirmed one number','identity_ambiguous','hold');
    sql(`update auth.users set deleted_at=now() where id='${other}';`);
    cancelFrom('a deleted account does not count','cancelled','cancelled');
    sql(`update auth.users set phone=null,phone_confirmed_at=null,deleted_at=null; update profiles set whatsapp_phone=null,whatsapp_verified=false;
      update auth.users set phone='996555000000' where id='${user}';`);
    cancelFrom('a phone of the sign-in nobody confirmed','no_active_bookings','hold');
    sql(`update auth.users set phone_confirmed_at=now() where id='${user}';`);
    cancelFrom('the confirmed phone of the sign-in','cancelled','cancelled');
    // The account's booking and one made without an account by the same number stand in one list; another account's never does.
    reset();booking(user,null);const guestToo=booking();const foreign=booking(other);
    sql(`update bookings set start_at=start_at+interval '1 day',end_at=end_at+interval '1 day' where id='${guestToo}';`);
    sql(receive(incoming({command:'cancel',text:'отмена 2',booking_number:2})));
    assert.equal(processEvent(claim()).outcome,'cancelled');
    assert.equal(sql(`select status from bookings where id='${guestToo}';`),'cancelled','a guest booking belongs to its number');
    sql(receive(incoming({command:'cancel',text:'отмена 2',booking_number:2})));
    assert.equal(processEvent(claim()).outcome,'booking_choice_required');
    assert.equal(sql(`select status from bookings where id='${foreign}';`),'hold');
    sql('update auth.users set phone=null,phone_confirmed_at=null;');

    reset();bookingId=booking(other);sql(receive(incoming({command:'cancel',text:'отмена'})));event=claim();
    assert.equal(processEvent(event).outcome,'no_active_bookings','guest phone cannot take over registered row');
    assert.equal(sql(`select status from bookings where id='${bookingId}';`),'hold');
    reset();bookingId=booking(null,'+996777000000');sql(receive(incoming()));event=claim();
    assert.equal(processEvent(event).outcome,'no_active_bookings','different sender cannot mutate');
    reset();bookingId=booking();sql(receive(incoming({booking_number:999})));event=claim();
    assert.equal(processEvent(event).outcome,'booking_choice_required');assert.equal(sql(`select status from bookings where id='${bookingId}';`),'hold');
    reset();bookingId=booking(null,'+996555000000','paid');sql(receive(incoming({command:'cancel',text:'отмена'})));event=claim();
    assert.equal(processEvent(event).outcome,'paid_requires_review');assert.equal(sql(`select status from bookings where id='${bookingId}';`),'paid');
    reset();bookingId=booking(null,'+996555000000','confirmed');sql(`insert into staff_shift_items(booking_id) values('${bookingId}');`);
    sql(receive(incoming({command:'cancel',text:'отмена'})));event=claim();
    assert.equal(processEvent(event).outcome,'financial_reversal_required');assert.equal(sql(`select status from bookings where id='${bookingId}';`),'confirmed');

    reset();bookingId=booking();sql(receive(incoming()));event=claim();
    // A failure while storing the receipt must roll back the real transition and notification trigger.
    sql(`create function fixture_fail_receipt() returns trigger language plpgsql as $$begin
      if new.command_receipt is not null then raise exception 'synthetic_receipt_failure'; end if; return new; end$$;
      create trigger fixture_receipt before update on whatsapp_inbox for each row execute function fixture_fail_receipt();`);
    expectFailure(`set role service_role; select process_whatsapp_inbox(${args(event)},'${receiver}');`,/synthetic_receipt_failure/);
    assert.equal(sql(`select status from bookings where id='${bookingId}';`),'hold');
    assert.equal(sql(`select count(*) from booking_notification_outbox where booking_id='${bookingId}' and event_type='confirm';`),'0');
    assert.equal(sql(`select count(*) from booking_notification_outbox where booking_id='${bookingId}' and event_type='hold';`),'1','pre-existing hold event remains unchanged');
    sql('drop trigger fixture_receipt on whatsapp_inbox; drop function fixture_fail_receipt();');
    assert.equal(processEvent(event).outcome,'confirmed');
    expireLease(event);const stale=event;event=claim();assert.notEqual(event.lease_token,stale.lease_token);
    expectFailure(`set role service_role; select begin_whatsapp_inbox_reply(${args(stale)});`,/INBOX_LEASE_LOST/);
    assert.equal(processEvent(event).outcome,'confirmed');call(`select begin_whatsapp_inbox_reply(${args(event)});`);
    call(`select fail_whatsapp_inbox(${args(event)},'retry','provider_rate_limited',1);`);
    sql(`update whatsapp_inbox set available_at=clock_timestamp()-interval '1 second' where id='${event.id}';`);
    event=claim();call(`select begin_whatsapp_inbox_reply(${args(event)});`);call(`select record_whatsapp_inbox_reply(${args(event)},'synthetic-provider-id');`);
    assert.equal(sql(`select status from whatsapp_inbox where id='${event.id}';`),'sent');
    sql(`update whatsapp_inbox set completed_at=clock_timestamp()-interval '31 days' where id='${event.id}';`);
    assert.equal(call('select prune_whatsapp_inbox(100);'),'1');
    assert.equal(sql(`select (sender is null and reply_payload is null and command_receipt is null)::text from whatsapp_inbox where id='${event.id}';`),'true');
    const retained=sql(`select message_id from whatsapp_inbox where id='${event.id}';`);
    sql(receive(incoming({message_id:retained,provider_timestamp:sql(`select to_char(provider_timestamp at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') from whatsapp_inbox where id='${event.id}';`)})));
    assert.equal(call(`select count(*) from claim_whatsapp_inbox('${receiver}',4);`),'0','pruned tombstone cannot reopen');

    reset();message=incoming();sql(receive(message));
    for(let attempt=1;attempt<=8;attempt++) {
      event=claim();assert.equal(event.attempts,attempt);
      call(`select fail_whatsapp_inbox(${args(event)},'retry','command_database_failed',0);`);
      sql('update whatsapp_inbox set available_at=clock_timestamp()-interval \'1 second\';');
    }
    assert.equal(sql('select status from whatsapp_inbox;'),'failed');assert.equal(call(`select count(*) from claim_whatsapp_inbox('${receiver}',4);`),'0');
    reset();sql(receive(incoming()));event=claim();sql(`update whatsapp_inbox set attempts=8 where id='${event.id}';`);expireLease(event);
    assert.equal(call(`select count(*) from claim_whatsapp_inbox('${receiver}',4);`),'0');assert.equal(sql('select status from whatsapp_inbox;'),'failed');
    reset();sql(receive(incoming({provider_timestamp:new Date(Date.now()-25*3600000).toISOString()})));
    assert.equal(sql('select status from whatsapp_inbox;'),'expired');
    reset();message=incoming();sql(`insert into whatsapp_messages(whatsapp_message_id,from_phone,message_type,message_timestamp,processed) values(${quote(message.message_id)},'${message.sender}','text',now(),false);`);
    sql(receive(message));assert.equal(sql('select status from whatsapp_inbox;'),'legacy_manual');
    assert.equal(call(`select count(*) from claim_whatsapp_inbox('${receiver}',4);`),'0','legacy processed=false never auto-replayed');
    reset();message=incoming();sql(receive(message));
    sql(`insert into whatsapp_messages(whatsapp_message_id,from_phone,message_type,message_timestamp,processed) values(${quote(message.message_id)},'${message.sender}','text',now(),false);`);
    assert.equal(call(`select count(*) from claim_whatsapp_inbox('${receiver}',4);`),'0','legacy row appearing after receive is quarantined at claim');
    assert.equal(sql('select status from whatsapp_inbox;'),'legacy_manual');
    reset();sql(receive(incoming()));sql("update whatsapp_inbox set created_at=clock_timestamp()-interval '31 days';");
    assert.equal(call('select prune_whatsapp_inbox(100);'),'1','daily retention can prune an abandoned queue while worker disabled');
    assert.equal(sql("select status||':'||(sender is null) from whatsapp_inbox;"),'expired:true');
    reset();sql(receive(incoming({command:'help',text:'помощь'})));
    sql("update whatsapp_inbox set available_at=clock_timestamp()-interval '10 minutes';");
    const health=()=>JSON.parse(call('select whatsapp_inbox_backlog_health();'));
    let counts=health();assert.deepEqual([counts.pending,counts.due,counts.processing,counts.failed,counts.ambiguous],[1,1,0,0,0]);
    assert(counts.oldest_due_age_seconds>=600 && Number.isFinite(counts.oldest_due_age_seconds));
    event=claim();counts=health();assert.deepEqual([counts.pending,counts.due,counts.processing],[0,0,1]);assert.equal(counts.oldest_due_age_seconds,0);
    expireLease(event);counts=health();assert.equal(counts.due,1);assert(counts.oldest_due_age_seconds<30,'expired lease age, not original queue age');
    event=claim();processEvent(event);call(`select begin_whatsapp_inbox_reply(${args(event)});`);expireLease(event);
    counts=health();assert.deepEqual([counts.due,counts.failed,counts.ambiguous],[0,1,1],'uncertain processing is visible before recovery claim');
    sql(receive(incoming({provider_timestamp:new Date(Date.now()-25*3600000).toISOString()})));
    counts=health();assert.equal(counts.failed,2,'expired input needs attention');
    sql("update whatsapp_inbox set completed_at=clock_timestamp()-interval '25 hours' where status='expired';");
    counts=health();assert.deepEqual([counts.failed,counts.ambiguous],[1,1],'terminal rows older than 24 hours leave health; the stuck live reply stays (R25-14)');
    for(const role of ['anon','authenticated']) {
      for(const statement of ['select * from whatsapp_inbox',`select receive_whatsapp_inbox('${receiver}','[]')`,`select claim_whatsapp_inbox('${receiver}',1)`,
        `select process_whatsapp_inbox(${args(event)},'${receiver}')`,`select begin_whatsapp_inbox_reply(${args(event)})`,`select prune_whatsapp_inbox(100)`,'select whatsapp_inbox_backlog_health()'])
        expectFailure(`set role ${role}; ${statement};`,/permission denied/);
    }
    expectFailure("set role service_role; update whatsapp_inbox set status='sent';",/permission denied/);
    // 20261201090000 adds the guest limits and the horizon to create_confirmed_booking; test-guest-booking-limits-isolated covers them.
    sql(source('20261201090000_guest_booking_limits.sql'));
    sql(source('20261202090000_drop_legacy_create_confirmed_booking.sql'));
    // 20261205090000 makes the booking and slot commands leave out masters over the plan limit. This
    // suite has no billing tables: billing_launched() is a stub that says "not launched", the state in
    // which nothing is hidden (test-billing-isolated and tests_critical_scenarios.sql cover the rule).
    sql(`create schema if not exists private; create function private.billing_launched() returns boolean language sql stable security definer set search_path = pg_catalog, public as 'select false'; revoke all on function private.billing_launched() from public;`);
    sql(source('20261205090000_billing_over_limit_staff_offline.sql')); sql(source('20261205090100_billing_over_limit_booking_refusal.sql'));
    sql(source('20261231260000_guest_booking_language.sql'));
    sql(source('20261213090100_walk_in_queue_notifications.sql'));
    // 20261231690000: the messages of a visit follow it when only its time was cut.
    installLiveFunction(sql, 'public.booking_notification_enqueue_trigger()');
    // 20261231280000: no reminder for a visit on a day its master does not work.
    installLiveFunction(sql, 'public.enqueue_booking_reminders(integer)');
    // 20261231200000: the worker claims one event of a master's request right away.
    installLiveFunction(sql, 'public.claim_booking_notification(uuid,integer)');
    // 20261231790000: the queue also tells the master that the client is at the salon.
    installLiveFunction(sql, 'public.walk_in_queue_skip_reason(uuid)');
    applyMigrationFunctionsWhereExist(sql, '20261226090600_business_refusals_not_retryable.sql');
    applyTeamDeliveryRecipients(sql);
    // The ranking of masters kept online follows the latest migration, and a closed shift ends the day (20261231740000).
    installOnlineRules(sql);
    // 20261231290000: the commands also write who booked, into the history this suite does not have (the full-chain probe covers it).
    // Last: nothing is booked after it.
    installClientBooking(sql);
    installLiveFunction(sql, 'public.create_internal_booking_request(uuid,jsonb,uuid)');
    await assertLiveFunctions(sql, { suite: 'test-whatsapp-inbox-isolated.cjs', stubs: {
      'private.billing_launched()': { reason: 'tariffs not launched: the suite has no billing tables (billing_settings)', skip: ['body'] },
    } });
    console.log('PASS isolated WhatsApp inbox: concurrent receive/claim, receiver/phone ownership, real protected confirm/cancel + transactional outbox and receipt rollback, immutable replay, invalid choice, paid review, lease fencing, ambiguous replies, bounded retries, tombstone retention, legacy quarantine and ACL. No provider calls.');
  } finally {
    // Only this run's UUID-named disposable container is removed.
    if(/^kezek-whatsapp-inbox-[0-9a-f-]{36}$/.test(name))run(['rm','-f','-v',name],undefined,true);
  }
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
