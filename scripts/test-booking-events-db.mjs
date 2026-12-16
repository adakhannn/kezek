// Booking history, cancellation and move rules on the full migration chain (docs/BOOKING_CANCELLATION.md): runs
// scripts/booking-events-checks.sql, scripts/booking-cancel-requests-checks.sql and scripts/booking-move-checks.sql, each in a
// transaction that is rolled back, then two people at once on rows it commits and deletes. Local stack only (the guard of
// run-sql-tests.mjs); KEZEK_PSQL_DOCKER=<db container> runs psql inside that container. CI: db_bootstrap.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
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
// Each file creates its own synthetic business: they run apart, and both roll back. The last two open and roll back
// their own transactions (they are the prod probes as they stand).
for (const [file, ownTransaction] of [['booking-events-checks.sql', false], ['booking-cancel-requests-checks.sql', true], ['booking-move-checks.sql', true]]) {
    const checks = fs.readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
    const result = spawnSync(command, [...prefix, '-X', '-qAt', '--no-password', '-v', 'ON_ERROR_STOP=1'], {
        input: ownTransaction ? checks : `begin;\n${checks}\nrollback;\n`, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024,
    });
    if (result.error || result.status !== 0) {
        console.error(file, result.stderr || result.error);
        process.exit(1);
    }
}

// Two people at once: two managers, a manager and the client, a manager and a new booking. One wins, nobody deadlocks.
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
const id = Object.fromEntries(['owner', 'client', 'biz', 'branch', 'one', 'two', 'service', 'a', 'b'].map((name) => [name, randomUUID()]));
const at = (time) => `(((now() at time zone 'Asia/Bishkek')::date + 3 + time '${time}') at time zone 'Asia/Bishkek')`;
const booking = (key, staff, time) => `insert into public.bookings (id, biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_id, client_name)
    values ('${key}', '${id.biz}', '${id.branch}', '${id.service}', '${staff}', ${at(time)}, ${at(time)} + interval '30 minutes', 'confirmed', '${id.client}', 'Проверка');`;
const move = (key, staff, time) => `select public.move_booking_by_business('${randomUUID()}', '${key}', '${id.biz}', '${id.owner}', '${staff}', ${at(time)}, 'mistake');`;
const TAKEN = /time slot is already booked|SCHEDULE_SLOT_TAKEN|no_overlap/;
const expect = (what, results, wins, refusal) => {
    const lost = results.filter((result) => result !== 'ok');
    if (results.length - lost.length !== wins || lost.some((result) => !refusal.test(result))) throw new Error(`${what}: ${JSON.stringify(results)}`);
};
try {
    once(`insert into auth.users (id, email) values ('${id.owner}', '${id.owner}@move-race.kezek.test'), ('${id.client}', '${id.client}@move-race.kezek.test');
        insert into public.businesses (id, name, slug, tz, owner_id, is_approved) values ('${id.biz}', 'Move race', 'move-race-${id.biz}', 'Asia/Bishkek', '${id.owner}', true);
        insert into public.branches (id, biz_id, name, is_active) values ('${id.branch}', '${id.biz}', 'Центр', true);
        insert into public.staff (id, biz_id, branch_id, full_name, is_active) values ('${id.one}', '${id.biz}', '${id.branch}', 'Первый', true), ('${id.two}', '${id.biz}', '${id.branch}', 'Второй', true);
        insert into public.staff_branch_assignments (biz_id, staff_id, branch_id, valid_from) select biz_id, id, branch_id, current_date - 5 from public.staff where biz_id = '${id.biz}';
        insert into public.services (id, biz_id, branch_id, name_ru, duration_min, active, price_from, price_to) values ('${id.service}', '${id.biz}', '${id.branch}', 'Стрижка', 30, true, 500, 500);
        insert into public.working_hours (biz_id, staff_id, day_of_week, intervals, breaks) select '${id.biz}', s::uuid, d, '[{"start":"08:00","end":"20:00"}]', '[]' from unnest(array['${id.one}', '${id.two}']) s, generate_series(0, 6) d;`);
    for (let round = 0; round < 4; round += 1) {
        once(`delete from public.bookings where biz_id = '${id.biz}'; ${booking(id.a, id.one, '10:00')} ${booking(id.b, id.two, '12:00')}`);
        expect('two bookings into one slot', await Promise.all([parallel(move(id.a, id.two, '15:00')), parallel(move(id.b, id.two, '15:00'))]), 1, TAKEN);
        once(`delete from public.bookings where biz_id = '${id.biz}'; ${booking(id.a, id.one, '10:00')} ${booking(id.b, id.two, '12:00')}`);
        expect('two managers, one booking', await Promise.all([parallel(move(id.a, id.two, '15:00')), parallel(move(id.a, id.one, '16:00'))]), 1, /BOOKING_CHANGED/);
        expect('the masters swap', await Promise.all([parallel(move(id.a, id.one, '17:00')), parallel(move(id.b, id.one, '18:00'))]), 2, /./);
        once(`delete from public.bookings where biz_id = '${id.biz}'; ${booking(id.a, id.one, '10:00')} ${booking(id.b, id.two, '12:00')}`);
        expect('crossing masters', await Promise.all([parallel(move(id.a, id.two, '15:00')), parallel(move(id.b, id.one, '15:00'))]), 2, /./);
        expect('a manager and the client', await Promise.all([parallel(move(id.a, id.one, '18:00')),
            parallel(`select public.reschedule_booking_request('${randomUUID()}', '${id.b}', ${at('18:00')}, '${id.client}');`)]), 1, TAKEN);
        expect('a manager and a new booking', await Promise.all([parallel(move(id.a, id.two, '09:00')), parallel(booking(randomUUID(), id.two, '09:15'))]), 1, TAKEN);
    }
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
} finally {
    once(`delete from public.bookings where biz_id = '${id.biz}'; delete from public.businesses where id = '${id.biz}'; 
        insert into public.account_deletion_requests (user_id, status, requested_at, scheduled_for) select u.id, 'pending', now() - interval '31 days', now() - interval '1 day' from auth.users u where u.id in ('${id.owner}', '${id.client}');
        delete from auth.users where id in ('${id.owner}', '${id.client}');
        delete from public.booking_creation_requests where booking_id in ('${id.a}', '${id.b}');`);
}
if (!process.exitCode) console.log('Booking history, cancellation and move checks passed.');
