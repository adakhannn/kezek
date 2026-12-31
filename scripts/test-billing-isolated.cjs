// Integration fixture for 20261203090000_billing_tariffs (tariffs v1, docs/billing/TARIFFS.md). A disposable
// PostgreSQL with the tables the billing functions read shows that
//   * before launch nothing is limited (staff, WhatsApp, features) and no invoice is issued;
//   * launch_billing is idempotent and gives every existing business a 90-day Salon trial, and a business
//     approved after launch gets its one 14-day trial;
//   * the active-master limit holds on every path: insert and reactivation as service_role and as the definer
//     approve_staff_application, and two parallel requests for the last place;
//   * the branch limit is the larger of the manual businesses.branch_limit and the plan's;
//   * invoice numbers are gapless under concurrency and a refused issue consumes no number; invoices,
//     payments and the audit log cannot be rewritten or deleted;
//   * confirming a payment applies the period rules (new from confirmation, renewal from the period end,
//     upgrade with the remaining days converted by price), rejection and refunds;
//   * the daily tick moves trials, unpaid periods, grace periods and cancelled renewals, applies a pending
//     downgrade, issues one renewal invoice per period and queues each reminder once;
//   * the WhatsApp allowance counts this month's deliveries of the business, not failed ones;
//   * the AI quotas in the entitlements (20261231110000) are the effective ones: prelaunch 50 / 100, a trial the smaller
//     of the plan and the trial value, a plan its own (Start 10 / 0, Studio 100 / 200); used counts reserved and answered
//     questions of this month and is capped at the quota; the super-admin edits the four AI plan fields and the eight
//     prelaunch / trial settings, unknown keys and out-of-range values are refused, and the next read shows the change;
//     ai_state says what the reserve functions would answer without amounts: off for a quota or cost cap of 0 (the
//     limit then reads 0), quota when used up, cost_cap when the month's spend reached the cap with questions left;
//   * client roles reach no billing table or function.
// Synthetic records only, no network, no project data.
const { spawnSync, spawn } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const path = require('node:path');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { assertLiveFunctions, installLiveFunction, installOnlineRules } = require('./lib/live-schema.cjs');

