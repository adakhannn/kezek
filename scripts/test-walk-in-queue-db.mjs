// Walk-in queue on the full migration chain (docs/WALK_IN_QUEUE.md §15): the real schedule, booking,
// outbox and billing functions of a local Supabase stack (prod baseline + migrations + seed), so the
// earliest-fit search runs through resolve_staff_day (legacy hours, dated rules, branch transfers, schedule
// versions bound to branch hours), time off, breaks and the booking triggers exactly as production has them.
//   * placement: the earliest window after «now» and after the last active ticket (FIFO), around online
//     bookings, breaks, the end of the working day, time off, another branch on a transfer day, a version day;
//   * limits: 5 waiting (setting), 120 min (setting), one active ticket per account and per phone, client
//     rules (mode, open shift, radius, 3 joins a day, the 7-day block after 2 «Не подошёл»), «any master»;
//   * transitions and pull-forward: call/start move the booking to now when free, else name the booking in
//     the way; done shortens the visit; skip -> no_show; leave/remove -> cancelled; the rest moves earlier in
//     order, never later and never another booking;
//   * idempotency and two concurrent joins (two sessions: the second waits for the staff lock and gets the
//     next window; the same key twice gives the same ticket);
//   * isolation between businesses and roles, ACL (anon/authenticated cannot call or read anything);
//   * notifications: no confirm/cancel/reminders for walk-in bookings, the queue events, their skip reasons,
//     the claim by id, the calendar-cancel trigger, the refused client reschedule, the cron expiry.
// Committed synthetic rows under one random business pair, removed at the end (best effort). Target: the
// local stack only (SUPABASE_DB_URL, the guard of run-sql-tests.mjs); KEZEK_PSQL_DOCKER=<db container>
// runs psql inside that container instead of a host psql. CI: db_bootstrap.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';

import { liveFunctionSql } from './lib/live-schema.cjs';
import { refuseTarget } from './run-sql-tests.mjs';

const container = process.env.KEZEK_PSQL_DOCKER;
const target = process.env.SUPABASE_DB_URL;
if (!container) {
    if (!target || !target.trim()) throw new Error('SUPABASE_DB_URL is required (a local stack).');
    const refusal = refuseTarget(target, process.env);
    if (refusal) throw new Error(refusal);
} else if (!/^[a-z0-9_.-]+$/i.test(container)) {
    throw new Error('KEZEK_PSQL_DOCKER must be a container name');
}
const [command, prefix] = container
    ? ['docker', ['exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres']]
    : ['psql', [`--dbname=${target}`]];
const args = [...prefix, '-X', '-qAt', '--no-password', '-v', 'ON_ERROR_STOP=1'];

const run = (text, allowError = false) => {
    const result = spawnSync(command, args, { input: text, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
    if (!allowError && result.status !== 0) throw new Error(`${result.stderr || result.stdout}\n-- in --\n${text.slice(0, 600)}`);
    return result;
};
const sql = text => run(text).stdout.trim();
const asyncSql = text => new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { err += chunk; });
    child.on('error', reject);
    child.on('close', code => (code === 0 ? resolve(out.trim()) : reject(new Error(err || out))));
    child.stdin.end(text);
});
const failure = (text, pattern) => {
    const result = run(text, true);
    assert.notEqual(result.status, 0, `must fail: ${text.slice(0, 300)}`);
    assert.match(result.stderr, pattern);
};
const lit = value => (value === null || value === undefined ? 'null' : `'${String(value).replaceAll("'", "''")}'`);
const json = value => `${lit(JSON.stringify(value))}::jsonb`;
const service = statement => sql(`set role service_role; ${statement}`);
const serviceJson = statement => JSON.parse(service(statement));

const ids = {};
const id = name => (ids[name] ??= randomUUID());
const tag = randomUUID().slice(0, 8);

// Commands as the web API calls them: the service role with the verified actor.
const join = (actor, origin, payload, requestId = randomUUID()) =>
    serviceJson(`select public.walk_in_join(${lit(requestId)}, ${json(payload)}, ${lit(actor)}, ${lit(origin)});`);
const joinFails = (actor, origin, payload, pattern) =>
    failure(`set role service_role; select public.walk_in_join(${lit(randomUUID())}, ${json(payload)}, ${lit(actor)}, ${lit(origin)});`, pattern);
const act = (entry, action, actor, as) => serviceJson(`select public.walk_in_command(${lit(entry)}, ${lit(action)}, ${lit(actor)}, ${lit(as)});`);
const actFails = (entry, action, actor, as, pattern) =>
    failure(`set role service_role; select public.walk_in_command(${lit(entry)}, ${lit(action)}, ${lit(actor)}, ${lit(as)});`, pattern);
const preview = (biz, branch, staff, services, actor, origin) =>
    serviceJson(`select public.walk_in_preview(${lit(biz)}, ${lit(branch)}, ${lit(staff)}, ${lit(`{${services.join(',')}}`)}::uuid[], ${lit(actor)}, ${lit(origin)});`);
const booking = bookingId => JSON.parse(sql(`select row_to_json(b) from (select id, status, source, start_at, end_at, client_id from public.bookings where id = ${lit(bookingId)}) b;`));
const entry = entryId => JSON.parse(sql(`select row_to_json(e) from public.walk_in_queue_entries e where id = ${lit(entryId)};`));
const events = bookingId => sql(`select coalesce(string_agg(event_type, ',' order by created_at, event_type), '') from public.booking_notification_outbox where booking_id = ${lit(bookingId)};`);
const setBiz = (biz, assignments) => sql(`update public.businesses set ${assignments} where id = ${lit(biz)};`);
const ms = value => Date.parse(value);
const MIN = 60_000;

