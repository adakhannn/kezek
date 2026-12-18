// Integration fixture for 20261231090000_assistant_booking_drafts (AI assistant «Помощник» v2, docs/assistant/ASSISTANT.md
// §v2: the assistant prepares a booking, the human confirms it). A disposable PostgreSQL with the tables the functions
// read and the live business-manager predicates:
//   * the table has RLS on and no client grants; anon and authenticated reach neither the table nor the functions,
//     service_role only the four public functions; every function is SECURITY DEFINER with a pinned search_path;
//   * only the owner / admin / manager of the business (or a platform admin) passes; a master, a client and the owner of
//     another business get ASSISTANT_FORBIDDEN; bad arguments ASSISTANT_ARGUMENT_INVALID;
//   * create stores a proposed draft for 30 minutes and sweeps this business only (expired proposed drafts, finished
//     drafts older than 30 days);
//   * a draft of another person or another business is not_found for claim and cancel;
//   * claim: proposed -> confirming once (a second claim is busy), two concurrent claims -> exactly one claimed;
//     finish(null) releases it to proposed; finish(booking) confirms it, removes the guest phone and the typed contact,
//     and a later claim answers confirmed with the same booking; a claim older than 60 s is taken over with its first
//     contact (retry); an expired draft is marked expired and scrubbed;
//   * cancel: proposed -> cancelled (scrubbed); a confirmed draft is reported with its booking, a claimed one is busy;
//   * a takeover after expires_at + 10 min is refused and settled from the booking receipt (confirmed or expired);
//   * the global sweep (data-retention cron): every business; proposed past expiry -> expired; confirming claimed more
//     than 10 minutes ago -> confirmed with the receipt's booking (same caller only) or expired; phones removed;
//   * deleting the booking keeps the draft with booking_id null.
// Synthetic data only; no Supabase connection.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { assertLiveFunctions, liveFunctionSql } = require('./lib/live-schema.cjs');

const migrations = path.join(__dirname, '..', 'supabase', 'migrations');
const read = (file) => fs.readFileSync(path.join(migrations, file), 'utf8').replace(/\r/g, '');

const container = `kezek-assistant-drafts-${randomUUID()}`;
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
const json = async (input) => JSON.parse(await svc(input));
const fails = async (input, pattern, message) => {
    await assert.rejects(sql(input), pattern, message);
};

const id = () => randomUUID();
const [bizA, bizB] = [id(), id()];
const [ownerA, ownerB, managerA, masterA, clientA, platformAdmin] = [id(), id(), id(), id(), id(), id()];
const R = { owner: id(), manager: id(), staff: id(), client: id(), superAdmin: id() };
const booking = id();
let created = false;

const PHONE = '+996700000222';
const payload = (client = { kind: 'guest', name: 'Айгуль Садыкова', phone: PHONE }) => JSON.stringify({
    v: 1, branch_id: id(), staff_id: id(), start_at: '2026-12-17T08:00:00Z', end_at: '2026-12-17T09:00:00Z',
    services: [{ service_id: id(), duration_min: 60 }], client,
});
const summary = JSON.stringify({ client: { name: 'Айгуль С.', new: false }, services: [{ name: 'Стрижка', duration_min: 60 }] });
const q = (value) => `'${String(value).replace(/'/g, "''")}'`;

const createDraft = (biz = bizA, actor = ownerA, p = payload()) =>
    json(`select public.assistant_create_booking_draft('${biz}', '${actor}', ${q(p)}::jsonb, ${q(summary)}::jsonb);`);
const claim = (draft, biz = bizA, actor = ownerA, contact = null) =>
    json(`select public.assistant_claim_booking_draft('${draft}', '${biz}', '${actor}', ${contact ? `${q(JSON.stringify(contact))}::jsonb` : 'null'});`);
const finish = (draft, bookingId, biz = bizA, actor = ownerA) =>
    json(`select public.assistant_finish_booking_draft('${draft}', '${biz}', '${actor}', ${bookingId ? `'${bookingId}'` : 'null'});`);
const cancel = (draft, biz = bizA, actor = ownerA) =>
    json(`select public.assistant_cancel_booking_draft('${draft}', '${biz}', '${actor}');`);
