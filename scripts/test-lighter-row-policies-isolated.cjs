// Integration check of 20261231860000_lighter_row_policies (bug B-104). That file rewrites the row policies of nine tables so that Postgres
// asks who the viewer is once per query; nobody may read, change, delete or add one row more or less because of it. A disposable PostgreSQL
// gets the nine tables with every kind of row (three businesses, closed branches, dismissed masters, services switched off) and every kind
// of person (owner by the column, by the role or by both, working and dismissed masters, clients, three stores of the super administrator,
// suspended, banned and deleted accounts, a visitor). The table «person, table, action: rows» is taken with the previous policies, which the
// rollback file sets, with the new ones, after the rollback, and after the migration again: all four must be equal.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { SUPABASE_DEFAULT_PRIVILEGES, assertLiveFunctions, liveFunctionSql } = require('./lib/live-schema.cjs');

const read = (...file) => fs.readFileSync(path.join(__dirname, '..', 'supabase', ...file), 'utf8').replace(/\r/g, '');
const migration = read('migrations', '20261231860000_lighter_row_policies.sql');
const rollback = read('rollback', '20261231860000_previous_policies.sql');

const container = `kezek-lighter-policies-${randomUUID()}`;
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

const PEOPLE = ['owner', 'co-owner', 'owner without the role', 'master', 'dismissed master', 'client', 'client by role', 'stranger',
    'super by the platform role', 'super by the old list', 'super by a role without a business', 'suspended owner', 'banned owner', 'deleted owner',
    'owner back after a deletion'];
const personId = (name) => `00000000-0000-4000-8000-${String(PEOPLE.indexOf(name) + 1).padStart(12, '0')}`;
const SESSION = '00000000-0000-4000-8000-0000000000ff';
const TABLES = ['businesses', 'branches', 'services', 'staff', 'service_staff', 'user_roles', 'bookings', 'booking_services', 'reviews'];

// The policies the migration changes: they start closed, the rollback file gives them the text they had in production.
const CHANGED = [
    ['bookings', 'Business owners can view own bookings', 'select'], ['bookings', 'Staff can view own bookings', 'select'],
    ['businesses', 'Business owners can view own businesses', 'select'], ['businesses', 'manage businesses by role', 'all'],
    ...['branches', 'services', 'staff'].flatMap((table) => [
        [table, `Business owners can manage own ${table}`, 'all'], [table, `Clients can view ${table} of own bookings`, 'select'],
        [table, `Members can view ${table} of own business`, 'select'],
    ]),
    ['service_staff', 'service_staff_select', 'select', 'public'],
    ['user_roles', 'user_roles_manage_by_biz_admin', 'all'], ['user_roles', 'user_roles_manage_super', 'all'],
    ['user_roles', 'user_roles_select_self_or_super', 'select'], ['reviews', 'Users can select own reviews', 'select'],
];
const OWNER_OF_LINK = `exists (select 1 from public.services svc join public.user_roles ur on ur.biz_id = svc.biz_id join public.roles r on r.id = ur.role_id
        where svc.id = service_staff.service_id and ur.user_id = (select auth.uid()) and r.key = 'owner')
    or public.has_role('owner', (select st.biz_id from public.staff st where st.id = service_staff.staff_id)) or (select public.is_super_admin())`;

const fixture = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
${SUPABASE_DEFAULT_PRIVILEGES}
create schema auth;
create schema private;
revoke all on schema private from public;
create function auth.uid() returns uuid language sql stable as $$ select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
grant usage on schema auth, public to anon, authenticated, service_role;
create table auth.users (id uuid primary key, banned_until timestamptz);
create table auth.sessions (id uuid primary key, user_id uuid not null);

