// A salon of its own on a local Supabase stack for checks of the live queue next to bookings by time: masters who work
// the whole day around «now», three services, clients with phones. Committed synthetic rows, removed at the end.
// Target: the local stack only (SUPABASE_DB_URL, the guard of run-sql-tests.mjs); KEZEK_PSQL_DOCKER=<db container> runs psql
// inside that container.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

import { pauseBaseTimers } from './pause-base-timers.mjs';
import { refuseTarget } from '../run-sql-tests.mjs';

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

export const run = (text, allowError = false) => {
    const result = spawnSync(command, args, { input: text, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
    if (!allowError && result.status !== 0) throw new Error(`${result.stderr || result.stdout}\n-- in --\n${text.slice(0, 700)}`);
    return result;
};
export const sql = text => run(text).stdout.trim();
export const asyncSql = text => new Promise(resolve => {
    const child = spawn(command, args, { windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { err += chunk; });
    child.on('close', code => resolve({ code, out: out.trim(), err }));
    child.stdin.end(text);
});
export const lit = value => (value === null || value === undefined ? 'null' : `'${String(value).replaceAll("'", "''")}'`);
export const json = value => `${lit(JSON.stringify(value))}::jsonb`;
/** As the web API calls the database: the service role with its token. */
export const asService = statement => `set role service_role; set request.jwt.claims = '{"role":"service_role"}'; ${statement}`;
export const service = statement => sql(asService(statement));
export const serviceJson = statement => JSON.parse(service(statement));
/** The error of a statement, or '' when it went through. */
export const refusal = statement => {
    const result = run(asService(statement), true);
    return result.status === 0 ? '' : (/ERROR:\s+(.*)/.exec(result.stderr) ?? ['', result.stderr])[1].trim();
};

/**
 * @param {{ masters: string[], clients: string[], noPhone?: string[] }} people names; a client in noPhone has an account without a number
 * @param {(salon: object) => Promise<void>} body
 */
export async function withQueueSalon({ masters, clients, noPhone = [] }, body) {
    const tag = randomUUID().slice(0, 8);
    const ids = {};
    const id = name => (ids[name] ??= randomUUID());
    // A zone where it is 11:xx now: the working day leaves room on both sides.
    const tz = sql(`select name from pg_timezone_names where name ~ '^Etc/GMT[-+][0-9]+$' and extract(hour from now() at time zone name) = 11 order by name limit 1;`);
    const today = sql(`select (now() at time zone ${lit(tz)})::date;`);
    const [B, A] = [id('biz'), id('branch')];
    const wholeDay = JSON.stringify([{ start: '00:00', end: '23:59' }]);
    const phoneBase = String(parseInt(tag.slice(0, 6), 16) % 100_000).padStart(5, '0');
    const phone = client => `+99670${String(clients.indexOf(client)).padStart(2, '0')}${phoneBase}`;
    const withPhone = clients.filter(c => !noPhone.includes(c));
    const users = ['owner', ...masters.map(m => `u_${m}`), ...clients];
    const S = { s15: id('s15'), s30: id('s30'), s60: id('s60') };
    const at = minutes => `date_trunc('minute', now()) + interval '${minutes} minutes'`;
    const startBaseTimers = pauseBaseTimers(sql);
    try {
        sql(`begin;
            insert into auth.users(id, email) values ${users.map(u => `(${lit(id(u))}, ${lit(`${u}-${tag}@queue-slots.kezek.test`)})`).join(', ')};
            ${withPhone.map(c => `insert into public.profiles(id, full_name, phone) values (${lit(id(c))}, ${lit(`Клиент ${c}`)}, ${lit(phone(c))})
                on conflict (id) do update set full_name = excluded.full_name, phone = excluded.phone;`).join('\n')}
            insert into public.businesses(id, name, slug, tz, owner_id, is_approved, branch_limit, walk_in_queue_mode, walk_in_requires_shift, walk_in_max_wait_min, walk_in_max_waiting)
                values (${lit(B)}, 'Очередь ${tag}', 'queue-slots-${tag}', ${lit(tz)}, ${lit(id('owner'))}, true, 3, 'clients', false, 480, 10);
            insert into public.branches(id, biz_id, name, is_active) values (${lit(A)}, ${lit(B)}, 'Центр', true);
            insert into public.staff(id, biz_id, branch_id, full_name, is_active, user_id) values
                ${masters.map(m => `(${lit(id(m))}, ${lit(B)}, ${lit(A)}, 'Мастер ${m}', true, ${lit(id(`u_${m}`))})`).join(',\n')};
            insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from)
                select biz_id, id, branch_id, ${lit(today)}::date - 40 from public.staff where biz_id = ${lit(B)};
            insert into public.services(id, biz_id, branch_id, name_ru, duration_min, active, price_from, price_to) values
                (${lit(S.s15)}, ${lit(B)}, ${lit(A)}, 'Борода', 15, true, 300, 300), (${lit(S.s30)}, ${lit(B)}, ${lit(A)}, 'Стрижка', 30, true, 500, 500),
                (${lit(S.s60)}, ${lit(B)}, ${lit(A)}, 'Стрижка и борода', 60, true, 700, 700);
            insert into public.service_staff(service_id, staff_id, is_active)
                select s.id, st.id, true from public.services s cross join public.staff st where s.biz_id = ${lit(B)} and st.biz_id = ${lit(B)};
            insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks)
                select ${lit(B)}, ${lit(A)}, d, ${lit(wholeDay)}::jsonb, '[]'::jsonb from generate_series(0, 6) d;
            insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
                select s.id, s.biz_id, s.branch_id, 'week', ${lit(today)}::date - 30, w.days, 1, private.day_off_system_actor()
                  from public.staff s, (select jsonb_object_agg(d::text, jsonb_build_object('intervals', ${lit(wholeDay)}::jsonb, 'breaks', '[]'::jsonb)) as days
                                          from generate_series(1, 7) d) w where s.biz_id = ${lit(B)};
            commit;`);
        await body({
            id, tag, tz, today, B, A, S, phone, masters,
            /** An ordinary booking from..to minutes from now; returns its id. */
            book: (master, from, to, { client = null, name = 'Айгуль', status = 'confirmed', service: serviceId = S.s30, expires = null } = {}) =>
                sql(`insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name, client_id, expires_at)
                    values (${lit(B)}, ${lit(A)}, ${lit(serviceId)}, ${lit(id(master))}, ${at(from)}, ${at(to)}, ${lit(status)}, 'web',
                            ${lit(client ? null : name)}, ${lit(client ? id(client) : null)}, ${expires === null ? 'null' : at(expires)}) returning id;`),
            /** The desk adds a person. */
            add: (master, serviceId, name = null, extra = {}) => serviceJson(`select public.walk_in_join(${lit(randomUUID())},
                ${json({ biz_id: B, branch_id: A, staff_id: master && id(master), service_ids: [serviceId], client_name: name, ...extra })}, ${lit(id('owner'))}, 'reception');`).entry,
            joinSql: (client, master, serviceId, extra = {}) => `select public.walk_in_join(${lit(randomUUID())},
                ${json({ biz_id: B, branch_id: A, staff_id: master && id(master), service_ids: [serviceId], ...extra })}, ${lit(id(client))}, 'client_web');`,
            /** A client joins on their own. */
            join: (client, master, serviceId, extra = {}) => serviceJson(`select public.walk_in_join(${lit(randomUUID())},
                ${json({ biz_id: B, branch_id: A, staff_id: master && id(master), service_ids: [serviceId], ...extra })}, ${lit(id(client))}, 'client_web');`).entry,
            act: (entry, action) => serviceJson(`select public.walk_in_command(${lit(entry.id)}, ${lit(action)}, ${lit(id('owner'))}, 'reception');`),
            actRefusal: (entry, action) => refusal(`select public.walk_in_command(${lit(entry.id)}, ${lit(action)}, ${lit(id('owner'))}, 'reception');`),
            /** The big button of a screen: `finish` is the visit it shows with the master, `expected` the person it shows as next. */
            next: (master, { finish = null, expected = null } = {}) =>
                serviceJson(`select public.walk_in_call_next(${lit(id(master))}, ${lit(id('owner'))}, 'reception', ${lit(finish?.id ?? null)}, ${lit(expected?.id ?? null)});`),
            preview: (client, master, serviceId) => serviceJson(`select public.walk_in_preview(${lit(B)}, ${lit(A)}, ${lit(master && id(master))}, ${lit(`{${serviceId}}`)}::uuid[], ${lit(id(client))}, 'client_web');`),
            view: (entry, asClient = false) => JSON.parse(sql(`select private.walk_in_entry_view(${lit(entry.id)}, ${asClient});`)),
            panel: () => serviceJson(`select public.walk_in_staff_queue(${lit(B)}, ${lit(A)}, null, ${lit(id('owner'))}, 'reception');`),
            cron: () => Number(service('select public.walk_in_expire_due(1000);')),
            /** The master writes the sum of a visit into the shift of today. */
            sum: (master, entry, amount) => service(`select public.save_staff_shift_command(${lit(id(master))}, ${lit(B)}, ${lit(today)}, ${json([
                { clientId: randomUUID(), bookingId: entry.booking_id, serviceAmount: amount, clientName: 'Клиент', serviceName: 'Стрижка' },
            ])}, ${lit(id('owner'))}, true, ${['ledger_revision', 'id'].map(column =>
                `(select ${column} from public.staff_shifts where staff_id = ${lit(id(master))} and shift_date = ${lit(today)})`).join(', ')});`),
            /** Today's shift of a master: 'open' (also opened again) or 'closed'. */
            shiftIs: (master, status) => sql(`insert into public.staff_shifts(staff_id, biz_id, branch_id, shift_date, opened_at, status)
                values (${lit(id(master))}, ${lit(B)}, ${lit(A)}, ${lit(today)}, now() - interval '2 hours', 'open')
                on conflict (staff_id, shift_date) do update set status = 'open', closed_at = null;
                ${status === 'closed' ? `update public.staff_shifts set status = 'closed', closed_at = now() where staff_id = ${lit(id(master))} and shift_date = ${lit(today)};` : ''}`),
            /** Where a booking stands: its status and the minutes from now of its start and end. */
            spot: bookingId => {
                const [status, from, to, off] = sql(`select status, round(extract(epoch from start_at - date_trunc('minute', now())) / 60), round(extract(epoch from end_at - date_trunc('minute', now())) / 60), off_calendar
                    from public.bookings where id = ${lit(bookingId)};`).split('|');
                return { status, from: Number(from), to: Number(to), off: off === 't' };
            },
            /** Puts a visit where it would stand had time passed: the queue itself writes such moves. */
            shift: (bookingId, from, to, off = false) => sql(`begin; set local kezek.queue_replan = '1';
                update public.bookings set start_at = ${at(from)}, end_at = ${at(to)}, off_calendar = ${off} where id = ${lit(bookingId)}; commit;`),
            events: bookingId => sql(`select coalesce(string_agg(event_type, ',' order by created_at, event_type), '') from public.booking_notification_outbox where booking_id = ${lit(bookingId)};`),
            /** Today's hours of a master, set on their own: from midnight to so many minutes from now. */
            dayEndsIn: (master, minutes) => sql(`insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
                select ${lit(id(master))}, ${lit(B)}, ${lit(A)}, 'day', ${lit(today)},
                       jsonb_build_object('day', jsonb_build_object('intervals', jsonb_build_array(jsonb_build_object('start', '00:00', 'end',
                           to_char((now() at time zone ${lit(tz)}) + interval '${minutes} minutes', 'HH24:MI'))), 'breaks', '[]'::jsonb)),
                       coalesce(max(revision), 0) + 1, private.day_off_system_actor() from public.staff_schedule_versions where staff_id = ${lit(id(master))};`),
            /** A tablet of the reception in this branch. `code` shows a new QR and gives its hash, `door` asks what a phone has opened. */
            tablet: () => {
                const hash = () => randomUUID().replaceAll('-', '').repeat(2);
                const [key, page, claim, pair] = Array.from({ length: 4 }, hash);
                sql(`insert into public.desk_businesses(biz_id) values (${lit(B)}) on conflict do nothing;`);
                service(`select public.desk_pair_start(${lit(claim)}, ${lit(pair)});
                    select public.desk_pair_approve(${lit(B)}, ${lit(id('owner'))}, ${lit(pair)}, ${lit(A)}, 'Планшет');
                    select public.desk_pair_claim(${lit(claim)}, ${lit(key)});`);
                return {
                    key,
                    code: () => {
                        const code = hash();
                        service(`select public.desk_door_code(${lit(key)}, ${lit(page)}, ${lit(code)}, 47);`);
                        return code;
                    },
                    door: (showing = null, active = false) => serviceJson(`select public.desk_door(${lit(key)}, ${lit(page)}, ${lit(showing)}, ${active});`),
                };
            },
            financeOff: off => sql(off
                ? `insert into public.business_sections(biz_id, section, is_on) values (${lit(B)}, 'finance', false) on conflict (biz_id, section) do update set is_on = false;`
                : `insert into public.business_sections(biz_id, section, is_on) values (${lit(B)}, 'finance', true) on conflict (biz_id, section) do update set is_on = true;`),
        });
    } finally {
        const biz = lit(ids.biz);
        const inBiz = `(select id from public.bookings where biz_id = ${biz})`;
        const result = run(`set session_replication_role = replica;
            delete from public.walk_in_queue_entries where biz_id = ${biz};
            ${['desk_codes', 'desk_visits', 'desk_device_keys'].map(table =>
                `delete from public.${table} where device_id in (select id from public.desk_devices where biz_id = ${biz});`).join(' ')}
            ${['desk_pairings', 'desk_unlocks', 'desk_log', 'desk_devices', 'desk_businesses'].map(table => `delete from public.${table} where biz_id = ${biz};`).join(' ')}
            delete from public.booking_events where biz_id = ${biz};
            delete from public.booking_notification_outbox where booking_id in ${inBiz};
            delete from public.booking_services where booking_id in ${inBiz};
            delete from public.bookings where biz_id = ${biz};
            delete from public.whatsapp_assistant_drafts where biz_id = ${biz};
            delete from public.shift_notification_outbox where shift_id in (select id from public.staff_shifts where biz_id = ${biz});
            delete from public.staff_shift_items where shift_id in (select id from public.staff_shifts where biz_id = ${biz});
            delete from public.staff_finance_operation_logs where biz_id = ${biz};
            delete from public.staff_shifts where biz_id = ${biz};
            delete from public.business_finance_off_periods where biz_id = ${biz};
            delete from public.business_sections where biz_id = ${biz};
            delete from public.staff_schedule_versions where biz_id = ${biz};
            delete from public.branch_working_hours where biz_id = ${biz};
            delete from public.branch_closures where biz_id = ${biz};
            delete from public.service_staff where staff_id in (select id from public.staff where biz_id = ${biz});
            delete from public.services where biz_id = ${biz};
            delete from public.staff_branch_assignments where biz_id = ${biz};
            delete from public.staff_time_off where biz_id = ${biz};
            delete from public.staff where biz_id = ${biz};
            delete from public.user_roles where biz_id = ${biz};
            delete from public.branches where biz_id = ${biz};
            delete from public.businesses where id = ${biz};
            delete from public.push_tokens where user_id in (select id from auth.users where email like '%-${tag}@queue-slots.kezek.test');
            delete from public.profiles where id in (select id from auth.users where email like '%-${tag}@queue-slots.kezek.test');
            delete from auth.users where email like '%-${tag}@queue-slots.kezek.test';`, true);
        if (result.status !== 0) console.warn(`queue salon cleanup incomplete: ${result.stderr.slice(0, 300)}`);
        startBaseTimers();
    }
}
