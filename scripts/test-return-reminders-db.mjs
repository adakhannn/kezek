// Disposable Docker PostgreSQL only (lib/explicit-schedule-postgres.mjs); no Supabase connection or credentials.
// node scripts/test-return-reminders-db.mjs
//
// 20261226090100_return_reminders + 20261226090200_return_reminders_rpcs (return reminders CONTRACT §2B, §7) on
// a synthetic fixture with the columns the functions read. Dependencies at their live definitions
// (business_is_bookable, normalize_booking_phone, guard_server_only_columns, is_business_team_member/phone);
// the closed default privileges of 20261119030000 apply. The clock private.return_reminder_now() reads a test
// table while the suite runs; re-running the migrations at the end restores it before the parity check.
//   - term: service days, business default, cleared default, off, min over a multi-service visit, rhythm
//     (>= 2 gaps, median, clamp 7..120, one per local day, branch copies of a group);
//   - every skip reason, the launch rule and the 3-day catch-up cap, at enqueue and at send;
//   - enqueue: 11:00-21:00 local, the 10-minute scan guard, a full batch continues, one event per cycle under
//     two concurrent scans, guests only with an online (source = 'guest') booking and the WhatsApp switch,
//     a new paid visit starts a new cycle;
//   - review fixes (20261226090300): an account's phone-only bookings count by its verified phone (Auth confirmed,
//     WhatsApp OTP; never profiles.phone) for newer_visit / future_booking; not_due further than 3 days ends the event
//     and the scan re-arms that row when due; unprepared queued events of a superseded anchor do not throttle;
//   - send-time check: quiet hours and not_due defer give the attempt back, throttles 1/30 d per business and
//     2/7 d overall incl. two events of one batch, a prepared event is not judged again, lease and type checks;
//   - links: hashed, 30 days, 3 per visit, the page writes nothing, opt-out scopes for an account and a guest
//     phone, redaction when the event ends;
//   - owner settings (re-enabling resets enabled_at), service group setting and inheritance, the profile switch,
//     stats with the 7-day attribution window; grants, column guard, cascades, re-run;
//   - EXPLAIN ANALYZE of the enqueue scan on 60 000 bookings (printed; fails on a sequential scan of bookings).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

import { withSchedulePostgres } from './lib/explicit-schedule-postgres.mjs';

const require = createRequire(import.meta.url);
const { SUPABASE_DEFAULT_PRIVILEGES, assertLiveFunctions, liveFunctionSql, migrationFunctionsWhereExistSql } = require('./lib/live-schema.cjs');