create table public.roles (id uuid primary key default gen_random_uuid(), key text not null unique, scope text not null);
create table public.user_global_roles (user_id uuid not null, role_id uuid not null references public.roles(id));
create table public.super_admins_legacy (user_id uuid primary key);
create table public.user_suspensions (user_id uuid primary key);
create table public.user_lifecycle_commands (user_id uuid primary key);
create table public.businesses (id uuid primary key default gen_random_uuid(), label text not null, owner_id uuid, is_approved boolean not null);
create table public.user_roles (id uuid primary key default gen_random_uuid(), label text, user_id uuid not null, biz_id uuid, role_id uuid not null references public.roles(id));
create table public.branches (id uuid primary key default gen_random_uuid(), label text not null, biz_id uuid not null, is_active boolean not null);
create table public.services (id uuid primary key default gen_random_uuid(), label text not null, biz_id uuid not null, active boolean not null);
create table public.staff (id uuid primary key default gen_random_uuid(), label text not null, biz_id uuid not null, user_id uuid, is_active boolean not null);
create table public.service_staff (label text, service_id uuid not null, staff_id uuid not null, primary key (service_id, staff_id));
create table public.bookings (id uuid primary key default gen_random_uuid(), label text not null, biz_id uuid not null, branch_id uuid, service_id uuid,
    staff_id uuid, client_id uuid);
create table public.booking_services (id uuid primary key default gen_random_uuid(), label text not null, booking_id uuid not null, service_id uuid not null);
create table public.reviews (id uuid primary key default gen_random_uuid(), label text not null, booking_id uuid not null, client_id uuid);

insert into auth.users (id, banned_until) values
    ${PEOPLE.map((name) => `('${personId(name)}', ${name === 'banned owner' ? `now() + interval '30 days'` : 'null'})`).join(',\n    ')};
insert into auth.sessions values ('${SESSION}', '${personId('owner back after a deletion')}');
insert into public.user_suspensions values ('${personId('suspended owner')}');
insert into public.user_lifecycle_commands values ('${personId('deleted owner')}'), ('${personId('owner back after a deletion')}');
insert into public.roles (key, scope) values ('owner', 'business'), ('staff', 'business'), ('client', 'business'), ('super_admin', 'platform');
insert into public.user_global_roles select '${personId('super by the platform role')}', id from public.roles where key = 'super_admin';
insert into public.super_admins_legacy values ('${personId('super by the old list')}');

-- A waits for approval, B is approved, C waits and its owner has no role row.
insert into public.businesses (label, owner_id, is_approved) values ('A', '${personId('owner')}', false), ('B', '${personId('suspended owner')}', true),
    ('C', '${personId('owner without the role')}', false);
insert into public.user_roles (user_id, biz_id, role_id)
    select x.person::uuid, b.id, r.id from (values ('${personId('owner')}', 'A', 'owner'), ('${personId('co-owner')}', 'A', 'owner'), ('${personId('master')}', 'A', 'staff'),
        ('${personId('client by role')}', 'A', 'client'), ('${personId('super by a role without a business')}', null, 'super_admin'),
        -- A super administrator's key inside one business opens nothing.
        ('${personId('client by role')}', 'B', 'super_admin'),
        ('${personId('suspended owner')}', 'B', 'owner'), ('${personId('banned owner')}', 'A', 'owner'), ('${personId('deleted owner')}', 'A', 'owner'),
        ('${personId('owner back after a deletion')}', 'C', 'owner')) x(person, biz, role)
      join public.roles r on r.key = x.role left join public.businesses b on b.label = x.biz;
update public.user_roles u set label = r.key || ' ' || coalesce((select b.label from public.businesses b where b.id = u.biz_id), 'everywhere')
    || ' ' || right(u.user_id::text, 2) from public.roles r where r.id = u.role_id;
insert into public.branches (label, biz_id, is_active) select b.label || ' ' || s.name, b.id, s.is_on from public.businesses b, (values ('open', true), ('closed', false)) s(name, is_on);
insert into public.services (label, biz_id, active) select b.label || ' ' || s.name, b.id, s.is_on from public.businesses b, (values ('on', true), ('off', false)) s(name, is_on);
insert into public.staff (label, biz_id, user_id, is_active)
    select b.label || ' ' || s.name, b.id, case when b.label = 'A' then s.person::uuid end, s.is_on from public.businesses b,
        (values ('works', true, '${personId('master')}'), ('left', false, '${personId('dismissed master')}')) s(name, is_on, person);
