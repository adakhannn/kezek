// Integration fixture for 20261201090000_guest_booking_limits (security package 1). A disposable
// PostgreSQL with the live booking commands (the migration chain of test-booking-requests-isolated)
// shows that create_confirmed_booking refuses
//   * a third future active guest booking of one phone in one business (GUEST_PHONE_BUSINESS_LIMIT),
//   * a fourth guest booking created by one phone in one day across businesses (GUEST_PHONE_DAILY_LIMIT),
//   * the 51st guest booking created in one business in one day (GUEST_BUSINESS_DAILY_LIMIT),
//   * an implausible guest phone (INVALID_GUEST_PHONE) and a visit after today + 60 days in the
//     business time zone (BOOKING_TOO_FAR_AHEAD, guests and clients), as does a client reschedule;
// that phones are compared in E.164 whatever their spelling and stored normalised; that parallel
// requests cannot exceed a limit (phone and business advisory locks); that a committed request still
// replays after a limit is reached; that clients and walk-ins entered by the business (source stays
// non-guest) are not counted as guests, and that bookings created by the
// business (create_internal_booking_request) are exempt from the horizon; and that client roles cannot
// call the new functions. Synthetic records only, no network, no project data.
const { spawnSync, spawn } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const path = require('node:path');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { applyMigrationFunctionsWhereExist, applyTeamDeliveryRecipients, assertLiveFunctions, installCancelBooking, installClientBooking, installLiveFunction, installOnlineRules,
  SUPABASE_DEFAULT_PRIVILEGES, withoutOldScheduleTables } = require('./lib/live-schema.cjs');
const { deskAccessSql } = require('./lib/reception-desk-access.cjs');

const root = path.resolve(__dirname, '..');
const name = 'kezek-guest-limits-' + randomUUID();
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
const source = filename => readFileSync(path.join(root, 'supabase/migrations', filename), 'utf8').replace(/\r\n/g, '\n');
const baseline = source('20261009110000_prod_baseline.sql');
// A function as the prod baseline had it: the predecessor the migrations under test replace.
const baselineFunction = fn => {
  const marker = `CREATE OR REPLACE FUNCTION "public"."${fn}"(`;
  const start = baseline.indexOf(marker);
  assert(start >= 0 && baseline.indexOf(marker, start + 1) < 0, fn);
  const owner = baseline.indexOf('\nALTER FUNCTION ', start) + 1;
  const identity = baseline.slice(owner + 'ALTER FUNCTION '.length, baseline.indexOf(' OWNER TO ', owner));
  const acl = baseline.split('\n').filter(line => /^(GRANT|REVOKE) ALL ON FUNCTION /.test(line) && line.includes(` ON FUNCTION ${identity} `));
  return [baseline.slice(start, baseline.indexOf(';\n', owner) + 1), ...acl].join('\n');
};
const quote = value => "'" + String(value).replaceAll("'", "''") + "'";
const expectFailure = (statement, pattern) => {
  const result = run(psqlArgs, statement, true);
  assert.notEqual(result.status, 0, 'statement must fail: ' + statement.slice(0, 160));
  assert.match(result.stderr, pattern);
};

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const user = id(1), other = id(2), owner = id(3);
// Business n (1..6): branch 10n, service 20n, staff 30n + k (k = 0..5).
const biz = n => id(1000 + n);
const branch = n => id(1100 + n);
const service = n => id(1200 + n);
const staff = (n, k = 0) => id(1300 + n * 10 + k);
const secret = 'c'.repeat(64);

// A start `days` business days from today at `hour`:00 Asia/Bishkek (UTC+6, no DST).
const localToday = (() => { const d = new Date(Date.now() + 6 * 3600000); return [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()]; })();
const at = (days, hour = 10, minute = 0) => new Date(Date.UTC(localToday[0], localToday[1], localToday[2] + days, hour - 6, minute)).toISOString();

const guestPayload = (n, phone, start, k = 0) => ({
  biz_id: biz(n), branch_id: branch(n), staff_id: staff(n, k), service_id: service(n), start_at: start,
  client_name: 'Synthetic Guest', client_phone: phone, client_email: null,
});
const command = (requestId, input, guest = true, actor = user) =>
  `set role service_role; select create_confirmed_booking(${quote(requestId)},${quote(JSON.stringify(input))}::jsonb,` +
  `${guest ? quote(secret) : 'null'},${guest ? 'null' : quote(actor)});`;
