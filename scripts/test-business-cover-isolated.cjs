// Integration fixture for 20261221090000_business_cover (salon cover photo, docs/design/CLIENT_REDESIGN_PLAN.md
// «Обложка салона»). A disposable PostgreSQL with the parts of Supabase the migration touches (column-level
// SELECT on businesses, a storage schema with RLS on objects) shows that visitors and signed-in accounts read
// businesses.cover_url of approved salons but cannot write it; that the check refuses anything but an
// http(s) URL up to 2048 characters; that the public `business-covers` bucket is limited to 5 MB and
// JPEG/PNG/WebP; that client sessions can neither insert, read, update nor delete its objects even with a
// broad permissive storage policy in place (other buckets keep working), while the service role writes it;
// and that a re-run changes nothing.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { assertLiveFunctions } = require('./lib/live-schema.cjs');

const migration = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', '20261221090000_business_cover.sql'), 'utf8').replace(/\r/g, '');

const container = `kezek-business-cover-${randomUUID()}`;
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
const asRole = (role, body) => sql(`set role ${role}; ${body}`);

const APPROVED = '00000000-0000-4000-8000-000000000001';
const HIDDEN = '00000000-0000-4000-8000-000000000002';
const COVER = 'https://example.supabase.co/storage/v1/object/public/business-covers/00000000-0000-4000-8000-000000000001/1-abcd.jpg';

const fixture = `
create role anon; create role authenticated; create role service_role bypassrls;

create table public.businesses(id uuid primary key, name text, is_approved boolean default true, owner_id uuid, logo_url text);
alter table public.businesses enable row level security;
revoke all on public.businesses from public, anon, authenticated;
create policy biz_public_read on public.businesses for select using (is_approved = true);
-- Client sessions: column-level SELECT only (20261117150000/170000), no UPDATE.
grant select (id, name, is_approved, logo_url) on table public.businesses to anon, authenticated;
grant all on public.businesses to service_role;

-- The parts of Supabase storage the migration uses.
create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets(id text primary key, name text not null, public boolean default false,
    file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id),
    name text not null, owner uuid);
alter table storage.objects enable row level security;
grant all on storage.objects to anon, authenticated, service_role;
grant all on storage.buckets to service_role;
-- A deliberately broad permissive policy: the restrictive policy must still close the covers bucket.
create policy too_broad on storage.objects for all to anon, authenticated using (true) with check (true);
insert into storage.buckets(id, name, public) values ('avatars', 'avatars', true);

insert into public.businesses(id, name, is_approved) values ('${APPROVED}', 'Salon', true), ('${HIDDEN}', 'Hidden', false);
`;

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

        // Before the migration nobody can name the column.
        await assert.rejects(asRole('anon', 'select cover_url from public.businesses'), /does not exist|permission denied/);

        await sql(migration);

        // Existing rows have no cover; the service role sets one.
        assert.equal(await sql(`select coalesce(cover_url, 'null') from public.businesses where id = '${APPROVED}'`), 'null');
        await asRole('service_role', `update public.businesses set cover_url = '${COVER}' where id in ('${APPROVED}', '${HIDDEN}')`);

        // The check: http(s) only, at most 2048 characters; NULL clears it.
        for (const bad of ['javascript:alert(1)', 'data:image/png;base64,AAAA', '/relative.jpg', `https://x/${'a'.repeat(2048)}`]) {
            await assert.rejects(sql(`update public.businesses set cover_url = '${bad}' where id = '${APPROVED}'`), /businesses_cover_url_format/, bad.slice(0, 30));
        }
        await sql(`update public.businesses set cover_url = 'http://127.0.0.1:54321/storage/v1/object/public/business-covers/x.png' where id = '${HIDDEN}'`);

        // Visitors and signed-in accounts read the cover of approved salons only; they cannot write it.
        for (const role of ['anon', 'authenticated']) {
            assert.equal(await asRole(role, `select cover_url from public.businesses where id = '${APPROVED}'`), COVER, `${role} reads cover_url`);
            assert.equal(await asRole(role, `select count(*) from public.businesses where id = '${HIDDEN}'`), '0', `${role} does not see an unapproved salon`);
            await assert.rejects(asRole(role, `update public.businesses set cover_url = null where id = '${APPROVED}'`), /permission denied/, `${role} cannot update`);
            await assert.rejects(asRole(role, 'select owner_id from public.businesses'), /permission denied/, `${role} owner_id stays closed`);
        }
        assert.equal(await sql(`select cover_url from public.businesses where id = '${APPROVED}'`), COVER);

        // The bucket: public, 5 MB, JPEG/PNG/WebP.
        assert.equal(await sql(`select concat_ws('|', public, file_size_limit, array_to_string(allowed_mime_types, ',')) from storage.buckets where id = 'business-covers'`),
            't|5242880|image/jpeg,image/png,image/webp');

        // Storage: the service role writes; client sessions cannot touch the covers bucket.
        await asRole('service_role', `insert into storage.objects(bucket_id, name) values ('business-covers', '${APPROVED}/1-abcd.jpg')`);
        for (const role of ['anon', 'authenticated']) {
            await assert.rejects(asRole(role, `insert into storage.objects(bucket_id, name) values ('business-covers', '${APPROVED}/evil.jpg')`), /row-level security/, `${role} insert`);
            assert.equal(await asRole(role, `select count(*) from storage.objects where bucket_id = 'business-covers'`), '0', `${role} list`);
            await asRole(role, `update storage.objects set name = 'moved.jpg' where bucket_id = 'business-covers'`);
            await asRole(role, `delete from storage.objects where bucket_id = 'business-covers'`);
            // Moving another bucket's object into the covers bucket is refused as well.
            await asRole(role, `insert into storage.objects(bucket_id, name) values ('avatars', '${role}.jpg')`);
            await assert.rejects(asRole(role, `update storage.objects set bucket_id = 'business-covers' where name = '${role}.jpg'`), /row-level security/, `${role} move`);
        }
        assert.equal(await sql(`select string_agg(name, ',') from storage.objects where bucket_id = 'business-covers'`), `${APPROVED}/1-abcd.jpg`, 'client sessions changed nothing');
        // Other buckets are unaffected by the restrictive policy.
        assert.equal(await asRole('authenticated', `select count(*) from storage.objects where bucket_id = 'avatars'`), '2');

        // Re-running changes nothing.
        const state = () => sql(`select md5(concat_ws('|',
            (select string_agg(concat_ws(':', id, cover_url), ',' order by id) from public.businesses),
            (select string_agg(concat_ws(':', id, public, file_size_limit, allowed_mime_types::text), ',' order by id) from storage.buckets),
            (select string_agg(concat_ws(':', policyname, permissive, cmd, roles::text, qual, with_check), ',' order by policyname) from pg_policies where schemaname = 'storage'),
            (select count(*) from pg_constraint where conname = 'businesses_cover_url_format')))`);
        const before = await state();
        await sql(migration);
        assert.equal(await state(), before);

        await assertLiveFunctions(sql, { suite: 'test-business-cover-isolated.cjs' });
        console.log('Business cover: anon and authenticated read businesses.cover_url of approved salons and cannot write it; the check keeps it an http(s) URL; the public business-covers bucket takes 5 MB JPEG/PNG/WebP and only the service role writes it; re-run is a no-op.');
    } finally {
        if (created) await docker(['rm', '-f', container]).catch(() => {});
    }
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
