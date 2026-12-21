// Access-control integration fixture for 20261117200000_close_client_write_paths. A disposable
// PostgreSQL reproduces the production grants and policies (Supabase defaults: ALL for client
// roles), shows each exposure, applies the real migration and checks clients, managers, branch
// admins, SECURITY DEFINER commands and the service role.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { assertLiveFunctions, liveFunctionSql, SUPABASE_DEFAULT_PRIVILEGES } = require('./lib/live-schema.cjs');

const migrations = path.join(__dirname, '..', 'supabase', 'migrations');
const read = (file) => fs.readFileSync(path.join(migrations, file), 'utf8').replace(/\r/g, '');
// One CREATE FUNCTION statement of an earlier migration, from its first line to its terminator.
function extract(file, start, end) {
    const text = read(file);
    const from = text.indexOf(start);
    assert.ok(from >= 0, `${start} not found in ${file}`);
    const to = text.indexOf(end, from);
    assert.ok(to > from, `${end} not found after ${start} in ${file}`);
    return text.slice(from, to + end.length);
}
const baselineFunction = (name) => extract('20261009110000_prod_baseline.sql', `CREATE OR REPLACE FUNCTION "public"."${name}"(`, '\n$$;');

const container = `kezek-client-writes-${randomUUID()}`;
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
const asRole = (role, id, body) =>
    sql(`set role ${role}; set request.jwt.claims='{"sub":"${id}","role":"${role}"}'; ${body}`);
// Number of rows a write statement touched. psql's ROW_COUNT avoids RETURNING, which would also
// apply SELECT policies and privileges to the written rows.
const touched = (role, id, statement) => asRole(role, id, `${statement};\n\\echo :ROW_COUNT`);

