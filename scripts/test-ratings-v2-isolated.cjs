// Integration fixture for Ratings v2 (docs/RATINGS_V2.md): a disposable PostgreSQL with the bookable rule
// (20261130090000) applies the four real migrations and shows that
//   20261210090000 public review rating: review_count/review_avg follow reviews of paid bookings of the last
//     365 days (Bayesian mean, NULL below three reviews) for the master, the branch and the business, through
//     the review and booking triggers and the service-only nightly recompute; anon reads the columns; client
//     sessions cannot write them;
//   20261210090100 index fixes: a day without reviews (or clients) leaves that part out instead of scoring 0,
//     a day of new clients scores 50 on loyalty, an empty day has no row, branch days are weighted by
//     clients, the window and weights of rating_biz_config win, no history stays NULL;
//   20261210090200 specialties: keyword backfill, the catalog is readable by anon, update_service_group keeps
//     the group on one specialty (NULL keeps, '' clears, unknown slug refused);
//   20261210090300 rankings: city backfill by coordinates, consent columns are server-only, a finished month
//     is computed and frozen (re-run = frozen, force recomputes), only consenting masters of bookable
//     businesses that did not opt out count, one review per client and month, owner/staff reviews do not
//     count, a group below min_participants is not published, badges show the best place of 12 months;
// and that a re-run of every file changes nothing.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { applyMigrationWhereObjectsExist, assertLiveFunctions, installLiveFunction } = require('./lib/live-schema.cjs');

const migrations = path.join(__dirname, '..', 'supabase', 'migrations');
const read = (file) => fs.readFileSync(path.join(migrations, file), 'utf8').replace(/\r/g, '');
const bookableMigration = read('20261130090000_public_bookable_businesses.sql');
const reviewMigration = read('20261210090000_public_review_rating.sql');
const indexMigration = read('20261210090100_rating_index_fixes.sql');
const specialtyMigration = read('20261210090200_service_specialties.sql');
const rankingMigration = read('20261210090300_staff_rankings.sql');
// Client returning in the ranking score (owner request of 3 December 2026); it redefines compute_staff_rankings.
const returningMigration = read('20261211090000_ranking_returning_clients.sql');
// Guest reviews (docs/REVIEW_REQUESTS.md); it redefines compute_staff_rankings again.
const guestMigration = read('20261212090000_guest_reviews.sql');

const container = `kezek-ratings-v2-${randomUUID()}`;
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

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const fixture = `
create role anon; create role authenticated; create role service_role bypassrls;
create schema private;
create type public.schedule_rule_kind as enum ('weekly', 'date', 'range');
create type public.booking_status as enum ('hold', 'confirmed', 'paid', 'cancelled', 'no_show');

create table public.businesses(id uuid primary key, name text, is_approved boolean default true, tz text default 'Asia/Bishkek', owner_id uuid,
    rating_score numeric(5,2), rating_updated_at timestamptz);
create table public.branches(id uuid primary key, biz_id uuid not null references public.businesses(id), name text, is_active boolean default true,
    lat double precision, lon double precision, rating_score numeric(5,2), rating_updated_at timestamptz);
create table public.branch_working_hours(id uuid primary key default gen_random_uuid(), biz_id uuid not null, branch_id uuid not null references public.branches(id), day_of_week smallint not null);
create table public.services(id uuid primary key default gen_random_uuid(), biz_id uuid not null references public.businesses(id), branch_id uuid not null references public.branches(id),
    name_ru text not null, name_ky text, name_en text, duration_min integer not null default 30, price_from numeric not null default 0, price_to numeric not null default 0,
    active boolean default true, audience text not null default 'all');
create table public.staff(id uuid primary key, biz_id uuid not null references public.businesses(id), branch_id uuid not null references public.branches(id),
    full_name text, phone text, is_active boolean default true, user_id uuid, rating_score numeric(5,2), rating_updated_at timestamptz);
create table public.profiles(id uuid primary key, phone text);
create table public.service_staff(service_id uuid not null references public.services(id) on delete cascade, staff_id uuid not null references public.staff(id), is_active boolean not null default true);
create table public.staff_schedule_versions(id uuid primary key default gen_random_uuid(), staff_id uuid not null, biz_id uuid not null, kind text not null);
create table public.staff_schedule_rules(id uuid primary key default gen_random_uuid(), biz_id uuid not null, staff_id uuid not null,
    kind public.schedule_rule_kind not null, day_of_week smallint, date_on date, date_from date, date_to date, is_active boolean not null default true);
create table public.working_hours(id uuid primary key default gen_random_uuid(), biz_id uuid not null, staff_id uuid not null, day_of_week smallint not null);
create table public.bookings(id uuid primary key default gen_random_uuid(), biz_id uuid, branch_id uuid, service_id uuid references public.services(id) on delete restrict,
    staff_id uuid, client_id uuid, start_at timestamptz not null, status public.booking_status not null, source text not null default 'web');
create table public.booking_services(id uuid primary key default gen_random_uuid(), booking_id uuid not null references public.bookings on delete cascade,
    service_id uuid not null references public.services on delete restrict);
create table public.visit_package_plans(id uuid primary key default gen_random_uuid(), service_id uuid references public.services on delete set null);
create table public.reviews(id uuid primary key default gen_random_uuid(), booking_id uuid not null references public.bookings(id), client_id uuid not null,
    rating smallint not null check (rating between 1 and 5), created_at timestamptz not null default now());
create table public.roles(id uuid primary key default gen_random_uuid(), key text not null unique);
insert into public.roles(key) values ('owner'), ('admin'), ('manager'), ('staff'), ('client'), ('super_admin');
create table public.user_roles(user_id uuid not null, biz_id uuid, role_id uuid not null references public.roles(id));
create table public.staff_shifts(id uuid primary key default gen_random_uuid(), staff_id uuid not null, shift_date date not null, late_minutes integer not null default 0);
create table public.staff_shift_items(id uuid primary key default gen_random_uuid(), booking_id uuid, service_amount numeric);
create table public.rating_global_config(id uuid primary key default gen_random_uuid(), staff_reviews_weight numeric(5,2) not null default 35,
    staff_productivity_weight numeric(5,2) not null default 25, staff_loyalty_weight numeric(5,2) not null default 20, staff_discipline_weight numeric(5,2) not null default 20,
    window_days integer not null default 30, is_active boolean not null default true, valid_from timestamptz not null default now());
create table public.rating_biz_config(id uuid primary key default gen_random_uuid(), biz_id uuid not null, staff_reviews_weight numeric(5,2) not null,
    staff_productivity_weight numeric(5,2) not null, staff_loyalty_weight numeric(5,2) not null, staff_discipline_weight numeric(5,2) not null,
    window_days integer not null, is_active boolean not null default true, valid_from timestamptz not null default now());
create table public.staff_day_metrics(id uuid primary key default gen_random_uuid(), staff_id uuid not null, biz_id uuid not null, branch_id uuid not null, metric_date date not null,
    avg_rating numeric, reviews_count integer not null default 0, clients_count integer not null default 0, revenue numeric not null default 0,
    returning_clients_count integer not null default 0, returning_clients_ratio numeric, late_minutes integer not null default 0, shifts_with_late integer not null default 0,
    total_shifts integer not null default 0, day_score numeric, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique (staff_id, metric_date));
create table public.branch_day_metrics(id uuid primary key default gen_random_uuid(), branch_id uuid not null, biz_id uuid not null, metric_date date not null,
    avg_staff_score numeric, total_clients_count integer not null default 0, total_revenue numeric not null default 0, avg_rating numeric, total_reviews_count integer not null default 0,
    day_score numeric, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique (branch_id, metric_date));
create table public.biz_day_metrics(id uuid primary key default gen_random_uuid(), biz_id uuid not null, metric_date date not null,
    avg_branch_score numeric, total_clients_count integer not null default 0, total_revenue numeric not null default 0, avg_rating numeric, total_reviews_count integer not null default 0,
    day_score numeric, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique (biz_id, metric_date));
insert into public.rating_global_config default values;

-- Client sessions: closed, except column-level SELECT on businesses/staff (20261117150000/170000) and the
-- table-level SELECT and UPDATE of branches; owners may update their staff (RLS here: anyone).
do $$ declare t text; begin
    foreach t in array array['businesses','branches','branch_working_hours','services','staff','service_staff','staff_schedule_versions','staff_schedule_rules',
        'working_hours','bookings','booking_services','visit_package_plans','reviews','user_roles','staff_shifts','staff_shift_items','rating_global_config',
        'rating_biz_config','staff_day_metrics','branch_day_metrics','biz_day_metrics'] loop
        execute format('alter table public.%I enable row level security', t);
        execute format('revoke all on public.%I from public, anon, authenticated', t);
    end loop;
end $$;
create policy biz_public_read on public.businesses for select using (is_approved = true);
create policy staff_public_read on public.staff for select using (is_active);
create policy staff_owner_write on public.staff for all to authenticated using (true) with check (true);
create policy branches_public_read on public.branches for select using (true);
grant select (id, name, is_approved, tz) on table public.businesses to anon, authenticated;
grant select (id, biz_id, branch_id, full_name, is_active) on table public.staff to anon, authenticated;
grant insert, update on table public.staff to authenticated;
grant select on table public.branches to anon, authenticated;
grant all on all tables in schema public to service_role;
grant usage on schema public, private to anon, authenticated, service_role;

alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
alter default privileges for role postgres revoke execute on functions from public;
`;

