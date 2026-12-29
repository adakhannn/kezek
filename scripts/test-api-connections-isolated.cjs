// Integration check of 20261231880000_api_connections_stay_ready (docs/BUGS.md B-105): every 20 seconds of the day the database calls the site,
// the site asks ten small questions at once, and a new connection of the API server prepares itself with the first one. A disposable PostgreSQL
// has the tables those questions read and stand-ins for pg_cron, pg_net and Vault. Checked: the timer, its hours by the clock of Bishkek, and
// that without an address in Vault it calls nobody; «ready» once per connection and «kept» after that, with the caller's own claims given
// back; that only the service role may ask; the rollback of the header.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { assertLiveFunctions, liveFunctionSql } = require('./lib/live-schema.cjs');

const read = (...file) => fs.readFileSync(path.join(__dirname, '..', 'supabase', ...file), 'utf8').replace(/\r/g, '');
const migration = read('migrations', '20261231880000_api_connections_stay_ready.sql');

const container = `kezek-api-connections-${randomUUID()}`;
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
// One call is one connection.
const sql = (input) => docker(['exec', '-i', container, 'psql', '-X', '-q', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], input);

const fixture = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema private; create schema cron; create schema net; create schema vault;
revoke all on schema private from public;
grant usage on schema auth, public to anon, authenticated, service_role;
create function auth.uid() returns uuid language sql stable as $$ select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
create table auth.users (id uuid primary key, banned_until timestamptz);
create table auth.sessions (id uuid primary key, user_id uuid not null);

create table public.roles (id uuid primary key, key text not null, scope text not null);
create table public.user_roles (user_id uuid not null, biz_id uuid, role_id uuid not null);
create table public.user_global_roles (user_id uuid not null, role_id uuid not null);
create table public.super_admins_legacy (user_id uuid primary key);
create table public.user_suspensions (user_id uuid primary key);
create table public.user_lifecycle_commands (user_id uuid primary key);
create table public.businesses (id uuid primary key, owner_id uuid);
create table public.branches (id uuid primary key, biz_id uuid);
create table public.services (id uuid primary key, biz_id uuid);
create table public.staff (id uuid primary key, biz_id uuid, user_id uuid, is_active boolean not null);
create table public.service_staff (service_id uuid not null, staff_id uuid not null);
create table public.profiles (id uuid primary key);
create table public.bookings (id uuid primary key, biz_id uuid, branch_id uuid, staff_id uuid, service_id uuid, client_id uuid, start_at timestamptz not null);
create table public.booking_services (booking_id uuid not null, service_id uuid not null);
create table public.reviews (booking_id uuid not null);
create table public.user_current_business (user_id uuid not null, biz_id uuid not null);
create table public.branch_admins (branch_id uuid not null, user_id uuid not null);
create table public.business_sections (biz_id uuid not null, section text not null);

create table cron.jobs (name text primary key, schedule text not null, command text not null);
create function cron.schedule(p_name text, p_schedule text, p_command text) returns bigint language sql as
    $$ insert into cron.jobs values (p_name, p_schedule, p_command) on conflict (name) do update set schedule = excluded.schedule, command = excluded.command returning 1::bigint $$;
create function cron.unschedule(p_name text) returns boolean language sql as $$ delete from cron.jobs where name = p_name returning true $$;
create table net.calls (id bigserial primary key, url text not null, headers jsonb not null);
create function net.http_get(url text, params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 5000) returns bigint
    language sql as $$ insert into net.calls(url, headers) values (url, headers) returning id $$;
create table vault.decrypted_secrets (name text primary key, decrypted_secret text);

${['public.user_lifecycle_access_allowed()', 'public.is_super_admin()', 'private.viewer_owner_biz_ids()', 'private.viewer_role_biz_ids()',
        'private.viewer_owned_biz_ids()', 'private.viewer_staff_biz_ids()', 'private.viewer_active_staff_ids()', 'private.viewer_booked_branch_ids()',
        'private.viewer_booked_staff_ids()', 'private.viewer_booked_service_ids()', 'private.call_cron_endpoint(text)'].map(liveFunctionSql).join('\n')}`;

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
        await sql(migration);
        assert.equal(await sql('select name, schedule from cron.jobs'), 'kezek_api_connections|20 seconds');

        // The site is called from 7 in the morning till midnight of Bishkek, whatever the clock of the server says.
        const command = await sql('select command from cron.jobs');
        assert.equal(command.split('now()').length, 2, command);
        const tick = async (moment) => {
            await sql(`truncate net.calls; set timezone = 'UTC'; ${command.replace('now()', `timestamptz '2026-12-29 ${moment}+06'`)}`);
            return sql("select coalesce(string_agg(url || ' ' || headers, ','), '') from net.calls");
        };
        assert.equal(await tick('15:20:00'), '', 'no address of the site: a local or CI database calls nobody');
        await sql("insert into vault.decrypted_secrets values ('kezek_cron_origin', 'https://site.test'), ('kezek_cron_secret', 'key')");
        const call = 'https://site.test/api/cron/api-connections {"Authorization": "Bearer key"}';
        for (const [moment, expected] of [['06:59:59', ''], ['07:00:00', call], ['15:20:00', call], ['23:59:59', call], ['00:00:00', '']]) {
            assert.equal(await tick(moment), expected, moment);
        }

        // As PostgREST asks for the site. The connection is prepared once; the claims of the caller come back.
        const ask = `begin; set local role service_role;
do $claims$ begin perform set_config('request.jwt.claims', '{"role":"service_role"}', true); end $claims$;
select public.api_connection_ready(), current_setting('request.jwt.claims'); commit;`;
        assert.equal(await sql(`${ask}\n${ask}\n${ask}`), 'ready|{"role":"service_role"}\nkept|{"role":"service_role"}\nkept|{"role":"service_role"}');
        assert.equal(await sql(ask), 'ready|{"role":"service_role"}', 'a new connection prepares itself again');
        // Without claims of its own (psql, a probe) nobody is left signed in after it.
        assert.equal(await sql("select public.api_connection_ready(), auth.uid() is null"), 'ready|t');

        for (const role of ['anon', 'authenticated']) await assert.rejects(sql(`set role ${role}; select public.api_connection_ready()`), /permission denied for function/, role);

        await assertLiveFunctions(sql, { suite: 'test-api-connections-isolated.cjs' });

        // The rollback as the header gives it.
        const rollback = /^-- Rollback: (.+)$/m.exec(migration)[1];
        await sql(rollback);
        assert.equal(await sql("select (select count(*) from cron.jobs) + (select count(*) from pg_proc where proname = 'api_connection_ready')"), '0');
        await sql(migration);
        console.log('API connections (B-105): the site is called from 7 till midnight, a connection is prepared once, closed to everyone but the site, rolled back.');
    } finally {
        if (created) await docker(['rm', '-f', container]).catch(() => {});
    }
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