const book = (input, guest = true, actor = user) => JSON.parse(sql(command(randomUUID(), input, guest, actor))).booking_id;

(async () => {
  try {
    run(['image', 'inspect', POSTGRES_IMAGE]);
    run(['run', '-d', '--name', name, '--network', 'none', '--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', POSTGRES_IMAGE]);
    let ready = false;
    for (let i = 0; i < 80; i++) {
      const logs = run(['logs', name], undefined, true);
      if ((logs.stdout + logs.stderr).includes('PostgreSQL init process complete') &&
        run(['exec', name, 'pg_isready', '-U', 'postgres'], undefined, true).status === 0) { ready = true; break; }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert(ready, 'disposable Postgres startup');

    // The schema of test-booking-requests-isolated, plus businesses.tz.
    sql(`
      create role anon; create role authenticated; create role service_role bypassrls;
      ${SUPABASE_DEFAULT_PRIVILEGES}
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create table auth.users(id uuid primary key, email text, phone text, raw_user_meta_data jsonb default '{}');
      create table profiles(id uuid primary key references auth.users, full_name text, phone text, whatsapp_phone text, whatsapp_verified boolean default false);
      create table businesses(id uuid primary key,owner_id uuid,is_approved boolean default true,tz text default 'Asia/Bishkek');
      create table branches(id uuid primary key, biz_id uuid references businesses, is_active boolean default true);
      create table staff(id uuid primary key, biz_id uuid references businesses, branch_id uuid references branches, is_active boolean default true,user_id uuid,full_name text);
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
      -- Schedule availability is not tested here: every requested time is inside working hours.
      create function schedule_contains_booking(p_staff uuid,p_branch uuid,p_start timestamptz,p_end timestamptz) returns boolean
        language plpgsql stable security definer set search_path=public as $$begin return true; end$$;
      revoke all on function schedule_contains_booking(uuid,uuid,timestamptz,timestamptz) from public;
      revoke all on function schedule_contains_booking(uuid,uuid,timestamptz,timestamptz) from anon,authenticated;
      grant execute on function schedule_contains_booking(uuid,uuid,timestamptz,timestamptz) to service_role;
      insert into auth.users(id,email) values('${user}','one@example.invalid'),('${other}','two@example.invalid');
      insert into profiles(id,full_name) values('${user}','Synthetic One'),('${other}','Synthetic Two');
      ${[1, 2, 3, 4, 5, 6, 7].map(n => `
      insert into businesses(id,owner_id) values('${biz(n)}','${owner}');
      insert into branches(id,biz_id) values('${branch(n)}','${biz(n)}');
      insert into services(id,biz_id,branch_id,duration_min) values('${service(n)}','${biz(n)}','${branch(n)}',30);
      insert into staff(id,biz_id,branch_id) select ('00000000-0000-4000-8000-' || lpad((1300 + ${n} * 10 + k)::text, 12, '0'))::uuid,
        '${biz(n)}','${branch(n)}' from generate_series(0,5) k;`).join('')}
    `);
    for (const predecessor of ['hold_slot', 'hold_complex_slot', 'hold_slot_guest', 'hold_complex_slot_guest', 'confirm_booking', 'cancel_booking',
      'booking_view_public']) sql(baselineFunction(predecessor));
    // The slots function of the old hours: 20261110140000 names it, 20261231620000 dropped it with its tables.
    sql(withoutOldScheduleTables(baselineFunction('get_free_slots_service_day')));
    sql(source('20261110090000_booking_notification_outbox.sql'));
    sql(source('20261110101000_atomic_booking_requests.sql'));
    for (const signature of ['public.finance_is_platform_admin(uuid)', 'public.finance_can_manage_business(uuid,uuid)',
      'public.is_super_admin()', 'public.has_branch_admin(uuid)']) installLiveFunction(sql, signature);
    sql(source('20261110123000_service_only_booking_commands.sql'));
    installLiveFunction(sql, 'public.get_free_slots_service_day_v2(uuid,uuid,date,integer,integer,uuid)');
    sql(source('20261118100000_booking_service_staff_checks.sql'));
    sql(source('20261125110100_booking_requires_approved_business.sql'));
    sql(source('20261125150000_client_cancel_cutoff.sql'));
    // 20261231170000: a session cancels only its own booking. The file needs 20261231160000, which this chain has not.
    installCancelBooking(sql);
    sql(source('20261125150100_client_reschedule.sql'));
    sql(source('20261110133000_internal_booking_requests.sql'));
    // 20261231300000: an administrator of a branch may book only while the branch is open.
    // 20261231320000: or whoever has the reception desk of the branch open.
    sql(deskAccessSql());
    for (const signature of ['private.branch_administrator(uuid,uuid)', 'public._internal_booking_actor_allowed(uuid,uuid,uuid,uuid)']) installLiveFunction(sql, signature);
    sql(source('20261110140000_booking_legacy_surface.sql'));
    sql('drop function get_free_slots_service_day(uuid,uuid,date,integer,integer,text);');
    sql("create schema cron; create function cron.schedule(text,text,text) returns bigint language sql as 'select 1::bigint';");
    sql(source('20261119020000_dead_functions_and_cleanup_jobs.sql'));
    const migration = source('20261201090000_guest_booking_limits.sql');
    sql(migration);

    // Phone normalisation: E.164 whatever the spelling; +996 needs exactly 9 national digits.
    const normalized = phone => sql(`select coalesce(normalize_booking_phone(${quote(phone)}), 'NULL');`);
    for (const [input, expected] of [
      ['+996 555 12-34-56', '+996555123456'], ['996555123456', '+996555123456'], ['0555123456', '+996555123456'],
      ['555123456', '+996555123456'], ['00996555123456', '+996555123456'], ['+1 (202) 555-0143', '+12025550143'],
      ['+7 701 123 4567', '+77011234567'], ['+99655512345', 'NULL'], ['+9965551234567', 'NULL'], ['+0123456789', 'NULL'],
      ['+1234567', 'NULL'], ['+1234567890123456', 'NULL'], ['test', 'NULL'], ['', 'NULL'], ['call 0555123456', 'NULL'],
    ]) assert.equal(normalized(input), expected, input);
    assert.equal(sql('select booking_horizon_days();'), '60');

    // INVALID_GUEST_PHONE leaves no booking and no receipt.
    for (const phone of ['+99655512345', 'not a phone']) {
      const requestId = randomUUID();
      expectFailure(command(requestId, guestPayload(1, phone, at(1, 9))), /INVALID_GUEST_PHONE/);
      assert.equal(sql(`select count(*) from booking_creation_requests where request_id='${requestId}';`), '0');
    }

    // Horizon: today + 60 (business day) is bookable, today + 61 is not; guests and clients alike.
    const lastDay = book(guestPayload(6, '+996700000001', at(60, 10)));
    assert.ok(lastDay);
    const tooFarRequest = randomUUID();
    expectFailure(command(tooFarRequest, guestPayload(6, '+996700000002', at(61, 10))), /BOOKING_TOO_FAR_AHEAD/);
    assert.equal(sql(`select count(*) from booking_creation_requests where request_id='${tooFarRequest}';`), '0');
    // 01:00 local on day 61 is still day 61, although it is day 60 in UTC.
    expectFailure(command(randomUUID(), guestPayload(6, '+996700000002', at(61, 1))), /BOOKING_TOO_FAR_AHEAD/);
    expectFailure(command(randomUUID(), { ...guestPayload(6, null, at(61, 12), 1), client_phone: undefined }, false), /BOOKING_TOO_FAR_AHEAD/);
    const clientBooking = book({ ...guestPayload(6, null, at(5, 12), 1) }, false);
    // A client reschedule obeys the same horizon.
    const reschedule = (bookingId, start) => `set role service_role; select reschedule_booking_request('${randomUUID()}','${bookingId}','${start}'::timestamptz,'${user}');`;
    expectFailure(reschedule(clientBooking, at(61, 12)), /BOOKING_TOO_FAR_AHEAD/);
    assert.equal(JSON.parse(sql(reschedule(clientBooking, at(59, 12)))).rescheduled, true);
    // Bookings created by the business are exempt: the owner plans a regular client half a year ahead.
    const internal = JSON.parse(sql(`set role service_role; select create_internal_booking_request('${randomUUID()}',${quote(JSON.stringify({
      mode: 'simple', biz_id: biz(6), branch_id: branch(6), staff_id: staff(6, 2), service_id: service(6), start_at: at(180, 10),
      duration_min: 30, client_id: null, client_name: 'Regular client', client_phone: '+996700000003',
    }))}::jsonb,'${owner}');`));
    assert.equal(internal.confirmed, true, 'the business may book beyond the horizon');

    // Per phone per business: two future active guest bookings, whatever the phone's spelling.
    const phoneA = '+996555100001';
    const firstRequest = randomUUID();
    const firstPayload = guestPayload(1, '0555 100 001', at(2, 10));
    const firstReceipt = JSON.parse(sql(command(firstRequest, firstPayload)));
    assert.equal(sql(`select client_phone from bookings where id='${firstReceipt.booking_id}';`), phoneA, 'the guest phone is stored in E.164');
    book(guestPayload(1, '996555100001', at(3, 10)));
    const thirdRequest = randomUUID();
    expectFailure(command(thirdRequest, guestPayload(1, phoneA, at(4, 10))), /GUEST_PHONE_BUSINESS_LIMIT/);
    assert.equal(sql(`select count(*) from booking_creation_requests where request_id='${thirdRequest}';`), '0', 'a refused booking leaves no receipt');
    // A replay of a committed request still answers after the limit is reached.
    assert.deepEqual(JSON.parse(sql(command(firstRequest, firstPayload))), firstReceipt);
    // Another business: the third booking of the day is still allowed; the fourth anywhere is not.
    book(guestPayload(2, phoneA, at(2, 10)));
    expectFailure(command(randomUUID(), guestPayload(3, phoneA, at(2, 10))), /GUEST_PHONE_DAILY_LIMIT/);
    // Cancelling frees the business slot but not the day's allowance.
    sql(`update bookings set status='cancelled' where id='${firstReceipt.booking_id}';`);
    expectFailure(command(randomUUID(), guestPayload(1, phoneA, at(4, 10))), /GUEST_PHONE_DAILY_LIMIT/);

    // Past visits, cancelled ones and expired holds do not count against the business limit;
    // bookings created yesterday do not count against the day.
    const phoneB = '+996555100002';
    sql(`insert into bookings(biz_id,branch_id,staff_id,service_id,client_phone,start_at,end_at,status,expires_at,created_at,source) values
      ('${biz(1)}','${branch(1)}','${staff(1, 3)}','${service(1)}','${phoneB}',now()-interval '2 hours',now()-interval '90 minutes','confirmed',null,now()-interval '2 days','guest'),
      ('${biz(1)}','${branch(1)}','${staff(1, 3)}','${service(1)}','${phoneB}',now()+interval '3 days',now()+interval '3 days 30 minutes','cancelled',null,now()-interval '2 days','guest'),
      ('${biz(1)}','${branch(1)}','${staff(1, 3)}','${service(1)}','${phoneB}',now()+interval '4 days',now()+interval '4 days 30 minutes','hold',now()-interval '1 minute',now()-interval '2 days','guest'),
      ('${biz(2)}','${branch(2)}','${staff(2, 3)}','${service(2)}','${phoneB}',now()+interval '5 days',now()+interval '5 days 30 minutes','confirmed',null,
        (date_trunc('day', now() at time zone 'Asia/Bishkek') at time zone 'Asia/Bishkek') - interval '1 minute','guest');`);
    book(guestPayload(1, phoneB, at(6, 10, 30), 3));
    book(guestPayload(1, phoneB, at(7, 10, 30), 3));
    book(guestPayload(3, phoneB, at(6, 10, 30), 3));
    expectFailure(command(randomUUID(), guestPayload(4, phoneB, at(6, 10, 30), 3)), /GUEST_PHONE_DAILY_LIMIT/);

    // Concurrency, one phone: six parallel requests for six masters of one business; two win.
    const phoneC = '+996555100003';
    const sameBusiness = await Promise.allSettled([0, 1, 2, 3, 4, 5].map(k =>
      asyncSql(command(randomUUID(), guestPayload(4, phoneC, at(8, 11), k)))));
    assert.equal(sameBusiness.filter(result => result.status === 'fulfilled').length, 2, 'exactly two bookings of one phone in one business');
    assert.equal(sameBusiness.filter(result => result.status === 'rejected' && /GUEST_PHONE_BUSINESS_LIMIT/.test(result.reason.message)).length, 4);

    // Per business per day: 50 guest bookings; parallel requests near the limit cannot exceed it.
    sql(`insert into bookings(biz_id,branch_id,staff_id,service_id,client_phone,start_at,end_at,status,source)
      select '${biz(5)}','${branch(5)}','${staff(5, 5)}','${service(5)}','+99677' || lpad(g::text, 7, '0'),
        now() + interval '20 days' + g * interval '1 hour', now() + interval '20 days' + g * interval '1 hour' + interval '30 minutes', 'confirmed', 'guest'
      from generate_series(1, 47) g;`);
    // Yesterday's guest bookings of the business are not today's.
    sql(`insert into bookings(biz_id,branch_id,staff_id,service_id,client_phone,start_at,end_at,status,created_at,source)
      select '${biz(5)}','${branch(5)}','${staff(5, 5)}','${service(5)}','+99678' || lpad(g::text, 7, '0'),
        now() + interval '30 days' + g * interval '1 hour', now() + interval '30 days' + g * interval '1 hour' + interval '30 minutes', 'confirmed',
        (date_trunc('day', now() at time zone 'Asia/Bishkek') at time zone 'Asia/Bishkek') - interval '1 minute', 'guest'
      from generate_series(1, 20) g;`);
    book(guestPayload(5, '+996555200000', at(9, 10), 0));
    const busyDay = await Promise.allSettled([0, 1, 2, 3, 4, 5].map(k =>
      asyncSql(command(randomUUID(), guestPayload(5, `+99655520000${k + 1}`, at(10, 10), k)))));
    assert.equal(busyDay.filter(result => result.status === 'fulfilled').length, 2, '50 guest bookings per business per day');
    assert.equal(busyDay.filter(result => result.status === 'rejected' && /GUEST_BUSINESS_DAILY_LIMIT/.test(result.reason.message)).length, 4);
    assert.equal(sql(`select count(*) from bookings where biz_id='${biz(5)}' and client_id is null and source='guest' and created_at >= date_trunc('day', now() at time zone 'Asia/Bishkek') at time zone 'Asia/Bishkek';`), '50');
    // Clients with an account are not guests: the business still takes their bookings.
    assert.ok(book(guestPayload(5, null, at(11, 10), 1), false));

    // Only the public guest path is limited (source 'guest'). Bookings the business enters for walk-ins
    // and clients without an account (create_internal_booking_request) have no client either, but
    // consume no guest allowance: 55 walk-ins today, three of them a regular client's phone with future
    // visits, leave the salon and that phone their whole online guest allowance.
    const phoneW = '+996555300000';
    const internalInput = (k, start, phone) => ({ mode: 'simple', biz_id: biz(7), branch_id: branch(7), staff_id: staff(7, k),
      service_id: service(7), start_at: start, duration_min: 30, client_id: null, client_name: 'Walk-in', client_phone: phone });
    sql(Array.from({ length: 55 }, (_, i) => {
      const phone = i < 3 ? phoneW : `+99670${String(i).padStart(7, '0')}`;
      const input = internalInput(i % 5, at(2 + Math.floor(i / 5), 9), phone);
      return `set role service_role; select create_internal_booking_request('${randomUUID()}',${quote(JSON.stringify(input))}::jsonb,'${owner}');`;
    }).join('\n'));
    const todayStart = "date_trunc('day', now() at time zone 'Asia/Bishkek') at time zone 'Asia/Bishkek'";
    assert.equal(sql(`select count(*)||':'||count(*) filter (where source = 'guest') from bookings
      where biz_id='${biz(7)}' and client_id is null and created_at >= ${todayStart};`), '55:0', 'walk-ins are not guest bookings');
    assert.equal(sql(`select count(*) from bookings where client_phone='${phoneW}' and start_at > now();`), '3');
    // The phone with three business-entered future visits books online twice there and once elsewhere.
    const onlineFirst = book(guestPayload(7, phoneW, at(20, 10), 5));
    book(guestPayload(7, phoneW, at(21, 10), 5));
    book(guestPayload(6, phoneW, at(20, 12), 3));
    assert.equal(sql(`select source from bookings where id='${onlineFirst}';`), 'guest', 'the public guest path marks its bookings');
    // Only now do the guest limits bite, counting the guest bookings alone.
    expectFailure(command(randomUUID(), guestPayload(7, phoneW, at(22, 10), 5)), /GUEST_PHONE_BUSINESS_LIMIT/);
    expectFailure(command(randomUUID(), guestPayload(6, phoneW, at(22, 12), 3)), /GUEST_PHONE_DAILY_LIMIT/);
    // The salon with 55 walk-ins today still takes other guests online.
    assert.ok(book(guestPayload(7, '+996555300001', at(23, 10), 5)));

    // Only the booking commands use the helpers; client roles reach none of the new functions.
    for (const role of ['anon', 'authenticated']) {
      for (const signature of ['booking_horizon_days()', 'normalize_booking_phone(text)', 'assert_booking_within_horizon(uuid,timestamptz)',
        'assert_guest_booking_limits(uuid,text)', 'create_confirmed_booking(uuid,jsonb,text,uuid)', 'reschedule_booking_request(uuid,uuid,timestamptz,uuid)']) {
        assert.equal(sql(`select has_function_privilege('${role}',${quote(signature)},'execute');`), 'f', `${role} ${signature}`);
      }
      expectFailure(`set role ${role}; select assert_guest_booking_limits('${biz(1)}','+996555100009');`, /permission denied/);
    }
    for (const signature of ['assert_booking_within_horizon(uuid,timestamptz)', 'assert_guest_booking_limits(uuid,text)']) {
      assert.equal(sql(`select has_function_privilege('service_role',${quote(signature)},'execute');`), 'f', `service_role ${signature} is command-only`);
    }

    // A re-run of the migration is refused by the existing helpers (create function): nothing is half-applied.
    expectFailure(migration, /already exists/);

    // 20261202090000 drops the three-argument overload (no guest limits, unused); the four-argument
    // command keeps its service_role-only grant.
    sql(source('20261202090000_drop_legacy_create_confirmed_booking.sql'));
    assert.equal(sql("select to_regprocedure('public.create_confirmed_booking(uuid,jsonb,text)') is null;"), 't', 'legacy overload dropped');
    assert.equal(sql("select has_function_privilege('service_role','create_confirmed_booking(uuid,jsonb,text,uuid)','execute');"), 't');
    // The limits still hold once only the four-argument command remains.
    expectFailure(command(randomUUID(), guestPayload(1, phoneA, at(4, 10))), /GUEST_PHONE_DAILY_LIMIT/);

    // 20261205090000 makes the booking and slot commands leave out masters over the plan limit. This
    // suite has no billing tables: billing_launched() is a stub that says "not launched", the state in
    // which nothing is hidden (test-billing-isolated and tests_critical_scenarios.sql cover the rule).
    sql(`create schema if not exists private; create function private.billing_launched() returns boolean language sql stable security definer set search_path = pg_catalog, public as 'select false'; revoke all on function private.billing_launched() from public;`);
    sql(source('20261205090000_billing_over_limit_staff_offline.sql')); sql(source('20261205090100_billing_over_limit_booking_refusal.sql'));
    sql(source('20261231260000_guest_booking_language.sql'));
    // Walk-in bookings: no ordinary confirm/cancel, no client reschedule (the full-chain walk-in test covers them).
    sql(source('20261213090100_walk_in_queue_notifications.sql'));
    // 20261231690000: the messages of a visit follow it when only its time was cut.
    installLiveFunction(sql, 'public.booking_notification_enqueue_trigger()');
    // 20261231280000: no reminder for a visit on a day its master does not work.
    installLiveFunction(sql, 'public.enqueue_booking_reminders(integer)');
    // 20261231200000: the worker claims one event of a master's request right away.
    installLiveFunction(sql, 'public.claim_booking_notification(uuid,integer)');
    // 20261231790000: the queue also tells the master that the client is at the salon.
    installLiveFunction(sql, 'public.walk_in_queue_skip_reason(uuid)');
    // 20261226090600: business refusals are PT409, not 40001 (PostgREST re-runs a 40001 transaction without end).
    applyMigrationFunctionsWhereExist(sql, '20261226090600_business_refusals_not_retryable.sql');
    // The ranking of masters kept online follows the latest migration, and a closed shift ends the day (20261231740000).
    installOnlineRules(sql);
    applyTeamDeliveryRecipients(sql);
    // 20261231290000: the commands also write who booked, into the history this suite does not have (the full-chain probe covers it).
    // 20261231670000: a signed-in client books with a number the business can call.
    installLiveFunction(sql, 'private.client_contact_phone(uuid)');
    installClientBooking(sql);
    // 20261231380000: a signed-in client books for someone else; the history call is a stub for these bookings only.
    sql(`alter table public.bookings add column if not exists for_other boolean not null default false;
      create function private.booking_created_event(uuid, uuid, text, boolean) returns void language sql as 'select';`);
    {
      const forOther = { ...guestPayload(6, phoneA, at(20), 5), visitor_name: '  Айша   апа ' };
      const request = '00000000-0000-4000-8000-0000000f0001';
      const made = JSON.parse(sql(command(request, forOther, false)));
      const read = bookingId => sql(`select client_id || '|' || client_name || '|' || for_other from public.bookings where id = '${bookingId}';`);
      assert.equal(read(made.booking_id), `${user}|Айша апа|true`, 'the booking is the booker\'s, the name is the visitor\'s');
      assert.deepEqual(JSON.parse(sql(command(request, { ...forOther, visitor_name: 'Айша апа' }, false))), made, 'the same name is the same request');
      expectFailure(command(request, { ...forOther, visitor_name: 'Бермет' }, false), /BOOKING_REQUEST_CONFLICT/);
      for (const bad of ['', '   ', 'x'.repeat(61), '+996555000111', '<b>A</b>', 5]) {
        expectFailure(command(randomUUID(), { ...forOther, start_at: at(21), visitor_name: bad }, false), /INVALID_BOOKING_REQUEST/);
      }
      const own = JSON.parse(sql(command(randomUUID(), { ...forOther, start_at: at(22), visitor_name: null }, false)));
      assert.match(read(own.booking_id), /\|false$/, 'no name: the client books for themselves');
      // The number typed above is in the empty profile now; another account without one is refused until it gives one, and the
      // refused request may be sent again with it (scripts/sql/probe-client-phone.sql covers the rest on the full chain).
      const phoneOf = (table, key) => sql(`select ${table === 'profiles' ? 'phone' : 'client_phone'} from public.${table} where id = '${key}';`);
      assert.equal(phoneOf('profiles', user), phoneA);
      const again = '00000000-0000-4000-8000-0000000f0002';
      const { client_phone: _phone, visitor_name: _visitor, ...noPhone } = { ...forOther, start_at: at(23) };
      expectFailure(command(again, noPhone, false, other), /CLIENT_PHONE_REQUIRED/);
      expectFailure(command(again, { ...noPhone, client_phone: '12' }, false, other), /INVALID_CLIENT_PHONE/);
      const withPhone = JSON.parse(sql(command(again, { ...noPhone, client_phone: phoneB }, false, other)));
      assert.deepEqual([phoneOf('bookings', withPhone.booking_id), phoneOf('profiles', other)], [phoneB, phoneB]);
      assert.deepEqual(JSON.parse(sql(command(again, noPhone, false, other))), withPhone, 'the answer that was lost: the same booking');
      const next = JSON.parse(sql(command(randomUUID(), { ...noPhone, start_at: at(24) }, false, other)));
      assert.equal(phoneOf('bookings', next.booking_id), phoneB, 'the next booking has it already');
      sql('drop function private.booking_created_event(uuid, uuid, text, boolean);');
    }
    installLiveFunction(sql, 'public.create_internal_booking_request(uuid,jsonb,uuid)');
    await assertLiveFunctions(sql, { suite: 'test-guest-booking-limits-isolated.cjs', stubs: {
      'private.billing_launched()': { reason: 'tariffs not launched: the suite has no billing tables (billing_settings)', skip: ['body'] },
      'public.schedule_contains_booking(uuid,uuid,timestamp with time zone,timestamp with time zone)': {
        reason: 'synthetic schedule: every requested time is inside working hours; the explicit schedule tables are outside this suite',
        skip: ['body'],
      },
    } });
    console.log('PASS guest booking limits: E.164 phone normalisation; invalid phone; 60-day horizon in the business time zone for guests, clients and reschedule, business-created bookings exempt; 2 future active per phone per business, 3 per phone per day, 50 per business per day; cancelled/past/expired/yesterday rows; parallel requests serialised; replay after the limit; clients and business-entered walk-ins (55 a day, a phone with 3 future visits) not counted; client roles denied.');
  } finally {
    if (/^kezek-guest-limits-[0-9a-f-]{36}$/.test(name)) run(['rm', '-f', '-v', name], undefined, true);
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