const [owner, manager, staffUser, stranger, branchAdmin, otherOwner] = Array.from({ length: 6 }, () => randomUUID());
const [biz, otherBiz, branchA, branchB, staffA] = Array.from({ length: 5 }, () => randomUUID());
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

        await sql(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
            create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
            create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role' $$;
            grant usage on schema auth to anon, authenticated, service_role;
            alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
            ${SUPABASE_DEFAULT_PRIVILEGES}

            create table auth.users(id uuid primary key, email text, phone text, raw_user_meta_data jsonb, created_at timestamptz default now(),
                email_confirmed_at timestamptz, phone_confirmed_at timestamptz, deleted_at timestamptz);
            create table public.businesses(id uuid primary key, name text, categories text[], is_approved boolean default true,
                owner_id uuid, branch_limit integer default 1, rating_score numeric);
            create table public.branches(id uuid primary key, biz_id uuid references public.businesses(id), name text, is_active boolean not null default true);
            create table public.staff(id uuid primary key default gen_random_uuid(), biz_id uuid references public.businesses(id),
                branch_id uuid references public.branches(id), full_name text, skills text[], is_active boolean default true,
                created_at timestamptz default now(), email text, phone text, user_id uuid, avatar_url text,
                percent_master numeric default 60, percent_salon numeric default 40, hourly_rate numeric, rating_score numeric,
                rating_updated_at timestamptz, last_rating_recalculated_at timestamptz);
            create table public.roles(id uuid primary key default gen_random_uuid(), key text unique, scope text);
            create table public.user_roles(user_id uuid, biz_id uuid, role_id uuid references public.roles(id));
            create table public.user_global_roles(user_id uuid, role_id uuid references public.roles(id));
            create table public.super_admins_legacy(user_id uuid primary key);
            create table public.branch_admins(branch_id uuid, user_id uuid);
            create table public.user_suspensions(user_id uuid primary key references auth.users(id), reason text,
                created_at timestamptz default now(), created_by uuid);

            create view public.auth_users_view as select id, email, phone, created_at from auth.users
                where id = auth.uid() or current_user = any (array['postgres', 'service_role']::name[]);
            create view public.current_staff_branch as select distinct on (s.id) s.id as staff_id, s.branch_id from public.staff s order by s.id;

            -- The role and finance access helpers as they are live.
            ${liveFunctionSql('public.is_super_admin()')}
            ${liveFunctionSql('public.has_role(text,uuid)')}
            ${liveFunctionSql('public.has_branch_admin(uuid)')}
            ${liveFunctionSql('public.finance_is_platform_admin(uuid)')}
            ${liveFunctionSql('public.finance_can_manage_business(uuid,uuid)')}

            -- Production bodies of the functions the migration drops or replaces, from the baseline.
            ${['grant_role_rpc', 'revoke_role_rpc', 'assign_business_owner', 'delete_business_cascade', 'cat_remove_slug', 'cat_replace_slug']
                .map(baselineFunction).join('\n')}
            -- A checked command that writes staff as its owner (like the transfer and shift close commands).
            create function public.fixture_definer_set_rate(p_staff uuid, p_rate numeric) returns void language sql security definer as $$
                update public.staff set hourly_rate = p_rate where id = p_staff $$;

            alter table public.user_suspensions enable row level security;
            create policy user_suspensions_self_read on public.user_suspensions for select using (user_id = auth.uid());
            create policy user_suspensions_srv_all on public.user_suspensions using (auth.role() = 'service_role') with check (true);

            alter table public.staff enable row level security;
            create policy "Public can view active staff" on public.staff for select to authenticated, anon using (is_active);
            create policy "Staff can update own profile" on public.staff for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
            create policy "Business owners can manage own staff" on public.staff to authenticated
                using (biz_id in (select ur.biz_id from public.user_roles ur join public.roles r on r.id = ur.role_id
                    where ur.user_id = auth.uid() and r.key in ('owner', 'admin', 'manager')))
                with check (biz_id in (select ur.biz_id from public.user_roles ur join public.roles r on r.id = ur.role_id
                    where ur.user_id = auth.uid() and r.key in ('owner', 'admin', 'manager')));
            create policy manage_staff_by_branch on public.staff to authenticated using (public.has_branch_admin(branch_id)) with check (public.has_branch_admin(branch_id));

            alter table public.businesses enable row level security;
            create policy "Public can view approved businesses" on public.businesses for select using (is_approved);
            create policy "Business owners can update own businesses" on public.businesses for update to authenticated
                using (owner_id = auth.uid()) with check (owner_id = auth.uid());
            create policy "update business by role" on public.businesses for update
                using (auth.uid() is not null and (public.has_role('owner', id) or public.has_role('admin', id) or public.has_role('manager', id)));
            create policy "manage businesses by role" on public.businesses to authenticated
                using (public.has_role('owner', id) or public.has_role('admin', id) or public.has_role('manager', id))
                with check (public.has_role('owner', id) or public.has_role('admin', id) or public.has_role('manager', id));

            alter table public.branches enable row level security;
            create policy branches_read on public.branches for select using (true);
            alter table public.user_roles enable row level security;
            create policy user_roles_self on public.user_roles for select using (user_id = auth.uid());

            insert into auth.users(id, email, email_confirmed_at) select id, id || '@unit.test', now() from unnest(array[
                '${owner}', '${manager}', '${staffUser}', '${stranger}', '${branchAdmin}', '${otherOwner}']::uuid[]) id;
            insert into public.roles(key) values ('owner'), ('admin'), ('staff'), ('super_admin');
            insert into public.businesses(id, name, owner_id, categories) values
                ('${biz}', 'Salon', '${owner}', array['barber', 'spa']), ('${otherBiz}', 'Other', '${otherOwner}', array['barber', 'spa', 'nails']);
            insert into public.branches values ('${branchA}', '${biz}', 'A'), ('${branchB}', '${otherBiz}', 'B');
            insert into public.user_roles(user_id, biz_id, role_id) select '${manager}'::uuid, '${biz}'::uuid, id from public.roles where key = 'admin';
            -- The "manager" holds the old business-wide role admin for the exposure below, then becomes a co-owner (the role owner):
            -- the roles manager and admin are retired (20261231330100, 20261231510000; audit A11 step 2).
            insert into public.user_roles(user_id, biz_id, role_id) select '${owner}'::uuid, '${biz}'::uuid, id from public.roles where key = 'owner';
            insert into public.branch_admins values ('${branchA}', '${branchAdmin}');
            insert into public.staff(id, biz_id, branch_id, full_name, user_id, percent_master, percent_salon, hourly_rate)
                values ('${staffA}', '${biz}', '${branchA}', 'Aida', '${staffUser}', 60, 40, 150);`);

        // The fixture reproduces each exposure before the migration (every write is reverted).
        assert.equal(await touched('anon', stranger, `insert into public.user_suspensions(user_id, reason) values ('${owner}', 'x')`), '1');
        assert.equal(await touched('anon', stranger, `insert into public.auth_users_view(id, email) values ('${randomUUID()}', 'x@unit.test')`), '1');
        assert.equal(await touched('authenticated', stranger, `update public.auth_users_view set email = 'taken@unit.test' where id = auth.uid()`), '1');
        assert.equal(await touched('authenticated', staffUser, `update public.staff set percent_master = 100, percent_salon = 0, hourly_rate = 9999 where user_id = auth.uid()`), '1');
        assert.equal(await touched('authenticated', owner, `update public.businesses set is_approved = true, branch_limit = 99 where id = '${biz}'`), '1');
        assert.equal(await touched('authenticated', branchAdmin, `insert into public.staff(biz_id, branch_id, full_name) values ('${otherBiz}', '${branchA}', 'Ghost')`), '1');
        await asRole('authenticated', manager, `select public.grant_role_rpc('${manager}', '${biz}', 'owner')`);
        assert.equal(await sql(`select count(*) from public.user_roles ur join public.roles r on r.id = ur.role_id where ur.user_id = '${manager}' and r.key = 'owner'`), '1');
        await sql(`delete from public.user_suspensions; delete from auth.users where email = 'x@unit.test';
            update auth.users set email = id || '@unit.test'; delete from public.staff where full_name = 'Ghost';
            update public.staff set percent_master = 60, percent_salon = 40, hourly_rate = 150;
            update public.businesses set branch_limit = 1;
            delete from public.user_roles ur using public.roles r where r.id = ur.role_id and ur.user_id = '${manager}' and r.key = 'owner';
            update public.user_roles set role_id = (select id from public.roles where key = 'owner') where user_id = '${manager}';`);

        await sql(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261117200000_close_client_write_paths.sql'), 'utf8'));
        // The live staff guard is the one 20261120090000 redefines (API-06, test-staff-invitations-isolated.cjs).
        await sql(read('20261120090000_staff_invitations.sql'));
        // ...and 20261124090000 keeps accept_staff_invitation as live (the invitation lifecycle fixes).
        await sql(read('20261124090000_staff_invitation_lifecycle.sql'));
        // ...and 20261231270000 drops the policy that let a branch admin edit the cards of the branch.
        await sql('drop policy manage_staff_by_branch on public.staff');

        // DB-01: only the service role writes suspensions; users still read their own.
        for (const role of ['anon', 'authenticated']) {
            await assert.rejects(touched(role, stranger, `insert into public.user_suspensions(user_id, reason) values ('${owner}', 'x')`), /permission denied/, role);
        }
        assert.equal(await touched('service_role', stranger, `insert into public.user_suspensions(user_id, reason) values ('${stranger}', 'x')`), '1');
        assert.equal(await asRole('authenticated', stranger, 'select count(*) from public.user_suspensions'), '1');
        assert.equal(await asRole('authenticated', owner, 'select count(*) from public.user_suspensions'), '0');
        await assert.rejects(touched('authenticated', stranger, `delete from public.user_suspensions where user_id = auth.uid()`), /permission denied/);

        // DB-02: views over auth.users and other project views are read-only for clients.
        await assert.rejects(touched('anon', stranger, `insert into public.auth_users_view(id, email) values ('${randomUUID()}', 'x@unit.test')`), /permission denied/);
        await assert.rejects(touched('authenticated', stranger, `update public.auth_users_view set email = 'taken@unit.test' where id = auth.uid()`), /permission denied/);
        await assert.rejects(touched('authenticated', stranger, `delete from public.auth_users_view where id = auth.uid()`), /permission denied/);
        assert.equal(await asRole('authenticated', stranger, 'select email from public.auth_users_view'), `${stranger}@unit.test`);
        assert.equal(await asRole('service_role', stranger, 'select count(*) from public.auth_users_view'), '6');
        assert.equal(await sql(`select has_table_privilege('authenticated', 'public.current_staff_branch', 'INSERT')
            or has_table_privilege('anon', 'public.current_staff_branch', 'UPDATE')`), 'f');
        assert.equal(await sql(`select has_table_privilege('authenticated', 'public.current_staff_branch', 'SELECT')`), 't');

        // DB-03: staff cannot change their own pay terms, activity or business.
        assert.equal(await touched('authenticated', staffUser, `update public.staff set percent_master = 100, percent_salon = 0 where user_id = auth.uid()`), '0');
        assert.equal(await touched('authenticated', staffUser, `update public.staff set full_name = 'Me' where user_id = auth.uid()`), '0');
        assert.equal(await sql(`select percent_master || '|' || hourly_rate || '|' || full_name from public.staff where id = '${staffA}'`), '60|150|Aida');

        // Managers of the business keep managing staff, within their business.
        assert.equal(await touched('authenticated', manager, `update public.staff set percent_master = 70, percent_salon = 30, hourly_rate = 200,
            is_active = true, phone = '+996555000000' where id = '${staffA}'`), '1');
        assert.equal(await touched('authenticated', owner, `update public.staff set full_name = 'Aida K.' where id = '${staffA}'`), '1');
        await assert.rejects(touched('authenticated', manager, `update public.staff set biz_id = '${otherBiz}' where id = '${staffA}'`), /STAFF_FIELD_READ_ONLY/);
        await assert.rejects(touched('authenticated', manager, `update public.staff set rating_score = 5 where id = '${staffA}'`), /STAFF_FIELD_READ_ONLY/);
        // API-06: managers no longer link a card to an account; only the invited person does.
        await assert.rejects(touched('authenticated', manager, `update public.staff set user_id = '${stranger}' where id = '${staffA}'`), /STAFF_USER_LINK_FORBIDDEN/);
        await assert.rejects(touched('authenticated', manager, `insert into public.staff(biz_id, branch_id, full_name, user_id) values ('${biz}', '${branchA}', 'Linked', '${stranger}')`), /STAFF_USER_LINK_FORBIDDEN/);
        assert.equal(await touched('authenticated', manager, `insert into public.staff(biz_id, branch_id, full_name, rating_score) values ('${biz}', '${branchA}', 'New', 5)`), '1');
        assert.equal(await sql(`select coalesce(rating_score::text, 'null') from public.staff where full_name = 'New'`), 'null');
        await assert.rejects(touched('authenticated', manager, `insert into public.staff(biz_id, branch_id, full_name) values ('${biz}', '${branchB}', 'Cross')`), /STAFF_WRITE_FORBIDDEN/);
        await assert.rejects(touched('authenticated', manager, `delete from public.staff where id = '${staffA}'`), /permission denied/);

        // Branch admins (no business role) neither edit nor create cards.
        await assert.rejects(touched('authenticated', branchAdmin, `insert into public.staff(biz_id, branch_id, full_name) values ('${otherBiz}', '${branchA}', 'Ghost')`), /STAFF_WRITE_FORBIDDEN/);
        assert.equal(await touched('authenticated', branchAdmin, `update public.staff set full_name = 'Aida B.' where id = '${staffA}'`), '0');
        assert.equal(await touched('authenticated', branchAdmin, `update public.staff set hourly_rate = 1 where id = '${staffA}'`), '0');
        await assert.rejects(touched('anon', stranger, `update public.staff set full_name = 'x'`), /permission denied/);

        // Checked SECURITY DEFINER commands and the service role are not restricted by the guard.
        await asRole('authenticated', stranger, `select public.fixture_definer_set_rate('${staffA}', 321)`);
        assert.equal(await touched('service_role', stranger, `update public.staff set rating_score = 4.5, biz_id = biz_id where id = '${staffA}'`), '1');
        assert.equal(await sql(`select hourly_rate || '|' || rating_score || '|' || percent_master || '|' || full_name from public.staff where id = '${staffA}'`), '321|4.5|70|Aida K.');

        // DB-04: businesses are written only by the service role.
        await assert.rejects(touched('authenticated', owner, `update public.businesses set is_approved = true where id = '${biz}'`), /permission denied/);
        await assert.rejects(touched('authenticated', owner, `delete from public.businesses where id = '${biz}'`), /permission denied/);
        await assert.rejects(touched('authenticated', owner, `insert into public.businesses(id, name) values ('${randomUUID()}', 'x')`), /permission denied/);
        assert.equal(await asRole('authenticated', owner, `select count(*) from public.businesses`), '2');
        assert.equal(await touched('service_role', stranger, `update public.businesses set branch_limit = 3 where id = '${biz}'`), '1');

        // DB-05: role and ownership helpers are gone.
        assert.equal(await sql(`select count(*) from pg_proc where pronamespace = 'public'::regnamespace
            and proname in ('grant_role_rpc', 'revoke_role_rpc', 'assign_business_owner', 'delete_business_cascade')`), '0');

        // Category maintenance works for the service role with several businesses, and only for it.
        assert.equal(await asRole('service_role', stranger, `select public.cat_replace_slug('barber', 'barbershop')`), '2');
        assert.equal(await asRole('service_role', stranger, `select public.cat_remove_slug('spa')`), '2');
        assert.equal(await sql(`select string_agg(array_to_string(categories, ','), ';' order by name) from public.businesses`), 'barbershop,nails;barbershop');
        await assert.rejects(asRole('authenticated', owner, `select public.cat_remove_slug('nails')`), /permission denied for function/);

        // TRUNCATE (not subject to RLS), REFERENCES and TRIGGER: gone for clients, now and for new tables.
        assert.equal(await sql(`select bool_or(has_table_privilege(r, t, p)) from unnest(array['anon', 'authenticated']) r,
            unnest(array['public.staff', 'public.businesses', 'public.user_suspensions', 'public.auth_users_view']) t,
            unnest(array['TRUNCATE', 'REFERENCES', 'TRIGGER']) p`), 'f');
        assert.equal(await sql(`select has_table_privilege('service_role', 'public.staff', 'TRUNCATE')`), 't');
        await sql('create table public.fixture_new_table(id int)');
        assert.equal(await sql(`select has_table_privilege('authenticated', 'public.fixture_new_table', 'SELECT')
            and not has_table_privilege('authenticated', 'public.fixture_new_table', 'TRUNCATE')
            and not has_table_privilege('anon', 'public.fixture_new_table', 'TRIGGER')`), 't');

        // API-01: exact account lookup by a confirmed e-mail or phone, for the service role only.
        await sql(`update auth.users set phone = '996555000111', phone_confirmed_at = now(), raw_user_meta_data = '{"full_name":"Str"}' where id = '${stranger}';
            update auth.users set phone = '996555000222', email_confirmed_at = null where id = '${otherOwner}';`);
        const lookup = (email, phone) => asRole('service_role', stranger,
            `select coalesce(string_agg(id::text || '|' || coalesce(full_name, '-'), ','), 'none') from public.find_accounts_by_contact(${email}, ${phone})`);
        assert.equal(await lookup(`'${stranger.toUpperCase()}@UNIT.TEST'`, 'null'), `${stranger}|Str`);
        assert.equal(await lookup('null', `'996555000111'`), `${stranger}|Str`);
        assert.equal(await lookup(`'${otherOwner}@unit.test'`, 'null'), 'none');
        assert.equal(await lookup('null', `'996555000222'`), 'none');
        assert.equal(await lookup(`'%@unit.test'`, `'%'`), 'none');
        assert.equal(await lookup('null', 'null'), 'none');
        await assert.rejects(asRole('authenticated', owner, `select * from public.find_accounts_by_contact('x@unit.test', null)`), /permission denied for function/);

        await assertLiveFunctions(sql, { suite: 'test-client-write-paths-isolated.cjs' });
        console.log('client write paths: ok');
    } finally {
        if (created) await docker(['rm', '--force', container]).catch(() => undefined);
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