insert into public.service_staff select s.label || ' - ' || right(m.label, -2), s.id, m.id from public.services s join public.staff m on m.biz_id = s.biz_id;
-- In each business: a visit of the client in the closed branch, with the master who left and the service that is off; a guest's visit to the working master.
insert into public.bookings (label, biz_id, branch_id, service_id, staff_id, client_id)
    select b.label || ' client', b.id, (select id from public.branches where label = b.label || ' closed'), (select id from public.services where label = b.label || ' off'),
        (select id from public.staff where label = b.label || ' left'), '${personId('client')}'::uuid from public.businesses b where b.label <> 'C'
    union all
    select b.label || ' guest', b.id, (select id from public.branches where label = b.label || ' open'), (select id from public.services where label = b.label || ' on'),
        (select id from public.staff where label = b.label || ' works'), null from public.businesses b;
insert into public.booking_services (label, booking_id, service_id) select k.label, k.id, k.service_id from public.bookings k;
insert into public.reviews (label, booking_id, client_id) select k.label, k.id, k.client_id from public.bookings k;

${['public.user_lifecycle_access_allowed()', 'public.is_super_admin()', 'public.has_role(text,uuid)'].map(liveFunctionSql).join('\n')}
${TABLES.map((table) => `alter table public.${table} enable row level security;
create policy kezek_lifecycle_access on public.${table} as restrictive for all to authenticated
    using ((select public.user_lifecycle_access_allowed())) with check ((select public.user_lifecycle_access_allowed()));`).join('\n')}
-- Wider than production on purpose: here only the policies decide.
grant select, insert, update, delete on all tables in schema public to anon, authenticated;
alter table public.roles enable row level security;
create policy roles_select_all on public.roles for select to authenticated using (true);

-- The policies the migration leaves alone (pg_policies, 28 December 2026).
create policy bookings_select_client on public.bookings for select to authenticated using (client_id = (select auth.uid()));
create policy "Super admins can manage all booking_services" on public.booking_services for all to authenticated
    using ((select public.is_super_admin())) with check ((select public.is_super_admin()));
create policy "Public can view approved businesses" on public.businesses for select to anon, authenticated using (is_approved = true);
create policy "Super admins can manage all businesses" on public.businesses for all to authenticated
    using ((select public.is_super_admin())) with check ((select public.is_super_admin()));
create policy "Public can view active branches" on public.branches for select to anon, authenticated
    using (is_active = true and biz_id in (select b.id from public.businesses b where b.is_approved = true));
create policy "Public can view active services" on public.services for select to anon, authenticated
    using (active = true and biz_id in (select b.id from public.businesses b where b.is_approved = true));
create policy "Public can view active staff" on public.staff for select to anon, authenticated
    using (is_active = true and biz_id in (select b.id from public.businesses b where b.is_approved = true));
