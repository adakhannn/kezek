// Booking history, cancellation and move rules on the full migration chain (docs/BOOKING_CANCELLATION.md): runs
// scripts/booking-events-checks.sql, scripts/booking-cancel-requests-checks.sql, scripts/booking-move-checks.sql and
// scripts/sql/probe-schedule-conflict-lists.sql (which bookings stopped a schedule change, and who may see them),
// scripts/sql/probe-guest-booking-language.sql (the language a guest booked in),
// scripts/sql/probe-management-rights.sql (who holds and takes the rights of an administrator),
// scripts/sql/probe-close-day-later.sql (a day closed over bookings, «Нужно решить»),
// scripts/sql/probe-booking-author.sql (who made a booking),
// scripts/sql/probe-client-phone.sql (a client books with a number the business can call),
// scripts/sql/probe-booking-client-note.sql (what the client asks for: who reads it, how it leaves),
// scripts/sql/probe-correct-booking-status.sql (the owner corrects a finished visit and the money of its shift),
// scripts/sql/probe-sold-package-name.sql (a package is sold under the name of the client's card),
// scripts/sql/probe-queue-and-slots.sql (the live queue next to bookings by time),
// scripts/sql/probe-take-client.sql («Принять клиента» and the QR of a visit),
// scripts/sql/probe-login-code-delivery.sql (whether a WhatsApp sign-in code was delivered),
// scripts/sql/probe-administrators.sql (who invites an administrator and what one may do),
// scripts/sql/probe-branch-closures.sql (a branch closed for dates), scripts/sql/probe-reception-desk.sql (the laptop of a salon),
// scripts/sql/probe-reception-by-phone.sql (the tablet opened from a phone), scripts/sql/probe-staff-invitation-link.sql (a master takes their card by
// a link), scripts/sql/probe-retire-admin-role.sql (the old role admin) and
// scripts/sql/probe-a11-step2.sql (the rights of every role after the old keys left the policies), scripts/sql/probe-hidden-services.sql (who reads a switched-off service),
// scripts/sql/probe-service-logs.sql (the nightly clean-up of the job log, the size of the database),
// scripts/sql/probe-personal-data-periods.sql (the period of every piece of personal data, what goes with an account),
// scripts/sql/probe-booking-whatsapp-and-ai-limits.sql (how many visits one person books, WhatsApp before the tariffs, what the AI costs),
// scripts/sql/probe-viewer.sql (what a page is told about the signed-in person), each in a
// transaction that is rolled back, then two people at once on rows it commits and deletes. Local stack only (the guard of
// run-sql-tests.mjs); KEZEK_PSQL_DOCKER=<db container> runs psql inside that container. CI: db_bootstrap.
import { spawn, spawnSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import fs from 'node:fs';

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
    ? ['docker', ['exec', '-i', '-e', 'PGCLIENTENCODING=UTF8', container, 'psql', '-U', 'postgres', '-d', 'postgres']]
    : ['psql', [`--dbname=${target}`]];
// Each file creates its own synthetic business: they run apart, and all roll back. All but the first open and roll back
// their own transactions (they are the prod probes as they stand).
for (const [file, ownTransaction] of [
    ['booking-events-checks.sql', false], ['booking-cancel-requests-checks.sql', true], ['booking-move-checks.sql', true],
    ['sql/probe-schedule-conflict-lists.sql', true], ['sql/probe-guest-booking-language.sql', true],
    ['sql/probe-management-rights.sql', true], ['sql/probe-close-day-later.sql', true], ['sql/probe-booking-author.sql', true],
    ['sql/probe-administrators.sql', true], ['sql/probe-branch-closures.sql', true],
    ['sql/probe-reception-desk.sql', true], ['sql/probe-reception-by-phone.sql', true], ['sql/probe-staff-invitation-link.sql', true], ['sql/probe-retire-manager-role.sql', true], ['sql/probe-retire-admin-role.sql', true], ['sql/probe-a11-step2.sql', true], ['sql/probe-hidden-services.sql', true], ['sql/probe-login-code-delivery.sql', true],
    ['sql/probe-service-logs.sql', true], ['sql/probe-personal-data-periods.sql', true], ['sql/probe-client-phone.sql', true], ['sql/probe-booking-client-note.sql', true], ['sql/probe-correct-booking-status.sql', true], ['sql/probe-sold-package-name.sql', true], ['sql/probe-queue-and-slots.sql', true], ['sql/probe-viewer.sql', true],
    ['sql/probe-booking-whatsapp-and-ai-limits.sql', true], ['sql/probe-gift-certificates.sql', true], ['sql/probe-take-client.sql', true],
]) {
    const checks = fs.readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
    const result = spawnSync(command, [...prefix, '-X', '-qAt', '--no-password', '-v', 'ON_ERROR_STOP=1'], {
        input: ownTransaction ? checks : `begin;\n${checks}\nrollback;\n`, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024,
    });
    if (result.error || result.status !== 0) {
        console.error(file, result.stderr || result.error);
        process.exit(1);
    }
}

// Two people at once: two managers, a manager and the client, a manager and a new booking, a cancellation, a master's request,
// an absence, and one request sent twice. One wins or both fit, nobody deadlocks.
const args = [...prefix, '-X', '-qAt', '--no-password', '-v', 'ON_ERROR_STOP=1'];
const once = (sql) => {
    const result = spawnSync(command, args, { input: sql, encoding: 'utf8', windowsHide: true });
    if (result.error || result.status !== 0) throw new Error(String(result.stderr || result.error));
    return result.stdout.trim();
};
const parallel = (sql) => new Promise((resolve) => {
    const child = spawn(command, args, { windowsHide: true });
    let error = '';
    child.stdout.resume();
    child.stderr.setEncoding('utf8').on('data', (chunk) => { error += chunk; });
    child.on('close', (code) => resolve(code === 0 ? 'ok' : error.split('\n')[0]));
    child.stdin.end(sql);
});
// Both connect first, start at one moment and hold their locks for a while: otherwise a slow start turns a race into a queue.
// Through docker on a busy laptop a connection takes seconds.
const lead = container ? 4 : 1.5;
const race = (...commands) => raceAfter(-1, ...commands);
// `second` is the index of the command that comes later: it starts when the other one has run and still holds its locks, so it has to wait for its
// commit. The other one says so with an advisory lock: whether a pause of a fixed length is enough depends on how busy the machine is.
const raceAfter = async (second, ...commands) => {
    const start = once(`select clock_timestamp() + interval '${lead} seconds'`);
    const signal = randomInt(2 ** 31);
    const waits = `do $wait$ begin for i in 1..1500 loop
        exit when exists (select 1 from pg_locks where locktype = 'advisory' and classid = 184299 and objid = ${signal} and granted); perform pg_sleep(0.02); end loop; end $wait$;`;
    return Promise.all(commands.map((sql, index) => parallel(index === second
        ? `${waits} begin; ${sql} commit;`
        : `select pg_sleep(greatest(0, extract(epoch from '${start}'::timestamptz - clock_timestamp()))); begin; ${sql} select pg_advisory_xact_lock_shared(184299, ${signal}), pg_sleep(0.3); commit;`)));
};
const id = Object.fromEntries(['owner', 'client', 'master', 'biz', 'branch', 'one', 'two', 'service', 'a', 'b', 'newcomer', 'other'].map((name) => [name, randomUUID()]));
const at = (time, day = 3) => `(((now() at time zone 'Asia/Bishkek')::date + ${day} + time '${time}') at time zone 'Asia/Bishkek')`;
const booking = (key, staff, time, day = 3) => `insert into public.bookings (id, biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_id, client_name)
    values ('${key}', '${id.biz}', '${id.branch}', '${id.service}', '${staff}', ${at(time, day)}, ${at(time, day)} + interval '30 minutes', 'confirmed', '${id.client}', 'Проверка');`;
const move = (key, staff, time, request = randomUUID()) => `select public.move_booking_by_business('${request}', '${key}', '${id.biz}', '${id.owner}', '${staff}', ${at(time)}, 'mistake');`;
const guestBooks = (time) => `select public.create_confirmed_booking('${randomUUID()}', jsonb_build_object('biz_id', '${id.biz}', 'branch_id', '${id.branch}', 'service_id', '${id.service}',
    'staff_id', '${id.one}', 'start_at', ${at(time)}, 'client_name', 'Гость', 'client_phone', '+996555000123'), '${'a'.repeat(64)}', null);`;
const clientBooks = (time, staff) => `select public.create_confirmed_booking('${randomUUID()}', jsonb_build_object('biz_id', '${id.biz}', 'branch_id', '${id.branch}', 'service_id', '${id.service}',
    'staff_id', '${staff}', 'start_at', ${at(time)}, 'client_phone', '+996555000124'), null, '${id.client}');`;
const outcomes = {};
const asClient = (sql) => `select set_config('request.jwt.claims', '{"sub":"${id.client}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${id.client}', true);
    set local role authenticated; ${sql} reset role;`;
// A dismissed master has no working hours, and nobody is booked with them: the card is active again first.
const reset = () => once(`update public.staff set is_active = true where biz_id = '${id.biz}' and not is_active;
    delete from public.branch_closures where biz_id = '${id.biz}'; delete from public.staff_time_off where biz_id = '${id.biz}'; delete from public.bookings where biz_id = '${id.biz}';
    ${booking(id.a, id.one, '10:00')} ${booking(id.b, id.two, '12:00', 4)}`);
// The booking as «master time status, moves, open requests, absences».
const state = () => once(`select concat_ws(' ', case b.staff_id when '${id.one}' then 'one' else 'two' end, to_char(b.start_at at time zone 'Asia/Bishkek', 'HH24:MI'), b.status,
    (select count(*) from public.booking_events e where e.booking_id = b.id and e.kind = 'moved'),
    (select count(*) from public.booking_cancel_requests r where r.booking_id = b.id and r.status = 'open'),
    (select count(*) from public.staff_time_off f where f.biz_id = b.biz_id)) from public.bookings b where b.id = '${id.a}'`);
const ends = (what, results, allowed) => {
    const got = `${results.map((result) => (result === 'ok' ? 'ok' : result.replace(/^ERROR: +/, ''))).join(' + ')} => ${state()}`;
    if (!allowed.some((pattern) => pattern.test(got))) throw new Error(`${what}: ${got}`);
};
const TAKEN = /time slot is already booked|SCHEDULE_SLOT_TAKEN|no_overlap/;
const expect = (what, results, wins, refusal) => {
    const lost = results.filter((result) => result !== 'ok');
    if (results.length - lost.length !== wins || lost.some((result) => !refusal.test(result))) throw new Error(`${what}: ${JSON.stringify(results)}`);
};
try {
    once(`insert into auth.users (id, email) values ('${id.owner}', '${id.owner}@move-race.kezek.test'), ('${id.client}', '${id.client}@move-race.kezek.test'), ('${id.master}', '${id.master}@move-race.kezek.test'),
            ('${id.newcomer}', '${id.newcomer}@move-race.kezek.test'), ('${id.other}', '${id.other}@move-race.kezek.test');
        insert into public.businesses (id, name, slug, tz, owner_id, is_approved) values ('${id.biz}', 'Move race', 'move-race-${id.biz}', 'Asia/Bishkek', '${id.owner}', true);
        insert into public.branches (id, biz_id, name, is_active) values ('${id.branch}', '${id.biz}', 'Центр', true);
        insert into public.staff (id, biz_id, branch_id, full_name, is_active, user_id) values ('${id.one}', '${id.biz}', '${id.branch}', 'Первый', true, '${id.master}'), ('${id.two}', '${id.biz}', '${id.branch}', 'Второй', true, null);
        insert into public.staff_branch_assignments (biz_id, staff_id, branch_id, valid_from) select biz_id, id, branch_id, current_date - 5 from public.staff where biz_id = '${id.biz}';
        insert into public.services (id, biz_id, branch_id, name_ru, duration_min, active, price_from, price_to) values ('${id.service}', '${id.biz}', '${id.branch}', 'Стрижка', 30, true, 500, 500);
        insert into public.branch_working_hours (biz_id, branch_id, day_of_week, intervals, breaks) select '${id.biz}', '${id.branch}', d, '[{"start":"08:00","end":"20:00"}]', '[]' from generate_series(0, 6) d;
        insert into public.staff_schedule_versions (staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
            select s::uuid, '${id.biz}', '${id.branch}', 'week', current_date - 30, (select jsonb_object_agg(d::text, '{"intervals":[{"start":"08:00","end":"20:00"}],"breaks":[]}'::jsonb) from generate_series(1, 7) d), 1, private.day_off_system_actor()
              from unnest(array['${id.one}', '${id.two}']) s;`);
    // The link of a card, opened by two people at once: the card goes to one, the other hears that the link was used. And one person pressing twice.
    const invited = (staff, hash) => `insert into public.staff (id, biz_id, branch_id, full_name, is_active) values ('${staff}', '${id.biz}', '${id.branch}', 'По ссылке', true);
        select public.create_staff_invitation_link('${id.biz}', '${id.owner}', '${staff}', '${hash}');`;
    const accepts = (hash, person) => `select public.accept_staff_invitation_link('${hash}', '${person}');`;
    const [card, second] = [randomUUID(), randomUUID()];
    once(invited(card, '1'.repeat(64)));
    expect('one link, two people', await race(accepts('1'.repeat(64), id.newcomer), accepts('1'.repeat(64), id.other)), 1, /STAFF_LINK_USED/);
    const taken = once(`select user_id from public.staff where id = '${card}'`);
    expect('one link, one person twice', await race(accepts('1'.repeat(64), taken), accepts('1'.repeat(64), taken)), 2, /./);
    // One person, two cards of the business.
    const free = taken === id.newcomer ? id.other : id.newcomer;
    const third = randomUUID();
    once(`${invited(second, '2'.repeat(64))} ${invited(third, '3'.repeat(64))}`);
    expect('one person, two links', await race(accepts('2'.repeat(64), free), accepts('3'.repeat(64), free)), 1, /STAFF_LINK_ALREADY_STAFF/);
    once(`delete from public.staff where id in ('${card}', '${second}', '${third}');`);
    for (let round = 0; round < 2; round += 1) {
        once(`delete from public.bookings where biz_id = '${id.biz}'; ${booking(id.a, id.one, '10:00')} ${booking(id.b, id.two, '12:00')}`);
        expect('two bookings into one slot', await race(move(id.a, id.two, '15:00'), move(id.b, id.two, '15:00')), 1, TAKEN);
        once(`delete from public.bookings where biz_id = '${id.biz}'; ${booking(id.a, id.one, '10:00')} ${booking(id.b, id.two, '12:00')}`);
        expect('two managers, one booking', await race(move(id.a, id.two, '15:00'), move(id.a, id.one, '16:00')), 1, /BOOKING_CHANGED/);
        expect('the masters swap', await race(move(id.a, id.one, '17:00'), move(id.b, id.one, '18:00')), 2, /./);
        once(`delete from public.bookings where biz_id = '${id.biz}'; ${booking(id.a, id.one, '10:00')} ${booking(id.b, id.two, '12:00')}`);
        expect('crossing masters', await race(move(id.a, id.two, '15:00'), move(id.b, id.one, '15:00')), 2, /./);
        expect('a manager and the client', await race(move(id.a, id.one, '18:00'),
            `select public.reschedule_booking_request('${randomUUID()}', '${id.b}', ${at('18:00')}, '${id.client}');`), 1, TAKEN);
        expect('a manager and a new booking', await race(move(id.a, id.two, '09:00'), booking(randomUUID(), id.two, '09:15')), 1, TAKEN);
        // One person in two windows, four visits already: both masters are free, and the second window hears of the limit all the same.
        once(`delete from public.bookings where biz_id = '${id.biz}'; ${['08:00', '08:30', '09:00', '09:30'].map((time) => clientBooks(time, id.one)).join(' ')}`);
        expect('one person, two windows, the last visit of five', await race(clientBooks('11:00', id.one), clientBooks('12:00', id.two)), 1, /CLIENT_BUSINESS_LIMIT/);

        reset();
        const key = randomUUID();
        ends('one request twice', await race(move(id.a, id.two, '15:00', key), move(id.a, id.two, '15:00', key)), [/^ok \+ ok => two 15:00 confirmed 1 0 0$/]);
        // A cancellation after the move stands, and before it the move is refused. One that read the booking just before the move
        // committed is refused openly, «Запись изменилась»: whoever cancels looks again at what it is now.
        const cancelled = [/^ok \+ BOOKING_CHANGED => two 15:00 confirmed 1 0 0$/, /^ok \+ ok => two 15:00 cancelled 1 0 0$/, /^(BOOKING_STATUS_NOT_RESCHEDULABLE|BOOKING_CHANGED) \+ ok => one 10:00 cancelled 0 0 0$/];
        reset();
        ends('a move and the client\'s cancellation', await race(move(id.a, id.two, '15:00'), asClient(`select public.cancel_booking('${id.a}');`)), cancelled);
        reset();
        ends('a move and a manager\'s cancellation', await race(move(id.a, id.two, '15:00'),
            `select public.cancel_booking_by_business('${id.a}', '${id.biz}', '${id.owner}', 'mistake', null);`), cancelled);
        // The old master's request is closed by the move, or comes too late; it never stays open on another master's booking.
        reset();
        ends('a move and the master\'s request', await race(move(id.a, id.two, '15:00'),
            `select public.request_booking_cancel('${id.a}', '${id.master}', 'master_unavailable');`), [/^ok \+ (ok|BOOKING_[A-Z_]+) => two 15:00 confirmed 1 0 0$/]);
        reset();
        ends('a move and an absence of the new master', await race(move(id.a, id.two, '15:00'),
            `select public.create_staff_absence('${id.owner}', '${id.biz}', '${id.two}', ${at('00:00')}::date + 1, ${at('00:00')}::date + 1, null);`),
        [/^ok \+ (?!ok).+ => two 15:00 confirmed 1 0 0$/, /^SCHEDULE_OUTSIDE_WORKING_HOURS \+ ok => one 10:00 confirmed 0 0 1$/]);
        // «Закрыть и решить позже» while somebody books, moves or confirms a hold on that day: whoever was first stays, and everything
        // that stayed is in the list of the manager. Nothing lands after the day is closed.
        const hold = randomUUID();
        // New request ids for every race: a repeated request only repeats its answer.
        const others = () => [
            ['a new booking', booking(randomUUID(), id.one, '15:00')],
            ['a guest on the public page', guestBooks('15:00')],
            ['a move', move(id.b, id.one, '15:00')],
            ['a hold being confirmed', `select public.confirm_booking('${hold}');`,
                `${booking(hold, id.one, '15:00')} update public.bookings set status = 'hold', expires_at = now() + interval '5 minutes' where id = '${hold}';`],
        ];
        for (const [what, other, before = ''] of others()) {
            // Both orders, each time overlapping: the closing first in the first round, the other first in the second.
            reset();
            if (before) once(before);
            const results = await raceAfter(round ? 0 : 1, `select public.create_staff_absence('${id.owner}', '${id.biz}', '${id.one}', ${at('00:00')}::date + 1, ${at('00:00')}::date + 1, null, false, true);`, other);
            const left = once(`select count(*) || ' ' || (public.bookings_to_decide('${id.owner}', '${id.biz}') ->> 'total') from public.bookings b
                where b.staff_id = '${id.one}' and b.status = 'confirmed' and (b.start_at at time zone 'Asia/Bishkek')::date = (now() at time zone 'Asia/Bishkek')::date + 3`);
            const stayed = results[1] === 'ok' ? '2 2' : '1 1';
            outcomes[what] = [...(outcomes[what] ?? []), results[1] === 'ok' ? 'stays' : 'refused'];
            if (results[0] !== 'ok' || (results[1] !== 'ok' && !/SCHEDULE_OUTSIDE_WORKING_HOURS/.test(results[1])) || left !== stayed) {
                throw new Error(`closing a day and ${what}: ${JSON.stringify(results)} ${left}`);
            }
        }
        // The same for a branch closed for that day, whoever the master is (20261231310000).
        const closes = (accept) => `select public.close_branches('${id.owner}', '${id.biz}', array['${id.branch}']::uuid[], ${at('00:00')}::date + 1, ${at('00:00')}::date + 1, null, ${accept});`;
        const order = round ? 0 : 1;
        for (const [index, [what, other, before = '']] of others().entries()) {
            reset();
            if (before) once(before);
            const results = await raceAfter(order, closes(true), other);
            const left = once(`select count(*) || ' ' || (public.bookings_to_decide('${id.owner}', '${id.biz}') ->> 'total') from public.bookings b
                where b.biz_id = '${id.biz}' and b.status = 'confirmed' and (b.start_at at time zone 'Asia/Bishkek')::date = (now() at time zone 'Asia/Bishkek')::date + 3`);
            const stayed = results[1] === 'ok' ? '2 2' : '1 1';
            outcomes[`branch, ${what}`] = [...(outcomes[`branch, ${what}`] ?? []), results[1] === 'ok' ? 'stays' : 'refused'];
            if (results[0] !== 'ok' || (results[1] !== 'ok' && !/SCHEDULE_OUTSIDE_WORKING_HOURS/.test(results[1])) || left !== stayed) {
                throw new Error(`closing a branch and ${what}: ${JSON.stringify(results)} ${left}`);
            }
            // Without accepting the bookings one of the two is refused, never both and never none.
            reset();
            once(`delete from public.bookings where id = '${id.a}'; ${before}`);
            const strict = await raceAfter(order, closes(false), others()[index][1]);
            if (strict.filter((result) => result === 'ok').length !== 1 || !strict.some((result) => /SCHEDULE_OUTSIDE_WORKING_HOURS|SCHEDULE_BOOKING_CONFLICT/.test(result))) {
                throw new Error(`closing an empty branch and ${what}: ${JSON.stringify(strict)}`);
            }
        }
        reset();

        // One link, two presses: the same person gets one right, two people get one administrator. A removal and a press never leave half.
        const link = () => {
            const hash = randomUUID().replaceAll('-', '').repeat(2);
            once(`select public.remove_business_administrator('${id.biz}', '${id.owner}', u.id) from auth.users u where u.id in ('${id.client}', '${id.master}');
                select public.create_administrator_invitation('${id.biz}', '${id.owner}', '${hash}', true, null, null);`);
            return (user) => `select public.accept_administrator_invitation('${hash}', '${user}');`;
        };
        const administrators = (wanted) => {
            const got = once(`select (select count(*) from public.business_admins where biz_id = '${id.biz}') || ' ' || (select count(*) from public.branch_admins where branch_id = '${id.branch}')`);
            if (got !== wanted) throw new Error(`administrators: ${got}, not ${wanted}`);
        };
        let accept = link();
        expect('one link pressed twice', await race(accept(id.client), accept(id.client)), 2, /./);
        administrators('1 1');
        accept = link();
        expect('one link, two people', await race(accept(id.client), accept(id.master)), 1, /ADMINISTRATOR_LINK_USED/);
        administrators('1 1');
        accept = link();
        once(accept(id.client));
        const removal = `select public.remove_business_administrator('${id.biz}', '${id.owner}', '${id.client}');`;
        const [pressed, taken] = await race(accept(id.client), removal);
        // The removal was first: the link is used up, and a removed person does not come back by it.
        if (taken !== 'ok' || (pressed !== 'ok' && !/ADMINISTRATOR_LINK_USED/.test(pressed))) throw new Error(`a press and the removal: ${JSON.stringify([pressed, taken])}`);
        administrators('0 0');
        // A removal against a command the administrator is running: both end, a command is done whole or refused, and the next one is refused.
        const desk = {
            cancel: [() => `select public.cancel_booking_by_business('${id.a}', '${id.biz}', '${id.client}', 'mistake', null);`, / cancelled /],
            move: [() => `select public.move_booking_by_business('${randomUUID()}', '${id.a}', '${id.biz}', '${id.client}', '${id.two}', ${at('15:00')}, 'mistake');`, /^two 15:00 confirmed /],
            attendance: [() => `select set_config('request.jwt.claims', '{"role":"service_role"}', true); select public.mark_booking_attendance_command('${id.a}', '${id.biz}', '${id.client}', true);`, / paid /],
            phone: [() => `select public.administrator_client_phone('${id.a}', '${id.client}');`, / confirmed /],
        };
        for (const [what, [command, done]] of Object.entries(desk)) {
            for (const first of ['command', 'removal']) {
                reset();
                once(`update public.bookings set client_id = null${what === 'attendance' ? ", start_at = start_at - interval '7 days', end_at = end_at - interval '7 days'" : ''} where biz_id = '${id.biz}';`);
                accept = link();
                once(accept(id.client));
                const before = state();
                const [ran, removed] = await raceAfter(first === 'command' ? 1 : 0, command(), removal);
                const after = state();
                const ok = removed === 'ok' && (ran === 'ok' ? done.test(after) : first === 'removal' && /BOOKING_(FORBIDDEN|NOT_FOUND)/.test(ran) && after === before);
                if (!ok) throw new Error(`removal against ${what}, ${first} first: ${ran} + ${removed}; ${before} => ${after}`);
                administrators('0 0');
                const next = await parallel(`begin; ${command()} commit;`);
                if (!/BOOKING_(FORBIDDEN|NOT_FOUND)/.test(next) || state() !== after) throw new Error(`${what} after the removal: ${next}`);
            }
        }
        reset();
        // The reception desk. The master has opened it and runs a command on their own booking; the owner dismisses, unmarks or disconnects meanwhile. A
        // command that waits for the row of a dismissed master is refused by the last check; a command that came first is done whole, the next is refused.
        const laptop = { key: randomUUID().replaceAll('-', '').repeat(2), device: randomUUID() };
        once(`insert into public.desk_businesses(biz_id) values ('${id.biz}');
            insert into public.desk_devices(id, biz_id, branch_id, name) values ('${laptop.device}', '${id.biz}', '${id.branch}', 'Race');
            insert into public.desk_device_keys(key_hash, device_id, used_at) values ('${laptop.key}', '${laptop.device}', now());`);
        const opens = () => {
            once(`update public.desk_devices set revoked_at = null, revoke_reason = null, revoked_by = null where id = '${laptop.device}';
                update public.staff set is_active = true where id = '${id.one}';
                select public.set_desk_people('${id.biz}', '${id.owner}', '${id.branch}', array['${id.master}']::uuid[], true), public.set_desk_pin('${id.biz}', '${id.master}', repeat('x', 60), 'aaaaaaaaaaaa');`);
            const unlock = once(`select public.desk_pin_attempt('${laptop.key}', '${id.master}', 'aaaaaaaaaaaa') ->> 'unlock'`);
            once(`select public.desk_pin_result('${laptop.key}', '${unlock}', true)`);
            return (command, args) => `select public.desk_command('${laptop.key}', '${unlock}', '${command}', jsonb_build_object('p_booking_id', '${id.a}', ${args}));`;
        };
        const atDesk = {
            cancel: ['cancel_booking_by_business', "'p_reason_code', 'mistake'", / cancelled /],
            move: ['move_booking_by_business', `'p_request_id', gen_random_uuid(), 'p_new_staff', '${id.two}', 'p_new_start', ${at('15:00')}, 'p_reason_code', 'mistake', 'p_client_told', true`, /^two 15:00 confirmed /],
            attendance: ['mark_booking_attendance_command', "'p_attended', true", / paid /],
            phone: ['client_phone', "'p', 1", / confirmed /],
        };
        const takes = {
            dismissal: `update public.staff set is_active = false where id = '${id.one}';`,
            unmarking: `select public.set_desk_people('${id.biz}', '${id.owner}', '${id.branch}', array['${id.master}']::uuid[], false);`,
            disconnection: `select public.desk_device_change('${id.biz}', '${id.owner}', '${laptop.device}', 'disconnect');`,
        };
        const role = `select set_config('request.jwt.claims', '{"role":"service_role"}', true);`;
        for (const [taken, take] of Object.entries(takes)) {
            for (const [what, [name, args, done]] of Object.entries(atDesk)) {
                for (const first of ['command', 'revocation']) {
                    reset();
                    // A visit of another master: their own one a master marks in the shift, with its sum.
                    if (what === 'attendance') once(`update public.bookings set staff_id = '${id.two}', start_at = start_at - interval '7 days', end_at = end_at - interval '7 days' where id = '${id.a}';`);
                    const before = state();
                    const command = role + opens()(name, args);
                    const [ran, revoked] = await raceAfter(first === 'command' ? 1 : 0, command, take);
                    const after = state();
                    const ok = revoked === 'ok' && (ran === 'ok' ? done.test(after) : first === 'revocation' && /DESK_(LOCKED|DEVICE)/.test(ran) && after === before);
                    if (!ok) throw new Error(`${taken} against ${what} at the desk, ${first} first: ${ran} + ${revoked}; ${before} => ${after}`);
                    outcomes[`desk, ${taken}, ${first} first`] = [...(outcomes[`desk, ${taken}, ${first} first`] ?? []), ran === 'ok' ? 'done' : 'refused'];
                    const next = await parallel(`begin; ${command} commit;`);
                    if (!/DESK_(LOCKED|DEVICE)/.test(next) || state() !== after) throw new Error(`${what} at the desk after the ${taken}: ${next}`);
                }
            }
        }
        // Two laptops, two people, one place: one booking.
        reset();
        const seat = opens();
        const books = (name, staff) => `${role} select public.desk_command(${seat('x', "'p', 1").match(/'[0-9a-f]{64}', '[0-9a-f-]{36}'/)[0]}, 'create_internal_booking_request', jsonb_build_object('p_request_id', '${randomUUID()}', 'p_payload',
            jsonb_build_object('mode', 'simple', 'service_id', '${id.service}', 'staff_id', '${staff}', 'start_at', ${at('17:00')}, 'duration_min', 30, 'client_name', '${name}', 'client_phone', '+996555000161')));`;
        expect('one place, the desk and the cabinet', await race(books('A', id.two), `select public.create_internal_booking_request('${randomUUID()}', jsonb_build_object('biz_id', '${id.biz}', 'branch_id', '${id.branch}', 'mode', 'simple',
            'service_id', '${id.service}', 'staff_id', '${id.two}', 'start_at', ${at('17:00')}, 'duration_min', 30, 'client_name', 'B', 'client_phone', '+996555000162'), '${id.owner}');`), 1, TAKEN);
        once(`update public.staff set is_active = true where id = '${id.one}'; delete from public.desk_businesses where biz_id = '${id.biz}';`);
        reset();
        // With the tariffs launched and more masters than the plan has, a client does not see some of them; an administrator of the branch sees all.
        const hidden = once(`begin;
            update public.billing_settings set launched_at = now() - interval '1 hour' where id;
            update public.billing_plans set max_active_staff = 1 where code = 'start';
            delete from public.business_subscriptions where biz_id = '${id.biz}';
            insert into public.branch_admins(branch_id, user_id) values ('${id.branch}', '${id.client}');
            select cardinality(private.online_hidden_staff('${id.biz}', '${id.client}')) || ' ' || cardinality(private.online_hidden_staff('${id.biz}', gen_random_uuid()));
            rollback;`);
        if (!/^0 [1-9]/.test(hidden)) throw new Error(`free times: ${hidden}`);
    }
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
} finally {
    once(`delete from public.bookings where biz_id = '${id.biz}'; delete from public.staff_schedule_versions where biz_id = '${id.biz}'; delete from public.businesses where id = '${id.biz}';
        insert into public.account_deletion_requests (user_id, status, requested_at, scheduled_for) select u.id, 'pending', now() - interval '31 days', now() - interval '1 day' from auth.users u where u.id in ('${id.owner}', '${id.client}', '${id.master}', '${id.newcomer}', '${id.other}');
        delete from auth.users where id in ('${id.owner}', '${id.client}', '${id.master}', '${id.newcomer}', '${id.other}');
        delete from public.booking_creation_requests where booking_id in ('${id.a}', '${id.b}');`);
}
if (!process.exitCode) console.log(`Closing a day or a branch against ${Object.entries(outcomes).map(([what, seen]) => `${what}: ${seen.join(', ')}`).join('; ')}.`);
if (!process.exitCode) console.log('Booking history, cancellation and move checks passed.');