const root = path.resolve(__dirname, '..');
const name = 'kezek-billing-' + randomUUID();
const run = (args, input, allowError = false) => {
  const result = spawnSync('docker', args, { input, encoding: 'utf8' });
  if (!allowError && result.status !== 0) throw new Error(result.stderr || result.stdout);
  return result;
};
const psqlArgs = ['exec', '-i', name, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres'];
const sql = text => run(psqlArgs, text).stdout.trim();
const asyncSql = text => new Promise(resolve => {
  const child = spawn('docker', psqlArgs);
  let out = '', err = '';
  child.stdout.on('data', chunk => out += chunk);
  child.stderr.on('data', chunk => err += chunk);
  child.on('close', code => resolve({ code, out: out.trim(), err }));
  child.stdin.end(text);
});
const source = filename => readFileSync(path.join(root, 'supabase/migrations', filename), 'utf8').replace(/\r\n/g, '\n');
const baseline = source('20261009110000_prod_baseline.sql');
const baselineFunction = fn => {
  const marker = `CREATE OR REPLACE FUNCTION "public"."${fn}"(`;
  const start = baseline.indexOf(marker);
  assert(start >= 0 && baseline.indexOf(marker, start + 1) < 0, fn);
  const owner = baseline.indexOf('\nALTER FUNCTION ', start) + 1;
  const identity = baseline.slice(owner + 'ALTER FUNCTION '.length, baseline.indexOf(' OWNER TO ', owner));
  const acl = baseline.split('\n').filter(line => /^(GRANT|REVOKE) ALL ON FUNCTION /.test(line) && line.includes(` ON FUNCTION ${identity} `));
  return [baseline.slice(start, baseline.indexOf(';\n', owner) + 1), ...acl].join('\n');
};
const quote = value => value === null ? 'null' : "'" + String(value).replaceAll("'", "''") + "'";
const expectFailure = (statement, pattern) => {
  const result = run(psqlArgs, statement, true);
  assert.notEqual(result.status, 0, 'statement must fail: ' + statement.slice(0, 160));
  assert.match(result.stderr, pattern);
};
const json = text => JSON.parse(sql(text));
const svc = text => `set role service_role; ${text}`;

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const owner = id(1), admin = id(2), applicant = id(3);
const biz = n => id(1000 + n);
const branch = n => id(1100 + n);
const INN = '01234567890123';

const entitlements = n => json(svc(`select business_entitlements('${biz(n)}');`));
const addStaff = (n, active = true) => sql(svc(`insert into staff(biz_id,branch_id,is_active,full_name) values('${biz(n)}','${branch(n)}',${active},'Synthetic') returning id;`));
const setSub = (n, plan, status, cycle, end) => json(svc(
  `select admin_set_subscription('${biz(n)}',${quote(plan)},'${status}',${quote(cycle)},${end === null ? 'null' : `now() + interval '${end}'`},'synthetic setup','${admin}');`));
const ready = n => {
  sql(svc(`select set_billing_buyer('${biz(n)}','ИП Synthetic ${n}','${INN}','Osh, Synthetic street ${n}','${owner}');`));
  sql(svc(`select accept_billing_offer('${biz(n)}','${owner}','v1','127.0.0.1','synthetic agent');`));
};
const issue = (n, plan, cycle = 'month', kind = null, promo = null) =>
  json(svc(`select issue_billing_invoice('${biz(n)}','${plan}','${cycle}',${quote(kind)},'${owner}',${quote(promo)});`));
const report = (invoice, n) => json(svc(
  `select report_billing_payment('${invoice}','${biz(n)}','bank_transfer',(now() at time zone 'Asia/Bishkek')::date,'REF-${randomUUID().slice(0, 8)}','Payer',null,null,'${owner}');`));
const confirm = payment => json(svc(`select confirm_billing_payment('${payment}','${admin}','KKM-1');`));
const sub = n => json(svc(`select to_jsonb(s) from business_subscriptions s where biz_id='${biz(n)}';`));

(async () => {
  try {
    run(['image', 'inspect', POSTGRES_IMAGE]);
    run(['run', '-d', '--name', name, '--network', 'none', '--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', POSTGRES_IMAGE]);
    let up = false;
    for (let i = 0; i < 80; i++) {
      const logs = run(['logs', name], undefined, true);
      if ((logs.stdout + logs.stderr).includes('PostgreSQL init process complete') &&
        run(['exec', name, 'pg_isready', '-U', 'postgres'], undefined, true).status === 0) { up = true; break; }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert(up, 'disposable Postgres startup');

    // The tables the billing functions read, with the columns they use.
    sql(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema private;
      grant usage on schema public to anon, authenticated, service_role;
      create table businesses(id uuid primary key, owner_id uuid, is_approved boolean default true, tz text default 'Asia/Bishkek',
        plan text default 'pro', branch_limit integer not null default 1);
      create table branches(id uuid primary key default gen_random_uuid(), biz_id uuid not null references businesses, is_active boolean default true);
      create table staff(id uuid primary key default gen_random_uuid(), biz_id uuid not null references businesses, branch_id uuid,
        is_active boolean default true, user_id uuid, full_name text not null, email text, phone text);
      create table roles(id uuid primary key default gen_random_uuid(), key text, scope text);
      create table user_roles(user_id uuid, role_id uuid, biz_id uuid);
      create table staff_branch_assignments(biz_id uuid, staff_id uuid, branch_id uuid, valid_from date, valid_to date);
      create table business_role_applications(id uuid primary key, biz_id uuid, applicant_user_id uuid, requested_role text,
        status text, applicant_name text, applicant_email text, applicant_phone text, reviewed_at timestamptz, reviewed_by uuid,
        review_note text, updated_at timestamptz);
      create table bookings(id uuid primary key default gen_random_uuid(), biz_id uuid not null references businesses);
      create table booking_notification_outbox(id uuid primary key default gen_random_uuid(), booking_id uuid not null references bookings,
        created_at timestamptz not null default now());
      create table booking_notification_deliveries(event_id uuid not null references booking_notification_outbox, delivery_key text not null,
        channel text not null, status text not null default 'pending', primary key(event_id, delivery_key));
      grant select, insert, update, delete on all tables in schema public to service_role;
      insert into roles(key, scope) values ('staff', 'business');
      ${Array.from({ length: 30 }, (_, i) => i + 1).map(n => `
      insert into businesses(id, owner_id) values('${biz(n)}','${owner}');
      insert into branches(id, biz_id) values('${branch(n)}','${biz(n)}');`).join('')}
    `);
    sql(baselineFunction('enforce_business_branch_limit'));
    sql('create trigger branches_enforce_business_limit before insert on branches for each row execute function enforce_business_branch_limit();');
    installLiveFunction(sql, 'public.approve_staff_application(uuid,uuid,uuid,boolean)');

    // Before the migration: staff 3..5 of business 1 exist already (they stay active after launch).
    sql(`insert into staff(biz_id, branch_id, full_name) select '${biz(1)}','${branch(1)}','Before' from generate_series(1,5);`);

    sql(source('20261203090000_billing_tariffs.sql'));
    sql(source('20261204090000_billing_trial_days_carry_over.sql'));
    sql(source('20261207090000_billing_review_fixes.sql'));
    // 20261231300000: an administrator of a branch sees every master, like a manager.
    sql('create table if not exists public.branch_admins(branch_id uuid, user_id uuid);');
    installOnlineRules(sql);
    // The AI quota columns and ledgers of 20261230090000 / 20261231100000 (the columns those quota-state functions
    // read, with the same checks and plan values) and the live quota-state functions, then the tariff-screen migration.
    sql(`
      alter table businesses add column client_assistant_enabled boolean not null default false;
      alter table billing_plans
        add column assistant_monthly_quota integer not null default 0 check (assistant_monthly_quota between 0 and 1000000),
        add column assistant_monthly_cost_cap_micro_usd bigint not null default 0
          check (assistant_monthly_cost_cap_micro_usd between 0 and 100000000000),
        add column client_assistant_monthly_quota integer not null default 0 check (client_assistant_monthly_quota between 0 and 1000000),
        add column client_assistant_monthly_cost_cap_micro_usd bigint not null default 0
          check (client_assistant_monthly_cost_cap_micro_usd between 0 and 100000000000);
      update billing_plans set
        assistant_monthly_quota = case code when 'start' then 10 when 'studio' then 100 when 'salon' then 300 when 'network' then 1000 else 0 end,
        assistant_monthly_cost_cap_micro_usd = case code
          when 'start' then 2000000 when 'studio' then 15000000 when 'salon' then 40000000 when 'network' then 120000000 else 0 end,
        client_assistant_monthly_quota = case code when 'studio' then 200 when 'salon' then 1000 when 'network' then 3000 else 0 end,
        client_assistant_monthly_cost_cap_micro_usd = case code
          when 'studio' then 4000000 when 'salon' then 20000000 when 'network' then 60000000 else 0 end;
      alter table billing_settings
        add column assistant_prelaunch_quota integer not null default 50 check (assistant_prelaunch_quota between 0 and 1000000),
        add column assistant_trial_quota integer not null default 50 check (assistant_trial_quota between 0 and 1000000),
        add column assistant_prelaunch_cost_cap_micro_usd bigint not null default 7000000
          check (assistant_prelaunch_cost_cap_micro_usd between 0 and 100000000000),
        add column assistant_trial_cost_cap_micro_usd bigint not null default 7000000
          check (assistant_trial_cost_cap_micro_usd between 0 and 100000000000),
        add column client_assistant_prelaunch_quota integer not null default 100 check (client_assistant_prelaunch_quota between 0 and 1000000),
        add column client_assistant_trial_quota integer not null default 100 check (client_assistant_trial_quota between 0 and 1000000),
        add column client_assistant_prelaunch_cost_cap_micro_usd bigint not null default 3000000
          check (client_assistant_prelaunch_cost_cap_micro_usd between 0 and 100000000000),
        add column client_assistant_trial_cost_cap_micro_usd bigint not null default 3000000
          check (client_assistant_trial_cost_cap_micro_usd between 0 and 100000000000);
      create table assistant_usage(id uuid primary key default gen_random_uuid(), biz_id uuid not null references businesses,
        created_at timestamptz not null default now(), status text not null default 'reserved', cost_micro_usd bigint not null default 0);
      create table client_assistant_usage(id uuid primary key default gen_random_uuid(), biz_id uuid not null references businesses,
        created_at timestamptz not null default now(), status text not null default 'reserved', cost_micro_usd bigint not null default 0);
    `);
    installLiveFunction(sql, 'private.assistant_quota_state(uuid)');
    installLiveFunction(sql, 'private.client_assistant_quota_state(uuid)');
    // The migration also recreates the owner's chat settings card (20261231100000): the live one first, so its grants
    // are the live ones and create or replace keeps them, as on prod.
    installLiveFunction(sql, 'public.client_assistant_settings(uuid,uuid)');
    sql(source('20261231110000_billing_ai_quotas_in_plans.sql'));
    // 20261231120000 (weekly digest) adds the platform cap of the digest advice and recreates update_billing_settings with
    // it (test-weekly-digest-isolated.cjs covers the rest of that migration): the column and the live function.
    sql(`alter table billing_settings add column weekly_digest_monthly_cost_cap_micro_usd bigint not null default 20000000
      check (weekly_digest_monthly_cost_cap_micro_usd between 0 and 100000000000);`);
    // 20261231130000 («Запись через WhatsApp») adds the platform kill switch and recreates update_billing_settings with it
    // (test-whatsapp-assistant-isolated.cjs covers the rest of that migration).
    sql(`alter table billing_settings add column whatsapp_assistant_enabled boolean not null default false;`);
    // 20261231150000 («Запись через Telegram») does the same for Telegram (test-telegram-assistant-isolated.cjs).
    sql(`alter table billing_settings add column telegram_assistant_enabled boolean not null default false;`);
    // 20261231920000 limits the WhatsApp messages of a business before launch and adds the sum from which the super administrators hear
    // what the AI costs; it recreates the plan in force and update_billing_settings (the rest of it is not about tariffs).
    sql(`alter table billing_settings
      add column whatsapp_prelaunch_quota integer not null default 50 check (whatsapp_prelaunch_quota between 0 and 1000000),
      add column ai_alert_micro_usd bigint not null default 10000000 check (ai_alert_micro_usd between 0 and 100000000000);`);
    installLiveFunction(sql, 'private.business_effective_plan(uuid)');
    installLiveFunction(sql, 'public.update_billing_settings(jsonb,uuid)');

    // ---- Client roles reach nothing.
    const tables = ['billing_plans', 'billing_settings', 'business_subscriptions', 'billing_invoice_counters', 'billing_promo_codes',
      'billing_invoices', 'billing_payments', 'billing_refunds', 'billing_offer_acceptances', 'billing_events', 'billing_notifications'];
    for (const role of ['anon', 'authenticated']) {
      for (const table of tables) {
        assert.equal(sql(`select has_table_privilege('${role}','public.${table}','select') or has_table_privilege('${role}','public.${table}','insert');`), 'f', `${role} ${table}`);
      }
      expectFailure(`set role ${role}; select * from billing_invoices;`, /permission denied/);
      for (const fn of ['business_entitlements(uuid)', 'issue_billing_invoice(uuid,text,text,text,uuid,text)', 'confirm_billing_payment(uuid,uuid,text)',
        'launch_billing(uuid)', 'billing_daily_tick(timestamptz)', 'business_whatsapp_allowance(uuid)', 'update_billing_settings(jsonb,uuid)']) {
        assert.equal(sql(`select has_function_privilege('${role}','public.${fn}','execute');`), 'f', `${role} ${fn}`);
      }
    }
    assert.equal(sql(`select relrowsecurity from pg_class where oid = 'public.billing_invoices'::regclass;`), 't');
    assert.equal(sql(`select count(*) from billing_plans;`), '4', 'four plans seeded');

    // ---- Before launch: only what Kelchi pays for by the piece is limited (WhatsApp messages, the AI), and nothing is issued.
    for (let i = 0; i < 4; i++) addStaff(1);
    let ent = entitlements(1);
    assert.equal(ent.launched, false);
    assert.equal(ent.limits.active_staff, null);
    assert.equal(ent.limits.branches, 1, 'before launch the manual branch limit stays');
    assert.equal(ent.usage.active_staff, 9);
    assert.ok(ent.features.includes('finance'));
    assert.equal(ent.limits.assistant_monthly, 50, 'before launch: the prelaunch question quota');
    assert.equal(ent.limits.client_assistant_monthly, 100, 'before launch: the prelaunch client chat quota');
    assert.equal(ent.usage.assistant_this_month, 0);
    assert.equal(ent.usage.client_assistant_this_month, 0);
    assert.equal(ent.limits.whatsapp_monthly, 50, 'before launch: the prelaunch quota of WhatsApp messages');
    assert.equal(ent.usage.whatsapp_this_month, 0);
    assert.equal(sql(svc(`select business_whatsapp_allowance('${biz(1)}');`)), '50');
    expectFailure(svc(`select set_billing_buyer('${biz(1)}','ИП','${INN}','Osh street','${owner}');`), /BILLING_NOT_LAUNCHED/);
    expectFailure(svc(`select issue_billing_invoice('${biz(1)}','studio','month',null,'${owner}',null);`), /BILLING_NOT_LAUNCHED/);
    assert.equal(json(svc(`select billing_daily_tick(now());`)).launched, false);
    expectFailure(svc(`insert into branches(biz_id) values('${biz(1)}');`), /BRANCH_LIMIT_REACHED:1:1/);
    // A business approved before launch gets no subscription yet.
    sql(`insert into businesses(id, owner_id) values('${biz(40)}','${owner}');`);
    assert.equal(sql(`select count(*) from business_subscriptions;`), '0');

    // ---- Launch: idempotent, 90-day Salon trial for every existing business.
    const launch = json(svc(`select launch_billing('${admin}');`));
    assert.equal(launch.already_launched, false);
    assert.equal(launch.trials_started, 31);
    assert.equal(json(svc(`select launch_billing('${admin}');`)).already_launched, true);
    assert.equal(sql(`select count(*) from business_subscriptions;`), '31');
    assert.equal(sql(`select count(*) from business_subscriptions where status='trialing' and plan_code='salon'
      and trial_ends_at between now() + interval '89 days 23 hours' and now() + interval '90 days 1 hour';`), '31');
    // New businesses: approved -> 14-day trial; unapproved -> nothing until approval; one trial only.
    sql(`insert into businesses(id, owner_id) values('${biz(41)}','${owner}');`);
    sql(`insert into businesses(id, owner_id, is_approved) values('${biz(42)}','${owner}', false);`);
    assert.equal(sql(`select (trial_ends_at - now() between interval '13 days 23 hours' and interval '14 days') from business_subscriptions where biz_id='${biz(41)}';`), 't');
    assert.equal(sql(`select count(*) from business_subscriptions where biz_id='${biz(42)}';`), '0');
    sql(`update businesses set is_approved = true where id='${biz(42)}';`);
    assert.equal(sql(`select status from business_subscriptions where biz_id='${biz(42)}';`), 'trialing');
    sql(`update businesses set is_approved = false where id='${biz(42)}'; update businesses set is_approved = true where id='${biz(42)}';`);
    assert.equal(sql(`select count(*) from billing_events where biz_id='${biz(42)}' and kind='subscription.trial_started';`), '1', 'one trial per business');

    // ---- Active masters. Business 1 (9 active from before) on Start: nothing new, existing ones stay.
    setSub(1, null, 'free', null, null);
    ent = entitlements(1);
    assert.equal(ent.plan.code, 'start');
    assert.equal(ent.limits.active_staff, 2);
    assert.equal(ent.over_limit.active_staff, true);
    assert.equal(ent.features.length, 0);
    expectFailure(svc(`insert into staff(biz_id,branch_id,full_name) values('${biz(1)}','${branch(1)}','X');`), /STAFF_LIMIT_REACHED:9:2:start/);
    assert.equal(sql(`select count(*) from staff where biz_id='${biz(1)}' and is_active;`), '9', 'nothing is switched off');
    // Business 2 on Start: two fit, the third does not, as postgres, service_role and the definer approval.
    setSub(2, null, 'free', null, null);
    addStaff(2); const second = addStaff(2);
    expectFailure(svc(`insert into staff(biz_id,branch_id,full_name) values('${biz(2)}','${branch(2)}','X');`), /STAFF_LIMIT_REACHED:2:2:start/);
    expectFailure(`insert into staff(biz_id,branch_id,full_name) values('${biz(2)}','${branch(2)}','X');`, /STAFF_LIMIT_REACHED/);
    const inactive = addStaff(2, false);
    expectFailure(svc(`update staff set is_active = true where id='${inactive}';`), /STAFF_LIMIT_REACHED:2:2:start/);
    sql(svc(`update staff set full_name='Renamed', is_active = true where id='${second}';`));
    const application = randomUUID();
    sql(`insert into business_role_applications(id,biz_id,applicant_user_id,requested_role,status,applicant_name)
      values('${application}','${biz(2)}','${applicant}','staff','pending','Applicant');`);
    expectFailure(svc(`select * from approve_staff_application('${application}','${owner}','${branch(2)}',true);`), /STAFF_LIMIT_REACHED:2:2:start/);
    assert.equal(sql(`select status from business_role_applications where id='${application}';`), 'pending', 'the refused approval rolled back');
    // Deactivating one frees the place; approval and reactivation then work.
    sql(svc(`update staff set is_active = false where id='${second}';`));
    sql(svc(`select * from approve_staff_application('${application}','${owner}','${branch(2)}',true);`));
    expectFailure(svc(`update staff set is_active = true where id='${inactive}';`), /STAFF_LIMIT_REACHED/);
    // Moving an active card into a full business counts too.
    setSub(3, null, 'free', null, null);
    addStaff(3); addStaff(3);
    const mover = addStaff(4);
    expectFailure(svc(`update staff set biz_id='${biz(3)}', branch_id='${branch(3)}' where id='${mover}';`), /STAFF_LIMIT_REACHED/);
    // Two parallel requests for the last place: exactly one succeeds.
    setSub(5, null, 'free', null, null);
    addStaff(5);
    const racers = await Promise.all([1, 2].map(() => asyncSql(svc(`begin; insert into staff(biz_id,branch_id,full_name) values('${biz(5)}','${branch(5)}','Racer'); select pg_sleep(0.5); commit;`))));
    assert.equal(racers.filter(r => r.code === 0).length, 1, 'one racer wins');
    assert.match(racers.find(r => r.code !== 0).err, /STAFF_LIMIT_REACHED:2:2:start/);
    assert.equal(sql(`select count(*) from staff where biz_id='${biz(5)}' and is_active;`), '2');
    // Network: no limit; a trial (Salon) has 12.
    setSub(6, 'network', 'active', 'month', '20 days');
    for (let i = 0; i < 15; i++) addStaff(6);
    assert.equal(entitlements(7).limits.active_staff, 12);

    // ---- Branches: the larger of the manual limit and the plan.
    expectFailure(svc(`insert into branches(biz_id) values('${biz(2)}');`), /BRANCH_LIMIT_REACHED:1:1/);
    sql(svc(`insert into branches(biz_id) values('${biz(7)}'); insert into branches(biz_id) values('${biz(7)}');`));
    expectFailure(svc(`insert into branches(biz_id) values('${biz(7)}');`), /BRANCH_LIMIT_REACHED:3:3/);
    sql(`update businesses set branch_limit = 4 where id='${biz(7)}';`);
    sql(svc(`insert into branches(biz_id) values('${biz(7)}');`));
    expectFailure(svc(`insert into branches(biz_id) values('${biz(7)}');`), /BRANCH_LIMIT_REACHED:4:4/);
    assert.equal(entitlements(7).limits.branches, 4);

    // ---- Invoices need seller, offer, buyer and acceptance.
    expectFailure(svc(`select issue_billing_invoice('${biz(8)}','studio','month',null,'${owner}',null);`), /BILLING_SELLER_MISSING/);
    sql(svc(`select update_billing_settings('{"seller":{"name":"ИП Kelchi","inn":"${INN}","address":"Osh","bank_name":"Bank","account":"1234567890123456"},
      "tax_profile":{"mode":"none","effective_from":"2026-12-01"}}'::jsonb,'${admin}');`));
    expectFailure(svc(`select issue_billing_invoice('${biz(8)}','studio','month',null,'${owner}',null);`), /BILLING_OFFER_MISSING/);
    sql(svc(`select update_billing_settings('{"offer_version":"v1","offer_url":"/legal/business-offer"}'::jsonb,'${admin}');`));
    expectFailure(svc(`select issue_billing_invoice('${biz(8)}','studio','month',null,'${owner}',null);`), /BILLING_BUYER_MISSING/);
    expectFailure(svc(`select set_billing_buyer('${biz(8)}','ИП Synthetic','123','Osh street 1','${owner}');`), /BILLING_INVALID_INPUT:inn/);
    sql(svc(`select set_billing_buyer('${biz(8)}','ИП Synthetic 8','${INN}','Osh, Synthetic street 8','${owner}');`));
    expectFailure(svc(`select issue_billing_invoice('${biz(8)}','studio','month',null,'${owner}',null);`), /BILLING_OFFER_NOT_ACCEPTED:v1/);
    expectFailure(svc(`select accept_billing_offer('${biz(8)}','${owner}','v0',null,null);`), /BILLING_OFFER_VERSION_MISMATCH:v1/);
    sql(svc(`select accept_billing_offer('${biz(8)}','${owner}','v1','10.0.0.1','agent');`));
    sql(svc(`select accept_billing_offer('${biz(8)}','${owner}','v1','10.0.0.1','agent');`));
    assert.equal(sql(`select count(*) from billing_offer_acceptances where biz_id='${biz(8)}';`), '1', 'acceptance is idempotent');
    expectFailure(svc(`select issue_billing_invoice('${biz(8)}','start','month',null,'${owner}',null);`), /BILLING_FREE_PLAN/);
    // A refused issue consumes no number.
    assert.equal(sql(`select count(*) from billing_invoice_counters;`), '0');
    const first = issue(8, 'studio');
    assert.match(first.number, /^KZ-\d{4}-000001$/);
    assert.equal(first.period_kind, 'new');
    assert.equal(Number(first.total_tyiyn), 99000);
    assert.equal(first.period_start, null);
    assert.equal(issue(8, 'studio').id, first.id, 'an identical open invoice is returned');
    // Another choice supersedes the open invoice; its number stays used.
    const yearly = issue(8, 'studio', 'year');
    assert.equal(Number(yearly.total_tyiyn), 990000);
    assert.equal(sql(`select status || ':' || void_reason from billing_invoices where id='${first.id}';`), 'void:superseded');

    // ---- Gapless numbers under concurrency.
    for (let n = 10; n <= 19; n++) ready(n);
    const issued = await Promise.all(Array.from({ length: 10 }, (_, i) => asyncSql(svc(`select issue_billing_invoice('${biz(10 + i)}','salon','month',null,'${owner}',null) ->> 'number';`))));
    assert.ok(issued.every(r => r.code === 0), issued.map(r => r.err).join('\n'));
    const numbers = issued.map(r => Number(r.out.split('-')[2])).sort((a, b) => a - b);
    assert.deepEqual(numbers, Array.from({ length: 10 }, (_, i) => i + 3), 'numbers 3..12 without gaps');

    // ---- Documents cannot be rewritten.
    expectFailure(`update billing_invoices set total_tyiyn = 1, price_tyiyn = 1 where id='${yearly.id}';`, /BILLING_IMMUTABLE:billing_invoices/);
    expectFailure(`update billing_invoices set seller = '{}' where id='${yearly.id}';`, /BILLING_IMMUTABLE:billing_invoices/);
    expectFailure(`delete from billing_invoices where id='${yearly.id}';`, /BILLING_IMMUTABLE/);
    expectFailure(`update billing_invoices set status = 'issued' where id='${first.id}';`, /BILLING_IMMUTABLE:billing_invoices:status/);
    expectFailure(`update billing_invoices set esf_number = 'ESF' where id='${yearly.id}';`, /BILLING_IMMUTABLE:billing_invoices:esf_number/);
    expectFailure(`update billing_events set kind = 'x.y';`, /BILLING_IMMUTABLE:billing_events/);
    expectFailure(`delete from billing_events;`, /BILLING_IMMUTABLE:billing_events/);
    expectFailure(`truncate billing_events;`, /BILLING_IMMUTABLE:billing_events/);
    expectFailure(`delete from billing_offer_acceptances;`, /BILLING_IMMUTABLE/);

    // ---- New period: starts at confirmation; the whole days left of the trial are added (not lost).
    assert.equal(sub(8).status, 'trialing');
    const trialLeft8 = Number(sql(`select floor(extract(epoch from (trial_ends_at - now())) / 86400) from business_subscriptions where biz_id='${biz(8)}';`));
    assert.ok(trialLeft8 > 0, 'business 8 pays during its trial');
    const payNew = report(yearly.id, 8);
    expectFailure(svc(`select report_billing_payment('${yearly.id}','${biz(9)}','qr',current_date,'R',null,null,null,'${owner}');`), /BILLING_INVOICE_NOT_FOUND/);
    expectFailure(svc(`select report_billing_payment('${yearly.id}','${biz(8)}','qr',current_date + 3,'R',null,null,null,'${owner}');`), /BILLING_INVALID_INPUT:paid_on/);
    expectFailure(`update billing_payments set amount_tyiyn = 1 where id='${payNew.id}';`, /BILLING_IMMUTABLE:billing_payments/);
    // While a payment is reported, no other invoice replaces this one.
    expectFailure(svc(`select issue_billing_invoice('${biz(8)}','salon','month',null,'${owner}',null);`), /BILLING_PAYMENT_PENDING/);
    const confirmedNew = confirm(payNew.id);
    assert.equal(confirmedNew.trial_days_carried, trialLeft8);
    assert.equal(confirmedNew.bonus_days, trialLeft8);
    let s8 = sub(8);
    assert.equal(s8.status, 'active');
    assert.equal(s8.plan_code, 'studio');
    assert.equal(s8.billing_cycle, 'year');
    assert.equal(sql(`select (current_period_end = ((current_period_start at time zone 'Asia/Bishkek') + interval '1 year') at time zone 'Asia/Bishkek' + make_interval(days => ${trialLeft8}))
      and current_period_start > now() - interval '1 minute' from business_subscriptions where biz_id='${biz(8)}';`), 't');
    assert.equal(sql(`select status || ':' || (period_start is not null) from billing_invoices where id='${yearly.id}';`), 'paid:true');
    expectFailure(svc(`select confirm_billing_payment('${payNew.id}','${admin}',null);`), /BILLING_PAYMENT_NOT_PENDING/);
    expectFailure(`update billing_invoices set period_end = now() where id='${yearly.id}';`, /BILLING_IMMUTABLE:billing_invoices:period/);
    sql(svc(`select set_billing_invoice_esf('${yearly.id}','ESF-1','${admin}');`));
    expectFailure(svc(`select set_billing_invoice_esf('${yearly.id}','ESF-2','${admin}');`), /BILLING_INVOICE_NOT_OPEN/);
    // A cheaper plan of a paid subscription waits for the next period.
    expectFailure(svc(`select issue_billing_invoice('${biz(8)}','studio','month','upgrade','${owner}',null);`), /BILLING_INVALID_INPUT:kind/);

    // ---- Rejection.
    const toReject = report(issue(10, 'salon').id, 10);
    expectFailure(svc(`select reject_billing_payment('${toReject.id}','${admin}','');`), /BILLING_REASON_REQUIRED/);
    sql(svc(`select reject_billing_payment('${toReject.id}','${admin}','amount not found on the statement');`));
    expectFailure(svc(`select confirm_billing_payment('${toReject.id}','${admin}',null);`), /BILLING_PAYMENT_NOT_PENDING/);
    assert.equal(sub(10).status, 'trialing');

    // ---- Renewal continues from the end of the paid period.
    ready(11);
    setSub(11, 'studio', 'active', 'month', '5 days');
    const endBefore = sub(11).current_period_end;
    const renewal = issue(11, 'studio');
    assert.equal(renewal.period_kind, 'renewal');
    const renewed = confirm(report(renewal.id, 11).id);
    assert.equal(new Date(renewed.period_start).getTime(), new Date(endBefore).getTime(), 'renewal starts at the old end');
    assert.equal(sql(`select current_period_end = ((timestamptz '${endBefore}' at time zone 'Asia/Bishkek') + interval '1 month') at time zone 'Asia/Bishkek'
      and current_period_start < now() from business_subscriptions where biz_id='${biz(11)}';`), 't');

    // ---- Upgrade: 10 whole days of Studio left = floor(10 * 990 / 2490) = 3 days of Salon.
    ready(12);
    setSub(12, 'studio', 'active', 'month', '10 days 2 hours');
    sql(svc(`select set_billing_pending_downgrade('${biz(12)}',null,'${owner}');`));
    const upgrade = issue(12, 'salon');
    assert.equal(upgrade.period_kind, 'upgrade');
    const upgraded = confirm(report(upgrade.id, 12).id);
    assert.equal(upgraded.bonus_days, 3);
    assert.equal(sql(`select current_period_end = (((current_period_start at time zone 'Asia/Bishkek') + interval '1 month') at time zone 'Asia/Bishkek') + interval '3 days'
      and plan_code = 'salon' from business_subscriptions where biz_id='${biz(12)}';`), 't');
    expectFailure(svc(`select issue_billing_invoice('${biz(12)}','studio','month',null,'${owner}',null);`), /BILLING_DOWNGRADE_NEXT_PERIOD/);

    // ---- Promo codes (super admin) and price lock.
    sql(svc(`select create_billing_promo_code('EARLY50',50,null,now() + interval '1 year',1,'early salons','${admin}');`));
    expectFailure(svc(`select create_billing_promo_code('EARLY50',10,null,null,null,null,'${admin}');`), /BILLING_PROMO_EXISTS/);
    ready(13);
    const promo = issue(13, 'salon', 'month', null, 'EARLY50');
    assert.equal(Number(promo.discount_tyiyn), 124500);
    assert.equal(Number(promo.total_tyiyn), 124500);
    assert.equal(sub(13).promo_code, 'EARLY50');
    expectFailure(svc(`select set_billing_promo('${biz(14)}','EARLY50','${admin}');`), /BILLING_PROMO_EXHAUSTED/);
    sql(svc(`select update_billing_settings('{"tax_profile":{"mode":"vat_included","vat_percent":12,"sales_tax_percent":2,"effective_from":"2027-01-01"}}'::jsonb,'${admin}');`));
    ready(15);
    setSub(15, 'studio', 'active', 'month', '3 days');
    const locked = json(svc(`select update_billing_plan('studio','{"price_month_som":1290}'::jsonb,'${admin}');`));
    assert.ok(locked.price_locked_subscriptions >= 1);
    // Business 15 has no paid invoice of its own: the new price applies; business 11 keeps its last price.
    const taxed = issue(15, 'studio');
    assert.equal(Number(taxed.total_tyiyn), 129000);
    assert.equal(taxed.tax_line.mode, 'vat_included');
    assert.equal(Number(taxed.tax_line.vat_tyiyn), Math.round(129000 * 12 / 114));
    setSub(11, 'studio', 'active', 'month', '2 days');
    sql(`update business_subscriptions set price_locked_until = now() + interval '30 days' where biz_id='${biz(11)}';`);
    assert.equal(Number(issue(11, 'studio').total_tyiyn), 99000, 'notified price change: the renewal keeps the paid price');
    sql(svc(`select update_billing_plan('studio','{"price_month_som":990}'::jsonb,'${admin}');`));

    // ---- Refunds: more than paid is refused; a full refund of the running period moves to Start.
    const pay13 = report(promo.id, 13);
    confirm(pay13.id);
    expectFailure(svc(`select record_billing_refund('${pay13.id}',200000,'requested within 14 days','R1','${admin}');`), /BILLING_REFUND_EXCEEDS:124500/);
    const partial = json(svc(`select record_billing_refund('${pay13.id}',24500,'partial goodwill','R1','${admin}');`));
    assert.equal(partial.moved_to_free, false);
    const full = json(svc(`select record_billing_refund('${pay13.id}',100000,'requested within 14 days','R2','${admin}');`));
    assert.equal(full.moved_to_free, true);
    assert.equal(full.within_14_days, true);
    assert.equal(sub(13).status, 'free');
    expectFailure(`update billing_refunds set amount_tyiyn = 1;`, /BILLING_IMMUTABLE/);

    // ---- Daily tick.
    const tick = at => json(svc(`select billing_daily_tick(${at});`));
    // Trial ended -> free at once.
    sql(`update business_subscriptions set trial_ends_at = now() - interval '1 hour' where biz_id='${biz(20)}';`);
    // Unpaid period: past_due with 7 days of grace, then free.
    setSub(21, 'salon', 'active', 'month', '1 hour');
    // Cancelled renewal: free right at the end.
    setSub(22, 'salon', 'active', 'month', '1 hour');
    ready(22);
    sql(svc(`select set_billing_cancel_at_period_end('${biz(22)}',true,'${owner}');`));
    // Pending downgrade applies at the end.
    setSub(23, 'salon', 'active', 'month', '1 hour');
    sql(svc(`select set_billing_pending_downgrade('${biz(23)}','studio','${owner}');`));
    expectFailure(svc(`select set_billing_pending_downgrade('${biz(23)}','network','${owner}');`), /BILLING_NOT_A_DOWNGRADE/);
    // Renewal window: ends in 6 days.
    ready(24);
    setSub(24, 'salon', 'active', 'month', '6 days');
    // Effective plan does not wait for the tick: an ended trial is Start already.
    assert.equal(entitlements(20).plan.code, 'start');
    assert.equal(entitlements(21).status, 'active');

    let result = tick(`now() + interval '2 hours'`);
    assert.equal(sub(20).status, 'free');
    assert.equal(sub(20).plan_code, 'start');
    let s = sub(21);
    assert.equal(s.status, 'past_due');
    assert.equal(new Date(s.grace_ends_at).getTime() - new Date(s.current_period_end).getTime(), 7 * 86400000);
    assert.equal(entitlements(21).plan.code, 'salon', 'full access during grace');
    assert.equal(sub(22).status, 'free');
    assert.equal(sub(23).status, 'past_due');
    assert.equal(sub(23).plan_code, 'studio');
    assert.equal(sub(23).pending_plan_code, null);
    const renewal24 = sql(`select number from billing_invoices where biz_id='${biz(24)}' and period_kind='renewal' and status='issued';`);
    assert.match(renewal24, /^KZ-/);
    assert.ok(result.renewal_invoices >= 1);
    const kinds = result.notifications.filter(n => [biz(20), biz(21), biz(22), biz(24)].includes(n.biz_id)).map(n => `${n.biz_id.slice(-2)}:${n.kind}:${n.period_key.split(':')[1] ?? ''}`).sort();
    assert.deepEqual(kinds, ['20:trial_ended:', '21:past_due:', '22:moved_to_free:', '24:renewal_due:d7']);
    // A second run the same day issues and queues nothing new.
    result = tick(`now() + interval '3 hours'`);
    assert.equal(sql(`select count(*) from billing_invoices where biz_id='${biz(24)}' and period_kind='renewal';`), '1');
    assert.equal(sql(`select count(*) from billing_notifications where biz_id='${biz(24)}';`), '1');
    // Sent reminders are not returned again; 3 days before the end comes the next stage.
    for (const note of result.notifications) sql(svc(`select mark_billing_notification('${note.id}', true, '{telegram}');`));
    assert.equal(tick(`now() + interval '4 hours'`).notifications.length, 0);
    result = tick(`now() + interval '3 days 12 hours'`);
    assert.deepEqual(result.notifications.filter(n => n.biz_id === biz(24)).map(n => n.period_key.split(':')[1]), ['d3']);
    // Grace ends: past_due -> free (with the reminder the day before).
    result = tick(`now() + interval '7 days'`);
    assert.ok(result.notifications.some(n => n.biz_id === biz(21) && n.kind === 'grace_ending'));
    tick(`now() + interval '7 days 2 hours'`);
    assert.equal(sub(21).status, 'free');
    assert.equal(sub(21).plan_code, 'start');
    // A renewal invoice is not duplicated by an owner invoice for the same period.
    assert.equal(issue(24, 'salon').number, renewal24);

    // ---- WhatsApp allowance: this month's deliveries of the business, not failed ones.
    setSub(25, 'studio', 'active', 'month', '20 days');
    sql(`insert into bookings(id, biz_id) values('${id(9001)}','${biz(25)}'), ('${id(9002)}','${biz(26)}');
      insert into booking_notification_outbox(id, booking_id, created_at) values
        ('${id(9101)}','${id(9001)}', now()), ('${id(9102)}','${id(9001)}', now() - interval '40 days'), ('${id(9103)}','${id(9002)}', now());
      insert into booking_notification_deliveries(event_id, delivery_key, channel, status)
        select '${id(9101)}', 'whatsapp:' || g, 'whatsapp', case when g <= 3 then 'failed' else 'sent' end from generate_series(1, 13) g;
      insert into booking_notification_deliveries(event_id, delivery_key, channel, status)
        select '${id(9101)}', 'telegram:' || g, 'telegram', 'sent' from generate_series(1, 5) g;
      insert into booking_notification_deliveries(event_id, delivery_key, channel, status)
        select '${id(9102)}', 'whatsapp:' || g, 'whatsapp', 'sent' from generate_series(1, 7) g;
      insert into booking_notification_deliveries(event_id, delivery_key, channel, status)
        select '${id(9103)}', 'whatsapp:' || g, 'whatsapp', 'sent' from generate_series(1, 9) g;`);
    // 13 this month (3 failed), 7 forty days ago (always an earlier month), 9 of another business.
    assert.equal(Number(sql(svc(`select business_whatsapp_allowance('${biz(25)}');`))), 140);
    assert.equal(entitlements(25).usage.whatsapp_this_month, 10);
    assert.equal(Number(sql(svc(`select business_whatsapp_allowance('${biz(2)}');`))), 0, 'Start has no WhatsApp');
    assert.equal(json(svc(`select business_plan_access('${biz(2)}');`)).features.length, 0);
    assert.ok(json(svc(`select business_plan_access('${biz(25)}');`)).features.includes('promotions'));

    // ---- Offer versions are never reused.
    sql(svc(`select update_billing_settings('{"offer_version":"v2"}'::jsonb,'${admin}');`));
    expectFailure(svc(`select update_billing_settings('{"offer_version":"v1"}'::jsonb,'${admin}');`), /BILLING_OFFER_VERSION_USED/);

    // ---- AI quotas (20261231110000): the effective values per state, used this month capped at the quota.
    let ai = entitlements(27);
    assert.equal(ai.status, 'trialing');
    assert.deepEqual([ai.limits.assistant_monthly, ai.limits.client_assistant_monthly], [50, 100], 'trial: least(Salon 300 / 1000, 50 / 100)');
    setSub(28, 'studio', 'active', 'month', '20 days');
    ai = entitlements(28);
    assert.deepEqual([ai.limits.assistant_monthly, ai.limits.client_assistant_monthly], [100, 200], 'Studio: its own quotas');
    setSub(29, null, 'free', null, null);
    ai = entitlements(29);
    assert.equal(ai.plan.code, 'start');
    assert.deepEqual([ai.limits.assistant_monthly, ai.limits.client_assistant_monthly], [10, 0], 'Start: 10 questions, no client chat');
    assert.equal(Object.keys(ai.limits).some(key => key.includes('cost')), false, 'no cost cap in the entitlements');
    sql(`insert into assistant_usage(biz_id, status) select '${biz(28)}', s from unnest(array['reserved', 'answered', 'failed', 'answered']) s;
      insert into assistant_usage(biz_id, status, created_at) values ('${biz(28)}', 'answered', now() - interval '40 days');
      insert into assistant_usage(biz_id, status) values ('${biz(27)}', 'answered');
      insert into client_assistant_usage(biz_id, status) select '${biz(28)}', s from unnest(array['answered', 'reserved', 'failed']) s;
      insert into assistant_usage(biz_id, status) select '${biz(29)}', 'answered' from generate_series(1, 12);`);
    ai = entitlements(28);
    assert.equal(ai.usage.assistant_this_month, 3, 'reserved and answered of this month, not failed or older');
    assert.equal(ai.usage.client_assistant_this_month, 2);
    assert.equal(entitlements(29).usage.assistant_this_month, 10, 'used is capped at the quota');
    assert.equal(entitlements(26).usage.assistant_this_month, 0, 'another business counts nothing');
    // ai_state: what the reserve functions would answer now, without amounts; ai_resets_at is the next month start.
    assert.deepEqual(ai.ai_state, { assistant: 'ok', client_assistant: 'ok' }, 'Studio with room left');
    assert.equal(new Date(ai.ai_resets_at).getTime() > Date.now(), true, 'the limits renew in the future');
    assert.equal(sql(`select (business_entitlements('${biz(28)}') ->> 'ai_resets_at')::timestamptz = (select resets_at from private.assistant_quota_state('${biz(28)}'));`), 't');
    assert.deepEqual(entitlements(29).ai_state, { assistant: 'quota', client_assistant: 'off' }, 'Start: 10 of 10 used, no client chat');
    assert.doesNotMatch(JSON.stringify(entitlements(29)), /micro_usd|spent|cost_cap_/, 'no amounts in the entitlements');
    // The spending limit refuses before the counter is full: Studio's $15 spent with 4 of 100 questions.
    sql(`insert into assistant_usage(biz_id, status, cost_micro_usd) values ('${biz(28)}', 'failed', 15000000);`);
    ai = entitlements(28);
    assert.equal(ai.ai_state.assistant, 'cost_cap', 'spent >= cap: refused although questions are left');
    assert.equal(ai.usage.assistant_this_month, 3, 'a failed question does not count, its money does');

    // The super-admin edits the AI plan fields; the next read shows them. Unknown keys and out-of-range values fail.
    const editedPlan = json(svc(`select update_billing_plan('studio','{"assistant_monthly_quota":150,"client_assistant_monthly_quota":250,
      "assistant_monthly_cost_cap_micro_usd":16000000,"client_assistant_monthly_cost_cap_micro_usd":5000000}'::jsonb,'${admin}');`));
    assert.deepEqual([editedPlan.assistant_monthly_quota, editedPlan.client_assistant_monthly_quota,
      editedPlan.assistant_monthly_cost_cap_micro_usd, editedPlan.client_assistant_monthly_cost_cap_micro_usd], [150, 250, 16000000, 5000000]);
    assert.equal(editedPlan.price_locked_subscriptions, 0, 'an AI change locks no price');
    assert.equal(editedPlan.whatsapp_monthly_quota, 150, 'other fields unchanged');
    ai = entitlements(28);
    assert.deepEqual([ai.limits.assistant_monthly, ai.limits.client_assistant_monthly], [150, 250]);
    assert.equal(ai.ai_state.assistant, 'ok', 'the raised cap ($16) lets questions through again');
    // A cost cap of 0 turns the feature off: limit 0, used 0, state off (the chat refuses every message then).
    sql(svc(`select update_billing_plan('studio','{"client_assistant_monthly_cost_cap_micro_usd":0}'::jsonb,'${admin}');`));
    ai = entitlements(28);
    assert.deepEqual([ai.limits.client_assistant_monthly, ai.usage.client_assistant_this_month, ai.ai_state.client_assistant], [0, 0, 'off']);
    sql(svc(`select update_billing_plan('studio','{"client_assistant_monthly_cost_cap_micro_usd":5000000}'::jsonb,'${admin}');`));
    assert.equal(entitlements(28).ai_state.client_assistant, 'ok');
    assert.equal(sql(`select (payload -> 'after' ->> 'assistant_monthly_quota') from billing_events where kind = 'plan.updated' order by at desc limit 1;`), '150');
    expectFailure(svc(`select update_billing_plan('studio','{"assistant_monthly_quota":-1}'::jsonb,'${admin}');`), /check constraint/);
    expectFailure(svc(`select update_billing_plan('studio','{"client_assistant_monthly_cost_cap_micro_usd":100000000001}'::jsonb,'${admin}');`), /check constraint/);
    expectFailure(svc(`select update_billing_plan('studio','{"assistant_daily_quota":1}'::jsonb,'${admin}');`), /BILLING_INVALID_INPUT:assistant_daily_quota/);
    // The prelaunch and trial values: the trial bound applies at once, the prelaunch value after a rollback below.
    const editedSettings = json(svc(`select update_billing_settings('{"assistant_trial_quota":40,"client_assistant_trial_quota":80,
      "assistant_prelaunch_quota":30,"client_assistant_prelaunch_quota":60,"assistant_prelaunch_cost_cap_micro_usd":6000000,
      "assistant_trial_cost_cap_micro_usd":6500000,"client_assistant_prelaunch_cost_cap_micro_usd":2000000,
      "client_assistant_trial_cost_cap_micro_usd":2500000}'::jsonb,'${admin}');`));
    assert.deepEqual([editedSettings.assistant_trial_quota, editedSettings.client_assistant_trial_quota, editedSettings.assistant_prelaunch_quota,
      editedSettings.client_assistant_prelaunch_quota, editedSettings.assistant_prelaunch_cost_cap_micro_usd, editedSettings.assistant_trial_cost_cap_micro_usd,
      editedSettings.client_assistant_prelaunch_cost_cap_micro_usd, editedSettings.client_assistant_trial_cost_cap_micro_usd],
    [40, 80, 30, 60, 6000000, 6500000, 2000000, 2500000]);
    assert.equal(editedSettings.offer_version, 'v2', 'an AI settings change leaves the rest');
    ai = entitlements(27);
    assert.deepEqual([ai.limits.assistant_monthly, ai.limits.client_assistant_monthly], [40, 80], 'the new trial bound');
    assert.equal(ai.usage.assistant_this_month, 1);
    expectFailure(svc(`select update_billing_settings('{"assistant_trial_quota":1000001}'::jsonb,'${admin}');`), /check constraint/);
    expectFailure(svc(`select update_billing_settings('{"assistant_launch_quota":1}'::jsonb,'${admin}');`), /BILLING_INVALID_INPUT:assistant_launch_quota/);
    // The weekly digest's platform cap (20261231120000): editable, bounded, the rest unchanged.
    const digestCap = json(svc(`select update_billing_settings('{"weekly_digest_monthly_cost_cap_micro_usd":5000000}'::jsonb,'${admin}');`));
    assert.deepEqual([digestCap.weekly_digest_monthly_cost_cap_micro_usd, digestCap.assistant_trial_quota], [5000000, 40]);
    expectFailure(svc(`select update_billing_settings('{"weekly_digest_monthly_cost_cap_micro_usd":-1}'::jsonb,'${admin}');`), /check constraint/);
    // «Запись через WhatsApp»: the platform kill switch, a boolean only, the other settings untouched.
    const waSwitch = json(svc(`select update_billing_settings('{"whatsapp_assistant_enabled":true}'::jsonb,'${admin}');`));
    assert.deepEqual([waSwitch.whatsapp_assistant_enabled, waSwitch.weekly_digest_monthly_cost_cap_micro_usd], [true, 5000000]);
    expectFailure(svc(`select update_billing_settings('{"whatsapp_assistant_enabled":"yes"}'::jsonb,'${admin}');`), /BILLING_INVALID_INPUT:whatsapp_assistant_enabled/);
    assert.equal(json(svc(`select update_billing_settings('{"whatsapp_assistant_enabled":false}'::jsonb,'${admin}');`)).whatsapp_assistant_enabled, false);
    const tgSwitch = json(svc(`select update_billing_settings('{"telegram_assistant_enabled":true}'::jsonb,'${admin}');`));
    assert.deepEqual([tgSwitch.telegram_assistant_enabled, tgSwitch.whatsapp_assistant_enabled], [true, false], 'each switch alone');
    expectFailure(svc(`select update_billing_settings('{"telegram_assistant_enabled":1}'::jsonb,'${admin}');`), /BILLING_INVALID_INPUT:telegram_assistant_enabled/);
    assert.equal(json(svc(`select update_billing_settings('{"telegram_assistant_enabled":false}'::jsonb,'${admin}');`)).telegram_assistant_enabled, false);
    // WhatsApp before launch and the alarm about the AI (20261231920000): editable, bounded, the rest unchanged. After launch the plan decides.
    const limitEdit = json(svc(`select update_billing_settings('{"whatsapp_prelaunch_quota":12,"ai_alert_micro_usd":0}'::jsonb,'${admin}');`));
    assert.deepEqual([limitEdit.whatsapp_prelaunch_quota, limitEdit.ai_alert_micro_usd, limitEdit.assistant_trial_quota], [12, 0, 40]);
    for (const patch of ['{"whatsapp_prelaunch_quota":-1}', '{"whatsapp_prelaunch_quota":1000001}', '{"ai_alert_micro_usd":-1}']) {
      expectFailure(svc(`select update_billing_settings('${patch}'::jsonb,'${admin}');`), /check constraint/);
    }
    assert.deepEqual([entitlements(25).limits.whatsapp_monthly, entitlements(2).limits.whatsapp_monthly], [150, 0], 'launched: the quota of the plan');

    // ---- Manual change and rollback of the launch.
    expectFailure(svc(`select admin_set_subscription('${biz(26)}','salon','active','month',now() + interval '1 month','','${admin}');`), /BILLING_REASON_REQUIRED/);
    sql(`update billing_settings set launched_at = null;`);
    assert.equal(entitlements(2).launched, false);
    assert.deepEqual([entitlements(2).limits.assistant_monthly, entitlements(2).limits.client_assistant_monthly], [30, 60], 'the edited prelaunch values');
    // Business 25 has used 10 messages this month: 2 of 12 are left, and a smaller quota leaves none, never less.
    assert.deepEqual([entitlements(25).limits.whatsapp_monthly, entitlements(25).usage.whatsapp_this_month], [12, 10]);
    assert.equal(sql(svc(`select business_whatsapp_allowance('${biz(25)}');`)), '2');
    assert.equal(sql(svc(`select business_whatsapp_allowance('${biz(2)}');`)), '12', 'every business has its own');
    sql(svc(`select update_billing_settings('{"whatsapp_prelaunch_quota":5}'::jsonb,'${admin}');`));
    assert.equal(sql(svc(`select business_whatsapp_allowance('${biz(25)}');`)), '0');
    assert.deepEqual(entitlements(2).ai_state, { assistant: 'ok', client_assistant: 'ok' });
    sql(svc(`select update_billing_settings('{"assistant_prelaunch_cost_cap_micro_usd":0}'::jsonb,'${admin}');`));
    assert.deepEqual([entitlements(2).limits.assistant_monthly, entitlements(2).ai_state.assistant], [0, 'off'], 'a prelaunch cap of 0: off');
    sql(svc(`select update_billing_settings('{"assistant_prelaunch_cost_cap_micro_usd":6000000}'::jsonb,'${admin}');`));
    addStaff(2); addStaff(2);
    assert.equal(json(svc(`select billing_daily_tick(now());`)).launched, false);

    // A re-run of the migration is refused: nothing is half-applied.
    expectFailure(source('20261203090000_billing_tariffs.sql'), /already exists/);

    await assertLiveFunctions(sql, { suite: 'test-billing-isolated.cjs' });
    console.log('PASS billing tariffs: client roles closed; before launch no invoices and no limits but the ones of WhatsApp messages and of the AI; launch idempotent with 90-day trials, one 14-day trial after approval; active-master limit on insert, reactivation, move, definer approval and parallel requests; branch limit = max(manual, plan); seller/offer/buyer/acceptance required; gapless numbers under concurrency; immutable invoices, payments, refunds, acceptances and events; new/renewal/upgrade periods, rejection, promo, tax line, price lock, refunds; daily tick (trial end, past_due/grace/free, cancelled renewal, pending downgrade, one renewal invoice, reminders once); WhatsApp allowance per month, before launch too; AI quotas per state, ai_state (off / quota / cost_cap / ok) and their admin edits.');
  } finally {
    if (/^kezek-billing-[0-9a-f-]{36}$/.test(name)) run(['rm', '-f', '-v', name], undefined, true);
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