async function main() {
    // A business zone where it is 11:xx now: working hours 00:00-23:59 leave room on both sides.
    const tz = sql(`select name from pg_timezone_names where name ~ '^Etc/GMT[-+][0-9]+$'
        and extract(hour from now() at time zone name) = 11 order by name limit 1;`);
    assert.ok(tz, 'a zone at 11:xx');
    const today = sql(`select (now() at time zone ${lit(tz)})::date;`);
    const dow = Number(sql(`select extract(dow from (now() at time zone ${lit(tz)})::date);`));
    const localPlus = minutes => sql(`select to_char((now() at time zone ${lit(tz)}) + interval '${minutes} minutes', 'HH24:MI');`);
    const epochMs = expression => Number(sql(`select (extract(epoch from ${expression}) * 1000)::bigint;`));

    const B1 = id('biz1');
    const B2 = id('biz2');
    const [A, BR2, OTHER] = [id('branchA'), id('branchB'), id('branchOther')];
    const users = ['owner1', 'owner2', 'admin1', 'master1', 'master2', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'];
    const masters = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9', 'm10'];
    // Confirmed phones of the accounts the desk links (20261214090000: an account only by its typed contact or a past booking).
    const phoneBase = String(parseInt(tag.slice(0, 6), 16) % 1_000_000).padStart(6, '0');
    const phones = Object.fromEntries(['c2', 'c3', 'c4', 'c7'].map((u, i) => [u, `9967${i}${i}${phoneBase}`.slice(0, 12)]));
    const [S30, S60, S15, SB] = [id('s30'), id('s60'), id('s15'), id('sB')];
    const wholeDay = JSON.stringify([{ start: '00:00', end: '23:59' }]);
    const cleanup = [];

    try {
        sql(`begin;
            insert into auth.users(id, email) values ${users.map(u => `(${lit(id(u))}, ${lit(`${u}-${tag}@walk-in.kezek.test`)})`).join(', ')};
            ${Object.entries(phones).map(([u, digits]) => `update auth.users set phone = ${lit(digits)}, phone_confirmed_at = now() where id = ${lit(id(u))};`).join(' ')}
            insert into public.businesses(id, name, slug, tz, owner_id, is_approved, branch_limit) values
                (${lit(B1)}, 'Walk-in ${tag}', 'walk-in-${tag}', ${lit(tz)}, ${lit(id('owner1'))}, true, 3),
                (${lit(B2)}, 'Other ${tag}', 'walk-in-other-${tag}', ${lit(tz)}, ${lit(id('owner2'))}, true, 3);
            insert into public.branches(id, biz_id, name, is_active, coords) values
                (${lit(A)}, ${lit(B1)}, 'Центр', true, st_setsrid(st_makepoint(72.7985, 40.5283), 4326)::geography),
                (${lit(BR2)}, ${lit(B1)}, 'Второй', true, null),
                (${lit(OTHER)}, ${lit(B2)}, 'Чужой', true, null);
            -- The desk: an administrator of all branches (20261231300000), not the retired business-wide role admin (20261231510000).
            insert into public.business_admins(biz_id, user_id, all_branches, granted_by) values (${lit(B1)}, ${lit(id('admin1'))}, true, ${lit(id('owner1'))});
            insert into public.branch_admins(branch_id, user_id) values (${lit(A)}, ${lit(id('admin1'))}), (${lit(BR2)}, ${lit(id('admin1'))});
            insert into public.staff(id, biz_id, branch_id, full_name, is_active, user_id, created_at) values
                ${masters.map((m, i) => `(${lit(id(m))}, ${lit(B1)}, ${lit(m === 'm7' ? BR2 : A)}, 'Мастер ${m}', true, ${m === 'm1' ? lit(id('master1')) : m === 'm2' ? lit(id('master2')) : 'null'}, now() - interval '${10 - i} days')`).join(',\n')},
                (${lit(id('x1'))}, ${lit(B2)}, ${lit(OTHER)}, 'Чужой мастер', true, null, now());
            insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from)
                select biz_id, id, branch_id, ${lit(today)}::date - 1 from public.staff where biz_id in (${lit(B1)}, ${lit(B2)});
            insert into public.services(id, biz_id, branch_id, name_ru, duration_min, active, price_from, price_to) values
                (${lit(S30)}, ${lit(B1)}, ${lit(A)}, 'Стрижка', 30, true, 500, 500),
                (${lit(S60)}, ${lit(B1)}, ${lit(A)}, 'Стрижка и борода', 60, true, 500, 500),
                (${lit(S15)}, ${lit(B1)}, ${lit(A)}, 'Борода', 15, true, 500, 500),
                (${lit(SB)}, ${lit(B1)}, ${lit(BR2)}, 'Стрижка', 30, true, 500, 500),
                (${lit(id('sx'))}, ${lit(B2)}, ${lit(OTHER)}, 'Чужая', 30, true, 500, 500);
            -- m3 does not do the beard: the rest do everything.
            insert into public.service_staff(service_id, staff_id, is_active)
                select s.id, st.id, true from public.services s cross join public.staff st
                 where s.biz_id = ${lit(B1)} and st.biz_id = ${lit(B1)} and not (st.id = ${lit(id('m3'))} and s.id = ${lit(S15)});
            insert into public.working_hours(biz_id, staff_id, day_of_week, intervals, breaks)
                select ${lit(B1)}, id, ${dow}, ${lit(wholeDay)}::jsonb, '[]'::jsonb from public.staff
                 where biz_id = ${lit(B1)} and id <> ${lit(id('m6'))};
            insert into public.working_hours(biz_id, staff_id, day_of_week, intervals, breaks) values
                (${lit(B2)}, ${lit(id('x1'))}, ${dow}, ${lit(wholeDay)}::jsonb, '[]'::jsonb);
            commit;`);
        cleanup.push(true);
        const actors = Object.fromEntries(users.map(u => [u, id(u)]));
        const M = Object.fromEntries(masters.map(m => [m, id(m)]));
        const reception = (staff, services, extra = {}) => ({ biz_id: B1, branch_id: A, staff_id: staff, service_ids: services, ...extra });

        // ---- ACL: nothing for client roles ----
        const publicFunctions = [
            `public.walk_in_preview(${lit(B1)}, ${lit(A)}, null, '{${S30}}', ${lit(actors.owner1)}, 'reception')`,
            `public.walk_in_join(${lit(randomUUID())}, '{}'::jsonb, ${lit(actors.owner1)}, 'reception')`,
            `public.walk_in_command(${lit(randomUUID())}, 'call', ${lit(actors.owner1)}, 'reception')`,
            `public.walk_in_call_next(${lit(M.m1)}, ${lit(actors.owner1)}, 'reception')`,
            `public.walk_in_close_staff_day(${lit(M.m1)}, ${lit(actors.owner1)}, 'reception', 'shift_closed')`,
            'public.walk_in_expire_due(1)',
            `public.walk_in_staff_queue(${lit(B1)}, ${lit(A)}, null, ${lit(actors.owner1)}, 'reception')`,
            `public.walk_in_client_entries(${lit(actors.c1)})`,
            `public.walk_in_queue_skip_reason(${lit(randomUUID())})`,
            `public.claim_booking_notification(${lit(randomUUID())}, 60)`,
        ];
        for (const role of ['anon', 'authenticated']) {
            for (const statement of publicFunctions) failure(`set role ${role}; select ${statement};`, /permission denied/);
            failure(`set role ${role}; select * from public.walk_in_queue_entries;`, /permission denied/);
        }
        const privateNames = sql(`select string_agg(p.oid::regprocedure::text, ';') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'private' and p.proname like 'walk_in%';`).split(';');
        assert.ok(privateNames.length >= 14, 'private helpers');
        for (const fn of privateNames) {
            assert.equal(sql(`select string_agg(r || '=' || has_function_privilege(r, ${lit(fn)}, 'EXECUTE'), ',' order by r)
                from unnest(array['anon', 'authenticated', 'service_role']) r;`), 'anon=false,authenticated=false,service_role=false', fn);
        }
        failure(`set role service_role; insert into public.walk_in_queue_entries(biz_id) values (${lit(B1)});`, /permission denied/);
        failure(`set role authenticated; update public.businesses set walk_in_queue_mode = 'clients' where id = ${lit(B1)};`, /SERVER_ONLY_COLUMN|permission denied/);

        // ---- Off by default ----
        assert.equal(sql(`select walk_in_queue_mode || ',' || walk_in_max_waiting || ',' || walk_in_max_wait_min || ',' || walk_in_call_timeout_min
            || ',' || walk_in_join_radius_m || ',' || walk_in_requires_shift from public.businesses where id = ${lit(B1)};`), 'off,5,120,5,500,true');
        joinFails(actors.owner1, 'reception', reception(M.m1, [S30]), /WALK_IN_DISABLED/);
        assert.equal(preview(B1, A, M.m1, [S30], actors.owner1, 'reception').reason, 'disabled');
        setBiz(B1, `walk_in_queue_mode = 'staff', walk_in_max_wait_min = 480`);
        joinFails(actors.c1, 'client_app', { biz_id: B1, branch_id: A, staff_id: M.m1, service_ids: [S30] }, /WALK_IN_DISABLED/);

        // ---- Placement: now, then FIFO after the last ticket, around an online booking ----
        const online = sql(`insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name)
            values (${lit(B1)}, ${lit(A)}, ${lit(S30)}, ${lit(M.m1)}, date_trunc('minute', now()) + interval '60 minutes',
                    date_trunc('minute', now()) + interval '90 minutes', 'confirmed', 'web', 'Онлайн') returning id;`);
        const onlineStart = booking(online).start_at;
        const before = Date.now();
        const e1 = join(actors.admin1, 'reception', reception(M.m1, [S30], { client_name: 'Бакыт', client_phone: '0555 11 22 33' }));
        assert.equal(e1.replayed, false);
        assert.equal(e1.entry.status, 'waiting');
        assert.equal(e1.entry.position, 1);
        assert.equal(e1.entry.client_name, 'Бакыт');
        const b1 = booking(e1.entry.booking_id);
        assert.equal(b1.source, 'walk_in');
        assert.equal(b1.status, 'confirmed');
        assert.ok(ms(b1.start_at) >= before - MIN && ms(b1.start_at) <= Date.now() + MIN, 'now, to the minute');
        assert.equal(ms(b1.end_at) - ms(b1.start_at), 30 * MIN);
        assert.equal(events(e1.entry.booking_id), '', 'no confirm for a walk-in booking, no queue_joined from the reception');
        // 60 min do not fit before the online booking at +60: after it (+90).
        // An account only when the desk typed its confirmed contact (or it booked here before).
        joinFails(actors.owner1, 'reception', reception(M.m1, [S60], { client_id: actors.c2 }), /WALK_IN_CLIENT_UNKNOWN/);
        joinFails(actors.owner1, 'reception', reception(M.m1, [S60], { client_id: actors.c2, client_phone: `+${phones.c3}` }), /WALK_IN_CLIENT_UNKNOWN/);
        joinFails(actors.owner1, 'reception', reception(M.m1, [S60], { client_id: actors.c2, client_email: `c3-${tag}@walk-in.kezek.test` }), /WALK_IN_CLIENT_UNKNOWN/);
        const e2 = join(actors.owner1, 'reception', reception(M.m1, [S60], { client_id: actors.c2, client_phone: `0${phones.c2.slice(3)}` }));
        assert.equal(ms(booking(e2.entry.booking_id).start_at), ms(onlineStart) + 30 * MIN);
        assert.equal(e2.entry.position, 2);
        assert.equal(e2.entry.client_name, null, 'an account: the name comes from the profile');
        // 15 min would fit between the first ticket and the online booking, but FIFO puts it after the second.
        const e3 = join(actors.owner1, 'reception', reception(M.m1, [S15]));
        assert.equal(ms(booking(e3.entry.booking_id).start_at), ms(booking(e2.entry.booking_id).end_at), 'no overtaking');
        assert.equal(e3.entry.position, 3);
        assert.equal(booking(online).start_at, onlineStart, 'the online booking never moves');

        // ---- Idempotency, duplicates ----
        const key = randomUUID();
        const first = join(actors.owner1, 'reception', reception(M.m2, [S30]), key);
        const again = join(actors.owner1, 'reception', reception(M.m2, [S30]), key);
        assert.equal(again.replayed, true);
        assert.equal(again.entry.id, first.entry.id);
        failure(`set role service_role; select public.walk_in_join(${lit(key)}, ${json(reception(M.m2, [S30]))}, ${lit(actors.admin1)}, 'reception');`, /WALK_IN_REQUEST_CONFLICT/);
        // The same key with another request (another service) is refused, not answered with the first ticket.
        failure(`set role service_role; select public.walk_in_join(${lit(key)}, ${json(reception(M.m2, [S15]))}, ${lit(actors.owner1)}, 'reception');`, /WALK_IN_REQUEST_CONFLICT/);
        act(first.entry.id, 'remove', actors.owner1, 'reception');
        joinFails(actors.owner1, 'reception', reception(M.m2, [S30], { client_phone: '+996555112233' }), /WALK_IN_ALREADY_QUEUED/);
        joinFails(actors.owner1, 'reception', reception(M.m2, [S30], { client_id: actors.c2 }), /WALK_IN_ALREADY_QUEUED/);
        for (const bad of [{ ...reception(M.m1, []) }, { ...reception(M.m1, [S30, S30]) }, { biz_id: B1, branch_id: A, staff_id: M.m1 }, { ...reception('nope', [S30]) }]) {
            joinFails(actors.owner1, 'reception', bad, /INVALID_WALK_IN_REQUEST/);
        }
        joinFails(actors.owner1, 'reception', reception(M.m1, [SB]), /WALK_IN_SERVICE_NOT_FOUND/);
        joinFails(actors.owner1, 'reception', reception(M.m3, [S15]), /WALK_IN_SERVICE_NOT_PERFORMED/);

        // ---- Limits: waiting per master, the longest wait ----
        setBiz(B1, 'walk_in_max_waiting = 3');
        joinFails(actors.owner1, 'reception', reception(M.m1, [S15]), /WALK_IN_FULL/);
        assert.equal(preview(B1, A, M.m1, [S15], actors.owner1, 'reception').reason, 'full');
        setBiz(B1, 'walk_in_max_waiting = 5, walk_in_max_wait_min = 120');
        joinFails(actors.owner1, 'reception', reception(M.m1, [S15]), /WALK_IN_WAIT_TOO_LONG/);
        const tooLong = preview(B1, A, M.m1, [S15], actors.owner1, 'reception');
        assert.equal(tooLong.reason, 'wait_too_long');
        assert.equal(ms(tooLong.eta_start), ms(booking(e3.entry.booking_id).end_at), 'the honest time is still shown');
        assert.equal(tooLong.waiting_count, 3);
        setBiz(B1, 'walk_in_max_wait_min = 480');
        // «Any master»: the earliest window wins (m1 is busy, m2 is free).
        const anyone = join(actors.owner1, 'reception', reception(null, [S30]));
        assert.notEqual(anyone.entry.staff_id, M.m1);
        const anyPreview = preview(B1, A, null, [S30], actors.owner1, 'reception');
        assert.equal(anyPreview.available, true);
        assert.ok(anyPreview.options.length >= 5, 'every master of the branch is an option');
        act(anyone.entry.id, 'remove', actors.owner1, 'reception');

        // ---- Pull forward: the online client cancels, «Готово» frees the master ----
        sql(`update public.bookings set status = 'cancelled' where id = ${lit(online)};`);
        const starts = () => [e1, e2, e3].map(e => ms(booking(e.entry.booking_id).start_at));
        const beforePull = starts();
        assert.equal(act(e1.entry.id, 'call', actors.master1, 'staff').changed, true);
        assert.equal(act(e1.entry.id, 'start', actors.master1, 'staff').entry.status, 'serving');
        const done = act(e1.entry.id, 'done', actors.master1, 'staff');
        assert.equal(done.entry.status, 'done');
        assert.equal(booking(e1.entry.booking_id).status, 'confirmed', 'the queue never sets «Выполнено»');
        const afterPull = starts();
        assert.ok(afterPull[1] < beforePull[1] && afterPull[2] < beforePull[2], 'both waiting tickets moved earlier');
        assert.equal(afterPull[2], ms(booking(e2.entry.booking_id).end_at), 'in queue order');
        assert.ok(afterPull.every((value, i) => value <= beforePull[i]), 'never later');
        assert.equal(events(e2.entry.booking_id), 'queue_next', '«Вы следующий» once to the first waiting account');
        act(e3.entry.id, 'skip', actors.admin1, 'reception');
        assert.equal(events(e2.entry.booking_id), 'queue_next', 'not twice');
        // A move of the booking (a new revision) carries the pending queue message with it.
        sql(`update public.bookings set end_at = end_at - interval '1 minute' where id = ${lit(e2.entry.booking_id)};`);
        assert.equal(sql(`select bool_and(o.booking_revision = b.notification_revision) from public.booking_notification_outbox o
            join public.bookings b on b.id = o.booking_id where o.booking_id = ${lit(e2.entry.booking_id)} and o.event_type = 'queue_next';`),
        't', 'queue_next follows the booking to its new revision');

        // ---- call / start / done details on m2 ----
        const x1 = join(actors.master2, 'staff', { biz_id: B1, branch_id: A, staff_id: M.m2, service_ids: [S30], client_id: actors.c3, client_phone: `+${phones.c3}` });
        assert.equal(x1.entry.origin, 'staff');
        // The visit started 20 minutes ago (the master started early): «Готово» now shortens it.
        sql(`update public.bookings set start_at = date_trunc('minute', now()) - interval '20 minutes', end_at = date_trunc('minute', now()) + interval '10 minutes'
             where id = ${lit(x1.entry.booking_id)};`);
        const x2 = join(actors.master2, 'staff', { biz_id: B1, branch_id: A, staff_id: M.m2, service_ids: [S30], client_id: actors.c4, client_phone: `+${phones.c4}` });
        assert.equal(booking(x2.entry.booking_id).start_at, booking(x1.entry.booking_id).end_at, 'after the current visit');
        assert.equal(act(x1.entry.id, 'start', actors.master2, 'staff').moved, false, 'already started');
        act(x1.entry.id, 'done', actors.owner1, 'reception');
        const floorNow = epochMs("date_trunc('minute', now())");
        assert.ok(Math.abs(ms(booking(x1.entry.booking_id).end_at) - floorNow) <= MIN, 'the visit ends now');
        const called = act(x2.entry.id, 'call', actors.master2, 'staff');
        assert.equal(called.entry.status, 'called');
        assert.ok(Math.abs(ms(booking(x2.entry.booking_id).start_at) - floorNow) <= MIN, 'the called client comes now');
        assert.ok(called.notify_event_id, 'the «Мастер готов» event to send now');
        const repeat = act(x2.entry.id, 'call', actors.master2, 'staff');
        assert.equal(repeat.changed, false);
        assert.equal(repeat.notify_event_id, null);
        assert.equal(events(x2.entry.booking_id).split(',').filter(t => t === 'queue_called').length, 1, 'one message for two presses');
        // The immediate send claims that event once; the worker check says it may go.
        const claimed = serviceJson(`select public.claim_booking_notification(${lit(called.notify_event_id)}, 60);`);
        assert.equal(claimed.id, called.notify_event_id);
        assert.equal(claimed.status, 'processing');
        assert.equal(service(`select public.claim_booking_notification(${lit(called.notify_event_id)}, 60) is null;`), 't', 'claimed once');
        assert.equal(service(`select coalesce(public.walk_in_queue_skip_reason(${lit(called.notify_event_id)}), 'null');`), 'null');
        actFails(x2.entry.id, 'done', actors.master1, 'staff', /WALK_IN_FORBIDDEN/);
        actFails(x2.entry.id, 'remove', actors.master2, 'staff', /WALK_IN_FORBIDDEN/);
        act(x2.entry.id, 'skip', actors.master2, 'staff');
        assert.equal(booking(x2.entry.booking_id).status, 'no_show', '«Не подошёл» is «Не пришёл»');
        assert.equal(entry(x2.entry.id).close_reason, 'no_show');
        assert.match(events(x2.entry.booking_id), /queue_closed/);
        assert.equal(service(`select public.walk_in_queue_skip_reason(${lit(called.notify_event_id)});`), 'queue_state_changed');
        actFails(x2.entry.id, 'call', actors.master2, 'staff', /WALK_IN_INVALID_TRANSITION/);
        failure(`set role service_role; select public.walk_in_call_next(${lit(M.m2)}, ${lit(actors.master2)}, 'staff');`, /WALK_IN_QUEUE_EMPTY/);

        // ---- 4.3: the booking in the way is never moved ----
        const blocker = sql(`insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name)
            values (${lit(B1)}, ${lit(A)}, ${lit(S30)}, ${lit(M.m3)}, date_trunc('minute', now()) - interval '10 minutes', date_trunc('minute', now()) + interval '20 minutes', 'confirmed', 'web', 'Айгуль')
            returning id;`);
        const y1 = join(actors.owner1, 'reception', reception(M.m3, [S30]));
        assert.equal(booking(y1.entry.booking_id).start_at, booking(blocker).end_at);
        const blocked = serviceJson(`select public.walk_in_call_next(${lit(M.m3)}, ${lit(actors.owner1)}, 'reception');`);
        assert.equal(blocked.moved, false);
        assert.equal(blocked.conflict.booking_id, blocker);
        assert.equal(blocked.conflict.client_name, 'Айгуль');
        assert.equal(booking(y1.entry.booking_id).start_at, booking(blocker).end_at, 'kept its time');
        // «Готово» while the booking is still in the future (the visit took Айгуль's time): the future time is
        // released (the booking cannot go to the past over Айгуль), never kept booked for a visit that is over.
        const released = act(y1.entry.id, 'done', actors.owner1, 'reception');
        assert.equal(released.entry.status, 'done');
        assert.equal(released.released, true);
        assert.equal(booking(y1.entry.booking_id).status, 'cancelled', 'no future slot stays booked');
        assert.equal(entry(y1.entry.id).status, 'done', 'the ticket stays done');
        assert.equal(booking(blocker).status, 'confirmed', 'the booking in the way is never touched');
        // Cancelled from the calendar: the ticket follows and the client hears it (here: no account, no message).
        const y2 = join(actors.owner1, 'reception', reception(M.m3, [S30]));
        sql(`update public.bookings set status = 'cancelled' where id = ${lit(y2.entry.booking_id)};`);
        assert.equal(entry(y2.entry.id).status, 'removed');
        assert.equal(entry(y2.entry.id).close_reason, 'booking_cancelled');
        assert.equal(events(y2.entry.booking_id), '', 'no cancel message for a walk-in booking');

        // ---- Clients ----
        setBiz(B1, `walk_in_queue_mode = 'clients', walk_in_max_wait_min = 120`);
        const near = { lat: 40.5285, lon: 72.7990, accuracy_m: 20 };
        const own = (staff, extra = {}) => ({ biz_id: B1, branch_id: A, staff_id: staff, service_ids: [S30], ...near, ...extra });
        joinFails(actors.c1, 'client_app', own(M.m4), /WALK_IN_SHIFT_NOT_OPEN/);
        sql(`insert into public.staff_shifts(staff_id, biz_id, branch_id, shift_date, opened_at, status)
             select id, biz_id, branch_id, ${lit(today)}::date, now(), 'open' from public.staff where id in (${lit(M.m4)}, ${lit(M.m5)}, ${lit(M.m6)});`);
        joinFails(actors.c1, 'client_app', own(M.m4, { lat: null, lon: null }), /WALK_IN_LOCATION_REQUIRED/);
        joinFails(actors.c1, 'client_app', own(M.m4, { accuracy_m: 5000 }), /WALK_IN_LOCATION_IMPRECISE/);
        joinFails(actors.c1, 'client_app', own(M.m4, { lat: 40.60, lon: 72.80 }), /WALK_IN_TOO_FAR:\d+:500/);
        const mine = join(actors.c1, 'client_web', own(M.m4, { client_name: 'ignored', client_id: actors.c2 }));
        assert.equal(booking(mine.entry.booking_id).client_id, actors.c1, 'a client queues only themself');
        assert.equal(mine.entry.client_name, undefined, 'the client view has no names');
        assert.equal(mine.entry.staff.name, 'Мастер m4');
        assert.equal(mine.entry.people_ahead, 0);
        assert.equal(events(mine.entry.booking_id), 'queue_joined', 'the master and the owner hear about it');
        joinFails(actors.c1, 'client_app', own(M.m5), /WALK_IN_ALREADY_QUEUED/);
        assert.equal(preview(B1, A, M.m5, [S30], actors.c1, 'client_app').reason, 'already_queued');
        actFails(mine.entry.id, 'leave', actors.c2, 'client', /WALK_IN_NOT_FOUND/);
        actFails(randomUUID(), 'leave', actors.c1, 'client', /WALK_IN_NOT_FOUND/);
        actFails(mine.entry.id, 'call', actors.c1, 'client', /WALK_IN_NOT_FOUND/);
        const mineList = serviceJson(`select public.walk_in_client_entries(${lit(actors.c1)});`);
        assert.equal(mineList.length, 1);
        assert.equal(mineList[0].business.name, `Walk-in ${tag}`);
        const left = act(mine.entry.id, 'leave', actors.c1, 'client');
        assert.equal(left.entry.status, 'left');
        assert.equal(booking(mine.entry.booking_id).status, 'cancelled');
        assert.equal(events(mine.entry.booking_id), 'queue_joined', 'no message for leaving, no cancel');
        // 3 joins a business day.
        for (let i = 0; i < 2; i++) act(join(actors.c1, 'client_app', own(M.m4)).entry.id, 'leave', actors.c1, 'client');
        joinFails(actors.c1, 'client_app', own(M.m4), /WALK_IN_DAILY_LIMIT/);
        // Two «Не подошёл» in 30 days: no own joins for 7 days.
        for (let i = 0; i < 2; i++) act(join(actors.c5, 'client_app', own(M.m5)).entry.id, 'skip', actors.owner1, 'reception');
        joinFails(actors.c5, 'client_app', own(M.m5), /WALK_IN_BLOCKED/);
        join(actors.owner1, 'reception', reception(M.m5, [S30], { client_id: actors.c5 }));
        // A desk ticket does not count for the client's own rules: two desk «Не подошёл» do not block ...
        for (let i = 0; i < 2; i++) {
            act(join(actors.owner1, 'reception', reception(M.m4, [S30], { client_id: actors.c7, client_phone: `+${phones.c7}` })).entry.id,
                'skip', actors.owner1, 'reception');
        }
        assert.equal(preview(B1, A, M.m4, [S30], actors.c7, 'client_app').available, true, 'not blocked by desk skips');
        // ... and a desk ticket in one salon does not stop an own ticket in another (one per account per salon stays).
        assert.equal(entry(e2.entry.id).status, 'waiting');
        assert.equal(preview(B1, A, M.m4, [S30], actors.c2, 'client_app').reason, 'already_queued', 'same salon: already queued');
        setBiz(B2, `walk_in_queue_mode = 'clients', walk_in_requires_shift = false`);
        const elsewhere = join(actors.c2, 'client_app', { biz_id: B2, branch_id: OTHER, staff_id: id('x1'), service_ids: [id('sx')] });
        assert.equal(elsewhere.entry.status, 'waiting');
        act(elsewhere.entry.id, 'leave', actors.c2, 'client');
        setBiz(B2, `walk_in_queue_mode = 'off', walk_in_requires_shift = true`);
        // «Финансы» off: no shifts exist, so the rule waits until the section is on again (20261231250000).
        assert.equal(preview(B1, BR2, M.m7, [SB], actors.c6, 'client_app').reason, 'shift_not_open');
        sql(`insert into public.business_sections(biz_id, section, is_on) values (${lit(B1)}, 'finance', false);`);
        assert.equal(preview(B1, BR2, M.m7, [SB], actors.c6, 'client_app').available, true, 'finance off');
        sql(`delete from public.business_sections where biz_id = ${lit(B1)};`);
        // No shift needed when the salon says so; masters hidden by the plan stay with the reception (not tested: billing off).
        setBiz(B1, 'walk_in_requires_shift = false');
        const noShift = join(actors.c6, 'client_app', own(M.m7, { branch_id: BR2, service_ids: [SB], lat: null, lon: null }));
        assert.equal(noShift.entry.branch_id, BR2, 'a branch without coordinates: no position check');
        setBiz(B1, `walk_in_requires_shift = true, walk_in_queue_mode = 'staff', walk_in_max_wait_min = 480`);

        // ---- The working day: its end, breaks, time off, a transfer, a version day ----
        sql(`update public.working_hours set intervals = jsonb_build_array(jsonb_build_object('start', '00:00', 'end', ${lit(localPlus(40))}))
             where staff_id = ${lit(M.m4)} and day_of_week = ${dow};`);
        joinFails(actors.owner1, 'reception', reception(M.m4, [S60]), /WALK_IN_NO_TIME_TODAY/);
        assert.equal(preview(B1, A, M.m4, [S60], actors.owner1, 'reception').reason, 'no_time_today');
        const fitsEnd = join(actors.owner1, 'reception', reception(M.m4, [S15]));
        assert.ok(ms(booking(fitsEnd.entry.booking_id).end_at) <= Date.now() + 41 * MIN, 'inside the working day');
        sql(`insert into public.working_hours(biz_id, staff_id, day_of_week, intervals, breaks) values (${lit(B1)}, ${lit(M.m6)}, ${dow}, ${lit(wholeDay)}::jsonb,
             jsonb_build_array(jsonb_build_object('start', ${lit(localPlus(-5))}, 'end', ${lit(localPlus(45))})));`);
        const afterBreak = join(actors.owner1, 'reception', reception(M.m6, [S30]));
        const breakEnd = epochMs("date_trunc('minute', now()) + interval '45 minutes'");
        assert.ok(Math.abs(ms(booking(afterBreak.entry.booking_id).start_at) - breakEnd) <= MIN, 'after the break');
        // Time off for today cannot be set over a queued visit (the existing guard); on a free master it closes the day.
        failure(`insert into public.staff_time_off(biz_id, staff_id, date_from, date_to, reason) values (${lit(B1)}, ${lit(M.m7)}, ${lit(today)}, ${lit(today)}, 'отпуск');`, /SCHEDULE_BOOKING_CONFLICT/);
        sql(`insert into public.staff_time_off(biz_id, staff_id, date_from, date_to, reason) values (${lit(B1)}, ${lit(M.m8)}, ${lit(today)}, ${lit(today)}, 'отпуск');`);
        joinFails(actors.owner1, 'reception', reception(M.m8, [S30]), /WALK_IN_NOT_WORKING_TODAY/);
        // m5 works in the second branch today (a dated rule): not in the first one.
        sql(`insert into public.staff_schedule_rules(biz_id, staff_id, kind, date_on, branch_id, tz, intervals, breaks, is_active)
             values (${lit(B1)}, ${lit(M.m5)}, 'date', ${lit(today)}, ${lit(BR2)}, ${lit(tz)}, ${lit(wholeDay)}::jsonb, '[]'::jsonb, true);`);
        assert.equal(preview(B1, A, M.m5, [S30], actors.owner1, 'reception').reason, 'not_working_today');
        const transferred = join(actors.owner1, 'reception', { biz_id: B1, branch_id: BR2, staff_id: M.m5, service_ids: [SB] });
        assert.equal(transferred.entry.branch_id, BR2);
        // m3 on an explicit schedule: a version day bound to the branch hours that end in 40 minutes.
        sql(`insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks)
               values (${lit(B1)}, ${lit(A)}, ${dow}, ${lit(wholeDay)}::jsonb, '[]'::jsonb);
             insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
               values (${lit(M.m3)}, ${lit(B1)}, ${lit(A)}, 'day', ${lit(today)},
                       jsonb_build_object('day', jsonb_build_object('intervals', jsonb_build_array(jsonb_build_object('start', '00:00', 'end', ${lit(localPlus(75))})), 'breaks', '[]'::jsonb)),
                       1, ${lit(actors.owner1)});`);
        joinFails(actors.owner1, 'reception', reception(M.m3, [S60]), /WALK_IN_NO_TIME_TODAY/);
        const versioned = join(actors.owner1, 'reception', reception(M.m3, [S30]));
        assert.equal(booking(versioned.entry.booking_id).start_at, booking(blocker).end_at, 'after the online booking, inside the version day');

        // ---- Isolation ----
        actFails(versioned.entry.id, 'call', actors.owner2, 'reception', /WALK_IN_FORBIDDEN/);
        actFails(versioned.entry.id, 'call', actors.c1, 'reception', /WALK_IN_FORBIDDEN/);
        failure(`set role service_role; select public.walk_in_staff_queue(${lit(B1)}, ${lit(A)}, null, ${lit(actors.owner2)}, 'reception');`, /WALK_IN_FORBIDDEN/);
        failure(`set role service_role; select public.walk_in_staff_queue(${lit(B2)}, ${lit(A)}, null, ${lit(actors.owner2)}, 'reception');`, /WALK_IN_NOT_FOUND/);
        joinFails(actors.owner2, 'reception', reception(M.m1, [S30]), /WALK_IN_FORBIDDEN/);
        joinFails(actors.owner2, 'reception', { biz_id: B2, branch_id: A, staff_id: M.m1, service_ids: [S30] }, /WALK_IN_NOT_FOUND/);
        setBiz(B2, `walk_in_queue_mode = 'staff'`);
        joinFails(actors.owner2, 'reception', { biz_id: B2, branch_id: OTHER, staff_id: M.m1, service_ids: [id('sx')] }, /WALK_IN_STAFF_UNAVAILABLE/);
        const desk = serviceJson(`select public.walk_in_staff_queue(${lit(B1)}, ${lit(A)}, null, ${lit(actors.admin1)}, 'reception');`);
        assert.equal(desk.settings.mode, 'staff');
        assert.ok(desk.staff.some(s => s.staff_id === M.m1 && s.entries.some(e => e.id === e2.entry.id && e.client_id === actors.c2)));
        assert.ok(!JSON.stringify(desk).includes(id('x1')), 'no other business');
        const own2 = serviceJson(`select public.walk_in_staff_queue(${lit(B1)}, null, ${lit(M.m1)}, ${lit(actors.master1)}, 'staff');`);
        assert.equal(own2.staff.length, 1);
        failure(`set role service_role; select public.walk_in_staff_queue(${lit(B1)}, null, ${lit(M.m2)}, ${lit(actors.master1)}, 'staff');`, /WALK_IN_FORBIDDEN/);

        // ---- Notification exclusions: reminders, reschedule ----
        const soon = sql(`insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_id, created_at)
            values (${lit(B1)}, ${lit(A)}, ${lit(S30)}, ${lit(M.m1)}, now() + interval '100 minutes', now() + interval '130 minutes', 'confirmed', 'walk_in', ${lit(actors.c3)}, now() - interval '1 day')
            returning id;`);
        const soonWeb = sql(`insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_id, created_at)
            values (${lit(B1)}, ${lit(A)}, ${lit(S30)}, ${lit(M.m2)}, now() + interval '100 minutes', now() + interval '130 minutes', 'confirmed', 'web', ${lit(actors.c3)}, now() - interval '1 day')
            returning id;`);
        // The confirmation of the web booking was sent a day ago (else it stands in for the reminder).
        sql(`update public.booking_notification_outbox set created_at = now() - interval '1 day' where booking_id = ${lit(soonWeb)};`);
        service('select public.enqueue_booking_reminders(1000);');
        assert.equal(events(soon), '', 'no reminder for a walk-in booking');
        assert.match(events(soonWeb), /reminder_2h/, 'the reminder rule itself still works');
        failure(`set role service_role; select public.reschedule_booking_request(${lit(randomUUID())}, ${lit(soon)}, now() + interval '3 hours', ${lit(actors.c3)});`,
            /WALK_IN_RESCHEDULE_NOT_ALLOWED/);
        sql(`update public.bookings set status = 'cancelled' where id in (${lit(soon)}, ${lit(soonWeb)});`);
        assert.equal(events(soon), '', 'no cancel either');

        // ---- Two joins at once (two sessions) ----
        const raceKey = randomUUID();
        const slow = asyncSql(`begin; set local role service_role;
            select public.walk_in_join(${lit(raceKey)}, ${json(reception(M.m2, [S30]))}, ${lit(actors.owner1)}, 'reception');
            select pg_sleep(1.5); commit;`);
        await new Promise(resolve => setTimeout(resolve, 500));
        const [slowOut, fastOut, sameOut] = await Promise.all([slow,
            asyncSql(`set role service_role; select public.walk_in_join(${lit(randomUUID())}, ${json(reception(M.m2, [S30]))}, ${lit(actors.admin1)}, 'reception');`),
            asyncSql(`set role service_role; select public.walk_in_join(${lit(raceKey)}, ${json(reception(M.m2, [S30]))}, ${lit(actors.owner1)}, 'reception');`)]);
        const raceA = JSON.parse(slowOut.split('\n').find(line => line.startsWith('{')));
        const raceB = JSON.parse(fastOut);
        const raceSame = JSON.parse(sameOut);
        assert.equal(raceSame.entry.id, raceA.entry.id, 'the same key waits and answers the same ticket');
        assert.equal(raceSame.replayed, true);
        assert.equal(ms(booking(raceB.entry.booking_id).start_at), ms(booking(raceA.entry.booking_id).end_at), 'the second gets the next window');

        // ---- A master running late, a serving visit past its end ----
        // m10: A is served, C waits after A. A runs past its planned end: a pull-forward (D leaves) must not
        // put C at «now» while the master is still busy with A.
        const lateA = join(actors.owner1, 'reception', reception(M.m10, [S30]));
        const lateC = join(actors.owner1, 'reception', reception(M.m10, [S30]));
        act(lateA.entry.id, 'start', actors.owner1, 'reception');
        sql(`update public.bookings set start_at = date_trunc('minute', now()) - interval '100 minutes', end_at = date_trunc('minute', now()) - interval '70 minutes'
             where id = ${lit(lateA.entry.booking_id)};`);
        const lateCStart = booking(lateC.entry.booking_id).start_at;
        const lateD = join(actors.owner1, 'reception', reception(M.m10, [S15]));
        act(lateD.entry.id, 'remove', actors.owner1, 'reception');
        assert.equal(booking(lateC.entry.booking_id).start_at, lateCStart, 'nobody is placed at «now» while the master serves past the plan');
        // C's planned time is long past (its end 40 minutes ago) but the master is active in the queue: C stays.
        sql(`update public.bookings set start_at = date_trunc('minute', now()) - interval '70 minutes', end_at = date_trunc('minute', now()) - interval '40 minutes'
             where id = ${lit(lateC.entry.booking_id)};`);
        // m9: P is first, Q (an account) waits after P; P's day is over -> Q comes forward and hears «Вы следующий».
        const firstP = join(actors.owner1, 'reception', reception(M.m9, [S30]));
        const nextQ = join(actors.owner1, 'reception', reception(M.m9, [S30], { client_id: actors.c4, client_phone: `+${phones.c4}` }));
        const nextQStart = ms(booking(nextQ.entry.booking_id).start_at);
        sql(`update public.walk_in_queue_entries set queue_day = queue_day - 1 where id = ${lit(firstP.entry.id)};`);

        // ---- The cron safety net: closed shift, past day, stale, inactive master ----
        sql(`update public.staff_shifts set status = 'closed', closed_at = now() where staff_id = ${lit(M.m6)} and shift_date = ${lit(today)};`);
        sql(`update public.walk_in_queue_entries set queue_day = queue_day - 1 where id = ${lit(raceB.entry.id)};`);
        // Late but active (the old rule cancelled it 30 minutes after its planned end).
        sql(`update public.bookings set start_at = now() - interval '90 minutes', end_at = now() - interval '60 minutes' where id = ${lit(transferred.entry.booking_id)};`);
        // Forgotten: m7's only ticket, two hours past its time, no queue activity of m7 for three hours.
        sql(`update public.bookings set start_at = date_trunc('minute', now()) - interval '200 minutes', end_at = date_trunc('minute', now()) - interval '170 minutes'
             where id = ${lit(noShift.entry.booking_id)};
             update public.walk_in_queue_entries set joined_at = now() - interval '3 hours' where id = ${lit(noShift.entry.id)};`);
        sql(`update public.staff set is_active = false where id = ${lit(M.m4)};`);
        const expired = Number(service('select public.walk_in_expire_due(1000);'));
        assert.ok(expired >= 5, `expired ${expired}`);
        assert.equal(entry(afterBreak.entry.id).close_reason, 'shift_closed');
        assert.equal(entry(raceB.entry.id).close_reason, 'day_ended');
        assert.equal(entry(noShift.entry.id).close_reason, 'stale');
        assert.equal(entry(transferred.entry.id).status, 'waiting', 'a master running late keeps the queue');
        assert.equal(entry(lateC.entry.id).status, 'waiting', 'waiting behind a late visit is not stale');
        assert.equal(entry(lateA.entry.id).status, 'serving');
        assert.equal(entry(fitsEnd.entry.id).status, 'removed');
        assert.equal(booking(afterBreak.entry.booking_id).status, 'cancelled', 'not «Не пришёл»');
        assert.equal(entry(e2.entry.id).status, 'waiting', 'live tickets stay');
        assert.equal(entry(firstP.entry.id).close_reason, 'day_ended');
        assert.ok(ms(booking(nextQ.entry.booking_id).start_at) < nextQStart, 'the cron pulls the rest forward');
        assert.equal(events(nextQ.entry.booking_id), 'queue_next', '... and says «Вы следующий»');
        // Closing a shift ends only the queue of a day whose shift is closed (an old shift closed late keeps today's queue).
        assert.equal(service(`select public.walk_in_close_staff_day(${lit(M.m1)}, ${lit(actors.master1)}, 'staff', 'shift_closed');`), '0');
        assert.equal(entry(e2.entry.id).status, 'waiting');
        sql(`insert into public.staff_shifts(staff_id, biz_id, branch_id, shift_date, opened_at, closed_at, status)
             values (${lit(M.m1)}, ${lit(B1)}, ${lit(A)}, ${lit(today)}::date, now() - interval '5 hours', now(), 'closed');`);
        // Closing a master's day by hand: waiting -> expired with «queue_closed» to the account.
        assert.equal(service(`select public.walk_in_close_staff_day(${lit(M.m1)}, ${lit(actors.master1)}, 'staff', 'shift_closed');`), '1');
        assert.equal(entry(e2.entry.id).status, 'expired');
        assert.match(events(e2.entry.booking_id), /queue_closed/);
        assert.equal(service(`select public.walk_in_queue_skip_reason(id) is null from public.booking_notification_outbox
            where booking_id = ${lit(e2.entry.booking_id)} and event_type = 'queue_closed';`), 't');
        assert.equal(service(`select public.walk_in_queue_skip_reason(id) from public.booking_notification_outbox
            where booking_id = ${lit(e2.entry.booking_id)} and event_type = 'queue_next';`), 'queue_state_changed');
        assert.equal(Number(sql(`select count(*) from public.booking_notification_outbox o join public.bookings b on b.id = o.booking_id
            where b.biz_id = ${lit(B1)} and b.source = 'walk_in' and o.event_type in ('confirm', 'cancel', 'reminder_24h', 'reminder_2h');`)), 0,
            'not one ordinary message for any walk-in booking of the run');

        // ---- Re-running the migrations changes nothing ----
        const state = () => sql(`select md5(string_agg(concat_ws(':', e.id, e.status, e.close_reason, b.status, b.start_at, b.end_at), ',' order by e.id))
            from public.walk_in_queue_entries e join public.bookings b on b.id = e.booking_id where e.biz_id = ${lit(B1)};`);
        const stateBefore = state();
        const outboxTypes = sql("select pg_get_constraintdef(oid) from pg_constraint where conname = 'booking_notification_outbox_event_type_check';");
        for (const file of ['20261213090000_walk_in_queue.sql', '20261213090100_walk_in_queue_notifications.sql', '20261214090000_walk_in_queue_fixes.sql']) {
            sql(fs.readFileSync(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8'));
        }
        // The second file brings back a reschedule_booking_request that raises 40001 (replaced by 20261226090600): put the
        // current one in place again, or a function catalog generated from this database later records the old body.
        sql(liveFunctionSql('public.reschedule_booking_request(uuid,uuid,timestamp with time zone,uuid)'));
        // And the reminders that wait on a closed day of the master (20261231280000).
        sql(liveFunctionSql('public.enqueue_booking_reminders(integer)'));
        // And the ticket whose booking names who added it (20261231290000).
        sql(liveFunctionSql('public.walk_in_join(uuid,jsonb,uuid,text)'));
        // Likewise the event types and the single claim of later migrations (20261231200000): the suites after this one use them.
        sql(liveFunctionSql('public.claim_booking_notification(uuid,integer)'));
        // And the shift rule that «Финансы» off leaves out (20261231250000).
        sql(liveFunctionSql('private.walk_in_evaluate(uuid,uuid,uuid,jsonb,text,date)'));
        sql(`alter table public.booking_notification_outbox drop constraint booking_notification_outbox_event_type_check;
            alter table public.booking_notification_outbox add constraint booking_notification_outbox_event_type_check ${outboxTypes};`);
        assert.equal(state(), stateBefore);
        assert.equal(sql("select walk_in_queue_mode from public.businesses where id = " + lit(B1) + ";"), 'staff', 'settings kept');
        console.log('PASS walk-in queue: ACL, off by default, placement and FIFO around online bookings, idempotency, limits, any master, pull-forward never later, call/start/done/skip/remove/leave, 4.3 conflict, client rules, working-day cutoffs, isolation, notification exclusions, concurrent joins, cron expiry by inactivity (late master), desk accounts and desk tickets outside the client rules, key reuse conflict, released future slot on «Готово», no pull to «now» past a serving visit.');
    } finally {
        if (cleanup.length) {
            const bizList = `${lit(B1)}, ${lit(B2)}`;
            const result = run(`set session_replication_role = replica;
                delete from public.walk_in_queue_entries where biz_id in (${bizList});
                delete from public.booking_notification_outbox where booking_id in (select id from public.bookings where biz_id in (${bizList}));
                delete from public.booking_services where booking_id in (select id from public.bookings where biz_id in (${bizList}));
                delete from public.bookings where biz_id in (${bizList});
                delete from public.staff_shifts where biz_id in (${bizList});
                delete from public.staff_time_off where biz_id in (${bizList});
                delete from public.staff_schedule_rules where biz_id in (${bizList});
                delete from public.staff_schedule_versions where biz_id in (${bizList});
                delete from public.branch_working_hours where biz_id in (${bizList});
                delete from public.working_hours where biz_id in (${bizList});
                delete from public.service_staff where staff_id in (select id from public.staff where biz_id in (${bizList}));
                delete from public.services where biz_id in (${bizList});
                delete from public.staff_branch_assignments where biz_id in (${bizList});
                delete from public.staff where biz_id in (${bizList});
                delete from public.user_roles where biz_id in (${bizList});
                delete from public.branches where biz_id in (${bizList});
                delete from public.businesses where id in (${bizList});
                delete from auth.users where email like '%-${tag}@walk-in.kezek.test';`, true);
            if (result.status !== 0) console.warn(`walk-in queue cleanup incomplete: ${result.stderr.slice(0, 300)}`);
        }
    }
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