create policy "Staff can view own profile" on public.staff for select to authenticated using (user_id = (select auth.uid()));
create policy service_staff_insert on public.service_staff for insert to authenticated with check (${OWNER_OF_LINK});
create policy service_staff_update on public.service_staff for update to authenticated using (${OWNER_OF_LINK}) with check (${OWNER_OF_LINK});
create policy service_staff_delete on public.service_staff for delete to authenticated using (${OWNER_OF_LINK});
${CHANGED.map(([table, name, command, role = 'authenticated']) => `create policy "${name}" on public.${table} for ${command} to ${role} using (false);`).join('\n')}
`;

// One line per person, table and action. Writes are undone at once; a row that may be added is a copy of an existing one with a new key.
const matrixSql = `
begin;
-- As in production; with it on, the previous policies are compiled anew for every statement.
set local jit = off;
create temp table t_out (who text, tab text, act text, res text);
do $matrix$
declare p record; t text; v text; k record;
begin
    for p in select * from (values ${[...PEOPLE.map((name) => `('${name}', '{"role":"authenticated","sub":"${personId(name)}"${
        name === 'owner back after a deletion' ? `,"session_id":"${SESSION}"` : ''}}', 'authenticated')`),
    `('visitor', '{"role":"anon"}', 'anon')`, `('no account', '{"role":"authenticated"}', 'authenticated')`].join(',\n        ')}) x(who, claims, rol) loop
        foreach t in array array[${TABLES.map((table) => `'${table}'`).join(', ')}] loop
            perform set_config('request.jwt.claims', p.claims, true), set_config('role', p.rol, true);
            execute format('select coalesce(string_agg(label, '', '' order by label), ''-'') from public.%I', t) into v;
            insert into pg_temp.t_out values (p.who, t, 'reads', v);
            begin
                execute format('with u as (update public.%I set label = label returning label) select coalesce(string_agg(label, '', '' order by label), ''-'') from u', t) into v;
                raise exception using errcode = 'P0B04';
            exception when sqlstate 'P0B04' then null; when insufficient_privilege then v := 'refused';
            end;
            insert into pg_temp.t_out values (p.who, t, 'changes', v);
            begin
                execute format('with d as (delete from public.%I returning label) select coalesce(string_agg(label, '', '' order by label), ''-'') from d', t) into v;
                raise exception using errcode = 'P0B04';
            exception when sqlstate 'P0B04' then null; when insufficient_privilege then v := 'refused';
            end;
            insert into pg_temp.t_out values (p.who, t, 'deletes', v);
            v := '';
            for k in execute format('select label, row_json from pg_temp.t_new where tab = %L order by label', t) loop
                begin
                    execute format('insert into public.%1$I select * from jsonb_populate_record(null::public.%1$I, $1)', t) using k.row_json;
                    raise exception using errcode = 'P0B04';
                exception when sqlstate 'P0B04' then v := v || ', ' || k.label; when insufficient_privilege then null;
                end;
            end loop;
            insert into pg_temp.t_out values (p.who, t, 'adds', coalesce(nullif(substr(v, 3), ''), '-'));
            perform set_config('role', 'none', true);
        end loop;
    end loop;
end $matrix$;
select who || ' | ' || tab || ' | ' || act || ' | ' || res from t_out order by who, tab, act;
rollback;`;
const newRows = `
create temp table t_new (tab text, label text, row_json jsonb);
${TABLES.map((table) => `insert into t_new select '${table}', x.label, to_jsonb(x) || ${table === 'service_staff'
        // The pair is the key, so a new pair: every service with a master of its business who is not there yet.
        ? `jsonb_build_object('staff_id', gen_random_uuid())` : `jsonb_build_object('id', gen_random_uuid())`} from public.${table} x;`).join('\n')}
