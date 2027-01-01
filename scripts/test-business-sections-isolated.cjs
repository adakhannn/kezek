// Integration fixture for 20261231180000_business_sections and 20261231210000_sections_packages_promotions («Настройки →
// Разделы», docs/BUSINESS_SECTIONS.md; what the packages and promotions themselves do while off is in
// test-visit-packages-db.mjs and test-promotions-db.mjs). A disposable
// PostgreSQL with the tables the functions read and the live role predicates, then the real migration file:
//   * RLS on, no policies; anon and authenticated reach neither the table nor the functions; service_role reads the table
//     and writes only through set_business_section; definer functions pin search_path;
//   * a missing row means on; only the owner (owner_id or the owner role) or a platform admin switches, of this business;
//     a repeated press keeps who and when; unknown sections and the ones not built yet are refused;
//   * the member read: every team role, a card of the actor by id, nobody else; inactive cards and other businesses refused;
//   * deleting the person keeps the row, deleting the business removes it.
// The reminder queue with the section off is in test-supplies-db.mjs. Synthetic data only; no Supabase connection.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { applyGiftCertificateFunctions, applyMigrationFunctionsWhereExist, assertLiveFunctions, liveFunctionSql } = require('./lib/live-schema.cjs');

const migration = ['20261231180000_business_sections.sql', '20261231210000_sections_packages_promotions.sql', '20261231250000_sections_finance.sql']
    .map((name) => fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', name), 'utf8').replace(/\r/g, '')).join('\n');
const container = `kezek-business-sections-${randomUUID()}`;
const docker = (args, input = '') => new Promise((resolve, reject) => {
    const child = spawn('docker', args, { windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', (data) => { out += data; });
    child.stderr.on('data', (data) => { err += data; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(err || out || `exit ${code}`))));
    child.stdin.end(input);
});
const sql = (input) => docker(['exec', '-i', container, 'psql', '-X', '-q', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], input);
const svc = (input) => sql(`set role service_role; ${input}`);
const fails = (input, pattern, message) => assert.rejects(sql(input), pattern, message);

const id = () => randomUUID();
const biz = { a: id(), b: id() };
const branch = { a: id(), b: id() };
const card = { master: id(), fired: id() };
const who = { owner: id(), coOwner: id(), manager: id(), admin: id(), master: id(), fired: id(), branchAdmin: id(), client: id(), ownerB: id(), platform: id() };
const R = { owner: id(), admin: id(), manager: id(), staff: id(), client: id(), superAdmin: id() };
const set = (b, section, on, actor) => svc(`select public.set_business_section('${b}', '${section}', ${on}, '${actor}');`).then(JSON.parse);
const member = (actor, b, staff = null) =>
    svc(`select public.business_sections_for_member('${actor}', ${b ? `'${b}'` : 'null'}, ${staff ? `'${staff}'` : 'null'});`).then(JSON.parse);
const on = (b, section) => sql(`select private.business_section_on('${b}', '${section}');`);
let created = false;

(async () => {
    try {
        await docker(['run', '--detach', '--rm', '--network', 'none', '--tmpfs', '/var/lib/postgresql/data', '--name', container, '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', POSTGRES_IMAGE]);
        created = true;
        let ready = false;
        for (let i = 0; i < 120; i += 1) {
            try {
                if (await docker(['exec', container, 'cat', '/proc/1/comm']) === 'postgres') {
                    await docker(['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']);
                    ready = true;
                    break;
                }
            } catch { /* still starting */ }
            await new Promise((resolve) => setTimeout(resolve, 500));
        }
        assert.ok(ready, 'PostgreSQL did not start');

        await sql(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema private;
            grant usage on schema public to anon, authenticated, service_role;
            create table auth.users(id uuid primary key);
            create table public.businesses(id uuid primary key, owner_id uuid, name text);
            create table public.branches(id uuid primary key, biz_id uuid);
            create table public.branch_admins(user_id uuid, branch_id uuid);
            create table public.roles(id uuid primary key, key text, scope text);
            create table public.user_roles(user_id uuid, role_id uuid, biz_id uuid);
            create table public.user_global_roles(user_id uuid, role_id uuid);
            create table public.super_admins_legacy(user_id uuid);
            create table public.staff(id uuid primary key, biz_id uuid, user_id uuid, is_active boolean default true);
            create table public.branch_promotions(id uuid primary key, biz_id uuid references public.businesses on delete cascade, is_active boolean);
            create table public.visit_package_plans(id uuid primary key, biz_id uuid, is_active boolean);
            create table public.client_visit_packages(id uuid primary key, plan_id uuid, sale_price numeric);
            -- What 20261231250000 hangs its triggers on; its rules are in test-sections-finance-db.mjs.
            create table public.staff_shifts(id uuid primary key, biz_id uuid, status text, hours_worked numeric, total_amount numeric, master_share numeric, salon_share numeric,
                consumables_amount numeric, tips_amount numeric, guaranteed_amount numeric, topup_amount numeric);
            -- What 20261231930000 counts before a section goes off; its rules are in test-gift-certificates-db.mjs.
            create table public.gift_certificates(id uuid primary key, biz_id uuid references public.businesses on delete cascade, amount numeric,
                refund_amount numeric, valid_until date, cancelled_at timestamptz);
            create table public.staff_payouts(id uuid primary key, biz_id uuid);
            set check_function_bodies = off;`);
        // The live ones first, so the migration's create or replace keeps the live grants.
        await sql(`set check_function_bodies = off;\n${['public.finance_is_platform_admin(uuid)', 'public.enqueue_supply_reminders(integer)',
            'public.can_use_promotion(uuid,uuid,uuid,uuid)'].map(liveFunctionSql).join('\n')}`);
        await sql(`set check_function_bodies = off;\n${migration}`);
        // 20261231330000: the sections of a member without the retired role manager.
        await applyMigrationFunctionsWhereExist(sql, '20261231330000_retire_manager_role_rights.sql');
        // 20261231520000 (audit A11 step 2): the functions without the retired keys admin and manager.
        await applyMigrationFunctionsWhereExist(sql, '20261231520000_retire_admin_manager_functions.sql');
        // 20261231930000: «Подарочные сертификаты» is a section.
        await sql(`alter table public.business_sections drop constraint if exists business_sections_section_check;`);
        await applyGiftCertificateFunctions(sql);
        // 20261231300000 lets an administrator mark a visit; that rule is in scripts/sql/probe-administrators.sql.
        // 20261231740000: whom the live queue takes today; scripts/test-queue-and-slots-db.mjs covers it on the full chain.
        await sql(`set check_function_bodies = off;\n${['public.mark_booking_attendance_command(uuid,uuid,uuid,boolean)',
            'private.walk_in_evaluate(uuid,uuid,uuid,jsonb,text,date)'].map(liveFunctionSql).join('\n')}`);
        await sql(`insert into auth.users(id) values ${Object.values(who).map((u) => `('${u}')`).join(', ')};
            insert into public.businesses values ('${biz.a}', '${who.owner}', 'A'), ('${biz.b}', '${who.ownerB}', 'B');
            insert into public.branches values ('${branch.a}', '${biz.a}'), ('${branch.b}', '${biz.b}');
            insert into public.branch_admins values ('${who.branchAdmin}', '${branch.a}');
            insert into public.roles values ('${R.owner}', 'owner', 'business'), ('${R.admin}', 'admin', 'business'),
                ('${R.staff}', 'staff', 'business'), ('${R.client}', 'client', 'business'), ('${R.superAdmin}', 'super_admin', 'platform');
            insert into public.user_roles values ('${who.coOwner}', '${R.owner}', '${biz.a}'), ('${who.manager}', '${R.admin}', '${biz.a}'),
                ('${who.admin}', '${R.admin}', '${biz.a}'), ('${who.client}', '${R.client}', '${biz.a}');
            insert into public.user_global_roles values ('${who.platform}', '${R.superAdmin}');
            insert into public.staff values ('${card.master}', '${biz.a}', '${who.master}', true), ('${card.fired}', '${biz.a}', '${who.fired}', false);`);

        // ------------------------------------------------------------ grants
        const functions = ['public.set_business_section(uuid,text,boolean,uuid)', 'public.business_sections_for_member(uuid,uuid,uuid)'];
        const internal = ['private.business_section_on(uuid,text)', 'private.business_section_can_edit(uuid,uuid)', 'private.enforce_section_on()'];
        for (const role of ['anon', 'authenticated']) {
            assert.equal(await sql(`select has_table_privilege('${role}', 'public.business_sections', 'select,insert,update,delete,truncate,references,trigger')`), 'f', role);
            for (const fn of [...functions, ...internal]) assert.equal(await sql(`select has_function_privilege('${role}', '${fn}', 'execute')`), 'f', `${role} ${fn}`);
        }
        for (const fn of functions) assert.equal(await sql(`select has_function_privilege('service_role', '${fn}', 'execute')`), 't', fn);
        assert.equal(await sql(`select string_agg(p, ',' order by p) from unnest(array['select','insert','update','delete']) p
            where has_table_privilege('service_role', 'public.business_sections', p)`), 'select', 'service_role only reads');
        assert.equal(await sql(`select relrowsecurity and not exists (select 1 from pg_policy p where p.polrelid = c.oid)
            from pg_class c where c.oid = 'public.business_sections'::regclass`), 't', 'RLS on, no policies');
        assert.equal(await sql(`select count(*) from pg_proc p where p.oid::regprocedure::text = any(array['set_business_section(uuid,text,boolean,uuid)',
            'business_sections_for_member(uuid,uuid,uuid)']) and p.prosecdef
            and exists (select 1 from unnest(p.proconfig) c where c = 'search_path=pg_catalog, public')`), '2', 'definer with a pinned search_path');
        await fails(`set role service_role; insert into public.business_sections(biz_id, section, is_on) values ('${biz.a}', 'supplies', false);`, /permission denied/);

        for (const role of ['anon', 'authenticated', 'service_role']) {
            assert.equal(await sql(`select string_agg(p, ',' order by p) from unnest(array['select','insert','update','delete']) p
                where has_table_privilege('${role}', 'public.promotion_section_stops', p)`), role === 'service_role' ? 'select' : '', `stops: ${role}`);
        }
        assert.equal(await sql(`select relrowsecurity from pg_class where oid = 'public.promotion_section_stops'::regclass`), 't');

        // ------------------------------------------------------------ defaults and switching
        assert.equal(await on(biz.a, 'supplies'), 't', 'a missing row means on');
        assert.deepEqual(await member(who.owner, biz.a), { biz_id: biz.a, can_edit: true, rows: [] });
        const off = await set(biz.a, 'supplies', false, who.owner);
        assert.deepEqual([off.section, off.is_on], ['supplies', false]);
        assert.equal(await on(biz.a, 'supplies'), 'f');
        assert.equal(await on(biz.a, 'reports'), 't', 'another section is untouched');
        assert.equal(await on(biz.b, 'supplies'), 't', 'another business is untouched');
        const again = await set(biz.a, 'supplies', false, who.coOwner);
        assert.equal(again.changed_at, off.changed_at, 'a repeated press keeps the time');
        assert.equal(await sql(`select changed_by from public.business_sections where biz_id = '${biz.a}' and section = 'supplies'`), who.owner, '… and the person');
        assert.equal((await set(biz.a, 'supplies', true, who.coOwner)).is_on, true, 'the owner role may too');
        assert.equal(await on(biz.a, 'supplies'), 't');
        assert.equal((await set(biz.a, 'assistant', false, who.platform)).is_on, false, 'a platform admin for support');
        assert.equal((await set(biz.a, 'reports', false, who.owner)).is_on, false);

        for (const stranger of ['manager', 'admin', 'master', 'branchAdmin', 'client', 'ownerB']) {
            await fails(`set role service_role; select public.set_business_section('${biz.a}', 'supplies', false, '${who[stranger]}');`, /SECTION_FORBIDDEN/, stranger);
        }
        await fails(`set role service_role; select public.set_business_section('${id()}', 'supplies', false, '${who.platform}');`, /SECTION_FORBIDDEN/, 'no such business');
        // B2: both of the second step, switched off and on again.
        for (const section of ['visit_packages', 'promotions']) {
            assert.equal((await set(biz.b, section, false, who.ownerB)).is_on, false, section);
            assert.equal(await on(biz.b, section), 'f');
            assert.equal((await set(biz.b, section, true, who.ownerB)).is_on, true, section);
            await fails(`set role service_role; select public.set_business_section('${biz.b}', '${section}', false, '${who.manager}');`, /SECTION_FORBIDDEN/);
        }
        for (const bad of ["'walk_in_queue'", "'cash'", 'null']) {
            await fails(`set role service_role; select public.set_business_section('${biz.a}', ${bad}, false, '${who.owner}');`, /SECTION_INVALID/, bad);
        }
        await fails(`set role service_role; select public.set_business_section('${biz.a}', 'supplies', null, '${who.owner}');`, /SECTION_INVALID/);

        // ------------------------------------------------------------ the team reads
        const rows = [{ section: 'assistant', is_on: false }, { section: 'reports', is_on: false }, { section: 'supplies', is_on: true }];
        for (const reader of ['owner', 'coOwner', 'platform', 'branchAdmin', 'master']) {
            assert.deepEqual(await member(who[reader], biz.a), { biz_id: biz.a, can_edit: ['owner', 'coOwner', 'platform'].includes(reader), rows }, reader);
        }
        // A row of the retired key admin (20261231510000) opens nothing any more (20261231520000, audit A11 step 2).
        for (const retired of ['manager', 'admin']) {
            await fails(`set role service_role; select public.business_sections_for_member('${who[retired]}', '${biz.a}', null);`, /SECTION_FORBIDDEN/, retired);
        }
        assert.deepEqual(await member(who.master, null, card.master), { biz_id: biz.a, can_edit: false, rows }, 'by the card');
        for (const [actor, b, staff] of [[who.client, biz.a], [who.fired, biz.a], [who.ownerB, biz.a], [who.owner, biz.b], [who.fired, null, card.fired],
            [who.manager, null, card.master], [who.master, biz.b, card.master], [who.owner, null]]) {
            await fails(`set role service_role; select public.business_sections_for_member('${actor}', ${b ? `'${b}'` : 'null'}, ${staff ? `'${staff}'` : 'null'});`, /SECTION_FORBIDDEN/);
        }

        // ------------------------------------------------------------ concurrency and deletes
        await Promise.all(Array.from({ length: 8 }, (_, i) => set(biz.a, 'supplies', i % 2 === 0, who.owner)));
        assert.equal(await sql(`select count(*) from public.business_sections where biz_id = '${biz.a}' and section = 'supplies'`), '1', 'one row after a race');
        await sql(`delete from auth.users where id = '${who.owner}';`);
        assert.equal(await sql(`select count(*) from public.business_sections where biz_id = '${biz.a}' and changed_by = '${who.owner}'`), '0');
        assert.equal(await sql(`select count(*) from public.business_sections where biz_id = '${biz.a}'`), '3', 'the state stays');
        await sql(`delete from public.businesses where id = '${biz.a}';`);
        assert.equal(await sql(`select count(*) from public.business_sections where biz_id = '${biz.a}'`), '0');

        await assertLiveFunctions(sql, { suite: 'test-business-sections-isolated.cjs' });
        console.log('PASS business sections: grants, missing row = on, owner and platform admin only, repeated press, team read, race, deletes');
    } finally {
        if (created) await docker(['rm', '--force', container]).catch(() => undefined);
    }
})().catch((error) => { console.error(error); process.exitCode = 1; });