const migration = async (name) => (await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8')).replace(/\r/g, '');
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const hash = (n) => String(n).padStart(64, 'a');
const LEASE = '00000000-0000-4000-a000-000000000001';

const BIZ = id(1), BIZ2 = id(2), BIZ3 = id(3);
const BR1 = id(11), BR2 = id(12), BR21 = id(21), BR31 = id(31);
const OWNER = id(41);
const ST1 = id(61), ST2 = id(62), ST21 = id(63), ST31 = id(64);
const CUT1 = id(71), CUT2 = id(72), BEARD = id(73), COLOR = id(74), NAIL = id(75), SPA = id(76);
const STAFF_PHONE = '+996700000001';

let seq = 10000;
const newId = () => id(seq++);

await withSchedulePostgres('kezek-return-reminders', async (sql) => {
    const value = async (text) => (await sql(text)).split(/\r?\n/).pop();
    const call = (text) => value(`set role service_role; ${text}`);
    const json = async (text) => { const out = await call(text); return out === '' ? null : JSON.parse(out); };

    await sql(`
create role anon; create role authenticated; create role service_role bypassrls;
${SUPABASE_DEFAULT_PRIVILEGES}
create schema auth; create schema private;
grant usage on schema auth, public to anon, authenticated, service_role;
create table auth.users(id uuid primary key, phone text, phone_confirmed_at timestamptz, deleted_at timestamptz);
create type public.booking_status as enum ('hold', 'confirmed', 'paid', 'cancelled', 'no_show');
create table public.profiles(id uuid primary key references auth.users(id) on delete cascade, phone text, whatsapp_phone text,
    whatsapp_verified boolean);
create table public.roles(id uuid primary key default gen_random_uuid(), key text not null);
create table public.user_roles(user_id uuid not null, biz_id uuid not null, role_id uuid not null references public.roles(id));
create table public.businesses(id uuid primary key, name text not null, slug text not null, owner_id uuid, tz text default 'Asia/Bishkek',
    is_approved boolean default true);
grant select, update on public.businesses to authenticated;
create table public.branches(id uuid primary key, biz_id uuid not null references public.businesses(id) on delete cascade,
    name text not null, is_active boolean default true);
create table public.branch_working_hours(id uuid primary key default gen_random_uuid(), biz_id uuid not null,
    branch_id uuid not null references public.branches(id) on delete cascade, day_of_week smallint not null);
create table public.staff(id uuid primary key, biz_id uuid not null references public.businesses(id) on delete cascade,
    branch_id uuid not null references public.branches(id) on delete cascade, full_name text not null, user_id uuid, phone text,
    is_active boolean default true);
create table public.services(id uuid primary key, biz_id uuid not null references public.businesses(id) on delete cascade,
    branch_id uuid not null references public.branches(id) on delete cascade, name_ru text not null, name_ky text, name_en text,
    active boolean default true);
create table public.service_staff(service_id uuid not null references public.services(id) on delete cascade,
    staff_id uuid not null references public.staff(id) on delete cascade, is_active boolean not null default true);
create table public.staff_schedule_versions(id uuid primary key default gen_random_uuid(), staff_id uuid not null, biz_id uuid not null, kind text not null);
create table public.staff_schedule_rules(id uuid primary key default gen_random_uuid(), staff_id uuid not null, biz_id uuid not null,
    kind text not null, is_active boolean not null default true, date_on date, date_to date);
create table public.working_hours(id uuid primary key default gen_random_uuid(), staff_id uuid not null, biz_id uuid not null);
create table public.bookings(id uuid primary key default gen_random_uuid(), biz_id uuid not null references public.businesses(id) on delete cascade,
    branch_id uuid not null references public.branches(id) on delete cascade, staff_id uuid not null references public.staff(id) on delete cascade,
    service_id uuid references public.services(id) on delete set null, client_id uuid references auth.users(id) on delete set null,
    client_phone text, status public.booking_status not null, start_at timestamptz not null, expires_at timestamptz,
    source text default 'web', notification_revision bigint not null default 0, created_at timestamptz not null default now());
create table public.booking_services(id uuid primary key default gen_random_uuid(), booking_id uuid not null references public.bookings(id) on delete cascade,
    service_id uuid not null references public.services(id) on delete cascade, order_index integer not null default 0);
create table public.account_deletion_requests(id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null);
create table public.booking_notification_outbox(id uuid primary key default gen_random_uuid(),
    booking_id uuid not null references public.bookings(id) on delete cascade, booking_revision bigint not null, event_type text not null,
    status text not null default 'pending' check (status in ('pending','processing','sent','obsolete','failed')),
    available_at timestamptz not null default now(), attempts integer not null default 0 check (attempts >= 0), lease_token uuid,
    lease_until timestamptz, prepared_at timestamptz, last_error_code text, created_at timestamptz not null default now(),
    completed_at timestamptz, payloads_pruned_at timestamptz, unique (booking_id, booking_revision, event_type),
    constraint booking_notification_outbox_event_type_check check (event_type in ('hold','confirm','cancel','reminder_24h','reminder_2h',
        'review_request','review_reminder','queue_joined','queue_next','queue_called','queue_closed')));
create table public.booking_notification_deliveries(event_id uuid not null references public.booking_notification_outbox(id) on delete cascade,
    delivery_key text not null, channel text not null, payload jsonb not null, sent_at timestamptz, status text not null default 'pending',
    primary key (event_id, delivery_key));
`);
    for (const fn of ['public.normalize_booking_phone(text)', 'private.guard_server_only_columns()', 'private.is_business_team_phone(uuid,text)',
        'private.is_business_team_member(uuid,uuid,text)', 'public.business_is_bookable(uuid)']) {
        await sql(liveFunctionSql(fn));
    }
    // The production indexes of bookings the scan can use (as on the migration chain).
    await sql(`create index bookings_biz_status_start_at_idx on public.bookings (biz_id, status, start_at desc);
create index idx_bookings_biz_start on public.bookings (biz_id, start_at);
create index bookings_client_status_start_at_idx on public.bookings (client_id, status, start_at) where client_id is not null;
create index bookings_client_phone_status_start_at_idx on public.bookings (client_phone, status, start_at) where client_phone is not null;
create index bookings_guest_phone_created_at_idx on public.bookings (public.normalize_booking_phone(client_phone), created_at) where client_id is null and source = 'guest';
create index idx_booking_services_booking_id on public.booking_services (booking_id);`);
    await sql(`alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
alter default privileges for role postgres revoke execute on functions from public;`);

    // Businesses exist before the migration: they get enabled_at = the migration time.
    await sql(`
insert into auth.users(id) values ('${OWNER}');
insert into public.roles(key) values ('owner'), ('staff');
insert into public.businesses(id, name, slug, owner_id) values ('${BIZ}', 'Barber X', 'barber-x', '${OWNER}'),
    ('${BIZ2}', 'Second', 'second', null), ('${BIZ3}', 'Third', 'third', null);
insert into public.branches(id, biz_id, name) values ('${BR1}', '${BIZ}', 'Центр'), ('${BR2}', '${BIZ}', 'Восток'),
    ('${BR21}', '${BIZ2}', 'Главный'), ('${BR31}', '${BIZ3}', 'Главный');
insert into public.branch_working_hours(biz_id, branch_id, day_of_week) values ('${BIZ}', '${BR1}', 1), ('${BIZ2}', '${BR21}', 1), ('${BIZ3}', '${BR31}', 1);
insert into public.staff(id, biz_id, branch_id, full_name, phone) values ('${ST1}', '${BIZ}', '${BR1}', 'Азамат', '${STAFF_PHONE}'),
    ('${ST2}', '${BIZ}', '${BR2}', 'Бек', null), ('${ST21}', '${BIZ2}', '${BR21}', 'Айгуль', null), ('${ST31}', '${BIZ3}', '${BR31}', 'Нур', null);
insert into public.services(id, biz_id, branch_id, name_ru, name_ky, name_en) values
    ('${CUT1}', '${BIZ}', '${BR1}', 'Стрижка', 'Чач кырктыруу', 'Haircut'), ('${CUT2}', '${BIZ}', '${BR2}', 'Стрижка', 'Чач кырктыруу', 'Haircut'),
    ('${BEARD}', '${BIZ}', '${BR1}', 'Борода', null, null), ('${COLOR}', '${BIZ}', '${BR1}', 'Окрашивание', null, null),
    ('${NAIL}', '${BIZ2}', '${BR21}', 'Маникюр', null, null), ('${SPA}', '${BIZ3}', '${BR31}', 'Спа', null, null);
insert into public.service_staff(service_id, staff_id) values ('${CUT1}', '${ST1}'), ('${NAIL}', '${ST21}'), ('${SPA}', '${ST31}');
insert into public.working_hours(staff_id, biz_id) values ('${ST1}', '${BIZ}'), ('${ST21}', '${BIZ2}'), ('${ST31}', '${BIZ3}');
`);
    const files = [await migration('20261226090100_return_reminders.sql'), await migration('20261226090200_return_reminders_rpcs.sql'),
        await migration('20261226090300_return_reminders_review_fixes.sql'),
        // 20261226090600: business refusals are PT409, not 40001 (PostgREST re-runs a 40001 transaction without end).
        migrationFunctionsWhereExistSql('20261226090600_business_refusals_not_retryable.sql')];
    const migratedAt = await value('select now()::text');
    for (const file of files) await sql(file);
    assert.equal(await value(`select count(*) filter (where return_reminders_enabled and return_reminders_default_days = 30
        and return_reminders_enabled_at between '${migratedAt}'::timestamptz and now()) from public.businesses`), '3', 'existing businesses: on, 30 days, enabled at the migration time');
    assert.equal(await value(`select string_agg(return_reminder_mode || ':' || coalesce(return_after_days::text, '-'), ',' order by id) from public.services`),
        'business:-,business:-,business:-,business:-,business:-,business:-');
    assert.equal(await value(`select public.business_is_bookable('${BIZ}')::text || public.business_is_bookable('${BIZ2}')::text || public.business_is_bookable('${BIZ3}')::text`), 'truetruetrue');

    // The test clock (restored by the re-run at the end).
    await sql(`create table private.rr_clock(t timestamptz not null); insert into private.rr_clock values ('2027-03-01 12:00+06');
create or replace function private.return_reminder_now() returns timestamptz language sql stable set search_path = pg_catalog
    as $$ select t from private.rr_clock $$;
update public.businesses set return_reminders_enabled_at = '2027-01-01 00:00+06';`);
    const setNow = (t) => sql(`update private.rr_clock set t = '${t}'`);

    // ---------------------------------------------------------------- grants and the column guard
    for (const table of ['public.return_reminder_opt_outs', 'public.return_reminder_tokens']) {
        assert.equal(await value(`select string_agg(r || ':' || has_table_privilege(r, '${table}', p)::text, ',' order by r, p)
            from unnest(array['anon','authenticated','service_role']) r, unnest(array['SELECT','INSERT','UPDATE','DELETE']) p`),
        'anon:false,anon:false,anon:false,anon:false,authenticated:false,authenticated:false,authenticated:false,authenticated:false,service_role:false,service_role:false,service_role:true,service_role:false', table);
        assert.equal(await value(`select relrowsecurity::text from pg_class where oid = '${table}'::regclass`), 'true');
    }
    const publicFunctions = ['public.return_reminder_due(uuid)', 'public.enqueue_return_reminders(integer,boolean)', 'public.return_reminder_check(uuid,uuid)',
        'public.issue_return_reminder_token(uuid,text)', 'public.return_reminder_by_token(text)', 'public.opt_out_return_reminders_by_token(text,text)',
        'public.update_return_reminder_settings(uuid,boolean,integer,boolean)', 'public.set_service_group_return_reminder(uuid,uuid,text,integer)',
        'public.return_reminders_account(uuid)', 'public.set_return_reminders_account(uuid,boolean)', 'public.return_reminder_stats(uuid,integer)'];
    for (const fn of publicFunctions) {
        assert.equal(await value(`select has_function_privilege('anon', '${fn}', 'execute')::text || has_function_privilege('authenticated', '${fn}', 'execute')::text
            || has_function_privilege('service_role', '${fn}', 'execute')::text || has_function_privilege('public', '${fn}', 'execute')::text`), 'falsefalsetruefalse', fn);
        assert.equal(await value(`select (select prosecdef and proconfig @> array['search_path=pg_catalog, public'] from pg_proc where oid = '${fn}'::regprocedure)::text`), 'true', fn);
    }
    assert.equal(await value(`select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and p.proname like 'return_reminder%' and has_function_privilege('service_role', p.oid, 'execute')`), '0', 'private helpers: no grants');
    await assert.rejects(sql(`set role authenticated; update public.businesses set return_reminders_enabled = false where id = '${BIZ}'`), /SERVER_ONLY_COLUMN/);
    await assert.rejects(sql(`set role authenticated; update public.businesses set return_reminders_enabled_at = now() where id = '${BIZ}'`), /SERVER_ONLY_COLUMN/);
    await sql(`set role authenticated; update public.businesses set name = 'Barber X' where id = '${BIZ}'`);

    // ---------------------------------------------------------------- helpers
    const user = async (phone = null) => {
        const u = newId();
        await sql(`insert into auth.users(id) values ('${u}'); insert into public.profiles(id, phone) values ('${u}', ${phone ? `'${phone}'` : 'null'})`);
        return u;
    };
    const visit = async ({ client = null, phone = null, biz = BIZ, branch = BR1, staff = ST1, services = [CUT1], status = 'paid', at,
        source = 'web', expires = null, created = null }) => {
        const b = newId();
        await sql(`insert into public.bookings(id, biz_id, branch_id, staff_id, service_id, client_id, client_phone, status, start_at, source, expires_at, created_at)
            values ('${b}', '${biz}', '${branch}', '${staff}', '${services[0]}', ${client ? `'${client}'` : 'null'}, ${phone ? `'${phone}'` : 'null'},
                    '${status}', '${at}', '${source}', ${expires ? `'${expires}'` : 'null'}, ${created ? `'${created}'` : 'now()'});
            ${services.length > 1 ? `insert into public.booking_services(booking_id, service_id, order_index) values ${services.map((s, i) => `('${b}', '${s}', ${i})`).join(', ')};` : ''}`);
        return b;
    };
    const due = (b) => json(`select public.return_reminder_due('${b}');`);
    const reason = (b, stage = 'enqueue') => value(`select coalesce(private.return_reminder_skip_reason('${b}', '${stage}'), 'send')`);
    const both = async (b) => {
        const enqueue = await reason(b, 'enqueue');
        assert.equal(await reason(b, 'send'), enqueue, `${b}: the same reason at enqueue and at send`);
        return enqueue;
    };
    const enqueue = async (limit = 200, guest = false) => Number(await value(`update private.return_reminder_scan_state set last_scan_at = '-infinity';
        set role service_role; select public.enqueue_return_reminders(${limit}, ${guest});`));
    const enqueueGuarded = async (limit = 200, guest = false) => Number(await call(`select public.enqueue_return_reminders(${limit}, ${guest});`));
    const eventOf = (b) => value(`select id from public.booking_notification_outbox where booking_id = '${b}' and event_type = 'return_reminder'`);
    const queue = async (b, created = null) => value(`insert into public.booking_notification_outbox(booking_id, booking_revision, event_type, created_at)
        values ('${b}', 0, 'return_reminder', ${created ? `'${created}'` : 'now()'}) returning id`);
    const claim = (event) => sql(`update public.booking_notification_outbox set status = 'processing', lease_token = '${LEASE}',
        lease_until = clock_timestamp() + interval '1 hour', attempts = attempts + 1 where id = '${event}'`);
    const check = async (event) => { await claim(event); return json(`select public.return_reminder_check('${event}', '${LEASE}');`); };
    const sent = async (b, completed) => {
        const e = await queue(b);
        await sql(`update public.booking_notification_outbox set status = 'sent', completed_at = '${completed}' where id = '${e}'`);
        return e;
    };
    const setGroup = (service, mode, days = null, biz = BIZ) => json(`select public.set_service_group_return_reminder('${biz}', '${service}', '${mode}', ${days ?? 'null'});`);
    const settings = (enabled, days, setDefault = false) => json(`select public.update_return_reminder_settings('${BIZ}', ${enabled ?? 'null'}, ${days ?? 'null'}, ${setDefault});`);

    // ---------------------------------------------------------------- the term
    assert.deepEqual(await setGroup(CUT1, 'days', 21), { mode: 'days', days: 21, updated: 2 }, 'every copy of the group');
    assert.deepEqual(await setGroup(COLOR, 'off'), { mode: 'off', days: null, updated: 1 });
    {
        const one = await visit({ client: await user(), at: '2027-02-01 15:00+06' });
        assert.deepEqual(await due(one), { due_on: '2027-02-22', days: 21, service_id: CUT1, source: 'service' });
        const business = await visit({ client: await user(), services: [BEARD], at: '2027-02-01 15:00+06' });
        assert.deepEqual(await due(business), { due_on: '2027-03-03', days: 30, service_id: BEARD, source: 'business' });
        const off = await visit({ client: await user(), services: [COLOR], at: '2027-02-01 15:00+06' });
        assert.equal(await due(off), null, 'off: no term');
        const multi = await visit({ client: await user(), services: [BEARD, COLOR, CUT1], at: '2027-02-01 15:00+06' });
        assert.deepEqual(await due(multi), { due_on: '2027-02-22', days: 21, service_id: CUT1, source: 'service' }, 'min over the visit, off skipped');
        // A local date: 23:30 on 1 Feb in Bishkek is 17:30 UTC.
        const late = await visit({ client: await user(), at: '2027-02-01 23:30+06' });
        assert.equal((await due(late)).due_on, '2027-02-22');
        // Cleared default: «Как у бизнеса» gives no term, service terms stay.
        const cleared = await settings(null, null, true);
        assert.deepEqual([cleared.enabled, cleared.default_days], [true, null]);
        assert.equal(await due(business), null, 'cleared default');
        assert.deepEqual(await due(multi), { due_on: '2027-02-22', days: 21, service_id: CUT1, source: 'service' });
        await settings(null, 30, true);

        // Rhythm: >= 2 gaps (anchor + 2 earlier visits), median, one per local day, branch copies count.
        const c5 = await user();
        await visit({ client: c5, at: '2027-01-01 10:00+06' });
        await visit({ client: c5, branch: BR2, staff: ST2, services: [CUT2], at: '2027-01-11 10:00+06' });
        await visit({ client: c5, services: [COLOR], at: '2027-01-15 10:00+06' });
        await visit({ client: c5, status: 'cancelled', at: '2027-01-18 10:00+06' });
        const rhythm = await visit({ client: c5, at: '2027-01-25 10:00+06' });
        assert.deepEqual(await due(rhythm), { due_on: '2027-02-06', days: 12, service_id: CUT1, source: 'rhythm' }, 'gaps 10 and 14: median 12');
        const c6 = await user();
        await visit({ client: c6, at: '2027-01-01 10:00+06' });
        assert.equal((await due(await visit({ client: c6, at: '2027-01-11 10:00+06' }))).source, 'service', 'one gap: no rhythm');
        const c7 = await user();
        await visit({ client: c7, at: '2027-01-01 10:00+06' });
        await visit({ client: c7, at: '2027-01-01 18:00+06' });
        assert.equal((await due(await visit({ client: c7, at: '2027-01-11 10:00+06' }))).source, 'service', 'two visits on one local day are one');
        const c8 = await user();
        await visit({ client: c8, at: '2027-01-01 10:00+06' });
        await visit({ client: c8, at: '2027-01-03 10:00+06' });
        assert.deepEqual(await due(await visit({ client: c8, at: '2027-01-05 10:00+06' })), { due_on: '2027-01-12', days: 7, service_id: CUT1, source: 'rhythm' }, 'clamped to 7');
        const c9 = await user();
        await visit({ client: c9, at: '2026-01-01 10:00+06' });
        await visit({ client: c9, at: '2026-07-01 10:00+06' });
        assert.equal((await due(await visit({ client: c9, at: '2027-01-01 10:00+06' }))).days, 120, 'clamped to 120');
        // Rhythm only where the service has a term otherwise.
        const c10 = await user();
        await visit({ client: c10, services: [BEARD], at: '2027-01-01 10:00+06' });
        await visit({ client: c10, services: [BEARD], at: '2027-01-11 10:00+06' });
        const beard = await visit({ client: c10, services: [BEARD], at: '2027-01-21 10:00+06' });
        assert.deepEqual(await due(beard), { due_on: '2027-01-31', days: 10, service_id: BEARD, source: 'rhythm' });
        await settings(null, null, true);
        assert.equal(await due(beard), null, 'cleared default: no rhythm either');
        await settings(null, 30, true);
        // Guests: the rhythm by phone.
        await visit({ phone: '0555 123 456', at: '2027-01-01 10:00+06' });
        await visit({ phone: '+996555123456', at: '2027-01-11 10:00+06' });
        assert.equal((await due(await visit({ phone: '996555123456', at: '2027-01-21 10:00+06' }))).source, 'rhythm', 'guest phones normalised');
        assert.equal(await due(await visit({ client: await user(), status: 'confirmed', at: '2027-02-01 10:00+06' })), null, 'not a paid visit');
    }
    await sql('delete from public.bookings');

    // ---------------------------------------------------------------- skip reasons (now: 1 March 2027 12:00 Bishkek)
    // CUT: 21 days. A visit on 8 Feb is due on 1 Mar at 11:00.
    const fresh = async (options = {}) => visit({ client: options.phone ? null : await user(), at: '2027-02-08 15:00+06', ...options });
    {
        assert.equal(await both(await fresh()), 'send');
        const notPaid = await fresh();
        await sql(`update public.bookings set status = 'no_show' where id = '${notPaid}'`);
        assert.equal(await both(notPaid), 'booking_not_paid');
        assert.equal(await both(id(9999)), 'booking_removed');
        assert.equal(await both(await fresh({ phone: 'n/a' })), 'no_recipient');
        const older = await fresh();
        await visit({ client: (await value(`select client_id from public.bookings where id = '${older}'`)), at: '2027-02-20 10:00+06' });
        assert.equal(await both(older), 'newer_visit');
        const anchor = await fresh();
        await sql(`update public.businesses set return_reminders_enabled = false where id = '${BIZ}'`);
        assert.equal(await both(anchor), 'feature_off');
        await sql(`update public.businesses set return_reminders_enabled = true, return_reminders_enabled_at = null where id = '${BIZ}'`);
        assert.equal(await both(anchor), 'feature_off', 'enabled_at null');
        await sql(`update public.businesses set return_reminders_enabled_at = '2027-01-01 00:00+06', is_approved = false where id = '${BIZ}'`);
        assert.equal(await both(anchor), 'business_not_bookable');
        await sql(`update public.businesses set is_approved = true where id = '${BIZ}'`);
        const east = await fresh({ branch: BR2, staff: ST2, services: [CUT2] });
        assert.equal(await both(east), 'send');
        await sql(`update public.branches set is_active = false where id = '${BR2}'`);
        assert.equal(await both(east), 'branch_inactive', 'the anchor branch closed (the business is still bookable)');
        await sql(`update public.branches set is_active = true where id = '${BR2}'`);
        assert.equal(await both(await fresh({ services: [COLOR] })), 'no_due');
        // Launch rule and the 3-day cap.
        await sql(`update public.businesses set return_reminders_enabled_at = '2027-03-01 00:00+06' where id = '${BIZ}'`);
        assert.equal(await both(await fresh({ at: '2027-02-07 15:00+06' })), 'before_enabled', 'due on 28 Feb, enabled on 1 Mar');
        assert.equal(await both(await fresh()), 'send', 'due after enabling');
        await sql(`update public.businesses set return_reminders_enabled_at = '2027-01-01 00:00+06' where id = '${BIZ}'`);
        assert.equal(await both(await fresh({ at: '2027-02-09 15:00+06' })), 'not_due');
        assert.equal(await both(await fresh({ at: '2027-02-06 15:00+06' })), 'send', 'due 2 days 1 hour ago');
        assert.equal(await both(await fresh({ at: '2027-02-05 15:00+06' })), 'due_too_old', 'due 3 days 1 hour ago');
        // A booking ahead in the business, any branch.
        const planned = await fresh();
        const plannedClient = await value(`select client_id from public.bookings where id = '${planned}'`);
        const ahead = await visit({ client: plannedClient, branch: BR2, staff: ST2, services: [CUT2], status: 'confirmed', at: '2027-03-05 10:00+06' });
        assert.equal(await both(planned), 'future_booking');
        await sql(`update public.bookings set status = 'hold', expires_at = '2027-03-01 11:00+06' where id = '${ahead}'`);
        assert.equal(await both(planned), 'send', 'an expired hold is not a booking');
        await sql(`update public.bookings set expires_at = '2027-03-01 12:10+06' where id = '${ahead}'`);
        assert.equal(await both(planned), 'future_booking', 'a live hold');
        await sql(`update public.bookings set biz_id = '${BIZ2}', branch_id = '${BR21}', staff_id = '${ST21}', service_id = '${NAIL}' where id = '${ahead}'`);
        assert.equal(await both(planned), 'send', 'a booking in another business does not count');
        // S4: an account and the phone-only bookings (client_id NULL) a master made with its verified phone.
        const authPhone = await user();
        await sql(`update auth.users set phone = '996555000501', phone_confirmed_at = now() where id = '${authPhone}'`);
        const authAnchor = await fresh({ client: authPhone });
        assert.equal(await both(authAnchor), 'send');
        const phoneOnly = await visit({ phone: '0555 000 501', at: '2027-02-20 10:00+06' });
        assert.equal(await both(authAnchor), 'newer_visit', 'a newer phone-only visit with the confirmed Auth phone');
        await sql(`update public.bookings set biz_id = '${BIZ2}', branch_id = '${BR21}', staff_id = '${ST21}', service_id = '${NAIL}' where id = '${phoneOnly}'`);
        assert.equal(await both(authAnchor), 'send', 'a phone-only visit in another business does not count');
        await sql(`update public.bookings set biz_id = '${BIZ}', branch_id = '${BR1}', staff_id = '${ST1}', service_id = '${CUT1}', status = 'confirmed',
            start_at = '2027-03-04 10:00+06' where id = '${phoneOnly}'`);
        assert.equal(await both(authAnchor), 'future_booking', 'a phone-only booking ahead with the confirmed Auth phone');
        await sql(`update auth.users set phone_confirmed_at = null where id = '${authPhone}'`);
        assert.equal(await both(authAnchor), 'send', 'an unconfirmed Auth phone is not the account');
        await sql(`update auth.users set phone_confirmed_at = now(), deleted_at = now() where id = '${authPhone}'`);
        assert.equal(await both(authAnchor), 'send', 'a deleted Auth user has no verified phone');
        await sql(`update auth.users set deleted_at = null where id = '${authPhone}'`);
        await sql(`update public.bookings set client_id = '${await user()}' where id = '${phoneOnly}'`);
        assert.equal(await both(authAnchor), 'send', 'the same phone on another account\'s booking is that account');
        // The WhatsApp number linked by OTP; the unverified profile phone never counts.
        const waAccount = await user('+996555000502');
        const waAnchor = await fresh({ client: waAccount });
        await visit({ phone: '+996 555 000 502', status: 'confirmed', at: '2027-03-05 10:00+06' });
        await visit({ phone: '0555000502', at: '2027-02-21 10:00+06' });
        assert.equal(await both(waAnchor), 'send', 'profiles.phone (no OTP) is not a verified phone');
        await sql(`update public.profiles set whatsapp_phone = '+996555000502', whatsapp_verified = false where id = '${waAccount}'`);
        assert.equal(await both(waAnchor), 'send', 'an unverified WhatsApp number');
        await sql(`update public.profiles set whatsapp_verified = true where id = '${waAccount}'`);
        assert.equal(await both(waAnchor), 'newer_visit', 'the verified WhatsApp number: the newer phone-only visit');
        await sql(`delete from public.bookings where client_id is null and client_phone = '0555000502'`);
        assert.equal(await both(waAnchor), 'future_booking', 'the verified WhatsApp number: the phone-only booking ahead');
        // A guest anchor is still matched by its phone only.
        const guestAnchor = await fresh({ phone: '+996555000503' });
        const guestAccount = await user();
        await sql(`update auth.users set phone = '996555000503', phone_confirmed_at = now() where id = '${guestAccount}'`);
        await visit({ client: guestAccount, at: '2027-02-20 10:00+06' });
        assert.equal(await both(guestAnchor), 'send', 'a guest anchor: account visits do not count (unchanged)');
        // Opt-outs: this business, all, another business.
        const optAccount = await fresh();
        const optClient = await value(`select client_id from public.bookings where id = '${optAccount}'`);
        await sql(`insert into public.return_reminder_opt_outs(client_id, biz_id) values ('${optClient}', '${BIZ2}')`);
        assert.equal(await both(optAccount), 'send');
        await sql(`insert into public.return_reminder_opt_outs(client_id, biz_id) values ('${optClient}', '${BIZ}')`);
        assert.equal(await both(optAccount), 'opted_out');
        const optAll = await fresh();
        await sql(`insert into public.return_reminder_opt_outs(client_id, biz_id) select client_id, null from public.bookings where id = '${optAll}'`);
        assert.equal(await both(optAll), 'opted_out');
        const optGuest = await fresh({ phone: '+996555000111' });
        await sql(`insert into public.return_reminder_opt_outs(phone, biz_id) values ('+996555000111', null)`);
        assert.equal(await both(optGuest), 'opted_out');
        const deleting = await fresh();
        await sql(`insert into public.account_deletion_requests(user_id, status) select client_id, 'pending' from public.bookings where id = '${deleting}'`);
        assert.equal(await both(deleting), 'account_deleting');
        const ownerVisit = await visit({ client: OWNER, at: '2027-02-08 15:00+06' });
        assert.equal(await both(ownerVisit), 'team_member');
        assert.equal(await both(await fresh({ phone: '0700 000 001' })), 'team_member', 'a guest with a master phone');

        // Throttles: 1 per business in 30 days, 2 overall in 7 days.
        const t1 = await user();
        const oldAnchor = await visit({ client: t1, at: '2027-01-01 10:00+06' });
        const t1Anchor = await visit({ client: t1, at: '2027-02-08 15:00+06' });
        const t1Sent = await sent(oldAnchor, '2027-02-10 12:00+06');
        assert.equal(await both(t1Anchor), 'throttled_business', 'one sent 19 days ago');
        await sql(`update public.booking_notification_outbox set completed_at = '2027-01-29 12:00+06' where id = '${t1Sent}'`);
        assert.equal(await both(t1Anchor), 'send', 'sent 31 days ago');
        await sql(`update public.booking_notification_outbox set status = 'pending', completed_at = null where id = '${t1Sent}'`);
        assert.equal(await reason(t1Anchor, 'enqueue'), 'send', 'a queued one of a superseded anchor (it ends newer_visit) does not count (S5)');
        await sql(`update public.booking_notification_outbox set status = 'processing' where id = '${t1Sent}'`);
        assert.equal(await reason(t1Anchor, 'enqueue'), 'send', '... nor while it is processing, unprepared');
        await sql(`update public.booking_notification_outbox set status = 'pending', prepared_at = now() where id = '${t1Sent}'`);
        assert.equal(await reason(t1Anchor, 'enqueue'), 'throttled_business', 'a prepared queued one counts when queueing');
        assert.equal(await reason(t1Anchor, 'send'), 'send', 'a queued (not processing) one does not count when sending');
        // A queued one whose anchor is still the latest visit in its business counts when queueing.
        const t3 = await user();
        const t3Anchor = await visit({ client: t3, at: '2027-02-08 15:00+06' });
        await sent(await visit({ client: t3, biz: BIZ2, branch: BR21, staff: ST21, services: [NAIL], at: '2027-01-01 10:00+06' }), '2027-02-27 12:00+06');
        await queue(await visit({ client: t3, biz: BIZ3, branch: BR31, staff: ST31, services: [SPA], at: '2027-01-30 15:00+06' }));
        assert.equal(await reason(t3Anchor, 'enqueue'), 'throttled_global', 'sent + queued (live anchor) in 7 days');
        assert.equal(await reason(t3Anchor, 'send'), 'send', 'the queued one does not count when sending');
        const t2 = await user();
        const t2Anchor = await visit({ client: t2, at: '2027-02-08 15:00+06' });
        await sent(await visit({ client: t2, biz: BIZ2, branch: BR21, staff: ST21, services: [NAIL], at: '2027-01-01 10:00+06' }), '2027-02-25 12:00+06');
        assert.equal(await both(t2Anchor), 'send', 'one from another business');
        const third = await sent(await visit({ client: t2, biz: BIZ3, branch: BR31, staff: ST31, services: [SPA], at: '2027-01-01 10:00+06' }), '2027-02-27 12:00+06');
        assert.equal(await both(t2Anchor), 'throttled_global', 'two in 7 days');
        await sql(`update public.booking_notification_outbox set completed_at = '2027-02-21 12:00+06' where id = '${third}'`);
        assert.equal(await both(t2Anchor), 'send', 'the second one 8 days ago');
    }
    await sql('delete from public.bookings; delete from public.return_reminder_opt_outs; delete from public.account_deletion_requests;');

    // ---------------------------------------------------------------- enqueue
    {
        await setNow('2027-03-01 10:30+06');
        const a1Client = await user();
        const a1 = await visit({ client: a1Client, at: '2027-02-07 15:00+06' });
        assert.equal(await enqueue(), 0, 'before 11:00 local');
        await setNow('2027-03-01 21:30+06');
        assert.equal(await enqueue(), 0, 'after 21:00 local');
        await setNow('2027-03-01 12:00+06');
        await sql(`update public.bookings set notification_revision = 3 where id = '${a1}'`);
        // Guests: only with an online booking of that phone, and only with the WhatsApp switch.
        const salonGuest = await visit({ phone: '+996555000201', at: '2027-02-08 15:00+06' });
        const onlineGuest = await visit({ phone: '+996555000202', at: '2027-02-08 15:00+06' });
        await visit({ phone: '0555 000 202', source: 'guest', status: 'cancelled', at: '2027-01-02 10:00+06' });
        assert.equal(await enqueue(), 1);
        assert.equal(await value(`select booking_revision || ':' || status || ':' || (available_at = '2027-03-01 12:00+06')::text
            from public.booking_notification_outbox where booking_id = '${a1}' and event_type = 'return_reminder'`), '3:pending:true');
        assert.equal(await enqueueGuarded(), 0, 'scan guard: again at once');
        await setNow('2027-03-01 12:09+06');
        assert.equal(await enqueueGuarded(200, true), 0, 'scan guard: 9 minutes later');
        await setNow('2027-03-01 12:11+06');
        assert.equal(await enqueueGuarded(200, true), 1, '11 minutes later: the online guest');
        assert.equal(await eventOf(salonGuest), '', 'a phone typed by the salon gets nothing');
        assert.ok(await eventOf(onlineGuest));
        assert.equal(await enqueue(200, true), 0, 'one event per cycle');
        await assert.rejects(sql(`insert into public.booking_notification_outbox(booking_id, booking_revision, event_type) values ('${a1}', 4, 'return_reminder')`),
            /booking_notification_outbox_return_cycle_uq/, 'one per anchor whatever the revision');
        // A full batch: the next run goes on at once.
        await setNow('2027-03-01 12:30+06');
        for (let i = 0; i < 3; i += 1) await visit({ client: await user(), at: '2027-02-08 15:00+06' });
        assert.equal(await enqueue(2), 2);
        assert.equal(await enqueueGuarded(2), 1, 'the guard was cleared by the full batch');
        assert.equal(await enqueueGuarded(2), 0);
        // Two scans at once: one event per cycle, one scan does the work.
        for (let i = 0; i < 3; i += 1) await visit({ client: await user(), at: '2027-02-08 15:00+06' });
        await sql(`update private.return_reminder_scan_state set last_scan_at = '-infinity'`);
        const parallel = await Promise.all([enqueueGuarded(), enqueueGuarded()]);
        assert.deepEqual(parallel.sort(), [0, 3]);
        assert.equal(await value(`select count(*) from public.booking_notification_outbox where event_type = 'return_reminder'`), '8');
        // A new paid visit starts a new cycle; the old event is judged newer_visit.
        await sql(`update public.booking_notification_outbox set status = 'sent', completed_at = '2027-01-30 12:00+06' where booking_id = '${a1}'`);
        const a2 = await visit({ client: a1Client, at: '2027-03-02 10:00+06' });
        assert.equal(await reason(a1, 'send'), 'newer_visit');
        await setNow('2027-03-23 12:00+06');
        assert.equal(await enqueue(), 1);
        assert.ok(await eventOf(a2), 'the new visit has its own event');
        assert.equal(await value(`select count(*) from public.booking_notification_outbox where event_type = 'return_reminder' and booking_id in ('${a1}', '${a2}')`), '2');
        await assert.rejects(call('select public.enqueue_return_reminders(0, false);'), /INVALID_RETURN_REMINDER_LIMIT/);
    }
    await sql('delete from public.bookings');

    // ---------------------------------------------------------------- the send-time check
    {
        await setNow('2027-03-01 23:00+06');
        const quiet = await queue(await visit({ client: await user(), at: '2027-02-08 15:00+06' }));
        let result = await check(quiet);
        assert.equal(result.action, 'defer');
        assert.equal(result.reason, 'quiet_hours');
        assert.equal(new Date(result.until).toISOString(), new Date('2027-03-02T11:00:00+06:00').toISOString(), '23:00 -> 11:00 next day');
        assert.equal(await value(`select status || ':' || attempts || ':' || last_error_code || ':' || (lease_token is null)::text || ':' || (available_at = '2027-03-02 11:00+06')::text
            from public.booking_notification_outbox where id = '${quiet}'`), 'pending:0:quiet_hours:true:true', 'the attempt is given back');
        await setNow('2027-03-02 08:00+06');
        result = await check(quiet);
        assert.equal(new Date(result.until).toISOString(), new Date('2027-03-02T11:00:00+06:00').toISOString(), '08:00 -> 11:00 the same day');
        await setNow('2027-03-02 11:00+06');
        result = await check(quiet);
        assert.deepEqual(result, { action: 'send', due_on: '2027-03-01', days: 21, service_id: CUT1, elapsed_days: 22 });

        await setNow('2027-03-01 12:00+06');
        // The term got longer after queueing: within 3 days wait for the new due time ...
        const longerAnchor = await visit({ client: await user(), services: [BEARD], at: '2027-01-30 15:00+06' });
        const longer = await queue(longerAnchor);
        await settings(null, 33, true);
        result = await check(longer);
        assert.deepEqual([result.action, result.reason, new Date(result.until).toISOString()], ['defer', 'not_due', new Date('2027-03-04T11:00:00+06:00').toISOString()],
            'due in 2 days 23 hours: deferred');
        assert.equal(await value(`select attempts from public.booking_notification_outbox where id = '${longer}'`), '0');
        await settings(null, 34, true);
        result = await check(longer);
        assert.deepEqual(result, { action: 'skip', reason: 'not_due' }, '... further away the event ends (S5), it is not parked');
        await sql(`update public.booking_notification_outbox set status = 'obsolete', last_error_code = 'not_due', completed_at = now(),
            lease_token = null, lease_until = null, payloads_pruned_at = now() where id = '${longer}'`);
        // ... and the scan re-arms the same row when the cycle becomes due.
        await settings(null, 40, true);
        await setNow('2027-03-10 12:00+06');
        await enqueue();
        assert.equal(await value(`select status from public.booking_notification_outbox where id = '${longer}'`), 'obsolete', 'not due yet');
        await setNow('2027-03-11 12:00+06');
        await enqueue();
        assert.equal(await value(`select concat_ws(':', status, attempts, coalesce(last_error_code, '-'), (completed_at is null)::text, (payloads_pruned_at is null)::text,
            (available_at = '2027-03-11 12:00+06')::text, (created_at > now() - interval '1 minute')::text)
            from public.booking_notification_outbox where id = '${longer}'`), 'pending:0:-:true:true:true:true', 're-armed: pending, fresh');
        assert.equal(await value(`select count(*) from public.booking_notification_outbox where booking_id = '${longerAnchor}'`), '1', 'still one row per cycle');
        assert.deepEqual(await check(longer), { action: 'send', due_on: '2027-03-11', days: 40, service_id: BEARD, elapsed_days: 40 });
        // Only not_due rows come back: an event that ended for another reason stays closed.
        await sql(`update public.booking_notification_outbox set status = 'obsolete', last_error_code = 'future_booking', lease_token = null where id = '${longer}'`);
        await enqueue();
        assert.equal(await value(`select status || ':' || last_error_code from public.booking_notification_outbox where id = '${longer}'`), 'obsolete:future_booking');
        await setNow('2027-03-01 12:00+06');
        await settings(null, 30, true);
        // A reason that ends the cycle.
        const optedClient = await user();
        const opted = await queue(await visit({ client: optedClient, at: '2027-02-08 15:00+06' }));
        await json(`select public.set_return_reminders_account('${optedClient}', false);`);
        assert.deepEqual(await check(opted), { action: 'skip', reason: 'opted_out' });
        // Prepared: the decision is taken, a retry is not judged again (quiet hours still apply).
        await sql(`update public.booking_notification_outbox set prepared_at = now() where id = '${opted}'`);
        assert.deepEqual(await check(opted), { action: 'send' });
        await setNow('2027-03-01 22:30+06');
        assert.equal((await check(opted)).reason, 'quiet_hours');
        await setNow('2027-03-01 12:00+06');
        // Two events of one batch: only the earlier-queued one of a client goes when the overall limit is reached.
        const y = await user();
        await sent(await visit({ client: y, biz: BIZ2, branch: BR21, staff: ST21, services: [NAIL], at: '2027-01-01 10:00+06' }), '2027-02-27 12:00+06');
        const e1 = await queue(await visit({ client: y, at: '2027-02-08 15:00+06' }), '2027-03-01 11:00+06');
        const e3 = await queue(await visit({ client: y, biz: BIZ3, branch: BR31, staff: ST31, services: [SPA], at: '2027-01-30 15:00+06' }), '2027-03-01 11:01+06');
        await claim(e3);
        assert.equal((await check(e1)).action, 'send', 'the earlier one goes');
        result = await json(`select public.return_reminder_check('${e3}', '${LEASE}');`);
        assert.deepEqual([result.action, result.reason, new Date(result.until).toISOString()], ['defer', 'throttled_global', new Date('2027-03-02T11:00:00+06:00').toISOString()],
            'the later one waits for the next 11:00');
        // ... and after the 3-day window the cycle ends.
        await setNow('2027-03-04 11:30+06');
        assert.deepEqual(await check(e3), { action: 'skip', reason: 'due_too_old' });
        // Lease and type checks.
        await setNow('2027-03-01 12:00+06');
        const leased = await queue(await visit({ client: await user(), at: '2027-02-08 15:00+06' }));
        await claim(leased);
        await assert.rejects(call(`select public.return_reminder_check('${leased}', '${id(5)}');`), /OUTBOX_LEASE_LOST/);
        const other = await value(`insert into public.booking_notification_outbox(booking_id, booking_revision, event_type, status, lease_token, lease_until)
            select booking_id, 0, 'confirm', 'processing', '${LEASE}', clock_timestamp() + interval '1 hour' from public.booking_notification_outbox where id = '${leased}' returning id`);
        await assert.rejects(call(`select public.return_reminder_check('${other}', '${LEASE}');`), /INVALID_RETURN_REMINDER_EVENT/);
        await sql(`update public.booking_notification_outbox set status = 'pending' where id = '${leased}'`);
        await assert.rejects(call(`select public.return_reminder_check('${leased}', '${LEASE}');`), /OUTBOX_LEASE_LOST/, 'not processing');
    }
    await sql('delete from public.bookings; delete from public.return_reminder_opt_outs;');

    // ---------------------------------------------------------------- links, the page, opt-out, redaction
    {
        await setNow('2027-03-01 12:00+06');
        const linkClient = await user();
        const anchor = await visit({ client: linkClient, services: [BEARD, CUT1], at: '2027-02-08 15:00+06' });
        assert.equal(new Date(await call(`select public.issue_return_reminder_token('${anchor}', '${hash(1)}');`)).toISOString(),
            new Date('2027-03-31T12:00:00+06:00').toISOString(), '30 days');
        await call(`select public.issue_return_reminder_token('${anchor}', '${hash(2)}');`);
        await call(`select public.issue_return_reminder_token('${anchor}', '${hash(3)}');`);
        await assert.rejects(call(`select public.issue_return_reminder_token('${anchor}', '${hash(4)}');`), /RETURN_REMINDER_TOKEN_LIMIT/);
        await assert.rejects(call(`select public.issue_return_reminder_token('${anchor}', 'nothex');`), /INVALID_RETURN_REMINDER_TOKEN/);
        await assert.rejects(call(`select public.issue_return_reminder_token('${id(9999)}', '${hash(5)}');`), /RETURN_REMINDER_BOOKING_NOT_FOUND/);
        const state = () => value(`select md5(concat_ws('|', (select string_agg(token_hash || expires_at, ',' order by token_hash) from public.return_reminder_tokens),
            (select string_agg(coalesce(client_id::text, phone) || coalesce(biz_id::text, '-'), ',' order by id) from public.return_reminder_opt_outs),
            (select count(*) from public.booking_notification_outbox)))`);
        const before = await state();
        const view = await json(`select public.return_reminder_by_token('${hash(1)}');`);
        assert.equal(await state(), before, 'the page writes nothing');
        assert.deepEqual(view, {
            state: 'open', booking_id: anchor, biz_id: BIZ, business_name: 'Barber X', business_slug: 'barber-x', business_tz: 'Asia/Bishkek',
            branch_id: BR1, branch_name: 'Центр', staff_id: ST1, staff_name: 'Азамат', start_at: view.start_at, service_ids: [BEARD, CUT1],
            driving_service: { name_ru: 'Стрижка', name_ky: 'Чач кырктыруу', name_en: 'Haircut' }, elapsed_days: 21, opted_out: 'none',
        });
        assert.equal(new Date(view.start_at).toISOString(), new Date('2027-02-08T15:00:00+06:00').toISOString());
        assert.deepEqual(await json(`select public.return_reminder_by_token('${hash(9)}');`), { state: 'invalid' });
        assert.deepEqual(await json(`select public.return_reminder_by_token('bad');`), { state: 'invalid' });
        assert.deepEqual(await json(`select public.opt_out_return_reminders_by_token('${hash(1)}', 'business');`), { state: 'opted_out' });
        assert.deepEqual(await json(`select public.opt_out_return_reminders_by_token('${hash(1)}', 'business');`), { state: 'opted_out' }, 'twice is fine');
        assert.equal((await json(`select public.return_reminder_by_token('${hash(2)}');`)).opted_out, 'business');
        assert.deepEqual(await json(`select public.opt_out_return_reminders_by_token('${hash(2)}', 'all');`), { state: 'opted_out' });
        assert.equal((await json(`select public.return_reminder_by_token('${hash(2)}');`)).opted_out, 'all');
        assert.equal(await value(`select string_agg(coalesce(biz_id::text, 'all'), ',' order by biz_id nulls last) from public.return_reminder_opt_outs where client_id = '${linkClient}'`), `${BIZ},all`);
        assert.deepEqual(await json(`select public.return_reminders_account('${linkClient}');`), { enabled: false }, 'the «all» opt-out is the profile switch');
        await assert.rejects(call(`select public.opt_out_return_reminders_by_token('${hash(1)}', 'everything');`), /INVALID_RETURN_REMINDER_SCOPE/);
        assert.deepEqual(await json(`select public.opt_out_return_reminders_by_token('${hash(9)}', 'all');`), { state: 'invalid' });
        // A guest link opts out the phone.
        const guestAnchor = await visit({ phone: '0555 000 301', at: '2027-02-08 15:00+06' });
        await call(`select public.issue_return_reminder_token('${guestAnchor}', '${hash(11)}');`);
        assert.equal((await json(`select public.return_reminder_by_token('${hash(11)}');`)).driving_service.name_ru, 'Стрижка');
        assert.deepEqual(await json(`select public.opt_out_return_reminders_by_token('${hash(11)}', 'business');`), { state: 'opted_out' });
        assert.equal(await value(`select phone || ':' || biz_id from public.return_reminder_opt_outs where phone is not null`), `+996555000301:${BIZ}`);
        assert.equal(await reason(guestAnchor), 'opted_out');
        // Expired, or the visit is no longer paid.
        await setNow('2027-03-31 12:00+06');
        assert.deepEqual(await json(`select public.return_reminder_by_token('${hash(3)}');`), { state: 'invalid' }, 'expired');
        await setNow('2027-03-01 12:00+06');
        await sql(`update public.bookings set status = 'cancelled' where id = '${anchor}'`);
        assert.deepEqual(await json(`select public.return_reminder_by_token('${hash(3)}');`), { state: 'invalid' }, 'the visit is no longer paid');
        assert.deepEqual(await json(`select public.opt_out_return_reminders_by_token('${hash(3)}', 'all');`), { state: 'invalid' });
        // Redaction when the event ends.
        const event = await queue(guestAnchor);
        const raw = 'A'.repeat(43);
        await sql(`insert into public.booking_notification_deliveries(event_id, delivery_key, channel, payload) values
            ('${event}', 'push:1', 'push', '{"body": "x", "data": {"token": "${raw}", "type": "return_reminder"}}'),
            ('${event}', 'telegram:1', 'telegram', '{"text": "<a href=\\"https://kezek.vercel.app/rr/${raw}\\">Записаться</a> /rr/${raw}?stop=1"}'),
            ('${event}', 'whatsapp:1', 'whatsapp', '{"parameters": ["4 недели", "https://kezek.vercel.app/rr/${raw}"]}')`);
        await sql(`update public.booking_notification_outbox set status = 'processing' where id = '${event}'`);
        assert.equal(await value(`select count(*) from public.booking_notification_deliveries where payload::text like '%${raw}%'`), '3', 'kept while sending');
        await sql(`update public.booking_notification_outbox set status = 'sent', completed_at = now() where id = '${event}'`);
        assert.equal(await value(`select count(*) from public.booking_notification_deliveries where payload::text like '%${raw}%'`), '0', 'redacted when sent');
        assert.equal(await value(`select count(*) from public.booking_notification_deliveries where payload::text like '%[redacted]%'`), '3');
        // Old links are pruned by the scan 30 days after they expire.
        await sql(`update public.return_reminder_tokens set created_at = '2026-12-01', expires_at = '2027-01-01' where token_hash = '${hash(2)}'`);
        await enqueue();
        assert.equal(await value(`select count(*) from public.return_reminder_tokens where token_hash = '${hash(2)}'`), '0');
    }
    await sql('delete from public.bookings; delete from public.return_reminder_opt_outs;');

    // ---------------------------------------------------------------- owner settings, service group, profile, stats
    {
        await setNow('2027-03-01 12:00+06');
        const off = await settings(false);
        assert.deepEqual([off.enabled, off.default_days, new Date(off.enabled_at).toISOString()],
            [false, 30, new Date('2027-01-01T00:00:00+06:00').toISOString()]);
        assert.equal(await value(`select return_reminders_enabled::text || ':' || (return_reminders_enabled_at = '2027-01-01 00:00+06')::text from public.businesses where id = '${BIZ}'`), 'false:true', 'turning off keeps enabled_at');
        await setNow('2027-03-05 09:00+06');
        await settings(true);
        assert.equal(await value(`select (return_reminders_enabled_at = '2027-03-05 09:00+06')::text from public.businesses where id = '${BIZ}'`), 'true', 're-enabling resets enabled_at');
        await setNow('2027-03-06 09:00+06');
        await settings(true);
        assert.equal(await value(`select (return_reminders_enabled_at = '2027-03-05 09:00+06')::text from public.businesses where id = '${BIZ}'`), 'true', 'on -> on keeps it');
        assert.equal((await settings(null, 45, true)).default_days, 45);
        assert.equal((await settings(null, 99)).default_days, 45, 'without p_set_default the term stays');
        await assert.rejects(settings(null, 6, true), /INVALID_RETURN_REMINDER_SETTINGS/);
        await assert.rejects(settings(null, 366, true), /INVALID_RETURN_REMINDER_SETTINGS/);
        await assert.rejects(call(`select public.update_return_reminder_settings('${id(9999)}', true);`), /RETURN_REMINDER_BUSINESS_NOT_FOUND/);
        await sql(`update public.businesses set return_reminders_enabled_at = '2027-01-01 00:00+06' where id = '${BIZ}'`);
        await settings(null, 30, true);

        assert.deepEqual(await setGroup(CUT2, 'days', 45), { mode: 'days', days: 45, updated: 2 });
        await sql(`insert into public.services(id, biz_id, branch_id, name_ru) values ('${id(77)}', '${BIZ}', '${BR2}', 'Стрижка'), ('${id(78)}', '${BIZ}', '${BR2}', 'Новая')`);
        assert.equal(await value(`select string_agg(return_reminder_mode || ':' || coalesce(return_after_days::text, '-'), ',' order by id) from public.services where id in ('${id(77)}', '${id(78)}')`),
            'days:45,business:-', 'a new copy inherits the group, a new group starts at «business»');
        assert.equal((await setGroup(CUT1, 'business')).updated, 3);
        await assert.rejects(setGroup(NAIL, 'off'), /SERVICE_FORBIDDEN/, 'a service of another business');
        await assert.rejects(setGroup(CUT1, 'days'), /INVALID_RETURN_REMINDER_MODE/);
        await assert.rejects(setGroup(CUT1, 'days', 400), /INVALID_RETURN_REMINDER_MODE/);
        await assert.rejects(setGroup(CUT1, 'off', 30), /INVALID_RETURN_REMINDER_MODE/);
        await assert.rejects(setGroup(CUT1, 'weekly'), /INVALID_RETURN_REMINDER_MODE/);
        await assert.rejects(sql(`update public.services set return_reminder_mode = 'days' where id = '${CUT1}'`), /services_return_reminder_days_check/);

        const p = await user();
        assert.deepEqual(await json(`select public.return_reminders_account('${p}');`), { enabled: true });
        assert.deepEqual(await json(`select public.set_return_reminders_account('${p}', false);`), { enabled: false });
        assert.deepEqual(await json(`select public.set_return_reminders_account('${p}', false);`), { enabled: false });
        assert.deepEqual(await json(`select public.return_reminders_account('${p}');`), { enabled: false });
        assert.deepEqual(await json(`select public.set_return_reminders_account('${p}', true);`), { enabled: true });
        assert.equal(await value(`select count(*) from public.return_reminder_opt_outs where client_id = '${p}'`), '0');
        await assert.rejects(call(`select public.set_return_reminders_account('${p}', null);`), /INVALID_RETURN_REMINDER_ACCOUNT/);

        // Stats: sent in 30 days; booked = a booking (not cancelled) in the business within 7 days after.
        await setNow('2027-03-31 12:00+06');
        const s1 = await user(), s2 = await user(), s3 = await user(), s4 = await user();
        await sent(await visit({ client: s1, at: '2027-01-10 10:00+06' }), '2027-03-10 11:00+06');
        await visit({ client: s1, status: 'confirmed', at: '2027-04-02 10:00+06', created: '2027-03-12 09:00+06' });
        await sent(await visit({ client: s2, at: '2027-01-10 10:00+06' }), '2027-03-10 11:00+06');
        await visit({ client: s2, status: 'confirmed', at: '2027-04-02 10:00+06', created: '2027-03-18 09:00+06' });
        await sent(await visit({ client: s3, at: '2027-01-10 10:00+06' }), '2027-03-10 11:00+06');
        await visit({ client: s3, status: 'cancelled', at: '2027-04-02 10:00+06', created: '2027-03-11 09:00+06' });
        await sent(await visit({ client: s4, at: '2026-12-10 10:00+06' }), '2027-02-20 11:00+06');
        await visit({ client: s4, status: 'confirmed', at: '2027-04-02 10:00+06', created: '2027-02-21 09:00+06' });
        const guestReminded = await visit({ phone: '+996555000401', at: '2027-01-10 10:00+06' });
        await sent(guestReminded, '2027-03-20 11:00+06');
        await visit({ phone: '0555 000 401', status: 'confirmed', source: 'guest', at: '2027-04-02 10:00+06', created: '2027-03-21 09:00+06' });
        await sent(await visit({ client: s1, biz: BIZ2, branch: BR21, staff: ST21, services: [NAIL], at: '2027-01-10 10:00+06' }), '2027-03-10 11:00+06');
        assert.deepEqual(await json(`select public.return_reminder_stats('${BIZ}');`), { sent: 4, booked: 2, days: 30 });
        assert.deepEqual(await json(`select public.return_reminder_stats('${BIZ}', 60);`), { sent: 5, booked: 3, days: 60 });
        await assert.rejects(call(`select public.return_reminder_stats('${BIZ}', 0);`), /INVALID_RETURN_REMINDER_STATS/);
    }

    // ---------------------------------------------------------------- EXPLAIN of the enqueue scan (§13)
    {
        await sql('delete from public.bookings; delete from public.return_reminder_opt_outs;');
        await setNow('2027-03-01 12:00+06');
        await sql(`
insert into auth.users(id) select ('00000000-0000-4000-b000-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 8000) g;
insert into public.bookings(biz_id, branch_id, staff_id, service_id, client_id, client_phone, status, start_at, source)
select z.biz, z.branch, z.staff, z.service,
       case when g % 5 = 0 then null else ('00000000-0000-4000-b000-' || lpad((g % 8000 + 1)::text, 12, '0'))::uuid end,
       case when g % 5 = 0 then '+996555' || lpad((g % 3000)::text, 6, '0') end,
       (case when g % 7 = 0 then 'cancelled' when g % 11 = 0 then 'confirmed' else 'paid' end)::public.booking_status,
       timestamptz '2027-03-01 12:00+06' - make_interval(days => g % 700, hours => g % 9),
       case when g % 10 = 0 then 'guest' else 'web' end
  from generate_series(1, 60000) g
  join (values (0, '${BIZ}'::uuid, '${BR1}'::uuid, '${ST1}'::uuid, '${CUT1}'::uuid), (1, '${BIZ2}', '${BR21}', '${ST21}', '${NAIL}'),
               (2, '${BIZ3}', '${BR31}', '${ST31}', '${SPA}')) z(k, biz, branch, staff, service) on z.k = g % 3;
analyze;`);
        // The live scan (20261226090300): the whole statement, re-arm and insert included, without `into v_count`.
        const file = files[2];
        const start = file.indexOf('    with biz as');
        const end = file.indexOf(' into v_count;', start);
        assert.ok(start > 0 && end > start, 'the enqueue statement is found');
        const statement = file.slice(start, end).replace(/\bv_now\b/g, 'private.return_reminder_now()').replace(/\bp_limit\b/g, '200')
            .replace(/\bp_guest_whatsapp\b/g, 'true');
        // EXPLAIN ANALYZE runs the insert: inside a transaction that is rolled back.
        const started = Date.now();
        const plan = await sql(`begin;
create temp table plan_lines(n serial, line text);
do $plan$ declare r record; begin
    for r in execute $q$explain (analyze, costs off, timing off, summary on) ${statement}$q$ loop
        insert into plan_lines(line) values (r."QUERY PLAN");
    end loop;
end $plan$;
select string_agg(line, E'\\n' order by n) from plan_lines;
rollback;`);
        console.log(`(${Date.now() - started} ms)`);
        console.log('EXPLAIN enqueue_return_reminders candidate scan (60 000 bookings, 3 businesses):');
        console.log(plan);
        const relevant = plan.split('\n').filter((line) => /Seq Scan on bookings/.test(line));
        assert.deepEqual(relevant, [], 'no sequential scan of bookings in the candidate scan');
        const count = await enqueue();
        console.log(`enqueue_return_reminders() on that data queued ${count}`);
    }

    // ---------------------------------------------------------------- cascades, re-run, parity
    {
        await sql(`delete from public.bookings where id in (select booking_id from public.booking_notification_outbox limit 5)`);
        await sql(`delete from auth.users where id in (select client_id from public.bookings where client_id is not null limit 5)`);
        await sql(`delete from public.branches where id = '${BR2}'`);
        const snapshot = `select md5(concat_ws('|',
            (select string_agg(concat_ws(':', booking_id, event_type, status), ',' order by booking_id) from public.booking_notification_outbox),
            (select string_agg(token_hash, ',' order by token_hash) from public.return_reminder_tokens),
            (select string_agg(concat_ws(':', client_id, phone, biz_id), ',' order by id) from public.return_reminder_opt_outs),
            (select string_agg(concat_ws(':', id, return_reminders_enabled, return_reminders_default_days, return_reminders_enabled_at), ',' order by id) from public.businesses),
            (select string_agg(concat_ws(':', id, return_reminder_mode, return_after_days), ',' order by id) from public.services),
            (select count(*) from pg_trigger where tgname in ('businesses_guard_return_reminder_columns', 'services_inherit_return_reminder', 'booking_notification_outbox_redact_return_links'))))`;
        const once = await value(snapshot);
        for (const file of files) await sql(file);
        assert.equal(await value(snapshot), once, 're-running both files changes nothing');
        await sql(`delete from public.businesses where id = '${BIZ}'`);
        assert.equal(await value(`select count(*) from public.bookings where biz_id = '${BIZ}'`), '0');
        await sql('drop table private.rr_clock');
        await assertLiveFunctions(sql, { suite: 'test-return-reminders-db.mjs' });
    }
});
console.log('PASS: return reminders: term (service, business, cleared default, off, min, rhythm), every skip reason at enqueue and send, launch rule and 3-day cap, enqueue window, scan guard, one event per cycle, guests, new cycle, quiet hours and not_due defer (<= 3 days) or end + re-arm, phone-only bookings of an account by verified phone, superseded queued events ignored by throttles, throttles incl. one batch, prepared, links, page read-only, opt-out scopes, redaction, settings, group inheritance, profile switch, stats, grants, guard, cascades, re-run, EXPLAIN');