grant select, insert on t_out, t_new to anon, authenticated;`;
const matrix = async () => (await sql(matrixSql.replace('do $matrix$', `${newRows}\ndo $matrix$`))).split('\n').filter(Boolean);

const EXPECTED = [
    'owner | bookings | reads | A client, A guest',
    'owner | reviews | reads | A client, A guest',
    'co-owner | staff | changes | A left, A works',
    'co-owner | reviews | reads | -',
    'owner without the role | services | reads | B on, C off, C on',
    'owner without the role | bookings | reads | -',
    'master | bookings | reads | A guest',
    'master | booking_services | reads | A guest',
    'master | services | adds | -',
    'dismissed master | bookings | reads | -',
    'dismissed master | staff | reads | A left, B works',
    'client | branches | reads | A closed, B closed, B open',
    'client | booking_services | reads | A client, B client',
    'client | bookings | adds | -',
    'client by role | user_roles | reads | client A 07, super_admin B 07',
    'stranger | service_staff | reads | B on - left, B on - works',
    'super by the old list | businesses | deletes | A, B, C',
    'super by the old list | user_roles | reads | -',
    'super by a role without a business | user_roles | deletes | client A 07, owner A 01, owner A 02, owner A 13, owner A 14, owner B 12, owner C 15, staff A 04, super_admin B 07, super_admin everywhere 11',
    'suspended owner | businesses | reads | -',
    'banned owner | branches | reads | -',
    'deleted owner | bookings | reads | -',
    'owner back after a deletion | bookings | reads | C guest',
    'visitor | staff | reads | B works',
    'visitor | user_roles | reads | -',
    'no account | businesses | reads | B',
];

// Runs the action while somebody else is inside a transaction that has read the table.
const whileBusy = async (table, action) => {
    const holder = sql(`set application_name = 'busy'; begin; select count(*) from public.${table}; select pg_sleep(60); commit;`).catch(() => {});
    for (let i = 0; await sql(`select count(*) from pg_locks l join pg_stat_activity a using (pid)
        where a.application_name = 'busy' and l.relation = 'public.${table}'::regclass and l.granted`) === '0'; i += 1) {
        assert.ok(i < 100, `nobody holds ${table}`);
        await new Promise((r) => setTimeout(r, 100));
    }
    try {
        await action();
    } finally {
        await sql("select pg_terminate_backend(pid) from pg_stat_activity where application_name = 'busy'");
        await holder;
    }
};
const rules = () => sql(`select md5(string_agg(tablename || policyname || coalesce(qual, '') || coalesce(with_check, ''), '|' order by tablename, policyname))
    from pg_policies where schemaname = 'public'`);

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
            await new Promise((r) => setTimeout(r, 500));
        }
        assert.ok(ready, 'PostgreSQL did not start');

        await sql(fixture);
        await sql(rollback);
        const before = await matrix();
        // The table is not empty and says what production allows (the fixture grants every write, so «adds» is what the policies would let in).
        for (const line of EXPECTED) assert.ok(before.includes(line), `expected «${line}», got «${before.find((other) => other.startsWith(line.slice(0, line.lastIndexOf('|'))))}»`);
        assert.equal(before.length, (PEOPLE.length + 2) * TABLES.length * 4);

        // Somebody is in one of the tables: the file ends at once and changes nothing. It never waits holding other tables: a booking being
        // made could deadlock with it, and Postgres may end the booking.
        const previous = await rules();
        await whileBusy('bookings', () => assert.rejects(sql(migration), /could not obtain lock on relation "public\.bookings"/));
        assert.equal(await rules(), previous);

        await sql(migration);
        assert.deepEqual(await matrix(), before, 'the lighter policies change nobody\'s rows');
        const lighter = await rules();
        assert.notEqual(lighter, previous);
        await whileBusy('user_roles', () => assert.rejects(sql(rollback), /could not obtain lock on relation "public\.user_roles"/));
        assert.equal(await rules(), lighter);

        // The point of the file: who the viewer is comes from the lists, so no plan reads the roles, and no list is asked per row.
        for (const table of TABLES.filter((name) => name !== 'user_roles')) {
            const plan = await sql(`begin; set local role authenticated;
do $claims$ begin perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"${personId('owner')}"}', true); end $claims$;
explain (verbose, costs off) select * from public.${table}; rollback;`);
            assert.match(plan, /viewer_\w+_ids\(\)|user_lifecycle_access_allowed\(\)/, table);
            assert.doesNotMatch(plan, /public\.(user_roles|roles|user_global_roles)\b/, `${table}: a policy reads the roles inside the query`);
            const perRow = plan.split('\n').filter((line) => /Filter:|Index Cond:/.test(line) && /viewer_\w+_ids|is_super_admin|has_role/.test(line));
            assert.deepEqual(perRow, [], `${table}: a helper is asked for every row`);
        }

        // The lists answer only through the policies: schema private is closed, and a visitor may run only the one of the policy for everyone.
        await assert.rejects(sql('set role authenticated; select private.viewer_owner_biz_ids()'), /permission denied for schema private/);
        assert.equal(await sql(`select string_agg(p.proname, ',' order by p.proname) from pg_proc p where p.pronamespace = 'private'::regnamespace
            and has_function_privilege('anon', p.oid, 'execute')`), 'viewer_role_biz_ids');
        assert.equal(await sql(`select count(*) from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname like 'viewer%'
            and has_function_privilege('authenticated', p.oid, 'execute') and p.prosecdef and p.proargtypes = ''`), '8');

        await sql(rollback);
        assert.deepEqual(await matrix(), before, 'the rollback gives the previous policies back');
        assert.equal(await rules(), previous);
        await sql(rollback);
        await sql(migration);
        assert.deepEqual(await matrix(), before);

        await assertLiveFunctions(sql, { suite: 'test-lighter-row-policies-isolated.cjs' });
        console.log(`Lighter row policies (B-104): ${before.length} answers «who reads, changes, deletes and adds what» are the same before, after and rolled back.`);
    } finally {
        if (created) await docker(['rm', '-f', container]).catch(() => {});
    }
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
