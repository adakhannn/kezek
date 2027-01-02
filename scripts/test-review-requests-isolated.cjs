// Integration fixture for the review requests after a visit (docs/REVIEW_REQUESTS.md): a disposable
// PostgreSQL applies the real outbox chain (20261110090000 .. 20261125170000, as
// test-booking-notification-outbox-isolated.cjs does), the closed default privileges, then
//   20261212090000 guest reviews: a review of a guest booking (guest_phone, no account), the author check;
//   20261212090100 review requests: the paid trigger and its send time (2 h after the visit, out of the quiet
//     hours 22:00-09:00 of the business zone), every skip reason at enqueue and at send (visit_too_old too),
//     the 7-day rule and its send-time order in one worker batch, the quiet-hours deferral of a late claim,
//     the WhatsApp quota rule, the redaction of the raw link in the delivery payloads when the event ends,
//     the reminder 24 h after a sent request, links (hash only, 14 days, 5 per booking, single use), the page,
//     the review by link for an account and a guest, «Больше не присылать», the cabinet numbers, the column
//     guard and the ACL;
// and that a re-run of both files changes nothing. Synthetic data only; no network, no provider calls.
const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { randomUUID, randomBytes } = require('node:crypto');
const assert = require('node:assert/strict');
const path = require('node:path');
const { POSTGRES_IMAGE } = require('./lib/isolated-postgres.cjs');
const { applyMigrationFunctionsWhereExist, applyTeamDeliveryRecipients, assertLiveFunctions, installLiveFunction, SUPABASE_DEFAULT_PRIVILEGES } = require('./lib/live-schema.cjs');