// Osh, Bishkek and a branch far from both.
const OSH = [40.53, 72.80];
const BISHKEK = [42.87, 74.57];
const NARYN = [41.43, 75.99];

const now = "(now() at time zone 'Asia/Bishkek')";
const prevMonth = `date_trunc('month', ${now} - interval '1 month')::date`;
// A moment inside the previous month (the 10th, noon in Bishkek) and inside the current one.
const inPrevMonth = (day = 10) => `((${prevMonth} + ${day - 1})::timestamp + interval '12 hours') at time zone 'Asia/Bishkek'`;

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

        // Business 1 (Osh): branches 1 (Osh) and 2 (Bishkek); business 2 (far away). Masters 11..13 in business 1.
        await sql(`
            insert into public.businesses(id, name, owner_id) values ('${id(1)}', 'Salon', '${id(9001)}'), ('${id(2)}', 'Far', '${id(9002)}');
            insert into public.branches(id, biz_id, name, lat, lon) values
                ('${id(101)}', '${id(1)}', 'Osh', ${OSH[0]}, ${OSH[1]}), ('${id(102)}', '${id(1)}', 'Bishkek', ${BISHKEK[0]}, ${BISHKEK[1]}),
                ('${id(103)}', '${id(2)}', 'Naryn', ${NARYN[0]}, ${NARYN[1]}), ('${id(104)}', '${id(2)}', 'Nowhere', null, null);
            insert into public.staff(id, biz_id, branch_id, full_name) values
                ('${id(11)}', '${id(1)}', '${id(101)}', 'A'), ('${id(12)}', '${id(1)}', '${id(101)}', 'B'), ('${id(13)}', '${id(1)}', '${id(102)}', 'C');
            insert into public.services(id, biz_id, branch_id, name_ru) values
                ('${id(201)}', '${id(1)}', '${id(101)}', 'Мужская стрижка'), ('${id(202)}', '${id(1)}', '${id(101)}', 'Стрижка бороды и fade'),
                ('${id(203)}', '${id(1)}', '${id(101)}', 'Окрашивание бровей'), ('${id(204)}', '${id(1)}', '${id(101)}', 'Маникюр'),
                ('${id(205)}', '${id(1)}', '${id(101)}', 'Чистка лица'), ('${id(206)}', '${id(1)}', '${id(101)}', 'Массаж спины'),
                ('${id(207)}', '${id(1)}', '${id(101)}', 'Вечерний макияж'), ('${id(208)}', '${id(1)}', '${id(101)}', 'Консультация'),
                ('${id(209)}', '${id(1)}', '${id(102)}', 'Мужская стрижка');`);
        await sql(bookableMigration);

        // ---- 20261210090000: public review rating ----
        await assert.rejects(asRole('anon', 'select review_avg from public.staff'), /does not exist|permission denied/);
        await sql(reviewMigration);

        // Master 11: three paid reviews 5, 5, 4 -> (5*4 + 14) / 8 = 4.25; master 12: two reviews -> NULL.
        const booking = (n, staff, branch, status, start, client = id(5000 + n)) =>
            `insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, client_id, start_at, status)
             values ('${id(n)}', '${id(1)}', '${branch}', '${id(201)}', '${staff}', '${client}', ${start}, '${status}');`;
        await sql([
            booking(301, id(11), id(101), 'paid', "now() - interval '3 days'"),
            booking(302, id(11), id(101), 'paid', "now() - interval '2 days'"),
            booking(303, id(11), id(101), 'paid', "now() - interval '1 day'"),
            booking(304, id(12), id(101), 'paid', "now() - interval '1 day'"),
            booking(305, id(12), id(101), 'paid', "now() - interval '1 day'"),
            booking(306, id(12), id(101), 'confirmed', "now() - interval '1 day'"),
            booking(307, id(13), id(102), 'paid', "now() - interval '400 days'"),
        ].join('\n'));
        const review = (booking, rating, client) => `insert into public.reviews(booking_id, client_id, rating) values ('${id(booking)}', '${client ?? id(5000 + booking)}', ${rating});`;
        await sql([review(301, 5), review(302, 5), review(303, 4), review(304, 5), review(305, 1), review(306, 5), review(307, 5)].join('\n'));
        const rating = (table, rowId) => sql(`select review_count || ':' || coalesce(review_avg::text, 'null') from public.${table} where id = '${rowId}'`);
        assert.equal(await rating('staff', id(11)), '3:4.25');
        assert.equal(await rating('staff', id(12)), '2:null', 'below three reviews: no number; the confirmed booking does not count');
        assert.equal(await rating('staff', id(13)), '0:null', 'a review older than 365 days does not count');
        // Branch 1 and the business: five reviews 5,5,4,5,1 -> (20 + 20) / 10 = 4.00.
        assert.equal(await rating('branches', id(101)), '5:4.00');
        assert.equal(await rating('businesses', id(1)), '5:4.00');
        // A status change of a reviewed booking refreshes; so does an edit and a delete of a review.
        await sql(`update public.bookings set status = 'paid' where id = '${id(306)}'`);
        assert.equal(await rating('staff', id(12)), '3:3.88', '(20 + 11) / 8');
        await sql(`update public.reviews set rating = 5 where booking_id = '${id(305)}'`);
        assert.equal(await rating('staff', id(12)), '3:4.38');
        await sql(`delete from public.reviews where booking_id = '${id(306)}'`);
        assert.equal(await rating('staff', id(12)), '2:null');
        await sql(`update public.bookings set status = 'cancelled' where id = '${id(303)}'`);
        assert.equal(await rating('staff', id(11)), '2:null');
        await sql(`update public.bookings set status = 'paid' where id = '${id(303)}'`);
        // A deleted booking takes its review with it (cascade) and the rating follows.
        await sql(`alter table public.reviews drop constraint reviews_booking_id_fkey;
            alter table public.reviews add constraint reviews_booking_id_fkey foreign key (booking_id) references public.bookings(id) on delete cascade;
            insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, client_id, start_at, status)
                values ('${id(308)}', '${id(1)}', '${id(101)}', '${id(201)}', '${id(11)}', '${id(5308)}', now() - interval '1 day', 'paid');
            insert into public.reviews(booking_id, client_id, rating) values ('${id(308)}', '${id(5308)}', 1);`);
        assert.equal(await rating('staff', id(11)), '4:3.89', '(20 + 15) / 9');
        await sql(`delete from public.bookings where id = '${id(308)}'`);
        assert.equal(await rating('staff', id(11)), '3:4.25');
        // The nightly recompute drops a review that left the window.
        await sql(`alter table public.bookings disable trigger bookings_refresh_review_ratings;
            update public.bookings set start_at = now() - interval '366 days' where id = '${id(301)}';
            alter table public.bookings enable trigger bookings_refresh_review_ratings;`);
        assert.equal(await rating('staff', id(11)), '3:4.25', 'no write, no change');
        await assert.rejects(asRole('anon', 'select public.recompute_review_ratings()'), /permission denied/);
        await assert.rejects(asRole('authenticated', 'select public.recompute_review_ratings()'), /permission denied/);
        assert.equal(await asRole('service_role', 'select public.recompute_review_ratings()'), '3');
        assert.equal(await rating('staff', id(11)), '2:null');
        // Visitors read the columns; client sessions cannot write them.
        assert.equal(await asRole('anon', `select review_count from public.staff where id = '${id(11)}'`), '2');
        assert.equal(await asRole('anon', `select review_count from public.businesses where id = '${id(1)}'`), '4');
        await assert.rejects(asRole('authenticated', `update public.staff set review_count = 99 where id = '${id(11)}'`), /SERVER_ONLY_COLUMN/);
        await asRole('authenticated', `update public.staff set full_name = 'A2' where id = '${id(11)}'`);
        await asRole('authenticated', `insert into public.staff(id, biz_id, branch_id, full_name, review_count, review_avg) values ('${id(14)}', '${id(1)}', '${id(101)}', 'D', 99, 5)`);
        assert.equal(await rating('staff', id(14)), '0:null', 'an insert by a client session gets the defaults');
        for (const fn of ['private.refresh_review_ratings(uuid[], uuid[], uuid[])', 'private.guard_server_only_columns()']) {
            assert.equal(await sql(`select has_function_privilege('anon', '${fn}', 'EXECUTE') or has_function_privilege('authenticated', '${fn}', 'EXECUTE')`), 'f', fn);
        }

        // ---- 20261210090100: internal index ----
        // The rating functions as the chain leaves them: real bodies from this file, grants of 20261119110000.
        await sql(indexMigration);
        await installLiveFunction(sql, 'public.recalculate_ratings_for_date_range(date,date)');
        await applyMigrationWhereObjectsExist(sql, '20261119110000_rating_functions_service_only.sql');
        const day = "((now() at time zone 'Asia/Bishkek')::date - 5)";
        const dayAt = (hour) => `((${day})::timestamp + interval '${hour} hours') at time zone 'Asia/Bishkek'`;
        await sql(`
            insert into public.staff(id, biz_id, branch_id, full_name) values ('${id(21)}', '${id(2)}', '${id(103)}', 'S1'), ('${id(22)}', '${id(2)}', '${id(103)}', 'S2'),
                ('${id(23)}', '${id(2)}', '${id(103)}', 'S3');
            insert into public.services(id, biz_id, branch_id, name_ru) values ('${id(210)}', '${id(2)}', '${id(103)}', 'Стрижка');
            -- S1: a shift on time and two new clients, no reviews. S2: a shift 30 minutes late, no clients.
            insert into public.staff_shifts(staff_id, shift_date, late_minutes) values ('${id(21)}', ${day}, 0), ('${id(22)}', ${day}, 30);
            insert into public.bookings(biz_id, branch_id, service_id, staff_id, client_id, start_at, status) values
                ('${id(2)}', '${id(103)}', '${id(210)}', '${id(21)}', '${id(6001)}', ${dayAt(10)}, 'confirmed'),
                ('${id(2)}', '${id(103)}', '${id(210)}', '${id(21)}', '${id(6002)}', ${dayAt(11)}, 'paid');
            -- S3 had a row from the old formula for a day with nothing.
            insert into public.staff_day_metrics(staff_id, biz_id, branch_id, metric_date, day_score) values ('${id(23)}', '${id(2)}', '${id(103)}', ${day}, 20);`);
        await asRole('service_role', `select public.recalculate_ratings_for_date_range(${day}, ${day})`);
        const dayScore = (staff) => sql(`select coalesce(day_score::text, 'null') from public.staff_day_metrics where staff_id = '${staff}' and metric_date = ${day}`);
        // (20*25 + 50*20 + 100*20) / 65: reviews left out, loyalty 50 for new clients.
        assert.equal(await dayScore(id(21)), '53.85');
        // (0*25 + 60*20) / 45: reviews and loyalty left out (no clients); discipline 100 - 10 - 30.
        assert.equal(await dayScore(id(22)), '26.67');
        assert.equal(await dayScore(id(23)), '', 'a day without shifts, clients and reviews has no row');
        assert.equal(await sql(`select avg_rating is null from public.staff_day_metrics where staff_id = '${id(21)}' and metric_date = ${day}`), 't');
        // The branch day is weighted by clients: (53.85*2 + 26.67*1) / 3.
        assert.equal(await sql(`select day_score from public.branch_day_metrics where branch_id = '${id(103)}' and metric_date = ${day}`), '44.79');
        assert.equal(await sql(`select day_score from public.biz_day_metrics where biz_id = '${id(2)}' and metric_date = ${day}`), '44.79');
        assert.equal(await sql(`select count(*) from public.branch_day_metrics where branch_id = '${id(104)}'`), '0', 'a branch without master days has no row');
        // A returning client (came 100 days before) counts; one from 200 days before does not.
        await sql(`insert into public.bookings(biz_id, branch_id, service_id, staff_id, client_id, start_at, status) values
                ('${id(2)}', '${id(103)}', '${id(210)}', '${id(21)}', '${id(6001)}', ${dayAt(10)} - interval '100 days', 'paid'),
                ('${id(2)}', '${id(103)}', '${id(210)}', '${id(21)}', '${id(6002)}', ${dayAt(10)} - interval '200 days', 'paid');`);
        await asRole('service_role', `select public.calculate_staff_day_metrics('${id(21)}', ${day})`);
        assert.equal(await sql(`select returning_clients_count || ':' || round(returning_clients_ratio) from public.staff_day_metrics where staff_id = '${id(21)}' and metric_date = ${day}`), '1:50');
        // A review of the day brings the reviews part back: (100*35 + 20*25 + 50*20 + 100*20) / 100.
        await sql(`insert into public.reviews(booking_id, client_id, rating) select id, client_id, 5 from public.bookings where staff_id = '${id(21)}' and start_at = ${dayAt(11)}`);
        await asRole('service_role', `select public.calculate_staff_day_metrics('${id(21)}', ${day})`);
        assert.equal(await dayScore(id(21)), '70.00');
        // Aggregates: the window of rating_biz_config wins; no history stays NULL instead of 50.
        await asRole('service_role', `select public.update_all_aggregated_ratings()`);
        assert.equal(await sql(`select rating_score from public.staff where id = '${id(21)}'`), '70.00');
        assert.equal(await sql(`select coalesce(rating_score::text, 'null') from public.staff where id = '${id(23)}'`), 'null');
        assert.equal(await sql(`select coalesce(rating_score::text, 'null') from public.branches where id = '${id(104)}'`), 'null');
        await sql(`insert into public.rating_biz_config(biz_id, staff_reviews_weight, staff_productivity_weight, staff_loyalty_weight, staff_discipline_weight, window_days)
            values ('${id(2)}', 0, 0, 0, 100, 3)`);
        await sql(`update public.staff set rating_score = null where id = '${id(21)}'`);
        assert.equal(await asRole('service_role', `select coalesce(public.calculate_staff_rating('${id(21)}')::text, 'null')`), 'null', 'the 5-day-old metric is outside the 3-day window');
        // The business's weights win in the day: discipline only.
        await asRole('service_role', `select public.calculate_staff_day_metrics('${id(22)}', ${day})`);
        assert.equal(await dayScore(id(22)), '60.00');
        await assert.rejects(asRole('anon', `select public.calculate_staff_rating('${id(21)}')`), /permission denied/);

        // ---- 20261231250000: a day of finance off has no shift to be late for, so no discipline part ----
        await sql(`create table public.business_finance_off_periods(id uuid primary key default gen_random_uuid(), biz_id uuid not null, off_from timestamptz not null, off_to timestamptz);
            grant select on public.business_finance_off_periods to service_role;`);
        await installLiveFunction(sql, 'public.calculate_staff_day_metrics(uuid,date)');
        // Back to the default weights; S3 serves one new client and opens no shift.
        await sql(`delete from public.rating_biz_config where biz_id = '${id(2)}';
            insert into public.bookings(biz_id, branch_id, service_id, staff_id, client_id, start_at, status) values
                ('${id(2)}', '${id(103)}', '${id(210)}', '${id(23)}', '${id(6003)}', ${dayAt(12)}, 'paid');`);
        const financeDay = async (staff) => {
            await asRole('service_role', `select public.calculate_staff_day_metrics('${staff}', ${day})`);
            return dayScore(staff);
        };
        // (10*25 + 50*20 + 100*20) / 65: with finance on nothing changes.
        assert.equal(await financeDay(id(23)), '50.00');
        await sql(`insert into public.business_finance_off_periods(biz_id, off_from, off_to) values ('${id(2)}', ${dayAt(0)}, ${dayAt(0)} + interval '1 day')`);
        // (10*25 + 50*20) / 45: no free 100 for discipline.
        assert.equal(await financeDay(id(23)), '27.78');
        // A shift of that day (before the switch) still counts: S2 was 30 minutes late.
        assert.equal(await financeDay(id(22)), '26.67');

        // ---- 20261210090200: specialties ----
        await sql(specialtyMigration);
        const specialtyOf = (service) => sql(`select coalesce(sp.slug, 'null') from public.services s left join public.specialties sp on sp.id = s.specialty_id where s.id = '${service}'`);
        assert.deepEqual(await Promise.all([201, 202, 203, 204, 205, 206, 207, 208].map((n) => specialtyOf(id(n)))),
            ['hair', 'barber', 'brows_lashes', 'nails', 'cosmetology', 'massage', 'makeup', 'null']);
        assert.equal(await asRole('anon', `select string_agg(slug, ',' order by sort) from public.specialties`),
            'hair,barber,nails,brows_lashes,cosmetology,massage,makeup,other');
        await assert.rejects(asRole('anon', `insert into public.specialties(slug, name_ru, name_ky, name_en) values ('x', 'x', 'x', 'x')`), /permission denied/);
        const groupCall = (specialty) => `set role service_role; select public.update_service_group('${id(1)}', '${id(201)}',
            array['${id(101)}', '${id(102)}']::uuid[], 'Мужская стрижка', null, null, 30, 0, 0, true, null${specialty === undefined ? '' : `, ${specialty}`})`;
        await sql(groupCall(`'barber'`));
        assert.equal(await specialtyOf(id(201)), 'barber');
        assert.equal(await specialtyOf(id(209)), 'barber', 'the copy in the other branch follows the group');
        await sql(groupCall());
        assert.equal(await specialtyOf(id(209)), 'barber', 'left out = kept');
        await sql(groupCall(`''`));
        assert.equal(await specialtyOf(id(209)), 'null', 'empty = cleared');
        await assert.rejects(sql(groupCall(`'astronaut'`)), /INVALID_SPECIALTY/);
        await sql(groupCall(`'barber'`));
        assert.equal(await sql(`select count(*) from pg_proc where proname = 'update_service_group'`), '1', 'the old signature is dropped');
        assert.equal(await sql(`select string_agg(r || '=' || has_function_privilege(r, 'public.update_service_group(uuid, uuid, uuid[], text, text, text, integer, numeric, numeric, boolean, text, text)', 'EXECUTE'), ',' order by r)
            from unnest(array['anon','authenticated','service_role']) r`), 'anon=false,authenticated=false,service_role=true');

        // ---- 20261210090300: rankings ----
        await sql(rankingMigration);
        await sql(returningMigration);
        assert.equal(await sql(`select returning_weight from public.ranking_config`), '0.20');
        assert.equal(await sql(`select string_agg(name || '=' || coalesce(city, 'null'), ',' order by name) from public.branches`),
            'Bishkek=bishkek,Naryn=other,Nowhere=null,Osh=osh');
        await assert.rejects(sql(`update public.branches set city = 'tokyo' where id = '${id(101)}'`), /branches_city_check/);
        await assert.rejects(asRole('authenticated', `update public.staff set ranking_opt_in = true where id = '${id(11)}'`), /SERVER_ONLY_COLUMN/);
        for (const role of ['anon', 'authenticated']) {
            for (const table of ['ranking_config', 'staff_ranking_periods', 'staff_ranking_groups', 'staff_rankings']) {
                await assert.rejects(asRole(role, `select * from public.${table}`), /permission denied/, `${role} ${table}`);
            }
            await assert.rejects(asRole(role, `select public.compute_staff_rankings('month', ${prevMonth})`), /permission denied/);
        }

        // Osh barbers of the previous month: masters 41..46 (business 3, bookable), each with paid bookings of
        // the barber service and reviews. Master 47 did not consent; master 48 is in business 4, which opted out.
        await sql(`
            insert into public.businesses(id, name, owner_id) values ('${id(3)}', 'Barbershop', '${id(9003)}'), ('${id(4)}', 'Hidden', '${id(9004)}');
            insert into public.branches(id, biz_id, name, lat, lon) values ('${id(131)}', '${id(3)}', 'Osh', ${OSH[0]}, ${OSH[1]}), ('${id(141)}', '${id(4)}', 'Osh', ${OSH[0]}, ${OSH[1]});
            update public.branches set city = 'osh' where id in ('${id(131)}', '${id(141)}');
            insert into public.services(id, biz_id, branch_id, name_ru, specialty_id) select x.id, x.biz, x.branch, 'Fade', (select id from public.specialties where slug = 'barber')
                from (values ('${id(231)}'::uuid, '${id(3)}'::uuid, '${id(131)}'::uuid), ('${id(241)}'::uuid, '${id(4)}'::uuid, '${id(141)}'::uuid)) x(id, biz, branch);
            insert into public.staff(id, biz_id, branch_id, full_name, ranking_opt_in) select
                ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, case when n = 48 then '${id(4)}'::uuid else '${id(3)}'::uuid end,
                case when n = 48 then '${id(141)}'::uuid else '${id(131)}'::uuid end, 'M' || n, n <> 47
              from generate_series(41, 48) n;
            update public.businesses set ranking_opt_out = true where id = '${id(4)}';
            insert into public.branch_working_hours(biz_id, branch_id, day_of_week) values ('${id(3)}', '${id(131)}', 1), ('${id(4)}', '${id(141)}', 1);
            insert into public.staff_schedule_rules(biz_id, staff_id, kind, day_of_week) select biz_id, id, 'weekly', 1 from public.staff where id in (
                select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid from generate_series(41, 48) n);
            insert into public.service_staff(service_id, staff_id) select case when n = 48 then '${id(241)}'::uuid else '${id(231)}'::uuid end,
                ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid from generate_series(41, 48) n;`);
        assert.ok((await asRole('anon', 'select array_to_string(public.public_bookable_business_ids(), \',\')')).includes(id(3)));
        // Master n gets six reviews from six clients: n-40 of them 5 stars, the rest 4 (41: one 5, 46: six 5).
        const reviewsSql = [];
        for (let n = 41; n <= 48; n += 1) {
            for (let k = 1; k <= 6; k += 1) {
                const b = id(10000 + n * 100 + k);
                const biz = n === 48 ? id(4) : id(3);
                const branch = n === 48 ? id(141) : id(131);
                const service = n === 48 ? id(241) : id(231);
                const stars = k <= n - 40 ? 5 : 4;
                reviewsSql.push(`insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, client_id, start_at, status)
                    values ('${b}', '${biz}', '${branch}', '${service}', '${id(n)}', '${id(20000 + n * 100 + k)}', ${inPrevMonth(k)} - interval '1 hour', 'paid');`);
                reviewsSql.push(`insert into public.reviews(booking_id, client_id, rating, created_at) values ('${b}', '${id(20000 + n * 100 + k)}', ${stars}, ${inPrevMonth(k)});`);
            }
        }
        // Master 41 also gets: a second review of the same client in the month (only the latest counts), a review by
        // the business owner and one by a member of the business (both ignored).
        reviewsSql.push(`insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, client_id, start_at, status) values
            ('${id(31001)}', '${id(3)}', '${id(131)}', '${id(231)}', '${id(41)}', '${id(24101)}', ${inPrevMonth(20)} - interval '1 hour', 'paid'),
            ('${id(31002)}', '${id(3)}', '${id(131)}', '${id(231)}', '${id(41)}', '${id(9003)}', ${inPrevMonth(20)} - interval '1 hour', 'paid'),
            ('${id(31003)}', '${id(3)}', '${id(131)}', '${id(231)}', '${id(41)}', '${id(9100)}', ${inPrevMonth(20)} - interval '1 hour', 'paid');
            insert into public.user_roles(user_id, biz_id, role_id) select '${id(9100)}', '${id(3)}', id from public.roles where key = 'manager';
            -- A real client with a client role row of the business (desk bookings, an ex-master): still counted.
            insert into public.user_roles(user_id, biz_id, role_id) select '${id(24201)}', '${id(3)}', id from public.roles where key = 'client';
            insert into public.reviews(booking_id, client_id, rating, created_at) values
                ('${id(31001)}', '${id(24101)}', 1, ${inPrevMonth(20)}), ('${id(31002)}', '${id(9003)}', 5, ${inPrevMonth(20)}),
                ('${id(31003)}', '${id(9100)}', 5, ${inPrevMonth(20)});`);
        await sql(reviewsSql.join('\n'));

        const compute = (args) => asRole('service_role', `select public.compute_staff_rankings(${args})`);
        await assert.rejects(compute(`'month', date_trunc('month', ${now})::date`), /RANKING_PERIOD_NOT_FINISHED/);
        await assert.rejects(compute(`'month', ${prevMonth} + 1`), /INVALID_RANKING_PERIOD/);
        await assert.rejects(compute(`'week', ${prevMonth}`), /INVALID_RANKING_PERIOD/);
        // ranking_config.starts_from: a month before it and a year ending on or before it are not computed
        // (nothing is stored) unless forced.
        assert.equal(await sql(`select starts_from from public.ranking_config`), '2026-12-01');
        await sql(`update public.ranking_config set starts_from = (${prevMonth} + interval '1 month')::date`);
        const early = JSON.parse(await compute(`'month', ${prevMonth}`));
        assert.equal(early.status, 'not_started');
        const earlyYear = JSON.parse(await compute(`'year', date_trunc('year', ${prevMonth} - interval '1 year')::date`));
        assert.equal(earlyYear.status, 'not_started');
        assert.equal(await sql(`select count(*) from public.staff_ranking_periods`), '0');
        await sql(`update public.ranking_config set starts_from = date '2000-01-01'`);
        const first = JSON.parse(await compute(`'month', ${prevMonth}`));
        assert.equal(first.status, 'computed');
        const top = () => sql(`select string_agg(right(staff_id::text, 2) || '#' || place || '=' || score || '/' || reviews_count, ',' order by place)
            from public.staff_rankings where period_kind = 'month' and period_start = ${prevMonth}`);
        // 41..46 consent (6 participants >= 5): 46 (six 5s) first. m = mean of all 36 counted reviews.
        // Master 41: its first client's review is replaced by the later 1 star; owner and member reviews ignored.
        const ranking = await top();
        assert.match(ranking, /^46#1=.*,45#2=.*,44#3=.*,43#4=.*,42#5=.*,41#6=.*\/6$/);
        assert.ok(!ranking.includes('47#') && !ranking.includes('48#'), 'no consent / opted-out business');
        assert.equal(await sql(`select participants || ':' || reviews_count || ':' || published from public.staff_ranking_groups
            where period_kind = 'month' and period_start = ${prevMonth} and city = 'osh'`), '6:36:true');
        // m = (5*(1+2+3+4+5+6) - 1 [41's first client replaced 5 by 1] + 4*(5+4+3+2+1+0)) / 36 = (105 - 4 + 60) / 36.
        // Score = 0.8·review + 0.2·(1 + 4·smoothed returning share). Only 41's client 24101 came twice in the
        // period (the owner's and the manager's own visits do not count): m_r = 1/36; 46 has 0 of 6.
        assert.equal(await sql(`select score from public.staff_rankings where staff_id = '${id(46)}'`),
            await sql(`select round(0.8 * ((5 * (161.0 / 36) + 30) / 11) + 0.2 * (1 + 4 * ((10 * (1.0 / 36)) / 16)), 3)`));
        assert.equal(await sql(`select string_agg(right(staff_id::text, 2) || '=' || returning_count || '/' || clients_count || ':' || coalesce(returning_share::text, 'null'), ',' order by place)
            from public.staff_rankings where period_kind = 'month' and period_start = ${prevMonth}`),
            '46=0/6:0.0000,45=0/6:0.0000,44=0/6:0.0000,43=0/6:0.0000,42=0/6:0.0000,41=1/6:0.1667');
        // A forced recompute with unchanged places keeps notified_at: nobody is told twice.
        await sql(`update public.staff_rankings set notified_at = timestamptz '2026-01-02 03:00+00'`);
        await compute(`'month', ${prevMonth}, true`);
        assert.equal(await top(), ranking);
        assert.equal(await sql(`select count(*) filter (where notified_at = timestamptz '2026-01-02 03:00+00') || '/' || count(*) from public.staff_rankings`), '6/6');
        // Frozen: a second run changes nothing, even after new data.
        await sql(`update public.reviews set rating = 1 where booking_id in (select id from public.bookings where staff_id = '${id(46)}')`);
        const again = JSON.parse(await compute(`'month', ${prevMonth}`));
        assert.equal(again.status, 'frozen');
        assert.equal(await top(), ranking);
        // The super-admin's force recomputes: 46 drops to the end.
        const forced = JSON.parse(await compute(`'month', ${prevMonth}, true, '${id(9999)}'`));
        assert.equal(forced.status, 'computed');
        assert.match(await top(), /46#6=/);
        // Every place moved, so every row is new and will be notified.
        assert.equal(await sql(`select count(*) from public.staff_rankings where notified_at is not null`), '0');
        assert.equal(await sql(`select computed_by from public.staff_ranking_periods where period_kind = 'month' and period_start = ${prevMonth}`), id(9999));
        // Below min_participants the group is stored but not published.
        await sql(`update public.ranking_config set min_participants = 7`);
        await compute(`'month', ${prevMonth}, true`);
        assert.equal(await sql(`select participants || ':' || published from public.staff_ranking_groups where period_kind = 'month' and period_start = ${prevMonth}`), '6:false');
        assert.equal(await sql(`select count(*) from public.staff_rankings where period_kind = 'month' and period_start = ${prevMonth}`), '0');
        await sql(`update public.ranking_config set min_participants = 5`);
        await sql(`update public.reviews set rating = 5 where booking_id in (select id from public.bookings where staff_id = '${id(46)}')`);
        await compute(`'month', ${prevMonth}, true`);

        // Badges: public, the best place of the last 12 months, only while the master consents.
        const badges = (ids) => asRole('anon', `select string_agg(right(staff_id::text, 2) || '#' || place || ':' || period_kind || ':' || city || ':' || specialty, ',' order by place)
            from public.staff_ranking_badges(array[${ids.map((x) => `'${id(x)}'`).join(',')}]::uuid[])`);
        assert.equal(await badges([46, 44, 11]), '46#1:month:osh:barber,44#3:month:osh:barber');
        await sql(`update public.staff set ranking_opt_in = false where id = '${id(46)}'`);
        assert.equal(await badges([46, 44]), '44#3:month:osh:barber');
        await sql(`update public.businesses set ranking_opt_out = true where id = '${id(3)}'`);
        assert.equal(await badges([44]), '');
        await sql(`update public.businesses set ranking_opt_out = false where id = '${id(3)}'; update public.staff set ranking_opt_in = true where id = '${id(46)}'`);
        assert.equal(await sql(`select string_agg(r || '=' || has_function_privilege(r, 'public.staff_ranking_badges(uuid[])', 'EXECUTE'), ',' order by r)
            from unnest(array['anon','authenticated','service_role']) r`), 'anon=true,authenticated=true,service_role=true');
        assert.equal(await sql(`select string_agg(r || '=' || has_function_privilege(r, 'public.compute_staff_rankings(text, date, boolean, uuid)', 'EXECUTE'), ',' order by r)
            from unnest(array['anon','authenticated','service_role']) r`), 'anon=false,authenticated=false,service_role=true');

        // Returning in the score. Weight 0: the score is the review score and the order is the old one.
        await sql(`update public.ranking_config set returning_weight = 0`);
        await compute(`'month', ${prevMonth}, true`);
        assert.match(await top(), /^46#1=.*,45#2=.*,44#3=.*,43#4=.*,42#5=.*,41#6=/);
        assert.equal(await sql(`select score from public.staff_rankings where staff_id = '${id(46)}'`),
            await sql(`select round((5 * (161.0 / 36) + 30) / 11, 3)`));
        // Every client of 43 visited 43 in the 365 days before (returning via an earlier visit), one of 44 too;
        // a visit 400 days before does not count. Weight 0.2 again.
        await sql(`insert into public.bookings(biz_id, branch_id, service_id, staff_id, client_id, start_at, status)
            select '${id(3)}', '${id(131)}', '${id(231)}', '${id(43)}', ('00000000-0000-4000-8000-' || lpad((20000 + 43 * 100 + k)::text, 12, '0'))::uuid,
                   ${inPrevMonth(1)} - interval '100 days', 'paid' from generate_series(1, 6) k;
            insert into public.bookings(biz_id, branch_id, service_id, staff_id, client_id, start_at, status) values
                ('${id(3)}', '${id(131)}', '${id(231)}', '${id(44)}', '${id(24401)}', ${inPrevMonth(1)} - interval '200 days', 'paid'),
                ('${id(3)}', '${id(131)}', '${id(231)}', '${id(45)}', '${id(24501)}', ${inPrevMonth(1)} - interval '400 days', 'paid');
            update public.ranking_config set returning_weight = 0.2;`);
        await compute(`'month', ${prevMonth}, true`);
        assert.equal(await sql(`select string_agg(right(staff_id::text, 2) || '=' || returning_count || '/' || clients_count, ',' order by staff_id)
            from public.staff_rankings where period_kind = 'month' and period_start = ${prevMonth}`), '41=1/6,42=0/6,43=6/6,44=1/6,45=0/6,46=0/6');
        // Smoothing: 43's raw share 1.0 counts as (10·m_r + 6) / 16 with m_r = 8/36, not as 1.0; it still
        // lifts 43 (review rank 4) to the first place.
        assert.equal(await sql(`select score from public.staff_rankings where staff_id = '${id(43)}'`),
            await sql(`select round(0.8 * ((5 * (161.0 / 36) + 27) / 11) + 0.2 * (1 + 4 * ((10 * (8.0 / 36) + 6) / 16)), 3)`));
        assert.match(await top(), /^43#1=.*,46#2=.*,45#3=.*,44#4=.*,42#5=.*,41#6=/);
        assert.equal(await sql(`select config->>'returning_weight' from public.staff_ranking_periods where period_kind = 'month' and period_start = ${prevMonth}`), '0.20');
        await assert.rejects(sql(`update public.ranking_config set returning_weight = 0.6`), /ranking_config_returning_weight_check/);

        // Guest reviews (20261212090000): the author of a review without an account is its phone, so a guest
        // counts once per master and month; a guest review from a team phone (here the master's card) does not count,
        // nor one of a booking the business typed at the desk (source 'web'): only online guest bookings (source 'guest').
        await installLiveFunction(sql, 'public.normalize_booking_phone(text)');
        await installLiveFunction(sql, 'public.reviews_set_client_id()');
        await sql(guestMigration);
        const groupReviews = () => sql(`select reviews_count from public.staff_ranking_groups where period_kind = 'month' and period_start = ${prevMonth} and city = 'osh'`);
        const reviewsBefore = Number(await groupReviews());
        const publicBefore = Number(await sql(`select review_count from public.staff where id = '${id(42)}'`));
        await sql(`update public.staff set phone = '0555 900 042' where id = '${id(42)}';
            insert into public.bookings(id, biz_id, branch_id, service_id, staff_id, client_id, start_at, status, source)
            select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, '${id(3)}', '${id(131)}', '${id(231)}', '${id(42)}', null,
                   ${inPrevMonth(21)} - interval '1 hour', 'paid', case when n = 32005 then 'web' else 'guest' end from generate_series(32001, 32005) n;
            insert into public.reviews(booking_id, client_id, guest_phone, rating, created_at) values
                ('${id(32001)}', null, '+996555700001', 5, ${inPrevMonth(21)}), ('${id(32002)}', null, '+996555700001', 5, ${inPrevMonth(22)}),
                ('${id(32003)}', null, '+996555700002', 5, ${inPrevMonth(21)}), ('${id(32004)}', null, '+996555900042', 5, ${inPrevMonth(21)}),
                ('${id(32005)}', null, '+996555700003', 5, ${inPrevMonth(21)});`);
        await assert.rejects(sql(`insert into public.reviews(booking_id, client_id, rating) values ('${id(32001)}', null, 5)`), /reviews_author_check|duplicate key/);
        await compute(`'month', ${prevMonth}, true`);
        assert.equal(await sql(`select reviews_count from public.staff_rankings where staff_id = '${id(42)}' and period_kind = 'month' and period_start = ${prevMonth}`), '8',
            'two online guests (one of them twice) count twice; the master card phone and the desk booking do not');
        assert.equal(Number(await groupReviews()), reviewsBefore + 2);
        assert.equal(await sql(`select clients_count from public.staff_rankings where staff_id = '${id(42)}' and period_kind = 'month' and period_start = ${prevMonth}`), '6',
            'the returning part still counts accounts only');
        // The public review rating counts guest reviews by booking (the master's last 365 days).
        // The desk guest review is public (review_avg) even though the rankings leave it out.
        assert.equal(Number(await sql(`select review_count from public.staff where id = '${id(42)}'`)), publicBefore + 5);

        // Re-running every file changes nothing.
        const state = () => sql(`select md5(concat_ws('|',
            (select string_agg(concat_ws(':', id, review_count, review_avg, rating_score, ranking_opt_in), ',' order by id) from public.staff),
            (select string_agg(concat_ws(':', id, review_count, review_avg, city), ',' order by id) from public.branches),
            (select string_agg(concat_ws(':', id, specialty_id), ',' order by id) from public.services),
            (select string_agg(concat_ws(':', staff_id, place, score), ',' order by staff_id) from public.staff_rankings),
            (select string_agg(concat_ws(':', slug, name_ru), ',' order by slug) from public.specialties)))`);
        const before = await state();
        await sql(reviewMigration);
        await sql(indexMigration);
        await sql(specialtyMigration);
        await sql(rankingMigration);
        await sql(returningMigration);
        await sql(guestMigration);
        assert.equal(await state(), before);

        // The second run of 20261210090100 put its own body back; 20261231250000 is the later one.
        await installLiveFunction(sql, 'public.calculate_staff_day_metrics(uuid,date)');
        await assertLiveFunctions(sql, { suite: 'test-ratings-v2-isolated.cjs' });
        console.log('Ratings v2: public review rating (Bayesian, NULL below 3, triggers and nightly recompute), fixed internal index, specialties per service group, city backfill, frozen monthly rankings with consent and badges; re-run is a no-op.');
    } finally {
        if (created) await docker(['rm', '-f', container]).catch(() => {});
    }
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