const row = async (draft) => JSON.parse(await sql(`select row_to_json(d) from public.assistant_booking_drafts d where id = '${draft}';`) || 'null');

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

        await sql(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema private;
            grant usage on schema public to anon, authenticated, service_role;
            create table auth.users(id uuid primary key);
            create table public.businesses(id uuid primary key, owner_id uuid);
            create table public.roles(id uuid primary key, key text, scope text);
            create table public.user_roles(user_id uuid, role_id uuid, biz_id uuid);
            create table public.user_global_roles(user_id uuid, role_id uuid);
            create table public.super_admins_legacy(user_id uuid);
            create table public.bookings(id uuid primary key);
            create table public.booking_creation_requests(request_id uuid primary key, caller_hash text not null, payload_hash text not null,
                booking_id uuid, response jsonb, created_at timestamptz not null default now());`);
        await sql([
            'public.finance_is_platform_admin(uuid)',
            'public.finance_can_manage_business(uuid,uuid)',
        ].map(liveFunctionSql).join('\n'));
        await sql(read('20261231090000_assistant_booking_drafts.sql'));
        // 20261231100000 adds the draft kind and replaces four of these functions (owner drafts only, the receipt hash by
        // kind): the suite runs the definitions that ship, without the rest of the client chat migration.
        const later = read('20261231100000_client_assistant.sql');
        const section = (from, to) => {
            const start = later.indexOf(from);
            const end = later.indexOf(to, start);
            assert.ok(start >= 0 && end > start, `section ${from}`);
            return later.slice(start, end);
        };
        await sql(section('-- 4. Client drafts', '-- 5. Functions')
            + section('-- 6. Changes to 20261231090000 (applied on prod)', 'grant execute on function public.client_assistant_reserve_message'));

        await sql(`insert into auth.users values ${[ownerA, ownerB, managerA, masterA, clientA, platformAdmin].map((u) => `('${u}')`).join(', ')};
            insert into public.businesses values ('${bizA}', '${ownerA}'), ('${bizB}', '${ownerB}');
            insert into public.roles values ('${R.owner}', 'owner', 'business'), ('${R.manager}', 'admin', 'business') /* the role manager is retired (20261231330100): this person holds admin */,
                ('${R.staff}', 'staff', 'business'), ('${R.client}', 'client', 'business'), ('${R.superAdmin}', 'super_admin', 'platform');
            insert into public.user_roles values ('${managerA}', '${R.manager}', '${bizA}'), ('${masterA}', '${R.staff}', '${bizA}'),
                ('${clientA}', '${R.client}', '${bizA}');
            insert into public.user_global_roles values ('${platformAdmin}', '${R.superAdmin}');
            insert into public.bookings values ('${booking}');`);

        // ---------------------------------------------------------------- grants
        const grants = await sql(`select string_agg(grantee || ':' || privilege_type, ',' order by grantee, privilege_type)
            from information_schema.role_table_grants where table_name = 'assistant_booking_drafts' and grantee in ('anon', 'authenticated', 'public', 'service_role');`);
        assert.equal(grants, 'service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE', 'service role only');
        assert.equal(await sql(`select relrowsecurity from pg_class where oid = 'public.assistant_booking_drafts'::regclass;`), 't', 'RLS on');
        const fns = ['public.assistant_sweep_booking_drafts(integer)', 'public.assistant_create_booking_draft(uuid,uuid,jsonb,jsonb)', 'public.assistant_claim_booking_draft(uuid,uuid,uuid,jsonb)',
            'public.assistant_finish_booking_draft(uuid,uuid,uuid,uuid)', 'public.assistant_cancel_booking_draft(uuid,uuid,uuid)'];
        for (const fn of fns) {
            const access = await sql(`select has_function_privilege('anon', '${fn}', 'execute') || ',' || has_function_privilege('authenticated', '${fn}', 'execute')
                || ',' || has_function_privilege('service_role', '${fn}', 'execute');`);
            assert.equal(access, 'false,false,true', `${fn}: service role only`);
        }
        for (const fn of ['private.assistant_draft_guard(uuid,uuid)', 'private.assistant_draft_scrub(jsonb)', 'private.assistant_draft_settle_stale(uuid)']) {
            assert.equal(await sql(`select has_function_privilege('anon', '${fn}', 'execute') or has_function_privilege('authenticated', '${fn}', 'execute');`), 'f', `${fn}: no client`);
        }
        const definers = await sql(`select string_agg(p.proname || ':' || p.prosecdef || ':' || coalesce(array_to_string(p.proconfig, ';'), ''), '|' order by p.proname)
            from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'assistant\\_%booking\\_draft%';`);
        for (const entry of definers.split('|')) assert.match(entry, /:true:search_path=pg_catalog, public$/, `definer with pinned path: ${entry}`);
        await fails(`set role authenticated; select * from public.assistant_booking_drafts;`, /permission denied/);
        await fails(`set role authenticated; select public.assistant_create_booking_draft('${bizA}', '${ownerA}', '{}'::jsonb, '{}'::jsonb);`, /permission denied/);
        await fails(`set role anon; select public.assistant_cancel_booking_draft('${id()}', '${bizA}', '${ownerA}');`, /permission denied/);
        console.log('PASS grants: RLS on, service role only, definer functions with a pinned search_path');

        // ---------------------------------------------------------------- roles and arguments
        for (const actor of [masterA, clientA, ownerB, id()]) {
            await fails(`set role service_role; select public.assistant_create_booking_draft('${bizA}', '${actor}', '{}'::jsonb, '{}'::jsonb);`,
                /ASSISTANT_FORBIDDEN/, 'a master, a client, another owner or a stranger cannot store a draft');
        }
        for (const actor of [ownerA, managerA, platformAdmin]) {
            const made = await createDraft(bizA, actor);
            assert.match(made.id, /^[0-9a-f-]{36}$/);
        }
        await fails(`set role service_role; select public.assistant_create_booking_draft('${bizA}', '${ownerA}', '[]'::jsonb, '{}'::jsonb);`, /ASSISTANT_ARGUMENT_INVALID/);
        await fails(`set role service_role; select public.assistant_create_booking_draft('${bizA}', '${ownerA}', jsonb_build_object('x', repeat('a', 9000)), '{}'::jsonb);`,
            /ASSISTANT_ARGUMENT_INVALID/);
        const someDraft = (await createDraft()).id;
        await fails(`set role service_role; select public.assistant_claim_booking_draft('${someDraft}', '${bizA}', '${ownerA}', '"x"'::jsonb);`, /ASSISTANT_ARGUMENT_INVALID/);
        await fails(`set role service_role; select public.assistant_claim_booking_draft('${someDraft}', '${bizA}', '${masterA}', null);`, /ASSISTANT_FORBIDDEN/);
        console.log('PASS roles: owner, manager and platform admin only; arguments validated');

        // ---------------------------------------------------------------- create
        const made = await createDraft();
        const fresh = await row(made.id);
        assert.equal(fresh.status, 'proposed');
        const ttl = (Date.parse(fresh.expires_at) - Date.parse(fresh.created_at)) / 60000;
        assert.equal(Math.round(ttl), 30, 'expires in 30 minutes');
        assert.equal(fresh.payload.client.phone, PHONE, 'the guest phone stays server-side until the draft is finished');

        // ---------------------------------------------------------------- scoping
        assert.deepEqual(await claim(made.id, bizA, managerA), { outcome: 'not_found' }, 'another person of the same business');
        assert.deepEqual(await claim(made.id, bizB, ownerB), { outcome: 'not_found' }, 'another business');
        assert.deepEqual(await cancel(made.id, bizA, managerA), { outcome: 'not_found' });
        assert.deepEqual(await cancel(made.id, bizB, ownerB), { outcome: 'not_found' });
        assert.equal((await row(made.id)).status, 'proposed', 'untouched');
        console.log('PASS scoping: a draft of another person or business is not_found');

        // ---------------------------------------------------------------- claim, release, confirm
        const first = await claim(made.id);
        assert.equal(first.outcome, 'claimed');
        assert.equal(first.retry, false);
        assert.equal(first.payload.client.phone, PHONE, 'the claim hands the payload to the booking command');
        assert.deepEqual(await claim(made.id), { outcome: 'busy' }, 'a second claim while the first runs');
        assert.deepEqual(await cancel(made.id), { outcome: 'busy' }, 'no cancel while a confirm runs');
        assert.deepEqual(await finish(made.id, null), { outcome: 'released' }, 'slot taken: back to proposed');
        assert.equal((await row(made.id)).status, 'proposed');
        assert.deepEqual(await finish(made.id, null), { outcome: 'not_claimed' });
        const contact = { phone: '+996555123456', surname: 'Осмонова' };
        const again = await claim(made.id, bizA, ownerA, contact);
        assert.deepEqual([again.outcome, again.contact], ['claimed', contact]);
        assert.deepEqual((await row(made.id)).contact, contact, 'the typed contact is kept while the confirm runs');
        assert.deepEqual(await finish(made.id, booking), { outcome: 'confirmed' });
        const done = await row(made.id);
        assert.deepEqual([done.status, done.booking_id, done.contact, done.payload.client.phone], ['confirmed', booking, null, undefined],
            'confirmed: the booking kept, the phones removed');
        assert.equal(done.payload.client.name, 'Айгуль Садыкова');
        assert.deepEqual(await claim(made.id), { outcome: 'confirmed', booking_id: booking }, 'a double confirm answers the same booking');
        assert.deepEqual(await cancel(made.id), { outcome: 'confirmed', booking_id: booking });
        assert.deepEqual(await finish(made.id, id()), { outcome: 'not_claimed' }, 'a confirmed draft never changes its booking');
        console.log('PASS claim: once, busy, release, confirm with scrub, double confirm = same booking');

        // ---------------------------------------------------------------- concurrent claims
        const race = (await createDraft()).id;
        const session = () => sql(`set role service_role; begin;
            select public.assistant_claim_booking_draft('${race}', '${bizA}', '${ownerA}', null)::text;
            select pg_sleep(1); commit;`);
        const results = (await Promise.all([session(), session()])).map((out) => JSON.parse(out.split('\n').find((line) => line.startsWith('{'))).outcome).sort();
        assert.deepEqual(results, ['busy', 'claimed'], 'two concurrent confirms: exactly one claims');
        console.log('PASS race: two concurrent claims, one wins');

        // ---------------------------------------------------------------- stale claim takeover
        await sql(`update public.assistant_booking_drafts set claimed_at = now() - interval '61 seconds', contact = '{"phone":"+996555000001"}' where id = '${race}';`);
        const takeover = await claim(race, bizA, ownerA, { phone: '+996555999999' });
        assert.deepEqual([takeover.outcome, takeover.retry, takeover.contact], ['claimed', true, { phone: '+996555000001' }],
            'a dead confirm is retried with its first contact (the same idempotent request)');
        assert.deepEqual(await claim(race), { outcome: 'busy' }, 'the takeover is a fresh claim');

        // ---------------------------------------------------------------- expiry
        const old = (await createDraft()).id;
        await sql(`update public.assistant_booking_drafts set expires_at = now() - interval '1 second' where id = '${old}';`);
        assert.deepEqual(await claim(old), { outcome: 'expired' });
        const expired = await row(old);
        assert.deepEqual([expired.status, expired.payload.client.phone], ['expired', undefined], 'marked expired, phone removed');
        assert.deepEqual(await claim(old), { outcome: 'expired' });
        assert.deepEqual(await cancel(old), { outcome: 'expired' });
        console.log('PASS expiry and stale claim takeover');

        // ---------------------------------------------------------------- cancel
        const toCancel = (await createDraft()).id;
        assert.deepEqual(await cancel(toCancel), { outcome: 'cancelled' });
        const cancelled = await row(toCancel);
        assert.deepEqual([cancelled.status, cancelled.payload.client.phone], ['cancelled', undefined]);
        assert.deepEqual(await claim(toCancel), { outcome: 'cancelled' }, 'a cancelled draft cannot be booked');
        assert.deepEqual(await cancel(toCancel), { outcome: 'cancelled' });
        console.log('PASS cancel: scrubbed, never booked afterwards');

        // ---------------------------------------------------------------- lazy sweep
        const stale = (await createDraft()).id;
        const staleB = (await createDraft(bizB, ownerB)).id;
        const ancient = (await createDraft()).id;
        await cancel(ancient);
        await sql(`update public.assistant_booking_drafts set expires_at = now() - interval '1 minute' where id in ('${stale}', '${staleB}');
            update public.assistant_booking_drafts set created_at = now() - interval '31 days' where id = '${ancient}';`);
        await createDraft();
        const swept = await row(stale);
        assert.deepEqual([swept.status, swept.payload.client.phone], ['expired', undefined], 'expired proposed drafts swept on create');
        assert.equal((await row(staleB)).status, 'proposed', 'another business is not swept');
        assert.equal(await row(ancient), null, 'finished drafts older than 30 days deleted');
        console.log('PASS sweep: this business only');

        // ---------------------------------------------------------------- late takeover settles from the receipt
        const callerHash = (actor) => createHash('sha256').update(`internal:${actor}`).digest('hex');
        const lateBooking = id();
        await sql(`insert into public.bookings values ('${lateBooking}');`);
        const lateBooked = (await createDraft()).id;
        const lateLost = (await createDraft()).id;
        for (const draft of [lateBooked, lateLost]) await claim(draft, bizA, ownerA, { phone: '+996555000002' });
        await sql(`update public.assistant_booking_drafts set claimed_at = now() - interval '5 minutes', expires_at = now() - interval '11 minutes'
                where id in ('${lateBooked}', '${lateLost}');
            insert into public.booking_creation_requests values
                ('${lateBooked}', '${callerHash(ownerA)}', 'h', '${lateBooking}', '{"confirmed":true}', now()),
                ('${lateLost}', '${callerHash(ownerA)}', 'h', null, null, now());`);
        assert.deepEqual(await claim(lateBooked), { outcome: 'confirmed', booking_id: lateBooking }, 'past expires_at + 10 min: the receipt shows the booking');
        assert.deepEqual(await claim(lateLost), { outcome: 'expired' }, 'past expires_at + 10 min without a booking: expired, no takeover');
        for (const draft of [lateBooked, lateLost]) {
            const settled = await row(draft);
            assert.deepEqual([settled.contact, settled.payload.client.phone], [null, undefined], 'contact and guest phone removed');
        }
        console.log('PASS late takeover refused: settled from the booking receipt');

        // ---------------------------------------------------------------- global sweep (data-retention cron)
        await fails(`set role authenticated; select public.assistant_sweep_booking_drafts(10);`, /permission denied/);
        await fails(`set role service_role; select public.assistant_sweep_booking_drafts(0);`, /ASSISTANT_ARGUMENT_INVALID/);
        await sql(`delete from public.assistant_booking_drafts where id <> '${made.id}';`);
        const sweepBooking = id();
        await sql(`insert into public.bookings values ('${sweepBooking}');`);
        const g = {
            proposedA: (await createDraft()).id,
            proposedB: (await createDraft(bizB, ownerB)).id,
            fresh: (await createDraft()).id,
            stuckBooked: (await createDraft(bizB, ownerB)).id,
            stuckLost: (await createDraft()).id,
            stuckForeign: (await createDraft()).id,
            running: (await createDraft()).id,
            old: (await createDraft()).id,
        };
        for (const [draft, biz, actor] of [[g.stuckBooked, bizB, ownerB], [g.stuckLost, bizA, ownerA], [g.stuckForeign, bizA, ownerA], [g.running, bizA, ownerA]]) {
            await claim(draft, biz, actor, { phone: '+996555000003' });
        }
        await cancel(g.old);
        await sql(`update public.assistant_booking_drafts set expires_at = now() - interval '1 minute' where id in ('${g.proposedA}', '${g.proposedB}');
            update public.assistant_booking_drafts set claimed_at = now() - interval '11 minutes'
                where id in ('${g.stuckBooked}', '${g.stuckLost}', '${g.stuckForeign}');
            update public.assistant_booking_drafts set claimed_at = now() - interval '9 minutes' where id = '${g.running}';
            update public.assistant_booking_drafts set created_at = now() - interval '31 days' where id = '${g.old}';
            insert into public.booking_creation_requests values
                ('${g.stuckBooked}', '${callerHash(ownerB)}', 'h', '${sweepBooking}', '{"confirmed":true}', now()),
                ('${g.stuckForeign}', '${callerHash(managerA)}', 'h', '${sweepBooking}', '{"confirmed":true}', now());`);
        const sweptCount = Number(await svc(`select public.assistant_sweep_booking_drafts(500);`));
        assert.equal(sweptCount, 6, '2 proposed expired, 3 stale confirming settled, 1 old finished deleted');
        const state = async (draft) => { const r = await row(draft); return r && [r.status, r.booking_id, r.contact, r.payload.client.phone ?? null]; };
        assert.deepEqual(await state(g.proposedA), ['expired', null, null, null]);
        assert.deepEqual(await state(g.proposedB), ['expired', null, null, null], 'every business');
        assert.deepEqual(await state(g.fresh), ['proposed', null, null, PHONE], 'a live draft untouched');
        assert.deepEqual(await state(g.stuckBooked), ['confirmed', sweepBooking, null, null], 'the receipt has the booking: confirmed');
        assert.deepEqual(await state(g.stuckLost), ['expired', null, null, null], 'no receipt: expired');
        assert.deepEqual(await state(g.stuckForeign), ['expired', null, null, null], 'a receipt of another caller is not this draft\'s booking');
        assert.equal((await row(g.running)).status, 'confirming', 'a confirm younger than 10 minutes is left alone');
        assert.equal(await row(g.old), null, 'finished drafts older than 30 days deleted');
        assert.equal(Number(await svc(`select public.assistant_sweep_booking_drafts(500);`)), 0, 'idempotent');
        console.log('PASS global sweep: every business, stale confirms settled from the receipt, phones removed');

        // ---------------------------------------------------------------- booking deleted
        await sql(`delete from public.bookings where id = '${booking}';`);
        const orphan = await row(made.id);
        assert.deepEqual([orphan.status, orphan.booking_id], ['confirmed', null], 'the draft outlives its booking without a dangling id');
        console.log('PASS booking delete: booking_id set null');

        await assertLiveFunctions(sql, { suite: 'test-assistant-booking-drafts-isolated.cjs' });
        console.log('assistant booking drafts: ok');
    } finally {
        if (created) await docker(['rm', '--force', container]).catch(() => undefined);
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