const root = path.resolve(__dirname, '..');
const migration = file => readFileSync(path.join(root, 'supabase/migrations', file), 'utf8');
const name = 'kezek-review-requests-' + randomUUID();
const run = (args, input, allowError = false) => {
    const result = spawnSync('docker', args, { input, encoding: 'utf8' });
    if (!allowError && result.status !== 0) throw new Error(result.stderr || result.stdout);
    return result;
};
const psql = ['exec', '-i', name, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres'];
const sql = text => run(psql, text).stdout.trim();
const call = statement => sql('set role service_role; ' + statement);
const failure = (statement, pattern) => {
    const result = run(psql, statement, true);
    assert.notEqual(result.status, 0, statement);
    assert.match(result.stderr, pattern);
};
const lit = value => (value === null || value === undefined ? 'null' : "'" + String(value).replaceAll("'", "''") + "'");
const hash = () => randomBytes(32).toString('hex');

const [B1, B2] = [randomUUID(), randomUUID()];
const [OWNER1, OWNER2, MASTER_USER, MANAGER] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
const places = {};

const fixture = `
create role anon; create role authenticated; create role service_role bypassrls;
${SUPABASE_DEFAULT_PRIVILEGES}
create schema private; create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub', '')::uuid $$;
grant usage on schema auth, public to anon, authenticated, service_role;
create type public.booking_status as enum ('hold', 'confirmed', 'paid', 'cancelled', 'no_show');
create table public.roles(id uuid primary key default gen_random_uuid(), key text not null unique);
insert into public.roles(key) values ('owner'), ('admin'), ('staff'), ('client');
create table public.user_roles(user_id uuid not null, biz_id uuid, role_id uuid not null references public.roles(id));
create table public.profiles(id uuid primary key, phone text);
create table public.businesses(id uuid primary key, name text not null, tz text not null default 'Asia/Bishkek', owner_id uuid);
create table public.branches(id uuid primary key, biz_id uuid not null references public.businesses(id), name text);
create table public.staff(id uuid primary key, biz_id uuid not null references public.businesses(id), full_name text, phone text, user_id uuid);
create table public.services(id uuid primary key, biz_id uuid not null references public.businesses(id), name_ru text not null, name_ky text, name_en text);
create table public.bookings(id uuid primary key default gen_random_uuid(), status public.booking_status not null,
    start_at timestamptz not null, end_at timestamptz not null, staff_id uuid, branch_id uuid, biz_id uuid references public.businesses(id),
    service_id uuid, client_id uuid, client_phone text, source text, created_at timestamptz not null default now());
create table public.walk_in_queue_entries(id uuid primary key default gen_random_uuid(), booking_id uuid, status text not null);
create table public.reviews(id uuid primary key default gen_random_uuid(), booking_id uuid not null unique references public.bookings(id) on delete cascade,
    client_id uuid not null, rating smallint not null check (rating between 1 and 5), comment text,
    created_at timestamptz not null default now(), updated_at timestamptz not null default now());
-- compute_staff_rankings (redefined by 20261212090000) declares a variable of this row type.
create table public.ranking_config(id integer primary key);
grant select, insert, update on public.businesses to authenticated;
grant select, insert, update on public.reviews to authenticated;
`;

(async () => {
    try {
        run(['image', 'inspect', POSTGRES_IMAGE]);
        run(['run', '-d', '--name', name, '--network', 'none', '--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', POSTGRES_IMAGE]);
        let ready = false;
        for (let i = 0; i < 120; i++) {
            if (run(['exec', name, 'cat', '/proc/1/comm'], undefined, true).stdout.trim() === 'postgres'
                && run(['exec', name, 'pg_isready', '-U', 'postgres'], undefined, true).status === 0) { ready = true; break; }
            await new Promise(resolve => setTimeout(resolve, 250));
        }
        assert(ready, 'PostgreSQL did not start');
        sql(fixture);

        // The outbox as production has it.
        sql(migration('20261110090000_booking_notification_outbox.sql'));
        sql(migration('20261110125000_booking_outbox_throughput.sql'));
        sql("create schema cron; create function cron.schedule(text,text,text) returns bigint language sql as 'select 1::bigint';");
        sql(migration('20261119020000_dead_functions_and_cleanup_jobs.sql'));
        sql(migration('20261125120000_booking_outbox_health_window.sql'));
        sql(migration('20261125160000_booking_reminders.sql'));
        sql(migration('20261125170000_push_tokens.sql'));
        // Dependencies at their live definitions, then the closed defaults of 20261119030000 for later files.
        await installLiveFunction(sql, 'public.normalize_booking_phone(text)');
        await installLiveFunction(sql, 'private.guard_server_only_columns()');
        await installLiveFunction(sql, 'public.reviews_set_client_id()');
        sql(`create trigger trg_reviews_set_client_id before insert or update on public.reviews for each row execute function public.reviews_set_client_id();
            alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
            alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
            alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
            alter default privileges for role postgres revoke execute on functions from public;`);

        // ---- 20261212090000: guest reviews ----
        sql(migration('20261212090000_guest_reviews.sql'));
        sql(migration('20261212090100_review_requests.sql'));
        // 20261226090600: business refusals are PT409, not 40001 (PostgREST re-runs a 40001 transaction without end).
        applyMigrationFunctionsWhereExist(sql, '20261226090600_business_refusals_not_retryable.sql');
        applyTeamDeliveryRecipients(sql);
        // 20261231330000: the team rules without the retired role manager.
        applyMigrationFunctionsWhereExist(sql, '20261231330000_retire_manager_role_rights.sql');
        // 20261231520000 (audit A11 step 2): the functions without the retired keys admin and manager (bodies unchecked, as for
        // applyTeamDeliveryRecipients: the suite has no branch_admins).
        applyMigrationFunctionsWhereExist((text) => sql(`set check_function_bodies = off;\n${text}`), '20261231520000_retire_admin_manager_functions.sql');
        // 20270102130000: a visit that has begun may be reviewed before «Выполнено», and then it is neither «Не пришёл» nor cancelled.
        for (const signature of ['private.visit_reviewable(public.bookings)', 'public.visit_can_be_reviewed(uuid)', 'private.booking_has_review_guard()', 'private.review_request_booking(text,boolean)']) await installLiveFunction(sql, signature);
        sql(`create trigger booking_has_review_guard before update of status on public.bookings
            for each row when (old.status = 'confirmed' and new.status in ('no_show', 'cancelled')) execute function private.booking_has_review_guard();`);

        sql(`insert into auth.users(id) values ('${OWNER1}'), ('${OWNER2}'), ('${MASTER_USER}'), ('${MANAGER}');
            insert into public.businesses(id, name, tz, owner_id) values ('${B1}', 'Barber <Osh>', 'Asia/Bishkek', '${OWNER1}'), ('${B2}', 'Second', 'Europe/Moscow', '${OWNER2}');
            insert into public.profiles(id, phone) values ('${OWNER1}', '0555 90-09-01'), ('${MANAGER}', '+996 555 900 903');
            insert into public.user_roles(user_id, biz_id, role_id) select '${MANAGER}', '${B1}', id from public.roles where key = 'owner'; -- a co-owner: admin is retired (A11)`);
        for (const biz of [B1, B2]) {
            places[biz] = { branch: randomUUID(), staff: randomUUID(), service: randomUUID() };
            sql(`insert into public.branches(id, biz_id, name) values ('${places[biz].branch}', '${biz}', 'Центр');
                insert into public.staff(id, biz_id, full_name, phone, user_id) values ('${places[biz].staff}', '${biz}', 'Азамат', '+996555900900', ${biz === B1 ? lit(MASTER_USER) : 'null'});
                insert into public.services(id, biz_id, name_ru, name_en) values ('${places[biz].service}', '${biz}', 'Стрижка', 'Haircut');`);
        }
        const client = () => { const id = randomUUID(); sql(`insert into auth.users(id) values ('${id}');`); return id; };
        const book = ({ biz = B1, clientId = null, phone = null, status = 'confirmed', start = "now() - interval '3 hours'", end = "now() - interval '2 hours'" } = {}) => {
            const id = randomUUID();
            const p = places[biz];
            sql(`insert into public.bookings(id, biz_id, branch_id, staff_id, service_id, client_id, client_phone, status, start_at, end_at)
                values ('${id}', '${biz}', '${p.branch}', '${p.staff}', '${p.service}', ${lit(clientId)}, ${lit(phone)}, '${status}', ${start}, ${end});`);
            return id;
        };
        const pay = id => sql(`update public.bookings set status = 'paid' where id = '${id}';`);
        const requests = id => sql(`select coalesce(string_agg(event_type || '@' || booking_revision || ':' || status, ',' order by created_at, event_type), '')
            from public.booking_notification_outbox where booking_id = '${id}' and event_type like 'review%';`);
        const enqueueReason = (id, type = 'review_request') => sql(`select coalesce(private.review_request_skip_reason('${id}', '${type}', 'enqueue'), 'null');`);
        const sendReason = (id, type = 'review_request') => call(`select coalesce(public.review_request_skip_reason('${id}', '${type}'), 'null');`);
        const markSent = (id, ago = '1 minute', type = 'review_request') => sql(`update public.booking_notification_outbox set status = 'sent', completed_at = now() - interval '${ago}'
            where booking_id = '${id}' and event_type = '${type}';`);

        // Guest reviews: the author is an account or an E.164 phone.
        const g = book({ status: 'paid', phone: '0555 12-34-56' });
        failure(`insert into public.reviews(booking_id, client_id, rating) values ('${g}', null, 5);`, /reviews_author_check/);
        failure(`insert into public.reviews(booking_id, client_id, guest_phone, rating) values ('${g}', null, '0555123456', 5);`, /reviews_author_check/);
        sql(`insert into public.reviews(booking_id, client_id, guest_phone, rating) values ('${g}', null, '+996555123456', 5);`);
        // A client session can neither write guest_phone on insert nor change it.
        const own = client();
        const ownBooking = book({ status: 'paid', clientId: own });
        assert.equal(sql(`set role authenticated; set request.jwt.claims = '{"sub":"${own}"}';
            insert into public.reviews(booking_id, client_id, guest_phone, rating) values ('${ownBooking}', null, '+996555000001', 4) returning (client_id = '${own}')::text || ',' || coalesce(guest_phone, 'null');`), 'true,null');
        failure(`set role authenticated; set request.jwt.claims = '{"sub":"${own}"}'; update public.reviews set guest_phone = '+996555000001' where booking_id = '${ownBooking}';`, /REVIEW_FIELD_READ_ONLY/);
        sql('delete from public.reviews; delete from public.booking_notification_outbox;');

        // ---- Send time: 2 h after the visit, out of the quiet hours ----
        const sendAt = (at, tz) => sql(`select to_char(private.review_request_send_at(timestamptz '${at}', ${lit(tz)}) at time zone ${lit(tz ?? 'Asia/Bishkek')}, 'YYYY-MM-DD HH24:MI');`);
        assert.equal(sendAt('2026-12-04 23:30 Asia/Bishkek', 'Asia/Bishkek'), '2026-12-05 10:00');
        assert.equal(sendAt('2026-12-04 22:00 Asia/Bishkek', 'Asia/Bishkek'), '2026-12-05 10:00');
        assert.equal(sendAt('2026-12-04 21:59 Asia/Bishkek', 'Asia/Bishkek'), '2026-12-04 21:59');
        assert.equal(sendAt('2026-12-04 03:00 Asia/Bishkek', 'Asia/Bishkek'), '2026-12-04 10:00');
        assert.equal(sendAt('2026-12-04 08:59 Asia/Bishkek', 'Asia/Bishkek'), '2026-12-04 10:00');
        assert.equal(sendAt('2026-12-04 09:00 Asia/Bishkek', 'Asia/Bishkek'), '2026-12-04 09:00');
        assert.equal(sendAt('2026-12-04 23:30 Asia/Bishkek', 'Europe/Moscow'), '2026-12-04 20:30', '23:30 in Bishkek is 20:30 in Moscow');
        assert.equal(sendAt('2026-12-04 23:30 Asia/Bishkek', null), '2026-12-05 10:00', 'no zone: Bishkek');

        // ---- The paid trigger ----
        const a1 = client();
        const ended = book({ clientId: a1 });
        assert.equal(requests(ended), '');
        pay(ended);
        assert.equal(requests(ended), 'review_request@1:pending', 'queued at the revision of the paid booking');
        assert.equal(sql(`select available_at = private.review_request_send_at(created_at + interval '2 hours', 'Asia/Bishkek')
            from public.booking_notification_outbox where booking_id = '${ended}' and event_type = 'review_request';`), 't', 'max(paid, end) + 2 h: paid after the end');
        const running = book({ clientId: client(), start: "now() - interval '1 hour'", end: "now() + interval '5 hours'" });
        pay(running);
        assert.equal(sql(`select o.available_at = private.review_request_send_at(b.end_at + interval '2 hours', 'Asia/Bishkek')
            from public.booking_notification_outbox o join public.bookings b on b.id = o.booking_id where o.booking_id = '${running}' and o.event_type = 'review_request';`), 't', 'max(paid, end) + 2 h: the visit ends later');
        const insertedPaid = book({ clientId: client(), status: 'paid' });
        assert.equal(requests(insertedPaid), 'review_request@0:pending', 'a booking created as paid');
        // paid -> confirmed -> paid: one request per booking, whatever the revision.
        sql(`update public.bookings set status = 'confirmed' where id = '${ended}';`);
        pay(ended);
        assert.equal(requests(ended), 'review_request@1:pending');
        assert.equal(enqueueReason(ended), 'already_requested');
        // A cancellation after paid makes the queued request obsolete by revision and the send check says why.
        const cancelledLater = book({ clientId: client() });
        pay(cancelledLater);
        sql(`update public.bookings set status = 'cancelled' where id = '${cancelledLater}';`);
        assert.equal(sql(`select (b.notification_revision <> o.booking_revision)::text from public.bookings b join public.booking_notification_outbox o on o.booking_id = b.id
            where b.id = '${cancelledLater}' and o.event_type = 'review_request';`), 'true');
        assert.equal(sendReason(cancelledLater), 'booking_not_paid');
        sql(`delete from public.bookings where id = '${cancelledLater}';`);
        assert.equal(sendReason(cancelledLater), 'booking_removed');

        // ---- Skip reasons when queueing ----
        const skipped = (reason, booking) => {
            pay(booking);
            assert.equal(requests(booking), '', reason);
            assert.equal(enqueueReason(booking), reason);
        };
        const reviewed = book({ clientId: client() });
        sql(`insert into public.reviews(booking_id, client_id, rating) select id, client_id, 5 from public.bookings where id = '${reviewed}';`);
        skipped('review_exists', reviewed);
        skipped('no_recipient', book({ phone: null }));
        skipped('no_recipient', book({ phone: 'call me' }));
        skipped('team_member', book({ clientId: OWNER1 }));
        skipped('team_member', book({ clientId: MASTER_USER }));
        skipped('team_member', book({ clientId: MANAGER }));
        skipped('team_member', book({ phone: '0555 900 900' }), 'a guest with the phone of a master card');
        skipped('team_member', book({ phone: '+996555900901' }), 'a guest with the owner profile phone');
        skipped('team_member', book({ phone: '996555900903' }), 'a guest with a manager profile phone');
        const ownerElsewhere = book({ biz: B2, clientId: OWNER1 });
        pay(ownerElsewhere);
        assert.equal(requests(ownerElsewhere), 'review_request@1:pending', 'the owner of another business is a client here');
        // The 7-day rule: the same account or guest phone and business; another business does not count.
        const repeat = client();
        const first = book({ clientId: repeat });
        pay(first);
        skipped('recent_request', book({ clientId: repeat }));
        const elsewhere = book({ biz: B2, clientId: repeat });
        pay(elsewhere);
        assert.equal(requests(elsewhere), 'review_request@1:pending');
        const guestFirst = book({ phone: '+996 555 777 001' });
        pay(guestFirst);
        assert.equal(requests(guestFirst), 'review_request@1:pending', 'a guest with a phone');
        skipped('recent_request', book({ phone: '0555777001' }));
        const otherGuest = book({ phone: '0555777002' });
        pay(otherGuest);
        assert.equal(requests(otherGuest), 'review_request@1:pending');
        // Requests older than 7 days do not block.
        const longAgo = client();
        const old = book({ clientId: longAgo });
        pay(old);
        sql(`update public.booking_notification_outbox set created_at = now() - interval '8 days', status = 'sent', completed_at = now() - interval '8 days' where booking_id = '${old}';`);
        const later = book({ clientId: longAgo });
        pay(later);
        assert.equal(requests(later), 'review_request@1:pending');
        // A visit that ended more than 7 days ago (a late «paid»).
        skipped('visit_too_old', book({ clientId: client(), start: "now() - interval '8 days 1 hour'", end: "now() - interval '8 days'" }));
        // Turned off by the business.
        sql(`update public.businesses set review_requests_enabled = false where id = '${B2}';`);
        skipped('business_disabled', book({ biz: B2, clientId: client() }));
        sql(`update public.businesses set review_requests_enabled = true where id = '${B2}';`);

        // ---- Skip reasons when sending ----
        assert.equal(sendReason(ended), 'null');
        assert.equal(sendReason(guestFirst), 'null');
        const future = book({ clientId: client(), status: 'paid', start: "now() + interval '1 day'", end: "now() + interval '1 day 1 hour'" });
        assert.equal(requests(future), 'review_request@0:pending', 'queued; the send waits for the visit');
        assert.equal(sendReason(future), 'visit_not_started');
        // Queued in time, but the send comes more than 7 days after the visit (a long backlog).
        const stale = book({ clientId: client() });
        pay(stale);
        assert.equal(sendReason(stale), 'null');
        sql(`update public.bookings set start_at = now() - interval '8 days 1 hour', end_at = now() - interval '8 days' where id = '${stale}';`);
        assert.equal(sendReason(stale), 'visit_too_old');
        sql(`update public.businesses set review_requests_enabled = false where id = '${B1}';`);
        assert.equal(sendReason(ended), 'business_disabled');
        sql(`update public.businesses set review_requests_enabled = true where id = '${B1}';`);
        // Two requests of one client that were queued together (concurrent «paid»): pending ones do not block
        // each other at send time; when one worker batch claims both, the earlier-queued one goes and the later
        // one is skipped; a sent one blocks.
        const twice = client();
        const twiceA = book({ clientId: twice });
        const twiceB = book({ clientId: twice });
        pay(twiceA);
        sql(`insert into public.booking_notification_outbox(booking_id, booking_revision, event_type) select id, notification_revision, 'review_request' from public.bookings where id = '${twiceB}';
            update public.bookings set status = 'paid' where id = '${twiceB}';
            update public.booking_notification_outbox o set booking_revision = b.notification_revision from public.bookings b where b.id = o.booking_id and o.booking_id = '${twiceB}';`);
        assert.equal(sendReason(twiceB), 'null');
        sql(`update public.booking_notification_outbox set status = 'processing' where booking_id in ('${twiceA}', '${twiceB}') and event_type = 'review_request';`);
        assert.equal(sendReason(twiceA), 'null', 'the earlier-queued request of the batch goes');
        assert.equal(sendReason(twiceB), 'recent_request', 'the later one of the same batch does not');
        markSent(twiceA);
        assert.equal(sendReason(twiceB), 'recent_request');
        assert.equal(sendReason(twiceA), 'null', 'its own request does not count');
        // The reminder follows a sent request.
        assert.equal(sendReason(guestFirst, 'review_reminder'), 'request_not_sent');
        failure(`set role service_role; select public.review_request_skip_reason('${ended}', 'confirm');`, /INVALID_REVIEW_REQUEST_CHECK/);

        // ---- Quiet hours at send time: a late claim goes back to pending until 10:00 ----
        const zoneAt = (from, to) => sql(`select name from pg_timezone_names where name ~ '^Etc/GMT[-+][0-9]+$'
            and (now() at time zone name)::time between '${from}' and '${to}' order by name limit 1;`);
        const [nightZone, dayZone] = [zoneAt('00:30', '07:30'), zoneAt('11:00', '20:00')];
        assert.ok(nightZone && dayZone, 'zones for night and day');
        const quietBiz = randomUUID();
        sql(`insert into public.businesses(id, name, tz, owner_id) values ('${quietBiz}', 'Quiet', '${nightZone}', null);`);
        places[quietBiz] = places[B1];
        const lateClaim = book({ biz: quietBiz, clientId: client() });
        pay(lateClaim);
        const lease = randomUUID();
        const claimLate = () => sql(`update public.booking_notification_outbox set status = 'processing', attempts = attempts + 1, lease_token = '${lease}',
            lease_until = now() + interval '90 seconds' where booking_id = '${lateClaim}' and event_type = 'review_request' returning id;`);
        const lateEvent = claimLate();
        const defer = (token = lease) => call(`select coalesce(public.defer_review_request_quiet_hours('${lateEvent}', '${token}')::text, 'null');`);
        failure(`set role service_role; select public.defer_review_request_quiet_hours('${lateEvent}', '${randomUUID()}');`, /OUTBOX_LEASE_LOST/);
        assert.notEqual(defer(), 'null', 'night in the business zone');
        assert.equal(sql(`select concat_ws(',', status, attempts, coalesce(lease_token::text, 'null'), last_error_code,
                (available_at = private.review_request_send_at(now(), '${nightZone}'))::text,
                to_char(available_at at time zone '${nightZone}', 'HH24:MI'))
            from public.booking_notification_outbox where id = '${lateEvent}';`), 'pending,0,null,quiet_hours,true,10:00', 'back to pending at 10:00, the attempt given back');
        failure(`set role service_role; select public.defer_review_request_quiet_hours('${lateEvent}', '${lease}');`, /OUTBOX_LEASE_LOST/);
        sql(`update public.businesses set tz = '${dayZone}' where id = '${quietBiz}';`);
        claimLate();
        assert.equal(defer(), 'null', 'daytime: send now');
        assert.equal(sql(`select status from public.booking_notification_outbox where id = '${lateEvent}';`), 'processing');
        const otherEvent = sql(`insert into public.booking_notification_outbox(booking_id, booking_revision, event_type, status, lease_token, lease_until)
            values ('${lateClaim}', 99, 'confirm', 'processing', '${lease}', now() + interval '90 seconds') returning id;`);
        failure(`set role service_role; select public.defer_review_request_quiet_hours('${otherEvent}', '${lease}');`, /INVALID_REVIEW_REQUEST_EVENT/);

        // ---- The raw link leaves the stored payloads when the event ends ----
        const rawToken = randomBytes(32).toString('base64url');
        assert.equal(rawToken.length, 43);
        const deliveryKey = channel => channel + ':' + hash();
        sql(`insert into public.booking_notification_deliveries(event_id, delivery_key, channel, payload) values
            ('${lateEvent}', '${deliveryKey('telegram')}', 'telegram', jsonb_build_object('chat_id', 1, 'text', '<a href="https://kelchi.kg/r/${rawToken}">Оценить</a>')),
            ('${lateEvent}', '${deliveryKey('push')}', 'push', jsonb_build_object('to', 'ExponentPushToken[abc]', 'data', jsonb_build_object('type', 'review_request', 'token', '${rawToken}'))),
            ('${lateEvent}', '${deliveryKey('email')}', 'email', jsonb_build_object('to', 'a@example.com', 'text', 'no link'));`);
        const tokenCopies = () => sql(`select count(*) from public.booking_notification_deliveries where event_id = '${lateEvent}' and payload::text like '%${rawToken}%';`);
        sql(`update public.booking_notification_outbox set attempts = attempts where id = '${lateEvent}';`);
        assert.equal(tokenCopies(), '2', 'kept while the event is being sent');
        sql(`update public.booking_notification_outbox set status = 'sent', completed_at = now(), lease_token = null, lease_until = null where id = '${lateEvent}';`);
        assert.equal(tokenCopies(), '0', 'redacted when the event ends');
        assert.equal(sql(`select string_agg(channel || '=' || (payload::text ~ '/r/\\[redacted\\]|"token": "\\[redacted\\]"')::text, ',' order by channel)
            from public.booking_notification_deliveries where event_id = '${lateEvent}';`), 'email=false,push=true,telegram=true');
        sql(`delete from public.booking_notification_outbox where id in ('${lateEvent}', '${otherEvent}');`);

        // ---- WhatsApp only while at least 20% of the monthly quota is left (stubbed plan, dropped after) ----
        const quotaBiz = randomUUID();
        sql(`create table public.test_quota(biz uuid primary key, quota integer, used integer not null default 0);
            create function private.business_effective_plan(p_biz uuid) returns table (launched boolean, plan_code text, status text,
                max_active_staff integer, max_branches integer, whatsapp_monthly_quota integer, features text[])
                language sql as $$ select true, 'start', 'active', 1, 1, q.quota, array[]::text[] from public.test_quota q where q.biz = p_biz $$;
            create function private.business_whatsapp_used(p_biz uuid, p_now timestamptz) returns integer
                language sql as $$ select coalesce((select used from public.test_quota where biz = p_biz), 0) $$;`);
        const allowed = (quota, used) => {
            sql(`delete from public.test_quota; ${quota === undefined ? '' : `insert into public.test_quota values ('${quotaBiz}', ${lit(quota)}, ${used});`}`);
            return call(`select public.review_request_whatsapp_allowed('${quotaBiz}')::text;`);
        };
        assert.equal(allowed(undefined), 'false', 'no plan');
        assert.equal(allowed(null, 500), 'true', 'no quota (before launch)');
        assert.equal(allowed(0, 0), 'false', 'a plan without WhatsApp');
        assert.equal(allowed(100, 80), 'true', 'exactly 20% left');
        assert.equal(allowed(100, 81), 'false', 'less than 20% left');
        sql(`drop function private.business_effective_plan(uuid); drop function private.business_whatsapp_used(uuid, timestamptz); drop table public.test_quota;`);

        // ---- Reminders ----
        sql("update public.booking_notification_outbox set status = 'obsolete', completed_at = now() where event_type = 'review_request' and status = 'pending';");
        const remind = (ago) => { const id = book({ clientId: client() }); pay(id); markSent(id, ago); return id; };
        const due = remind('25 hours');
        const recent = remind('10 hours');
        const tooOld = remind('80 hours');
        const answered = remind('30 hours');
        sql(`insert into public.reviews(booking_id, client_id, rating) select id, client_id, 4 from public.bookings where id = '${answered}';`);
        const moved = remind('30 hours');
        sql(`update public.bookings set start_at = start_at - interval '1 hour' where id = '${moved}';`);
        assert.equal(call('select public.enqueue_review_reminders(200);'), '1');
        assert.equal(requests(due), 'review_request@1:sent,review_reminder@1:pending');
        assert.equal(sql(`select available_at = private.review_request_send_at(created_at, 'Asia/Bishkek') from public.booking_notification_outbox
            where booking_id = '${due}' and event_type = 'review_reminder';`), 't');
        for (const id of [recent, tooOld, answered, moved]) assert.equal(requests(id).includes('review_reminder'), false, id);
        assert.equal(call('select public.enqueue_review_reminders(200);'), '0', 'one reminder per booking');
        assert.equal(sendReason(due, 'review_reminder'), 'null');
        sql(`insert into public.reviews(booking_id, client_id, rating) select id, client_id, 5 from public.bookings where id = '${due}';`);
        assert.equal(sendReason(due, 'review_reminder'), 'review_exists', 'reviewed before the reminder went out');
        for (const limit of ['0', '1001', 'null']) failure(`set role service_role; select public.enqueue_review_reminders(${limit});`, /INVALID_REMINDER_LIMIT/);

        // ---- Links ----
        const issue = (booking, tokenHash = hash()) => { call(`select public.issue_review_request_token('${booking}', '${tokenHash}');`); return tokenHash; };
        const view = tokenHash => JSON.parse(call(`select public.review_request_by_token(${lit(tokenHash)});`));
        const submit = (tokenHash, rating, comment = null) => JSON.parse(call(`select public.submit_review_by_token(${lit(tokenHash)}, ${rating}, ${lit(comment)});`));
        const optOut = tokenHash => JSON.parse(call(`select public.opt_out_review_requests_by_token(${lit(tokenHash)});`));
        const accountClient = client();
        const visit = book({ clientId: accountClient, status: 'paid' });
        // BETWEEN would evaluate the call twice: one call in a subquery.
        assert.equal(call(`select e between now() + interval '14 days' - interval '1 minute' and now() + interval '14 days' from (select public.issue_review_request_token('${visit}', '${hash()}') e) x;`), 't');
        failure(`set role service_role; select public.issue_review_request_token('${visit}', 'ABC');`, /INVALID_REVIEW_TOKEN/);
        failure(`set role service_role; select public.issue_review_request_token('${randomUUID()}', '${hash()}');`, /REVIEW_BOOKING_NOT_FOUND/);
        for (let i = 0; i < 4; i++) issue(visit);
        failure(`set role service_role; select public.issue_review_request_token('${visit}', '${hash()}');`, /REVIEW_TOKEN_LIMIT/);
        sql(`delete from public.review_request_tokens where booking_id = '${visit}';`);
        const link = issue(visit);
        assert.equal(sql(`select count(*) from public.review_request_tokens where token_hash = '${link}' and opened_at is null;`), '1');
        const page = view(link);
        assert.deepEqual({ ...page, start_at: 'x', end_at: 'x' }, {
            state: 'open', booking_id: visit, start_at: 'x', end_at: 'x', timezone: 'Asia/Bishkek', business_name: 'Barber <Osh>',
            branch_name: 'Центр', staff_name: 'Азамат', service: { name_ru: 'Стрижка', name_ky: null, name_en: 'Haircut' },
        });
        assert.equal(sql(`select count(*) from public.review_request_tokens where token_hash = '${link}' and opened_at is not null;`), '1');
        // Unknown, malformed, expired, a visit no longer done: the same answer, nothing else.
        const invalid = { state: 'invalid' };
        for (const bad of [hash(), 'zz', null, link.toUpperCase()]) assert.deepEqual(view(bad), invalid);
        const expired = issue(book({ clientId: client(), status: 'paid' }));
        sql(`update public.review_request_tokens set created_at = now() - interval '15 days', expires_at = now() - interval '1 day' where token_hash = '${expired}';`);
        assert.deepEqual(view(expired), invalid);
        assert.deepEqual(submit(expired, 5), invalid);
        assert.deepEqual(optOut(expired), invalid);
        const undone = book({ clientId: client(), status: 'paid' });
        const undoneLink = issue(undone);
        sql(`update public.bookings set status = 'cancelled' where id = '${undone}';`);
        assert.deepEqual(view(undoneLink), invalid);
        assert.deepEqual(submit(undoneLink, 5), invalid);
        const notYet = issue(future);
        assert.deepEqual(view(notYet), invalid, 'the visit has not started');

        // ---- A visit that goes on now (20270102130000) ----
        const can = id => call(`select public.visit_can_be_reviewed('${id}');`);
        const now = { start: "now() - interval '20 minutes'", end: "now() + interval '20 minutes'" };
        const inChair = book({ clientId: client(), ...now });
        assert.equal(can(inChair), 't', 'confirmed and begun');
        assert.equal(can(future), 'f', 'not begun, whatever its status');
        assert.equal(can(book({ clientId: client(), status: 'hold', ...now })), 'f', 'nobody has confirmed it');
        assert.equal(can(book({ clientId: client(), status: 'no_show' })), 'f');
        assert.equal(can(randomUUID()), '', 'no such booking');
        const ticket = book({ clientId: client(), ...now });
        sql(`update public.bookings set source = 'walk_in' where id = '${ticket}'; insert into public.walk_in_queue_entries(booking_id, status) values ('${ticket}', 'called');`);
        assert.equal(can(ticket), 'f', 'called, and not with the master yet');
        sql(`update public.walk_in_queue_entries set status = 'serving' where booking_id = '${ticket}';`);
        assert.equal(can(ticket), 't', 'with the master');
        const chairLink = issue(inChair);
        assert.equal(view(chairLink).state, 'open');
        assert.deepEqual(submit(chairLink, 1), { state: 'submitted' });
        for (const status of ['no_show', 'cancelled']) failure(`update public.bookings set status = '${status}' where id = '${inChair}';`, /BOOKING_HAS_REVIEW/);
        sql(`update public.bookings set status = 'paid' where id = '${inChair}';`);
        assert.equal(requests(inChair), '', 'nobody asks for a review that is there');
        const silent = book({ clientId: client(), ...now });
        const silentLink = issue(silent);
        sql(`update public.bookings set status = 'no_show' where id = '${silent}';`);
        assert.deepEqual(submit(silentLink, 5), invalid, 'the link dies with the visit');

        // ---- The review by link ----
        failure(`set role service_role; select public.submit_review_by_token('${link}', 0);`, /INVALID_REVIEW_RATING/);
        failure(`set role service_role; select public.submit_review_by_token('${link}', 6);`, /INVALID_REVIEW_RATING/);
        failure(`set role service_role; select public.submit_review_by_token('${link}', 5, repeat('я', 1001));`, /REVIEW_COMMENT_TOO_LONG/);
        assert.deepEqual(JSON.parse(call(`select public.submit_review_by_token('${link}', 4, '  ' || repeat('я', 1000) || '  ');`)), { state: 'submitted' });
        assert.equal(sql(`select (client_id = '${accountClient}')::text || ',' || coalesce(guest_phone, 'null') || ',' || rating || ',' || char_length(comment)
            from public.reviews where booking_id = '${visit}';`), 'true,null,4,1000', 'the account of the booking, a trimmed comment');
        assert.equal(sql(`select used_at is not null from public.review_request_tokens where token_hash = '${link}';`), 't');
        assert.deepEqual(submit(link, 1), { state: 'reviewed' }, 'one review per booking');
        assert.deepEqual(submit(issue(visit), 1), { state: 'reviewed' }, 'another link of the booking');
        assert.equal(view(link).state, 'reviewed');
        assert.equal(sql(`select rating from public.reviews where booking_id = '${visit}';`), '4');
        // Single use: the review was removed (by the salon's moderation), the used link does not write again.
        sql(`delete from public.reviews where booking_id = '${visit}';`);
        assert.deepEqual(submit(link, 2), invalid);
        // A guest: the normalized booking phone is the author.
        const guestVisit = book({ phone: '0555 12-34-99', status: 'paid' });
        const guestLink = issue(guestVisit);
        assert.deepEqual(submit(guestLink, 5, '   '), { state: 'submitted' });
        assert.equal(sql(`select coalesce(client_id::text, 'null') || ',' || guest_phone || ',' || coalesce(comment, 'null') from public.reviews where booking_id = '${guestVisit}';`),
            'null,+996555123499,null');
        const noPhone = book({ status: 'paid' });
        assert.deepEqual(submit(issue(noPhone), 5), invalid, 'a guest booking without a phone cannot be the author');

        // ---- «Больше не присылать» ----
        const quitter = client();
        const quitLink = issue(book({ clientId: quitter, status: 'paid' }));
        assert.deepEqual(optOut(quitLink), { state: 'opted_out' });
        assert.deepEqual(optOut(quitLink), { state: 'opted_out' }, 'twice is fine');
        assert.equal(sql(`select count(*) from public.review_request_opt_outs where client_id = '${quitter}';`), '1');
        skipped('client_opted_out', book({ clientId: quitter }));
        skipped('client_opted_out', book({ biz: B2, clientId: quitter }), 'every business');
        assert.deepEqual(optOut(issue(book({ phone: '+996555666001', status: 'paid' }))), { state: 'opted_out' });
        assert.equal(sql("select count(*) from public.review_request_opt_outs where phone = '+996555666001';"), '1');
        skipped('client_opted_out', book({ phone: '0555 666 001' }));
        assert.deepEqual(optOut(issue(noPhone)), invalid);
        assert.deepEqual(optOut(hash()), invalid);

        // ---- The cabinet numbers ----
        const statsBiz = randomUUID();
        sql(`insert into public.businesses(id, name, owner_id) values ('${statsBiz}', 'Stats', null);`);
        places[statsBiz] = places[B1];
        const statsBooking = (sentAgo, withReview, status = 'sent') => {
            const id = book({ biz: statsBiz, clientId: client() });
            pay(id);
            sql(`update public.booking_notification_outbox set status = '${status}', completed_at = ${status === 'pending' ? 'null' : `now() - interval '${sentAgo}'`} where booking_id = '${id}';`);
            if (withReview) sql(`insert into public.reviews(booking_id, client_id, rating) select id, client_id, 5 from public.bookings where id = '${id}';`);
            return id;
        };
        statsBooking('1 day', true); statsBooking('2 days', false); statsBooking('29 days', true);
        statsBooking('31 days', true); statsBooking('0 days', false, 'pending'); statsBooking('1 day', false, 'obsolete');
        assert.deepEqual(JSON.parse(call(`select public.review_request_stats('${statsBiz}');`)), { asked: 3, answered: 2, days: 30 });
        assert.deepEqual(JSON.parse(call(`select public.review_request_stats('${statsBiz}', 365);`)), { asked: 4, answered: 3, days: 365 });
        assert.deepEqual(JSON.parse(call(`select public.review_request_stats('${randomUUID()}');`)), { asked: 0, answered: 0, days: 30 });
        for (const days of ['0', '366', 'null']) failure(`set role service_role; select public.review_request_stats('${statsBiz}', ${days});`, /INVALID_REVIEW_STATS/);

        // ---- The setting is server-only; access ----
        failure(`set role authenticated; update public.businesses set review_requests_enabled = false where id = '${B1}';`, /SERVER_ONLY_COLUMN/);
        sql(`set role authenticated; insert into public.businesses(id, name, review_requests_enabled) values ('${randomUUID()}', 'Client-made', false);`);
        assert.equal(sql("select review_requests_enabled from public.businesses where name = 'Client-made';"), 't', 'an insert by a client session gets the default');
        const publicFunctions = ["public.review_request_skip_reason('" + visit + "', 'review_request')", 'public.enqueue_review_reminders(1)',
            `public.issue_review_request_token('${visit}', '${hash()}')`, `public.review_request_by_token('${link}')`,
            `public.submit_review_by_token('${link}', 5)`, `public.opt_out_review_requests_by_token('${link}')`, `public.review_request_stats('${B1}')`,
            `public.defer_review_request_quiet_hours('${randomUUID()}', '${randomUUID()}')`, `public.review_request_whatsapp_allowed('${B1}')`];
        for (const role of ['anon', 'authenticated']) {
            for (const statement of publicFunctions) failure(`set role ${role}; select ${statement};`, /permission denied/);
            for (const table of ['review_request_tokens', 'review_request_opt_outs']) failure(`set role ${role}; select * from public.${table};`, /permission denied/);
        }
        for (const fn of ['private.review_request_skip_reason(uuid, text, text)', 'private.review_request_booking(text, boolean)', 'private.bookings_enqueue_review_request()',
            'private.is_business_team_member(uuid, uuid, text)', 'private.is_business_team_phone(uuid, text)', 'private.review_request_send_at(timestamptz, text)',
            'private.redact_review_request_deliveries()']) {
            assert.equal(sql(`select string_agg(r || '=' || has_function_privilege(r, '${fn}', 'EXECUTE'), ',' order by r) from unnest(array['anon','authenticated','service_role']) r;`),
                'anon=false,authenticated=false,service_role=false', fn);
        }
        failure(`set role service_role; insert into public.review_request_tokens(token_hash, booking_id, expires_at) values ('${hash()}', '${visit}', now() + interval '1 day');`, /permission denied/);
        failure(`set role service_role; insert into public.review_request_opt_outs(phone) values ('+996555000999');`, /permission denied/);
        assert.equal(call('select count(*) > 0 from public.review_request_tokens;'), 't', 'the service role reads the links');
        // Expired links are pruned 30 days after expiry by the reminder scan.
        sql(`update public.review_request_tokens set created_at = now() - interval '50 days', expires_at = now() - interval '31 days' where token_hash = '${expired}';
            update public.review_request_tokens set created_at = now() - interval '50 days', expires_at = now() - interval '29 days' where token_hash = '${undoneLink}';`);
        call('select public.enqueue_review_reminders(1);');
        assert.equal(sql(`select string_agg(token_hash, ',') from public.review_request_tokens where token_hash in ('${expired}', '${undoneLink}');`), undoneLink);
        // The paid trigger never blocks marking a visit done.
        sql('alter table public.review_request_opt_outs rename to review_request_opt_outs_moved;');
        const unaffected = book({ clientId: client() });
        pay(unaffected);
        assert.equal(sql(`select status from public.bookings where id = '${unaffected}';`), 'paid');
        assert.equal(requests(unaffected), '', 'a failed check is a warning, not an error');
        sql('alter table public.review_request_opt_outs_moved rename to review_request_opt_outs;');

        // ---- Re-running both files changes nothing ----
        const state = () => sql(`select md5(concat_ws('|',
            (select string_agg(concat_ws(':', booking_id, booking_revision, event_type, status, available_at), ',' order by booking_id, event_type) from public.booking_notification_outbox),
            (select string_agg(concat_ws(':', token_hash, booking_id, expires_at, used_at), ',' order by token_hash) from public.review_request_tokens),
            (select string_agg(concat_ws(':', client_id, phone), ',' order by client_id, phone) from public.review_request_opt_outs),
            (select string_agg(concat_ws(':', booking_id, client_id, guest_phone, rating), ',' order by booking_id) from public.reviews),
            (select string_agg(concat_ws(':', id, review_requests_enabled), ',' order by id) from public.businesses)));`);
        const before = state();
        sql(migration('20261212090000_guest_reviews.sql'));
        sql(migration('20261212090100_review_requests.sql'));
        applyMigrationFunctionsWhereExist(sql, '20261226090600_business_refusals_not_retryable.sql');
        applyTeamDeliveryRecipients(sql);
        // 20261231330000: the team rules without the retired role manager.
        applyMigrationFunctionsWhereExist(sql, '20261231330000_retire_manager_role_rights.sql');
        // 20261231520000 (audit A11 step 2): the functions without the retired keys admin and manager (bodies unchecked, as for
        // applyTeamDeliveryRecipients: the suite has no branch_admins).
        applyMigrationFunctionsWhereExist((text) => sql(`set check_function_bodies = off;\n${text}`), '20261231520000_retire_admin_manager_functions.sql');
        await installLiveFunction(sql, 'private.review_request_booking(text,boolean)');
        assert.equal(state(), before);
        assert.equal(sql("select count(*) from pg_trigger where tgname like 'bookings_enqueue_review_request%';"), '2');
        assert.equal(sql("select count(*) from pg_trigger where tgname = 'booking_notification_outbox_redact_review_links';"), '1');

        // 20261213090100 (walk-in queue) needs booking tables this suite does not build; its trigger and reminder bodies:
        await installLiveFunction(sql, 'public.booking_notification_enqueue_trigger()');
        // 20261231280000: the reminders ask for the closed days of the master.
        sql('create table if not exists public.staff_time_off(staff_id uuid, date_from date, date_to date, cancelled_at timestamptz);');
        await installLiveFunction(sql, 'private.booking_on_closed_day(uuid,uuid,timestamp with time zone,timestamp with time zone)');
        // 20261231310000: and for the closed days of the branch.
        sql('create table if not exists public.branch_closures(branch_id uuid, date_from date, date_to date, cancelled_at timestamptz);');
        await installLiveFunction(sql, 'private.booking_in_closed_branch(uuid,uuid,timestamp with time zone,timestamp with time zone)');
        await installLiveFunction(sql, 'public.enqueue_booking_reminders(integer)');
        await assertLiveFunctions(sql, { suite: 'test-review-requests-isolated.cjs' });
        console.log('PASS review requests: paid trigger and send time out of quiet hours, every skip reason at enqueue and send, 7-day rule and batch order, quiet-hours deferral, WhatsApp quota rule, link redaction, one reminder, hashed single-use links, account and guest reviews, opt-out, cabinet numbers, column guard, ACL, re-run no-op.');
    } finally {
        if (/^kezek-review-requests-[0-9a-f-]{36}$/.test(name)) run(['rm', '-f', '-v', name], undefined, true);
    }
})().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
