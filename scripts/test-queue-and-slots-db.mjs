// The live queue next to bookings by time (docs/WALK_IN_QUEUE.md, «Очередь и запись вместе») on the full migration chain:
// every place where the two meet. Each case was a wrong answer on 24 December 2026, before 20261231680000 … 20261231750000.
//   KEZEK_PSQL_DOCKER=supabase_db_<project> node scripts/test-queue-and-slots-db.mjs   (or SUPABASE_DB_URL of a local stack; CI: db_bootstrap)
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { asService, asyncSql, json, lit, refusal, run, service, serviceJson, sql, withQueueSalon } from './lib/queue-salon.mjs';

const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) <= 1, `${message}: ${actual}, expected ${expected}`);
const stands = (spot, from, to, message) => { near(spot.from, from, `${message}: start`); near(spot.to, to, `${message}: end`); };
/** From the whole minute, as the queue itself stands: counted with the seconds, «61» read 59.99 when a new minute began meanwhile. */
const minutesFromNow = value => (Date.parse(value) - Math.floor(Date.now() / 60_000) * 60_000) / 60_000;

const masters = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z', 'z2', 'z3', 'z4', 'z5', 'z6', 'z7', 'z8', 'z9',
    'came', 'over', 'ask', 'sum', 'sum2', 'sum3', 'stale', 'stale2', 'wrong', 'fix', 'fix2', 'fix3', 'idle', 'sits', 'long', 'told', 'past', 'two', 'two2', 'two3', 'two4', 'said', 'alone'];
const clients = Array.from({ length: 23 }, (_, i) => `c${i + 1}`);
const cases = [];
const failed = [];
// Every case has a master (or a salon) of its own, so one failure does not hide the rest.
const check = async (name, body) => {
    try {
        await body();
        cases.push(name);
    } catch (error) {
        failed.push(name);
        console.error(`FAIL ${name}\n${error.stack ?? error}\n`);
    }
};

await withQueueSalon({ masters, clients, noPhone: ['c15', 'c16'] }, async q => {
    const { S, id, spot } = q;

    await check('freed time goes to the people who wait, in the same transaction and in their order', () => {
        const cancelled = q.book('a', 1, 61);
        const [first, second] = [q.add('a', S.s30, 'Бакыт'), q.add('a', S.s30, 'Нурлан')];
        stands(spot(first.booking_id), 61, 91, 'behind the booking');
        stands(spot(second.booking_id), 91, 121, 'behind the first');
        sql(`update public.bookings set status = 'cancelled' where id = ${lit(cancelled)};`);
        stands(spot(first.booking_id), 0, 30, 'the booking is cancelled');
        stands(spot(second.booking_id), 30, 60, 'and the second follows');
        assert.equal(spot(second.booking_id).off, false, 'on the calendar');

        const absent = q.book('b', -10, 50);
        const behind = q.add('b', S.s30, 'Бакыт');
        stands(spot(behind.booking_id), 50, 80, 'behind a booking that has begun');
        sql(`update public.bookings set status = 'no_show' where id = ${lit(absent)};`);
        stands(spot(behind.booking_id), 0, 30, '«Не пришёл»');

        const moved = q.book('c', 1, 61);
        const waits = q.add('c', S.s30, 'Бакыт');
        sql(`update public.bookings set start_at = start_at + interval '3 hours', end_at = end_at + interval '3 hours' where id = ${lit(moved)};`);
        stands(spot(waits.booking_id), 0, 30, 'the booking was moved to another time');
        stands(spot(moved), 181, 241, 'and keeps its new time');
    });

    await check('a master with a card in two businesses is booked in one of them at a time', async () => {
        const [biz, branch, cut] = [randomUUID(), randomUUID(), randomUUID()];
        const twins = { two: randomUUID(), two2: randomUUID(), two3: randomUUID(), two4: randomUUID(), said: randomUUID(), alone: randomUUID() };
        const at = minutes => `date_trunc('minute', now()) + interval '${minutes} minutes'`;
        const there = (master, from, to, status = 'confirmed', expires = null) => `insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name, expires_at)
            values (${lit(biz)}, ${lit(branch)}, ${lit(cut)}, ${lit(twins[master])}, ${at(from)}, ${at(to)}, ${lit(status)}, 'web', 'Тайный клиент', ${expires === null ? 'null' : at(expires)}) returning id;`;
        const free = (b, s, staff) => sql(`select count(*) from public.get_free_slots_service_day_v2(${lit(b)}, ${lit(s)}, ${lit(q.today)}, 400, 15, ${lit(staff)});`);
        const over = (b, br, staff, from, to) => sql(`select count(*) from public.get_free_slots_complex_day_v1(${lit(b)}, ${lit(br)}, ${lit(staff)}, ${lit(q.today)}, 30, 15, 400)
            where start_at < ${at(to)} and end_at > ${at(from)};`);
        try {
            sql(`begin;
                insert into public.businesses(id, name, slug, tz, owner_id, is_approved, branch_limit, walk_in_queue_mode) values (${lit(biz)}, 'Второе ${q.tag}', 'second-${q.tag}', ${lit(q.tz)}, ${lit(id('u_alone'))}, true, 1, 'clients');
                insert into public.branches(id, biz_id, name, is_active) values (${lit(branch)}, ${lit(biz)}, 'Центр', true);
                insert into public.staff(id, biz_id, branch_id, full_name, is_active, user_id) values ${Object.entries(twins).map(([m, card]) =>
                    `(${lit(card)}, ${lit(biz)}, ${lit(branch)}, 'Мастер ${m}', true, ${m === 'alone' ? 'null' : lit(id(`u_${m}`))})`).join(', ')};
                insert into public.staff_branch_assignments(biz_id, staff_id, branch_id, valid_from) select biz_id, id, branch_id, ${lit(q.today)}::date - 40 from public.staff where biz_id = ${lit(biz)};
                insert into public.services(id, biz_id, branch_id, name_ru, duration_min, active, price_from, price_to) values (${lit(cut)}, ${lit(biz)}, ${lit(branch)}, 'Стрижка', 30, true, 500, 500);
                insert into public.service_staff(service_id, staff_id, is_active) select ${lit(cut)}, id, true from public.staff where biz_id = ${lit(biz)};
                insert into public.branch_working_hours(biz_id, branch_id, day_of_week, intervals, breaks) select ${lit(biz)}, ${lit(branch)}, day_of_week, intervals, breaks from public.branch_working_hours where branch_id = ${lit(q.A)};
                insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
                    select s.id, s.biz_id, s.branch_id, 'week', v.effective_from, v.days, 1, v.created_by from public.staff s, public.staff_schedule_versions v where s.biz_id = ${lit(biz)} and v.staff_id = ${lit(id('two'))};
                commit;`);

            // A booking there closes the time here: in the free times of one service and of several, and for everybody who books.
            const before = Number(free(q.B, S.s30, id('two')));
            const first = sql(there('two', 120, 150));
            assert.ok(Number(free(q.B, S.s30, id('two'))) < before, 'the time is not offered here');
            assert.equal(over(q.B, q.A, id('two'), 120, 150), '0', 'nor for several services');
            assert.ok(Number(over(q.B, q.A, id('two'), 60, 120)) > 0, 'the time before it is');
            assert.throws(() => q.book('two', 135, 165), /time slot is already booked/, 'nobody is booked over it');
            assert.match(refusal(`insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status) values (${lit(q.B)}, ${lit(q.A)}, ${lit(S.s30)}, ${lit(id('two'))}, ${at(135)}, ${at(165)}, 'hold');`), /time slot is already booked/, 'not held either');
            const next = q.book('two', 150, 180);
            assert.throws(() => sql(`update public.bookings set start_at = ${at(140)}, end_at = ${at(170)} where id = ${lit(next)};`), /time slot is already booked/, 'nor moved over it');
            assert.equal(sql(`select count(*) from jsonb_array_elements_text(private.booking_move_starts((select b from public.bookings b where b.id = ${lit(next)}), ${lit(id('two'))}, ${lit(q.today)}, ${lit(q.tz)})) x
                where x::timestamptz < ${at(150)} and x::timestamptz + interval '30 minutes' > ${at(120)};`), '0', 'the times of a move leave it out');
            // And the other way round.
            assert.equal(over(biz, branch, twins.two, 150, 180), '0', 'the booking here closes the time there');
            assert.throws(() => sql(there('two', 160, 190)), /time slot is already booked/);
            // What stands already is changed freely inside its own time, and the time comes back with a cancellation.
            sql(`update public.bookings set end_at = ${at(175)} where id = ${lit(next)}; update public.bookings set status = 'paid' where id = ${lit(next)};`);
            sql(`update public.bookings set status = 'cancelled' where id = ${lit(first)};`);
            q.book('two', 120, 150);
            assert.throws(() => sql(`update public.bookings set status = 'confirmed' where id = ${lit(first)};`), /time slot is already booked/, 'a cancelled one does not come back over it');

            // A hold counts while it lasts.
            sql(there('two2', 120, 150, 'hold', 2));
            assert.throws(() => q.book('two2', 120, 150), /time slot is already booked/);
            sql(there('two2', 240, 270, 'hold', -1));
            q.book('two2', 240, 270);

            // The live queue goes round the other place; a visit that began here over it stays off the calendar.
            sql(there('two3', 1, 61));
            const waits = q.add('two3', S.s30, 'Бакыт');
            stands(spot(waits.booking_id), 61, 91, 'behind the booking of the other place');
            const started = q.act(waits, 'start');
            assert.equal(started.conflict, null, 'the client of the other place is not told');
            assert.equal(spot(waits.booking_id).off, true, 'the visit that goes on holds no time of the calendar');
            assert.doesNotMatch(JSON.stringify([started, q.panel()]), /Тайный клиент|Второе/, 'nor the place');

            // Cards without one account are strangers, whatever the names are.
            sql(there('alone', 120, 150));
            q.book('alone', 120, 150);

            // Both places at the same moment: one of them gets the time.
            const both = await Promise.all([asyncSql(`begin; ${there('two4', 120, 150)} select pg_sleep(1); commit;`),
                asyncSql(`begin; insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, client_name) values (${lit(q.B)}, ${lit(q.A)}, ${lit(S.s30)}, ${lit(id('two4'))}, ${at(120)}, ${at(150)}, 'confirmed', 'Айгуль'); select pg_sleep(1); commit;`)]);
            assert.deepEqual(both.map(({ code }) => code === 0).sort(), [false, true], 'one of the two is refused');
            assert.match(both.map(({ err }) => err).join(''), /time slot is already booked/);
            assert.equal(sql(`select has_function_privilege('authenticated', 'private.staff_busy_elsewhere(uuid, timestamptz, timestamptz)', 'execute') or has_function_privilege('anon', 'private.staff_busy_elsewhere(uuid, timestamptz, timestamptz)', 'execute');`), 'f');

            // The day of the cabinet and of the reception says that the master is taken, and nothing else (20270102130000).
            sql(there('said', -5, 25));
            sql(there('said', 200, 230));
            const period = (b, from = q.today, days = 1) => `${lit(b)}, ${lit(from)}::date::timestamp at time zone ${lit(q.tz)}, (${lit(from)}::date + ${days})::timestamp at time zone ${lit(q.tz)}`;
            const times = serviceJson(`select public.staff_elsewhere_times(${period(q.B)});`).filter(({ staff_id }) => staff_id === id('said'));
            assert.deepEqual(times.map(({ start_at, end_at }) => [Math.round(minutesFromNow(start_at)), Math.round(minutesFromNow(end_at))]), [[-5, 25], [200, 230]]);
            assert.deepEqual(serviceJson(`select public.staff_elsewhere_times(${period(q.B, '2026-01-10')});`), [], 'no history of the work in another place');
            assert.deepEqual(Object.keys(times[0]).sort(), ['end_at', 'staff_id', 'start_at'], 'not the place, not the client');
            const asUser = user => `set role authenticated; set request.jwt.claims = '{"role":"authenticated","sub":"${user}"}'; `;
            assert.match(sql(`${asUser(id('owner'))} select public.staff_elsewhere_times(${period(q.B)});`), new RegExp(id('said')), 'the owner reads it');
            assert.match(run(`${asUser(id('u_said'))} select public.staff_elsewhere_times(${period(q.B)});`, true).stderr, /STAFF_ELSEWHERE_FORBIDDEN/, 'the master does not');
            assert.match(run(`${asUser(id('owner'))} select public.staff_elsewhere_times(${period(biz)});`, true).stderr, /STAFF_ELSEWHERE_FORBIDDEN/, 'nor the owner of another business');
            assert.match(refusal(`select public.staff_elsewhere_times(${period(q.B, q.today, 3)});`), /STAFF_ELSEWHERE_PERIOD/);
            const day = serviceJson(`select public.desk_day(${lit(q.B)}, ${lit(q.A)}, null, ${lit(id('owner'))});`).staff.find(master => master.id === id('said'));
            assert.equal(day.now.state, 'elsewhere', 'not «свободен» on the reception');
            near(minutesFromNow(day.now.until), 25, 'until the other visit is over');
            assert.ok(day.gaps.every(({ end_at }) => minutesFromNow(end_at) <= -4), 'nor counted as free');
            const tablet = q.tablet();
            const locked = serviceJson(`select public.desk_locked_day(${lit(tablet.key)}, ${lit(q.today)});`).staff.find(master => master.name === 'Мастер said');
            assert.equal(locked.busy.length, 2, 'the tablet shows the time as taken');
            assert.doesNotMatch(JSON.stringify([day, locked]), /Тайный клиент|Второе/);
        } finally {
            sql(`delete from public.bookings where biz_id = ${lit(biz)}; delete from public.staff_schedule_versions where biz_id = ${lit(biz)}; delete from public.staff_branch_assignments where biz_id = ${lit(biz)};
                delete from public.staff where biz_id = ${lit(biz)}; delete from public.businesses where id = ${lit(biz)};`);
        }
    });

    await check('«Отменить» in «Мои записи» leaves the queue, also when the turn has come', () => {
        const mine = q.join('c1', 'd', S.s30);
        const next = q.add('d', S.s30, 'Второй');
        stands(spot(mine.booking_id), 0, 30, 'their time is now');
        service(`select public.cancel_booking_by_client(${lit(mine.booking_id)}, ${lit(id('c1'))});`);
        assert.equal(q.view(mine).status, 'left');
        assert.equal(spot(mine.booking_id).status, 'cancelled');
        assert.equal(q.events(mine.booking_id), 'queue_joined', 'nobody tells them what they did themselves');
        assert.equal(sql(`select actor_role from public.booking_events where booking_id = ${lit(mine.booking_id)} and kind = 'cancelled';`), 'client', 'the history names them');
        stands(spot(next.booking_id), 0, 30, 'the next person comes forward');
        const again = q.join('c1', 'd', S.s30);
        sql(`set role authenticated; select set_config('request.jwt.claims', json_build_object('sub', ${lit(id('c1'))}, 'role', 'authenticated')::text, false); select public.cancel_booking(${lit(again.booking_id)});`);
        assert.equal(q.view(again).status, 'left', 'the button of the site and of the app');
        q.act(next, 'start');
        const third = q.join('c1', 'd', S.s30);
        q.act(third, 'start');
        assert.match(refusal(`select public.cancel_booking_by_client(${lit(third.booking_id)}, ${lit(id('c1'))});`), /BOOKING_ALREADY_STARTED/, 'a visit that goes on is not cancelled');
    });

    await check('«Пришёл» never gives the booked time away', () => {
        // The booked client is late, somebody from the queue sits down meanwhile; then the client comes.
        const booked = q.book('came', -20, 40);
        const [over, waits] = [q.add('came', S.s30, 'Бакыт'), q.add('came', S.s30, 'Нурлан')];
        q.act(over, 'start');
        sql(`update public.bookings set status = 'paid' where id = ${lit(booked)};`);
        stands(spot(booked), -20, 40, 'the hour stays with the client who came');
        stands(spot(waits.booking_id), 40, 70, 'and the queue behind it');
        const offered = sql(`select count(*) from public.get_free_slots_service_day_v2(p_biz_id => ${lit(q.B)}, p_service_id => ${lit(S.s15)}, p_day => ${lit(q.today)}, p_per_staff => 200, p_step_min => 5, p_staff_id => ${lit(id('came'))}) x
            where x.start_at < now() + interval '39 minutes' and x.start_at >= now();`);
        assert.equal(offered, '0', 'nobody books it online either');
        const called = q.next('came', { finish: over, expected: waits });
        assert.equal(called.conflict.booking_id, booked, 'the screen says who has come and waits');
        assert.equal(called.conflict.status, 'paid');
        assert.equal(called.conflict.kind, 'current');
        assert.equal(q.act(waits, 'start').conflict.booking_id, booked, 'taken all the same: a third of the visit has passed');
        stands(spot(booked), -20, 40, 'the time is still theirs');
        stands(spot(waits.booking_id), 0, 30, 'the visit from the queue goes on over it');
        assert.equal(spot(waits.booking_id).off, true);
    });

    await check('a visit marked «Выполнено» before its end does not hold the master', () => {
        const early = q.book('e', -40, 20);
        const waits = q.add('e', S.s30, 'Бакыт');
        sql(`update public.bookings set status = 'paid' where id = ${lit(early)};`);
        stands(spot(waits.booking_id), 20, 50, '«Выполнено» alone does not say that the master is free');
        const called = q.act(waits, 'call');
        assert.equal(called.moved, true);
        assert.equal(called.conflict.booking_id, early, 'still their time');
        const started = q.act(waits, 'start');
        assert.equal(started.conflict, null, 'nobody is in the way');
        const visit = spot(waits.booking_id);
        stands(visit, 0, 30, 'the visit is now');
        assert.equal(visit.off, false, 'on the calendar');
        stands(spot(early), -40, 0, 'the visit before ended when this one began');
    });

    await check('the request for a review follows a visit that ended earlier than planned', () => {
        sql(`update public.businesses set review_requests_enabled = true where id = ${lit(q.B)};`);
        const request = bookingId => sql(`select o.status || ' ' || (o.booking_revision = b.notification_revision) from public.booking_notification_outbox o
            join public.bookings b on b.id = o.booking_id where o.booking_id = ${lit(bookingId)} and o.event_type = 'review_request';`);
        const visit = q.book('ask', -50, 10, { client: 'c17' });
        const next = q.add('ask', S.s30, 'Бакыт');
        sql(`update public.bookings set status = 'paid' where id = ${lit(visit)};`);
        assert.equal(request(visit), 'pending true');
        q.act(next, 'start');
        stands(spot(visit), -50, 0, 'the master went on to the next person');
        assert.equal(request(visit), 'pending true', 'the worker sends an event of the present revision only');
        q.financeOff(true);
        const seated = q.join('c18', 'ask', S.s30);
        q.act(next, 'done');
        q.shift(seated.booking_id, -10, 20, true);
        service(`select public.mark_booking_attendance_command(${lit(seated.booking_id)}, ${lit(q.B)}, ${lit(id('owner'))}, true);`);
        q.act(seated, 'done');
        stands(spot(seated.booking_id), -10, 0, '«Готово» ten minutes earlier');
        assert.equal(request(seated.booking_id), 'pending true');
        q.financeOff(false);
        sql(`update public.businesses set review_requests_enabled = false where id = ${lit(q.B)};`);
    });

    await check('a visit whose sum is in the shift is never cancelled', () => {
        const kept = q.join('c19', 'sum', S.s30);
        q.act(kept, 'call');
        q.sum('sum', kept, 500);
        assert.match(refusal(`select public.cancel_booking_by_client(${lit(kept.booking_id)}, ${lit(id('c19'))});`), /BOOKING_ALREADY_STARTED|BOOKING_FINANCIAL_REVERSAL_REQUIRED/, '«Отменить» in «Мои записи»');
        service(`select public.walk_in_command(${lit(kept.id)}, 'leave', ${lit(id('c19'))}, 'client');`);
        assert.deepEqual([q.view(kept).status, q.view(kept).close_reason, spot(kept.booking_id).status], ['done', null, 'confirmed'], '«Выйти из очереди»');
        assert.equal(q.events(kept.booking_id).includes('queue_closed'), false, 'nobody is told that their place is gone');

        const absent = q.add('sum2', S.s30, 'Бакыт');
        q.act(absent, 'call');
        q.sum('sum2', absent, 500);
        q.act(absent, 'skip');
        assert.deepEqual([q.view(absent).status, spot(absent.booking_id).status], ['done', 'confirmed'], '«Не подошёл»');

        const forgotten = q.add('sum3', S.s30, 'Бакыт');
        q.act(forgotten, 'call');
        q.sum('sum3', forgotten, 500);
        sql(`update public.walk_in_queue_entries set called_at = now() - interval '50 minutes', joined_at = now() - interval '60 minutes' where id = ${lit(forgotten.id)};`);
        q.cron();
        assert.deepEqual([q.view(forgotten).status, spot(forgotten.booking_id).status], ['done', 'confirmed'], 'the cron');
    });

    await check('a screen that is behind finishes nobody it does not show', () => {
        const [a, b, c] = [q.add('stale', S.s30, 'Первый'), q.add('stale', S.s30, 'Второй'), q.add('stale', S.s30, 'Третий')];
        q.act(a, 'start');
        // The desk took the third person; the master's phone still shows the first one in the chair and the second as next.
        q.act(c, 'start');
        const late = q.next('stale', { finish: a, expected: b });
        assert.equal(late.changed, false);
        assert.deepEqual([q.view(c).status, q.view(b).status], ['serving', 'waiting'], 'the visit that goes on is not finished, nobody is called');
        q.act(c, 'done');
        const pressed = q.next('stale', { finish: c, expected: b });
        assert.equal(pressed.entry.status, 'called', '«Готово» was pressed on the other screen: the next person is called');
        assert.deepEqual(pressed.finished, []);
        assert.match(refusal(`select public.walk_in_call_next(${lit(id('stale'))}, ${lit(id('owner'))}, 'reception', ${lit(q.add('wrong', S.s15, 'Чужой').id)}, null);`), /WALK_IN_NOT_FOUND/, 'a ticket of another master');
    });

    await check('a screen that is behind calls nobody to a chair that is taken', () => {
        const [seated, shown, last] = [q.add('stale2', S.s30, 'Первый'), q.add('stale2', S.s30, 'Второй'), q.add('stale2', S.s30, 'Третий')];
        q.act(seated, 'start');
        // The phone still shows an empty chair and «Позвать следующего».
        const empty = q.next('stale2', { expected: shown });
        assert.deepEqual([empty.changed, q.view(shown).status, q.view(seated).status], [false, 'waiting', 'serving'], 'somebody is in the chair');
        q.act(shown, 'call');
        // The phone shows the first one in the chair and does not know that the next one is on the way.
        const busy = q.next('stale2', { finish: seated, expected: last });
        assert.deepEqual([busy.changed, busy.finished, q.view(last).status, q.view(seated).status], [false, [], 'waiting', 'serving'], 'somebody is on the way');
        const right = q.next('stale2', { finish: seated, expected: shown });
        assert.deepEqual([right.changed, q.view(seated).status], [false, 'serving'], 'the person on the button is called already');
        q.act(shown, 'start');
        const after = q.next('stale2', { finish: shown, expected: last });
        assert.deepEqual([after.changed, after.finished, after.entry.id, after.entry.status], [true, [shown.id], last.id, 'called'], 'a screen that is up to date');
    });

    await check('a wrong «Начать» and the right one after it: no question about a visit that is over', () => {
        const [one, two] = [q.add('over', S.s30, 'Первый'), q.add('over', S.s30, 'Второй')];
        q.act(one, 'start');
        const right = q.act(two, 'start');
        assert.deepEqual(right.finished, [one.id]);
        assert.equal(right.conflict, null);
    });

    await check('«Не пришёл» by mistake is corrected, although the queue took the time', () => {
        const correct = bookingId => `select public.correct_booking_status_command(${lit(bookingId)}, ${lit(q.B)}, ${lit(id('owner'))}, true, 'Клиент был', true);`;
        const absent = q.book('fix', -30, 30);
        const taken = q.add('fix', S.s30, 'Бакыт');
        sql(`update public.bookings set status = 'no_show' where id = ${lit(absent)};`);
        q.act(taken, 'start');
        assert.equal(spot(taken.booking_id).off, false, 'the time was free');
        service(correct(absent));
        assert.equal(spot(absent).status, 'paid');
        stands(spot(absent), -30, 30, 'where it was');
        stands(spot(taken.booking_id), 0, 30, 'the visit from the queue took place too');
        assert.equal(spot(taken.booking_id).off, true, 'over its time');

        const other = q.book('fix2', -30, 30);
        sql(`update public.bookings set status = 'no_show' where id = ${lit(other)};`);
        q.book('fix2', -5, 25);
        assert.match(refusal(correct(other)), /CORRECTION_TIME_TAKEN/, 'an ordinary booking in that time is still in the way');

        const skipped = q.add('fix3', S.s30, 'Нурлан');
        q.act(skipped, 'skip');
        const booked = q.book('fix3', 5, 35);
        service(correct(skipped.booking_id));
        assert.deepEqual([spot(skipped.booking_id).status, spot(skipped.booking_id).off, spot(booked).off], ['paid', true, false], '«Не подошёл» by mistake: over the booking made since');
        assert.equal(q.view(skipped).status, 'done');
    });

    await check('one person at a time: «Начать» finishes a forgotten visit', () => {
        const [one, two, three] = [q.add('f', S.s15, 'Первый'), q.add('f', S.s15, 'Второй'), q.add('f', S.s30, 'Третий')];
        q.act(one, 'start');
        q.shift(one.booking_id, -40, -25);
        const started = q.act(two, 'start');
        assert.deepEqual(started.finished, [one.id]);
        assert.equal(q.view(one).status, 'done');
        assert.equal(sql(`select count(*) from public.walk_in_queue_entries where staff_id = ${lit(id('f'))} and status = 'serving';`), '1');
        stands(spot(three.booking_id), 15, 45, 'the third waits for the second only');
        q.act(two, 'done');
        stands(spot(three.booking_id), 0, 30, 'and comes when the second is ready');
    });

    await check('a visit over the time of a client who did not come stays a visit', () => {
        const absent = q.book('g', -10, 50);
        const waits = q.add('g', S.s30, 'Бакыт');
        const called = q.act(waits, 'call');
        assert.equal(called.conflict.booking_id, absent);
        assert.equal(called.conflict.kind, 'current');
        assert.equal(called.conflict.client_name, 'Айгуль');
        assert.equal(q.act(waits, 'start').conflict.booking_id, absent);
        let visit = spot(waits.booking_id);
        stands(visit, 0, 30, 'the visit is now');
        assert.equal(visit.off, true, 'over a booking');
        stands(spot(absent), -10, 50, 'the booking is not touched');
        sql(`update public.bookings set status = 'no_show' where id = ${lit(absent)};`);
        visit = spot(waits.booking_id);
        assert.equal(visit.off, false, '«Не пришёл» gives the time to the visit');
        const done = q.act(waits, 'done');
        assert.equal(done.released, false);
        assert.equal(spot(waits.booking_id).status, 'confirmed', 'never «Отменено»');

        const late = q.book('h', -10, 50);
        const other = q.add('h', S.s30, 'Бакыт');
        q.act(other, 'start');
        q.act(other, 'done');
        assert.equal(spot(other.booking_id).status, 'confirmed', 'kept in the history next to the booking');
        assert.equal(spot(late).status, 'confirmed');
    });

    await check('«Позвать» names the next booking when the visit would run into it', () => {
        const upcoming = q.book('i', 10, 40);
        const waits = q.add('i', S.s30, 'Бакыт');
        stands(spot(waits.booking_id), 40, 70, 'no room before the booking');
        const called = q.act(waits, 'call');
        assert.equal(called.conflict.booking_id, upcoming);
        assert.equal(called.conflict.kind, 'upcoming');
        stands(spot(waits.booking_id), 0, 30, 'invited all the same');
        stands(spot(upcoming), 10, 40, 'the booking keeps its time');
        q.act(waits, 'remove');

        const soon = q.book('j', -20, 10);
        const after = q.add('j', S.s30, 'Бакыт');
        const invited = q.act(after, 'call');
        assert.equal(invited.conflict, null, 'the visit before is about to end: no conflict');
        stands(spot(after.booking_id), 10, 40, 'right after it');
        assert.equal(spot(soon).status, 'confirmed');
    });

    await check('a late master: the places slide, the delay is visible, nobody presses anything', () => {
        const first = q.add('k', S.s30, 'Первый');
        const mine = q.join('c2', 'k', S.s30);
        const third = q.add('k', S.s30, 'Третий');
        q.act(first, 'start');
        q.shift(first.booking_id, -55, -25);
        q.shift(mine.booking_id, -25, 5);
        q.shift(third.booking_id, 5, 35);
        near(q.view(mine, true).delay_min, 25, 'since the planned end of the visit that goes on');
        q.cron();
        stands(spot(mine.booking_id), 0, 30, 'the next one: now');
        stands(spot(third.booking_id), 30, 60, 'the third behind them');
        assert.equal(q.view(first).status, 'serving', '25 minutes over is a late visit, not a forgotten one');
        const seen = q.view(mine, true);
        assert.equal(seen.people_ahead, 0);
        near(minutesFromNow(seen.eta_start), 0, 'the honest time');
    });

    await check('a small delay squeezes a place in front of a booking, a big one moves it behind', () => {
        const waits = q.add('l', S.s30, 'Бакыт');
        q.shift(waits.booking_id, -8, 22);
        const booked = q.book('l', 22, 52);
        q.cron();
        stands(spot(waits.booking_id), 0, 22, 'eight minutes late: still before the booking');
        assert.equal(spot(waits.booking_id).off, false);
        stands(spot(booked), 22, 52, 'the booking keeps its time');

        const late = q.add('m', S.s30, 'Бакыт');
        q.shift(late.booking_id, -14, 16);
        const promised = q.book('m', 16, 46);
        q.cron();
        stands(spot(late.booking_id), 46, 76, 'a quarter of an hour late: after the booking, in full');
        stands(spot(promised), 16, 46, 'the booking keeps its time');

        q.book('n', 22, 52);
        const fresh = q.add('n', S.s30, 'Бакыт');
        stands(spot(fresh.booking_id), 52, 82, 'a new person never gets a gap that is too short');
    });

    await check('a visit that no longer fits today says so and holds nobody back', () => {
        q.dayEndsIn('o', 70);
        const [first, second] = [q.add('o', S.s30, 'Первый'), q.add('o', S.s30, 'Второй')];
        assert.match(refusal(q.joinSql('c10', 'o', S.s15)), /WALK_IN_NO_TIME_TODAY/, 'ten minutes are left');
        q.act(first, 'start');
        q.shift(second.booking_id, 30, 60, true);
        q.shift(first.booking_id, -10, 45);
        q.cron();
        stands(spot(second.booking_id), 45, 70, 'squeezed before closing');
        q.shift(second.booking_id, 45, 70, true);
        q.shift(first.booking_id, -10, 52);
        q.cron();
        const seen = q.view(second, true);
        assert.equal(seen.fits_today, false);
        assert.equal(spot(second.booking_id).off, true, 'it holds no working time');
        const short = q.add('o', S.s15, 'Третий');
        stands(spot(short.booking_id), 52, 67, 'a short visit still fits');
        assert.equal(q.view(short, true).people_ahead, 0, 'and nobody is ahead of it: the longer visit is not waited for');
        assert.equal(q.view(second, true).people_ahead, 0);
        q.act(first, 'done');
        stands(spot(second.booking_id), 0, 30, 'the visit before ended: there is time again');
        assert.equal(q.view(second).fits_today, true);
        stands(spot(short.booking_id), 30, 45, 'and the order is the order of joining');
        q.shift(second.booking_id, 70, 100, true);
        sql(`update public.walk_in_queue_entries set fits_today = false where id = ${lit(second.id)};`);
        assert.equal(q.next('o').entry.id, short.id, '«Позвать следующего» calls whoever still fits');
    });

    await check('«Вы следующий» once, a quarter of an hour before the time', () => {
        q.book('p', 1, 61);
        const far = q.join('c3', 'p', S.s30);
        q.act(q.add('p', S.s15, 'Другой'), 'remove');
        assert.equal(q.events(far.booking_id), 'queue_joined', 'an hour ahead: nothing to say yet');
        sql(`update public.walk_in_queue_entries set joined_at = joined_at - interval '20 minutes' where id = ${lit(far.id)};`);
        q.cron();
        assert.equal(q.events(far.booking_id), 'queue_joined', 'still an hour ahead');

        const busy = q.book('q', -20, 10);
        const alone = q.join('c4', 'q', S.s30);
        q.cron();
        assert.equal(q.events(alone.booking_id), 'queue_joined', 'joined a moment ago: they know');
        sql(`update public.walk_in_queue_entries set joined_at = joined_at - interval '20 minutes' where id = ${lit(alone.id)};`);
        q.cron();
        q.cron();
        assert.equal(q.events(alone.booking_id), 'queue_joined,queue_next', 'the only person in the queue hears it too, once');
        assert.equal(spot(busy).status, 'confirmed');
    });

    await check('a client leaves a phone before joining', () => {
        assert.match(refusal(q.joinSql('c15', 'r', S.s30)), /WALK_IN_PHONE_REQUIRED/);
        assert.match(refusal(q.joinSql('c15', 'r', S.s30, { client_phone: '12' })), /WALK_IN_PHONE_INVALID/);
        const mine = q.join('c15', 'r', S.s30, { client_phone: '0555 12 34 56' });
        assert.equal(sql(`select client_phone from public.bookings where id = ${lit(mine.booking_id)};`), '+996555123456');
        assert.equal(sql(`select phone from public.profiles where id = ${lit(id('c15'))};`), '+996555123456', 'kept for the next time');
        assert.match(refusal(`select public.walk_in_join(${lit(randomUUID())}, ${lit(JSON.stringify({ biz_id: q.B, branch_id: q.A, staff_id: id('r'), service_ids: [S.s15], client_phone: '+996555123456' }))}::jsonb, ${lit(id('owner'))}, 'reception');`),
            /WALK_IN_ALREADY_QUEUED/, 'the desk cannot add the same person again');
        q.act(mine, 'remove');
        const again = q.join('c15', 'r', S.s30);
        assert.equal(q.view(again).client_phone, '+996555123456', 'not asked twice');
        const typed = q.join('c5', 'r', S.s30, { client_phone: '0777 65 43 21' });
        assert.equal(q.view(typed).client_phone, '+996777654321', 'the number for this visit');
        assert.equal(sql(`select phone from public.profiles where id = ${lit(id('c5'))};`), q.phone('c5'), 'the profile keeps its own');
        // A number is not a person: it neither keeps its owner out nor tells them who waits here.
        q.add('r', S.s15, 'Сын', { client_phone: q.phone('c20') });
        assert.equal(q.join('c20', 'r', S.s15).status, 'waiting', 'the desk has the number of the father on the son');
        q.join('c21', 'r', S.s15, { client_phone: q.phone('c22') });
        assert.equal(q.join('c22', 'r', S.s15).status, 'waiting', 'somebody else typed their number');
        assert.match(refusal(`select public.walk_in_join(${lit(randomUUID())}, ${lit(JSON.stringify({ biz_id: q.B, branch_id: q.A, staff_id: id('r'), service_ids: [S.s15], client_phone: q.phone('c20') }))}::jsonb, ${lit(id('owner'))}, 'reception');`),
            /WALK_IN_ALREADY_QUEUED/, 'the desk adds a number once');
    });

    await check('the client sees what stands before them and what they could do instead', () => {
        q.book('s', 1, 31, { name: 'Запись 1' });
        q.book('s', 31, 61, { name: 'Запись 2' });
        const later = q.book('s', 300, 330, { client: 'c6' });
        const seen = q.preview('c6', 's', S.s30);
        assert.equal(seen.position, 1);
        assert.equal(seen.booked_ahead, 2, 'two people with a booking come before');
        near(minutesFromNow(seen.eta_start), 61, 'after them');
        assert.equal(seen.own_booking.id, later, 'their own booking today is named');
        assert.ok(minutesFromNow(seen.online_start) >= 30 && minutesFromNow(seen.online_start) <= 90, `the first online time: ${minutesFromNow(seen.online_start)}`);
        const anyone = q.preview('c6', null, S.s30);
        const times = anyone.options.filter(option => option.online_start).map(option => option.online_start).sort();
        assert.ok(times.length > 0 && anyone.online_start === times[0], '«Любой мастер»: the earliest time of all');
        const alone = anyone.options.find(option => option.online_start);
        assert.equal(q.preview('c6', q.masters.find(name => id(name) === alone.staff_id), S.s30).online_start, alone.online_start, 'and each master has their own');
        const mine = q.join('c6', 's', S.s30);
        assert.equal(q.view(mine, true).booked_ahead, 2);
        assert.equal(q.view(mine).later_booking.id, later, 'and the desk sees that they are booked later');
        assert.equal(q.view(mine, true).later_booking, undefined);
        const panel = q.panel().staff.find(s => s.staff_id === id('s'));
        assert.deepEqual(panel.bookings.map(b => b.client_name), ['Запись 1', 'Запись 2', 'Клиент c6'], 'the bookings around the queue');
        assert.equal(panel.accepts, true);
    });

    await check('the client knows how «подходите» reaches them, the salon whether it does', () => {
        const mine = q.join('c23', 'told', S.s30);
        const says = (by, message) => {
            assert.equal(q.view(mine, true).told_by, by, message);
            assert.equal(q.view(mine).gets_messages, by !== 'none', `the salon: ${message}`);
        };
        const profile = change => sql(`update public.profiles set ${change} where id = ${lit(id('c23'))};`);
        says('none', 'no app and no Telegram');
        profile(`telegram_id = ${lit(String(9_000_000_000 + (Date.now() % 1_000_000_000)))}, telegram_verified = false`);
        says('none', 'a Telegram that was not confirmed');
        profile('telegram_verified = true');
        says('telegram', 'a confirmed one');
        profile('notify_telegram = false');
        says('none', 'switched off');
        sql(`insert into public.push_tokens(user_id, token, platform) values (${lit(id('c23'))}, ${lit(`ExponentPushToken[${q.tag}]`)}, 'android');`);
        says('app', 'the app comes first');
        // The way itself stays with the client; the desk hears yes or no, about everybody in the queue.
        assert.equal(q.view(mine).told_by, undefined);
        assert.equal(q.view(mine, true).gets_messages, undefined);
        q.add('told', S.s30, 'Гость', { client_phone: '+996555000111' });
        assert.deepEqual(q.panel().staff.find(s => s.staff_id === id('told')).entries.map(e => e.gets_messages), [true, false], 'nobody writes to a guest of the desk');
        q.act(mine, 'start');
        assert.equal(q.view(mine, true).told_by, null, 'with the master: there is nothing to wait for');
        assert.equal(q.view(mine).gets_messages, null);
    });

    await check('switching the queue off keeps the people who wait', () => {
        const mine = q.join('c7', 't', S.s30);
        sql(`update public.businesses set walk_in_queue_mode = 'off' where id = ${lit(q.B)};`);
        assert.match(refusal(q.joinSql('c8', 't', S.s30)), /WALK_IN_DISABLED/);
        assert.ok(q.panel().staff.some(s => s.entries.some(e => e.id === mine.id)), 'the panel still shows them');
        assert.equal(q.act(mine, 'call').entry.status, 'called');
        assert.equal(q.act(mine, 'start').entry.status, 'serving');
        assert.equal(q.act(mine, 'done').entry.status, 'done');
        sql(`update public.businesses set walk_in_queue_mode = 'clients' where id = ${lit(q.B)};`);
    });

    await check('«Не подошёл» can be taken back within the hour', () => {
        const mine = q.join('c9', 'u', S.s30);
        const behind = q.add('u', S.s30, 'Второй');
        q.act(mine, 'skip');
        stands(spot(behind.booking_id), 0, 30, 'the second came forward');
        assert.ok(q.panel().staff.find(s => s.staff_id === id('u')).recent.some(e => e.id === mine.id), 'the panel offers to return them');
        const back = q.act(mine, 'return');
        assert.equal(back.entry.status, 'waiting');
        assert.equal(back.entry.position, 1, 'their own place');
        assert.equal(spot(mine.booking_id).status, 'confirmed');
        stands(spot(mine.booking_id), 0, 30, 'first again');
        stands(spot(behind.booking_id), 30, 60, 'the second after them');
        assert.equal(q.act(mine, 'return').changed, false, 'a second tap');
        q.act(mine, 'skip');
        sql(`update public.walk_in_queue_entries set closed_at = now() - interval '61 minutes' where id = ${lit(mine.id)};`);
        assert.match(q.actRefusal(mine, 'return'), /WALK_IN_INVALID_TRANSITION/);
        sql(`update public.walk_in_queue_entries set closed_at = now() where id = ${lit(mine.id)};`);
        const second = q.join('c9', 'v', S.s30);
        assert.match(q.actRefusal(mine, 'return'), /WALK_IN_ALREADY_QUEUED/, 'they stand in the queue of another master already');
        assert.equal(spot(mine.booking_id).status, 'no_show', 'and nothing changed');
        q.act(second, 'remove');
    });

    await check('«Готово, следующий» is one press, and a second one calls nobody', () => {
        const [one, two, three] = [q.add('w', S.s30, 'Первый'), q.add('w', S.s30, 'Второй'), q.add('w', S.s30, 'Третий')];
        q.act(one, 'start');
        const pressed = q.next('w', { finish: one, expected: two });
        assert.equal(pressed.entry.id, two.id);
        assert.equal(pressed.entry.status, 'called');
        assert.deepEqual(pressed.finished, [one.id]);
        const again = q.next('w', { finish: one, expected: two });
        assert.equal(again.changed, false);
        assert.equal(q.view(two).status, 'called', 'the second tap does not finish the person it called');
        assert.equal(q.view(three).status, 'waiting', 'and does not call the third');
        q.act(two, 'start');
        q.act(three, 'remove');
        const nobody = q.next('w', { finish: two, expected: three });
        assert.equal(q.view(two).status, 'done', 'the expected person has left: the visit is finished all the same');
        assert.deepEqual(nobody.finished, [two.id]);
        assert.match(refusal(`select public.walk_in_call_next(${lit(id('w'))}, ${lit(id('owner'))}, 'reception');`), /WALK_IN_QUEUE_EMPTY/, 'the old call with three arguments');
        const last = q.add('w', S.s30, 'Четвёртый');
        assert.equal(q.next('w').entry.id, last.id);
    });

    await check('a master who does not take the queue', () => {
        const before = q.add('x', S.s30, 'Бакыт');
        sql(`update public.staff set walk_in_enabled = false where id = ${lit(id('x'))};`);
        assert.equal(q.preview('c8', 'x', S.s30).reason, 'staff_unavailable');
        assert.match(refusal(q.joinSql('c8', 'x', S.s30)), /WALK_IN_STAFF_UNAVAILABLE/);
        assert.ok(!q.preview('c8', null, S.s30).options.some(o => o.staff_id === id('x') && o.available), '«Любой мастер» passes them by');
        const row = q.panel().staff.find(s => s.staff_id === id('x'));
        assert.equal(row.accepts, false, 'the panel keeps the master while somebody waits');
        q.act(before, 'remove');
        assert.ok(!q.panel().staff.some(s => s.staff_id === id('x')), 'and lets them go afterwards');
    });

    await check('with «Финансы» off «Готово» is «Выполнено», and «Пришёл» seats the person', () => {
        q.financeOff(true);
        const waits = q.add('y', S.s30, 'Бакыт');
        q.act(waits, 'start');
        q.act(waits, 'done');
        assert.equal(spot(waits.booking_id).status, 'paid');
        const arrived = q.add('z9', S.s30, 'Нурлан');
        q.shift(arrived.booking_id, -3, 27);
        const next = q.add('z9', S.s30, 'Третий');
        q.shift(arrived.booking_id, -3, 27);
        service(`select public.mark_booking_attendance_command(${lit(arrived.booking_id)}, ${lit(q.B)}, ${lit(id('owner'))}, true);`);
        assert.equal(q.view(arrived).status, 'serving', 'pressed on arrival: the visit goes on');
        stands(spot(next.booking_id), 27, 57, 'the next one waits for its end');
        q.act(arrived, 'done');
        stands(spot(next.booking_id), 0, 30, 'and comes when it is over');
        // «Пришёл» on the booking of a person who waits, while the visit before was never finished.
        const [before, comes] = [q.add('sits', S.s15, 'Первый'), q.add('sits', S.s30, 'Второй')];
        q.act(before, 'start');
        q.shift(before.booking_id, -20, -5);
        q.shift(comes.booking_id, -5, 25);
        service(`select public.mark_booking_attendance_command(${lit(comes.booking_id)}, ${lit(q.B)}, ${lit(id('owner'))}, true);`);
        assert.deepEqual([q.view(before).status, spot(before.booking_id).status], ['done', 'paid'], 'the visit before is over, and it is «Выполнено» like any other');
        assert.equal(q.view(comes).status, 'serving');
        // «Пришёл» on arrival, and the visit takes longer than planned: whatever the clock says, the person is still in the chair.
        const [slow, behind] = [q.add('long', S.s30, 'Первый'), q.add('long', S.s30, 'Второй')];
        service(`select public.mark_booking_attendance_command(${lit(slow.booking_id)}, ${lit(q.B)}, ${lit(id('owner'))}, true);`);
        q.shift(slow.booking_id, -40, -10);
        q.shift(behind.booking_id, -10, 20);
        q.cron();
        assert.deepEqual([q.view(slow).status, spot(slow.booking_id).status], ['serving', 'paid'], 'the clock ends no visit');
        near(q.view(behind, true).delay_min, 10, 'the next person sees that the master runs late');
        q.shift(slow.booking_id, -95, -65);
        q.cron();
        assert.deepEqual([q.view(slow).status, q.view(slow).close_reason, spot(slow.booking_id).status], ['done', 'stale', 'paid'], 'an hour over: forgotten, and still «Выполнено»');
        q.financeOff(false);
    });

    await check('nobody books over a visit that goes on, and a promise given before is kept', () => {
        const held = q.book('z', 5, 35, { status: 'hold', expires: 10 });
        const waits = q.add('z', S.s30, 'Бакыт');
        stands(spot(waits.booking_id), 35, 65, 'a hold is respected');
        q.act(waits, 'start');
        assert.equal(spot(waits.booking_id).off, true);
        assert.match(run(`insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name)
            values (${lit(q.B)}, ${lit(q.A)}, ${lit(S.s15)}, ${lit(id('z'))}, now() + interval '20 minutes', now() + interval '34 minutes', 'confirmed', 'web', 'Поздний');`, true).stderr,
        /SCHEDULE_SLOT_TAKEN|no_overlap/, 'no new booking on top');
        sql(`update public.bookings set status = 'confirmed', expires_at = null where id = ${lit(held)};`);
        assert.equal(spot(held).status, 'confirmed', 'the client who was finishing the booking gets it');
        const offered = sql(`select count(*) from public.get_free_slots_service_day_v2(p_biz_id => ${lit(q.B)}, p_service_id => ${lit(S.s15)}, p_day => ${lit(q.today)}, p_per_staff => 200, p_step_min => 15, p_staff_id => ${lit(id('z'))}) x
            where x.start_at < now() + interval '29 minutes' and x.start_at >= now();`);
        assert.equal(offered, '0', 'and nobody is offered the time of the visit');
    });

    await check('the safety net: a forgotten visit ends, a forgotten queue closes, an idle one stops sliding', () => {
        const forgotten = q.add('z2', S.s30, 'Первый');
        const behind = q.add('z2', S.s30, 'Второй');
        q.act(forgotten, 'start');
        q.shift(forgotten.booking_id, -95, -65);
        q.cron();
        assert.equal(q.view(forgotten).status, 'done');
        assert.equal(q.view(forgotten).close_reason, 'stale');
        assert.equal(q.view(behind).status, 'waiting', 'the people behind stay');
        stands(spot(behind.booking_id), 0, 30, 'and come forward');

        const idle = q.add('z3', S.s30, 'Первый');
        q.shift(idle.booking_id, -50, -20);
        sql(`update public.walk_in_queue_entries set joined_at = now() - interval '50 minutes', ready_since = now() - interval '50 minutes' where id = ${lit(idle.id)};`);
        q.cron();
        stands(spot(idle.booking_id), -50, -20, 'nobody has touched the queue for 45 minutes: it keeps no coming hours');
        const woken = q.add('z3', S.s15, 'Второй');
        stands(spot(idle.booking_id), 0, 30, 'the next press plans it again');
        stands(spot(woken.booking_id), 30, 45, 'the new person after them');

        const [lost, lostToo] = [q.add('z4', S.s30, 'Первый'), q.add('z4', S.s30, 'Второй')];
        sql(`update public.walk_in_queue_entries set joined_at = now() - interval '131 minutes', ready_since = now() - interval '125 minutes' where id = ${lit(lost.id)};
             update public.walk_in_queue_entries set joined_at = now() - interval '130 minutes' where id = ${lit(lostToo.id)};`);
        q.cron();
        assert.deepEqual([q.view(lost).status, q.view(lostToo).status], ['expired', 'expired'], 'two hours of silence: the whole queue is closed');

        // The first person no longer fits today; the second has been due for two hours. Nobody waits for the first one.
        const [long, short] = [q.add('idle', S.s60, 'Первый'), q.add('idle', S.s15, 'Второй')];
        q.shift(long.booking_id, 700, 760, true);
        q.shift(short.booking_id, -125, -110);
        sql(`update public.walk_in_queue_entries set joined_at = now() - interval '140 minutes', fits_today = false where id = ${lit(long.id)};
             update public.walk_in_queue_entries set joined_at = now() - interval '130 minutes', ready_since = now() - interval '125 minutes' where id = ${lit(short.id)};`);
        q.cron();
        assert.deepEqual([q.view(long).status, q.view(short).status], ['expired', 'expired'], 'a person who does not fit today does not keep a forgotten queue');
    });

    await check('past closing time the answer says so', () => {
        const waits = q.add('z5', S.s30, 'Бакыт');
        q.dayEndsIn('z5', 12);
        const called = q.act(waits, 'call');
        assert.equal(called.over_hours, true);
        assert.equal(called.conflict, null);
        stands(spot(waits.booking_id), 0, 30, 'served all the same');
    });

    await check('two sessions at once: nothing is refused, nothing is lost', async () => {
        const booked = q.book('z6', 1, 61);
        const [first, second] = [q.add('z6', S.s30, 'Первый'), q.add('z6', S.s30, 'Второй')];
        const [cancel, call] = await Promise.all([
            asyncSql(`begin; update public.bookings set status = 'cancelled' where id = ${lit(booked)}; select pg_sleep(0.3); commit;`),
            asyncSql(asService(`select pg_sleep(0.1); select public.walk_in_call_next(${lit(id('z6'))}, ${lit(id('owner'))}, 'reception', null, ${lit(first.id)});`)),
        ]);
        assert.equal(cancel.code, 0, cancel.err);
        assert.equal(call.code, 0, call.err);
        assert.equal(q.view(first).status, 'called');
        q.cron();
        stands(spot(second.booking_id), 30, 60, 'the second right after the first');

        // A booking goes to another master while that master's old queue is in a long command: the move is not refused, the cron catches up.
        const moved = q.book('z7', 1, 61);
        const waits = q.add('z7', S.s30, 'Бакыт');
        const holder = asyncSql(`begin; select 1 from public.staff where id = ${lit(id('z7'))} for update; select pg_sleep(3); commit;`);
        await new Promise(resolve => setTimeout(resolve, 700));
        const began = Date.now();
        const quick = await asyncSql(`update public.bookings set staff_id = ${lit(id('z8'))} where id = ${lit(moved)};`);
        assert.equal(quick.code, 0, quick.err);
        assert.ok(Date.now() - began < 2500, `the move took ${Date.now() - began} ms`);
        await holder;
        assert.equal(sql(`select staff_id from public.bookings where id = ${lit(moved)};`), id('z8'));
        q.cron();
        stands(spot(waits.booking_id), 0, 30, 'the next run of the cron plans the queue');
    });

    await check('a person who left the queue cancelled no booking: reports, client card, client list', () => {
        const left = q.join('c11', 'z8', S.s30);
        service(`select public.walk_in_command(${lit(left.id)}, 'leave', ${lit(id('c11'))}, 'client');`);
        const cancelled = q.book('z8', 200, 230, { client: 'c11' });
        sql(`update public.bookings set status = 'cancelled' where id = ${lit(cancelled)};`);
        const owner = lit(id('owner'));
        const asOwner = `set request.jwt.claims = '${JSON.stringify({ sub: id('owner'), role: 'authenticated' })}'; set role authenticated;`;
        const report = JSON.parse(service(`select public.business_reports(${lit(q.B)}, ${owner}, ${lit(q.today)}, ${lit(q.today)}, null, ${lit(id('z8'))}) -> 'bookings';`));
        assert.equal(report.cancelled, 1, 'the booking by time only');
        const card = JSON.parse(sql(`${asOwner} select public.business_client_card(${lit(q.B)}, ${lit(`a:${id('c11')}`)});`));
        assert.equal(card.summary.cancellations, 1, 'the client card');
        const page = JSON.parse(sql(`${asOwner} select public.business_clients_page(${lit(q.B)}, ${lit(q.phone('c11'))});`));
        assert.equal(JSON.stringify(page).includes('"cancellations":1'), true, 'the client list');
    });

    await check('the history of bookings has no noise from the queue, and no ordinary message went out', () => {
        const moved = Number(sql(`select count(*) from public.booking_events e join public.bookings b on b.id = e.booking_id where b.biz_id = ${lit(q.B)} and b.source = 'walk_in' and e.kind = 'moved';`));
        assert.equal(moved, 0, 'the plan of the queue is not a move');
        assert.equal(sql(`select count(*) from public.booking_notification_outbox o join public.bookings b on b.id = o.booking_id
            where b.biz_id = ${lit(q.B)} and b.source = 'walk_in' and o.event_type in ('confirm', 'cancel', 'reminder_24h', 'reminder_2h');`), '0');
        assert.equal(sql(`select count(*) from public.bookings where biz_id = ${lit(q.B)} and source = 'web' and off_calendar;`), '0', 'an ordinary booking is always on the calendar');
    });

    await check('a visit that is over does not hold the schedule of today, one that goes on now does', () => {
        const past = lit(id('past'));
        const command = (call, args) => serviceJson(`select public.${call}(${past}, ${lit(q.B)}, ${lit(id('owner'))},
            (select max(revision) from public.staff_schedule_versions where staff_id = ${past}), ${args});`);
        const off = { intervals: [], breaks: [] };
        const publish = (kind, days) => command('publish_staff_schedule', `${lit(kind)}, ${lit(q.today)}, ${lit(q.A)}, ${json(days)}`);
        const usual = () => command('reset_staff_schedule_day', lit(q.today));
        const hours = () => Number(sql(`select jsonb_array_length(public.schedule_effective_day(${past}, ${lit(q.today)}) -> 'intervals');`));
        // Called in on a day off: this day has hours of its own, the usual week has none.
        q.dayEndsIn('past', 600);
        const [served, noted] = [q.book('past', -90, -60), q.book('past', -60, -30, { status: 'paid' })];
        const queued = q.add('past', S.s15, 'Азамат');
        q.act(queued, 'start');
        q.act(queued, 'done');
        q.shift(queued.booking_id, -25, -20);
        const week = publish('week', Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map(day => [day, off])));
        assert.equal(week.ok, true, `a week from today, the day keeps its own hours: ${JSON.stringify(week)}`);

        const now = q.book('past', -10, 20);
        for (const [name, answer] of [['«Вернуть обычный график»', usual()], ['a day off', publish('day', { day: off })]]) {
            assert.deepEqual([answer.ok, answer.error, answer.total, answer.conflicts.map(row => row.id)],
                [false, 'SCHEDULE_BOOKING_CONFLICT', 1, [now]], `${name}: only the visit that goes on now`);
        }
        sql(`update public.bookings set status = 'cancelled' where id = ${lit(now)};`);
        assert.equal(usual().ok, true, 'nothing is left to decide');
        assert.equal(hours(), 0, 'the day off is back');
        sql(`update public.bookings set status = 'paid' where id in (${lit(served)}, ${lit(queued.booking_id)});`);
        for (const [visit, from, to] of [[served, -90, -60], [noted, -60, -30], [queued.booking_id, -25, -20]]) {
            stands(spot(visit), from, to, 'the visit stays where it was');
            assert.equal(spot(visit).status, 'paid', 'and can be marked as done');
        }
    });
});

// «Любой мастер» (20261231710000): the client goes to the master with the least booked time that day.
await withQueueSalon({ masters: ['a', 'b', 'c'], clients: ['c1', 'c2'] }, async q => {
    const { S, id } = q;
    const name = staffId => ['a', 'b', 'c'].find(master => id(master) === staffId);
    const day = shift => `${lit(q.today)}::date + ${shift}`;
    const anySql = (services, shift = 0) => `select staff_id, round(extract(epoch from start_at - date_trunc('minute', now())) / 60) as at,
        round(extract(epoch from end_at - start_at) / 60) as minutes from public.get_free_slots_any_master_v1(${lit(q.B)}, ${lit(q.A)}, ${day(shift)}, ${lit(`{${services.join(',')}}`)}::uuid[])`;
    const any = (services = [S.s30], shift = 0) => JSON.parse(service(`select coalesce(json_agg(x), '[]'::json) from (${anySql(services, shift)}) x;`))
        .map(row => ({ master: name(row.staff_id), at: Number(row.at), minutes: Number(row.minutes) }));
    /** Who gets the first start not earlier than so many minutes from now. */
    const who = (rows, minutes) => rows.find(row => row.at >= minutes)?.master;

    await check('«Любой мастер» by time: the least booked master of the day gets the client', () => {
        q.book('a', 60, 180);
        q.book('b', 60, 120);
        let rows = any();
        assert.equal(new Set(rows.map(row => row.at)).size, rows.length, 'every start once');
        assert.deepEqual(rows.map(row => row.at), rows.map(row => row.at).sort((x, y) => x - y), 'in order');
        assert.ok(rows[0].at > 30, 'from half an hour ahead, as every booking');
        assert.deepEqual([...new Set(rows.map(row => row.master))], ['c'], 'nobody booked «c» yet');
        q.book('c', 240, 420);
        rows = any();
        assert.equal(who(rows, 75), 'c', '«a» and «b» are busy then');
        assert.equal(who(rows, 250), 'b', 'one hour of work, against two and three');
        assert.equal(who(rows, 500), 'b');
        // It is eleven o'clock and some minutes in this salon: the last start of the day is at least 670 minutes ahead.
        const held = q.book('b', 500, 590, { status: 'hold', expires: 5 });
        assert.equal(who(any(), 620), 'a', 'a time somebody is confirming counts');
        sql(`update public.bookings set expires_at = now() - interval '1 minute' where id = ${lit(held)};`);
        assert.equal(who(any(), 620), 'b', 'and not when it was given up');
        sql(`update public.bookings set status = 'cancelled' where staff_id = ${lit(id('a'))};`);
        assert.equal(who(any(), 620), 'a', 'neither does a cancelled booking');
    });

    await check('«Любой мастер» by time: equal masters take turns by day; services, rights and input', () => {
        const first = Array.from({ length: 30 }, (_, i) => any([S.s30], i + 1));
        assert.deepEqual([...new Set(first.map(rows => rows[0].master))].sort(), ['a', 'b', 'c'], 'not always the same one');
        assert.ok(first.every(rows => new Set(rows.map(row => row.master)).size === 1), 'one order within a day');
        const together = any([S.s15, S.s30], 2);
        assert.ok(together.length > 0 && together.every(row => row.minutes === 45), 'several services: their time together');
        sql(`update public.service_staff set is_active = false where service_id = ${lit(S.s60)} and staff_id <> ${lit(id('b'))};`);
        assert.deepEqual([...new Set(Array.from({ length: 8 }, (_, i) => any([S.s60, S.s15], i + 3)).flat().map(row => row.master))], ['b'], 'only who does every service');
        assert.ok(Number(sql(`set role anon; select count(*) from public.get_free_slots_any_master_v1(${lit(q.B)}, ${lit(q.A)}, ${day(2)}, ${lit(`{${S.s30}}`)}::uuid[]);`)) > 0, 'a guest');
        const refused = input => /ERROR:\s+(.*)/.exec(run(`set role anon; select * from public.get_free_slots_any_master_v1(${input});`, true).stderr)?.[1];
        assert.equal(refused(`${lit(q.B)}, ${lit(q.A)}, ${day(2)}, '{}'::uuid[]`), 'INVALID_SLOTS_INPUT');
        assert.equal(refused(`${lit(q.B)}, ${lit(q.A)}, ${day(2)}, ${lit(`{${randomUUID()}}`)}::uuid[]`), 'SERVICE_NOT_FOUND_OR_INACTIVE');
        assert.equal(refused(`${lit(randomUUID())}, ${lit(q.A)}, ${day(2)}, ${lit(`{${S.s30}}`)}::uuid[]`), 'BRANCH_NOT_FOUND_OR_INACTIVE');
        assert.match(run('set role anon; select private.staff_day_minutes(gen_random_uuid(), current_date);', true).stderr, /permission denied/);
    });

    await check('«Любой мастер» in the queue: all are free, the least booked one gets the person', () => {
        // Booked today: «b» 60 minutes, «c» 180, «a» nothing (the case above cancelled it).
        assert.equal(q.preview('c1', null, S.s30).staff_id, id('a'));
        const over = q.add('a', S.s30, 'Долгий визит');
        q.act(over, 'start');
        q.shift(over.booking_id, -42, -12);
        assert.equal(q.preview('c1', null, S.s30).staff_id, id('b'), 'twelve minutes over and still in the chair: «a» is not free yet');
        q.act(over, 'done');
        assert.equal(q.preview('c1', null, S.s30).staff_id, id('a'));
        const one = q.add(null, S.s30, 'Бакыт');
        assert.equal(one.staff_id, id('a'));
        const two = q.add(null, S.s30, 'Нурлан');
        assert.equal(two.staff_id, id('b'), '«a» has somebody now');
        assert.equal(q.join('c1', null, S.s30).staff_id, id('c'), 'an empty queue first, however much was booked');
    });
});

// «Любой мастер» in the booking itself (20261231730000): the database chooses, under the lock.
await withQueueSalon({ masters: ['a', 'b', 'c'], clients: ['c1', 'c2', 'c3', 'c4', 'c5'] }, async q => {
    const { S, id } = q;
    const tomorrow = `${lit(q.today)}::date + 1`;
    const name = staffId => ['a', 'b', 'c'].find(master => id(master) === staffId);
    const list = `public.get_free_slots_any_master_v1(${lit(q.B)}, ${lit(q.A)}, ${tomorrow}, ${lit(`{${S.s30}}`)}::uuid[])`;
    /** The starts of tomorrow, four to an hour; every case takes hours of its own. */
    const starts = JSON.parse(service(`select json_agg(r.start_at order by r.start_at) from ${list} r;`));
    const command = (payload, secret, client) => ({ key = randomUUID(), ...extra } = {}) => `select public.create_confirmed_booking(${lit(key)},
        ${json({ biz_id: q.B, branch_id: q.A, service_id: S.s30, any_staff: true, ...payload, ...extra })}, ${lit(secret)}, ${lit(client)});`;
    const request = (client, master, start, extra) => command({ staff_id: id(master), start_at: start }, null, id(client))(extra);
    const guest = (master, start, extra) => command({ staff_id: id(master), start_at: start, client_name: 'Гость', client_phone: `+99655${String(Date.now()).slice(-7)}` }, 'ab'.repeat(32), null)(extra);
    const book = statement => JSON.parse(service(statement));
    const busy = (master, start, minutes = 30) => sql(`insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name)
        values (${lit(q.B)}, ${lit(q.A)}, ${lit(S.s30)}, ${lit(id(master))}, ${lit(start)}, ${lit(start)}::timestamptz + interval '${minutes} minutes', 'confirmed', 'web', 'Занято');`);
    const chosen = { any_staff: undefined };

    await check('the answer was lost and the list names another master now: the second press is the same booking', () => {
        const key = randomUUID();
        const first = book(request('c1', 'a', starts[8], { key }));
        assert.deepEqual([first.confirmed, name(first.staff_id)], [true, 'a'], 'the master the client was shown');
        assert.notEqual(name(JSON.parse(service(`select to_json(r.staff_id) from ${list} r where r.start_at = ${lit(starts[8])};`))), 'a', 'the list names somebody else for this time');
        assert.deepEqual(book(request('c1', 'b', starts[8], { key })), first);
        assert.equal(sql(`select count(*) from public.bookings where client_id = ${lit(id('c1'))};`), '1', 'one visit');
        assert.match(refusal(request('c1', 'b', starts[8], { key, ...chosen })), /BOOKING_REQUEST_CONFLICT/, 'a chosen master is another request');
        const kept = randomUUID();
        const own = book(request('c1', 'b', starts[12], { key: kept, ...chosen }));
        assert.equal(name(own.staff_id), 'b');
        assert.match(refusal(request('c1', 'c', starts[12], { key: kept, ...chosen })), /BOOKING_REQUEST_CONFLICT/, 'and so is another chosen master');
    });

    await check('the named master was taken a second earlier: the least booked of those who are free', () => {
        busy('a', starts[16]);
        busy('b', starts[30], 90);
        const got = book(request('c2', 'a', starts[16]));
        assert.equal(name(got.staff_id), 'c');
        assert.equal(sql(`select staff_id from public.bookings where id = ${lit(got.booking_id)};`), got.staff_id, 'the answer names who got the client');
        assert.match(refusal(request('c3', 'a', starts[16], chosen)), /time slot is already booked/, 'a chosen master stays the chosen one');
        busy('b', starts[16]);
        const key = randomUUID();
        assert.match(refusal(request('c3', 'a', starts[16], { key })), /time slot is already booked/, 'nobody is free');
        assert.equal(name(book(request('c3', 'b', starts[22], { key })).staff_id), 'b', 'a refused request leaves nothing behind');
    });

    await check('five clients at the same second, three masters: three visits, no deadlock', async () => {
        const answers = await Promise.all(['c1', 'c2', 'c3', 'c4', 'c5'].map(client => asyncSql(asService(request(client, 'a', starts[44])))));
        const won = answers.filter(({ code }) => code === 0).map(({ out }) => name(JSON.parse(out).staff_id));
        assert.deepEqual(won.sort(), ['a', 'b', 'c'], answers.map(({ err }) => err).join('\n'));
        assert.deepEqual(answers.filter(({ code }) => code !== 0).map(({ err }) => /time slot is already booked/.test(err)), [true, true]);
    });

    await check('the same request twice at the same second, with another master shown: one visit, one answer', async () => {
        const key = randomUUID();
        const answers = await Promise.all(['a', 'b', 'c'].map(master => asyncSql(asService(request('c4', master, starts[40], { key })))));
        assert.deepEqual(answers.map(({ code }) => code), [0, 0, 0], answers.map(({ err }) => err).join('\n'));
        assert.equal(new Set(answers.map(({ out }) => out)).size, 1, 'the same booking and the same master');
        assert.equal(sql(`select count(*) from public.bookings where client_id = ${lit(id('c4'))} and start_at = ${lit(starts[40])};`), '1');
    });

    await check('the named master is away or over the plan; a guest; several services', () => {
        const dayOff = `insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
            values (${lit(id('a'))}, ${lit(q.B)}, ${lit(q.A)}, 'day', ${tomorrow}, '{"day":{"intervals":[],"breaks":[]}}', 2, private.day_off_system_actor());`;
        const away = JSON.parse(sql(`begin; ${dayOff} ${asService(request('c4', 'a', starts[52]))} rollback;`));
        assert.equal(away.confirmed && name(away.staff_id) !== 'a', true, 'a day off was given since');
        // On «Старт» two masters are online; whoever is asked for the list, the owner too, is offered these two.
        const launched = 'update public.billing_settings set launched_at = now() - interval \'1 hour\' where id;';
        const hidden = name(sql(`begin; ${launched} select (private.online_hidden_staff(${lit(q.B)}, null))[1]; rollback;`));
        const offered = claims => sql(`begin; ${launched} set local request.jwt.claims = ${lit(JSON.stringify(claims))}; set local role ${claims.role};
            select string_agg(distinct r.staff_id::text, ',') from ${list} r; rollback;`).split(',').map(name).sort();
        const online = ['a', 'b', 'c'].filter(master => master !== hidden);
        assert.equal(online.length, 2);
        for (const claims of [{ role: 'anon' }, { sub: id('owner'), role: 'authenticated' }, { sub: id('u_a'), role: 'authenticated' }]) {
            assert.ok(offered(claims).every(master => online.includes(master)), `${claims.sub ? 'the team' : 'a guest'} is not offered ${hidden}`);
        }
        const over = JSON.parse(sql(`begin; ${launched} ${asService(request('c4', hidden, starts[52]))} rollback;`));
        assert.ok(online.includes(name(over.staff_id)), 'the plan hides the named master');

        busy('c', starts[60], 60);
        const got = book(guest('c', starts[60], { service_id: undefined, services: [S.s15, S.s30].map((service_id, order_index) => ({ service_id, duration_min: 1, order_index })) }));
        assert.notEqual(name(got.staff_id), 'c');
        assert.equal(sql(`select source || ' ' || extract(epoch from end_at - start_at) / 60 || ' ' || (select count(*) from public.booking_services s where s.booking_id = b.id)
            from public.bookings b where id = ${lit(got.booking_id)};`).replace(/\.0+/, ''), 'guest 45 2', 'a guest, two services');
    });

    await check('a refusal that is not about the master is said as it is', () => {
        assert.match(refusal(request('c5', 'a', starts[70], { service_id: randomUUID() })), /service not found or inactive/);
        assert.match(refusal(request('c5', 'a', new Date(Date.now() + 90 * 86_400_000).toISOString())), /BOOKING_TOO_FAR_AHEAD/);
        assert.match(refusal(request('c5', 'a', new Date(Date.now() - 3_600_000).toISOString())), /SLOT_IN_PAST/);
        for (const call of ["private.client_booking_take(null, null, null, null, null, null, null, null, null, null, null)", "private.any_master_order(null, null, null, null)"]) {
            assert.match(run(`set role authenticated; select ${call};`, true).stderr, /permission denied/, call);
        }
    });
});

// A closed shift ends the day for clients (20261231740000): the schedule still says «до 23:59».
await withQueueSalon({ masters: ['a', 'b'], clients: ['c1', 'c2'] }, async q => {
    const { S, id } = q;
    const day = shift => `${lit(q.today)}::date + ${shift}`;
    const [a, b] = [lit(id('a')), lit(id('b'))];
    const nobody = { role: 'anon' };
    const as = (claims, query) => sql(`begin; set local request.jwt.claims = ${lit(JSON.stringify(claims))}; set local role ${claims.role}; ${query} rollback;`);
    const team = user => ({ sub: id(user), role: 'authenticated' });
    /** How many starts of that day every list of a client has for a master. */
    const lists = (master, shift, claims = nobody) => as(claims, `select concat_ws(' ',
        (select count(*) from public.get_free_slots_service_day_v2(${lit(q.B)}, ${lit(S.s30)}, ${day(shift)}, 400, 15, ${master})),
        (select count(*) from public.get_free_slots_complex_day_v1(${lit(q.B)}, ${lit(q.A)}, ${master}, ${day(shift)}, 45, 15, 400)),
        (select jsonb_array_length(public.get_free_slots_page_v1(${lit(q.B)}, ${lit(q.A)}, ${day(shift)}, ${lit(S.s30)}, null, ${master}, null, 100) -> 'slots')),
        (select count(*) from public.get_free_slots_any_master_v1(${lit(q.B)}, ${lit(q.A)}, ${day(shift)}, ${lit(`{${S.s30}}`)}::uuid[]) r where r.staff_id = ${master}));`).split(' ').map(Number);
    /** The same on the salon page: the server asks for it. */
    const strip = (master, shift) => Number(service(`select count(start_at) from public.get_public_branch_starts_v1(${lit(q.A)}, ${day(shift)}, 1, ${lit(`{${S.s30}}`)}::uuid[], null, null, ${master});`));
    const own = q.book('a', 24 * 60 + 60, 24 * 60 + 90, { client: 'c1' });
    const move = shift => JSON.parse(service(`select public.client_booking_move_starts(${lit(own)}, ${day(shift)});`)).length;
    const later = minutes => sql(`select to_json(date_trunc('hour', now()) + interval '${minutes} minutes');`).replaceAll('"', '');
    const request = (client, start, extra = {}) => `select public.create_confirmed_booking(${lit(randomUUID())},
        ${json({ biz_id: q.B, branch_id: q.A, service_id: S.s30, staff_id: id('a'), start_at: start, ...extra })}, null, ${lit(id(client))});`;

    await check('the shift is closed: no list offers the rest of the day, other days and other masters are as they were', () => {
        // b has the longer day of the two: «Любой мастер» would name a.
        q.book('b', 40, 200);
        q.shiftIs('a', 'open');
        const before = lists(a, 0);
        assert.ok(before.every(count => count > 0), `an open shift changes nothing: ${before}`);
        assert.ok(strip(a, 0) > 0 && move(0) > 0);
        const tomorrow = lists(a, 1).slice(0, 3);
        q.shiftIs('a', 'closed');
        assert.deepEqual(lists(a, 0), [0, 0, 0, 0], 'a client');
        assert.deepEqual([strip(a, 0), move(0)], [0, 0], 'the salon page, a move to today');
        assert.deepEqual(lists(a, 1).slice(0, 3), tomorrow, 'tomorrow');
        assert.ok(move(1) > 0);
        assert.ok(lists(b, 0).every(count => count > 0) && strip(b, 0) > 0, 'the other master');
        assert.equal(service(`select count(*) from public.get_public_branch_starts_v1(${lit(q.A)}, ${day(0)}, 1, ${lit(`{${S.s30}}`)}::uuid[], null, null, ${a}) where start_at is null;`), '1', 'not a day off: no free time');
        for (const user of ['owner', 'u_a', 'u_b']) assert.deepEqual(lists(a, 0, team(user)).slice(0, 3), before.slice(0, 3), `${user} books for the salon`);
        assert.deepEqual(lists(a, 0, team('c2')), [0, 0, 0, 0], 'a client who is signed in');
        q.financeOff(true);
        assert.deepEqual(lists(a, 0), before, 'without «Финансы» there are no shifts');
        q.financeOff(false);
        q.shiftIs('a', 'open');
        assert.deepEqual(lists(a, 0), before, 'opened again');
    });

    await check('the shift is closed: a page that is open since before that books nothing and moves nothing there', () => {
        q.shiftIs('a', 'closed');
        assert.equal(refusal(request('c2', later(360))), 'STAFF_NOT_BOOKABLE_ONLINE');
        const other = JSON.parse(service(request('c2', later(360), { any_staff: true })));
        assert.equal(other.staff_id, id('b'), '«Любой мастер»: somebody who is still there');
        assert.equal(JSON.parse(service(request('c2', later(24 * 60 + 360)))).confirmed, true, 'tomorrow');
        assert.equal(refusal(`select public.reschedule_booking_request(${lit(randomUUID())}, ${lit(own)}, ${lit(later(420))}, ${lit(id('c1'))});`), 'SCHEDULE_OUTSIDE_WORKING_HOURS');
        const guest = q.book('a', 24 * 60 + 120, 24 * 60 + 150);
        const phone = 'ab'.repeat(32);
        sql(`insert into public.whatsapp_assistant_drafts(biz_id, phone_hash, payload, summary, status, booking_id, channel) values (${lit(q.B)}, ${lit(phone)}, '{}', '{}', 'confirmed', ${lit(guest)}, 'telegram');`);
        const chat = start => `select public.move_booking_by_chat_guest(${lit(randomUUID())}, ${lit(guest)}, ${lit(start)}, ${lit(phone)});`;
        assert.equal(refusal(chat(later(420))), 'SCHEDULE_OUTSIDE_WORKING_HOURS', 'a guest of the chat');
        assert.equal(JSON.parse(service(chat(later(24 * 60 + 480)))).rescheduled, true, 'to another hour of tomorrow');
        assert.equal(service(`select public.create_internal_booking_request(${lit(randomUUID())}, ${json({ mode: 'simple', biz_id: q.B, branch_id: q.A, service_id: S.s30, duration_min: 30, staff_id: id('a'), start_at: later(480), client_name: 'Постоянная', client_phone: '+996555000111' })}, ${lit(id('owner'))}) ->> 'confirmed';`), 'true', 'the owner agreed with the master');
    });

    await check('what is still ahead today, before the shift is closed: who waits, who is booked, what is in the shift already', () => {
        // Of «b», with an open shift: the booking of the first case (40..200) and the one «Любой мастер» gave.
        q.shiftIs('b', 'open');
        const ahead = master => JSON.parse(service(`select public.staff_day_ahead(${lit(id(master))});`));
        const minutes = value => Math.round((Date.parse(value) - Date.now()) / 60_000);
        const before = ahead('b');
        assert.deepEqual([before.waiting, before.booked_ahead], [0, 2]);
        near(minutes(before.next_booking_at), 40, 'the nearest one');
        q.book('b', -20, 10);
        q.book('b', 210, 240, { status: 'hold', expires: 5 });
        q.book('b', 250, 280, { status: 'cancelled' });
        const waits = q.add('b', S.s15, 'Бакыт');
        assert.deepEqual(ahead('b'), { ...before, waiting: 1 }, 'begun, being confirmed and cancelled ones are not ahead; the queue is counted apart');
        const early = q.book('b', 420, 450);
        assert.equal(ahead('b').booked_ahead, 3);
        q.sum('b', { booking_id: early }, 500);
        assert.equal(ahead('b').booked_ahead, 2, 'came earlier than booked: the sum is in the shift');
        const board = as => serviceJson(`select public.walk_in_staff_queue(${lit(q.B)}, ${as === 'staff' ? 'null' : lit(q.A)}, ${as === 'staff' ? b : 'null'}, ${lit(id(as === 'staff' ? 'u_b' : 'owner'))}, ${lit(as)});`).staff.find(row => row.staff_id === id('b')).ahead;
        assert.deepEqual(board('staff'), ahead('b'), 'the master reads it with the own queue');
        assert.equal(board('reception'), null);
        assert.equal(service(`select public.staff_day_ahead(${lit(randomUUID())});`), '', 'nobody');
        q.act(waits, 'remove');
        assert.match(run(`set role authenticated; select public.staff_day_ahead(${b});`, true).stderr, /permission denied/);
    });

    await check('the shift is closed: nobody joins the queue of that master, also where no open shift is asked for', () => {
        const reason = master => { const seen = q.preview('c1', master, S.s30); return [seen.available, seen.reason]; };
        assert.deepEqual(reason('a'), [false, 'shift_closed']);
        assert.equal(refusal(q.joinSql('c1', 'a', S.s30)), 'WALK_IN_SHIFT_CLOSED');
        assert.equal(q.preview('c1', null, S.s30).staff_id, id('b'), '«Любой мастер»');
        q.shiftIs('b', 'closed');
        assert.deepEqual(reason(null), [false, 'shift_closed'], 'everybody has gone');
        sql(`update public.businesses set walk_in_requires_shift = true where id = ${lit(q.B)};`);
        assert.deepEqual(reason('a'), [false, 'shift_closed'], 'not «ещё не открыл смену»');
        assert.equal(q.add('a', S.s30, 'Вернулась за сумкой').status, 'waiting', 'the desk decides itself');
        q.shiftIs('b', 'open');
        assert.deepEqual(reason('b'), [true, null]);
        for (const call of ['online_day_over(gen_random_uuid(), gen_random_uuid(), current_date, null)', 'books_for_every_master(gen_random_uuid(), null)']) {
            assert.match(run(`set role authenticated; select private.${call};`, true).stderr, /permission denied/, call);
        }
    });
});

// The offer of the queue on the salon page (20261231740000).
await withQueueSalon({ masters: ['a', 'b'], clients: ['c1', 'c2'] }, async q => {
    const { S, id } = q;
    const setting = columns => sql(`update public.businesses set ${columns} where id = ${lit(q.B)};`);
    /** The number of masters the page is told about; null: the branch is not in the answer. */
    const offered = () => JSON.parse(service(`select coalesce(json_object_agg(branch_id, masters), '{}') from public.walk_in_masters_today(${lit(q.B)});`))[q.A] ?? null;
    const join = master => q.preview('c1', master, S.s15).reason;

    await check('the salon page offers the queue while a master still takes people today, by the rule of the join', () => {
        assert.deepEqual([offered(), join('a')], [2, null], 'no open shift is asked for: whoever works today');
        q.shiftIs('a', 'closed');
        assert.deepEqual([offered(), join('a')], [1, 'shift_closed']);
        sql(`update public.staff set walk_in_enabled = false where id = ${lit(id('b'))};`);
        assert.deepEqual([offered(), join('b')], [null, 'staff_unavailable'], 'b takes bookings only');
        sql(`update public.staff set walk_in_enabled = true where id = ${lit(id('b'))};`);
        setting('walk_in_requires_shift = true');
        assert.deepEqual([offered(), join('b')], [null, 'shift_not_open']);
        q.shiftIs('b', 'open');
        assert.deepEqual([offered(), join('b')], [1, null]);
        q.financeOff(true);
        assert.equal(offered(), 2, 'without «Финансы» there are no shifts to ask for');
        q.financeOff(false);
    });

    await check('the salon page: a queue that is full stays in sight, the end of the working day takes it away', () => {
        setting('walk_in_requires_shift = false, walk_in_max_waiting = 1');
        q.add('b', S.s15, 'Бакыт');
        assert.deepEqual([offered(), join('b')], [1, 'full'], 'it is worth asking again in a while');
        q.dayEndsIn('b', 1);
        assert.equal(offered(), 1);
        q.dayEndsIn('b', -1);
        assert.deepEqual([offered(), join('b')], [null, 'full']);
        q.shiftIs('a', 'open');
        assert.equal(offered(), 1, 'a is back');
        sql(`insert into public.branch_closures(biz_id, branch_id, date_from, date_to) values (${lit(q.B)}, ${lit(q.A)}, ${lit(q.today)}, ${lit(q.today)});`);
        assert.deepEqual([offered(), join('a')], [null, 'not_working_today'], 'the branch is closed today');
        sql(`delete from public.branch_closures where biz_id = ${lit(q.B)};`);
        for (const mode of ['staff', 'off']) { setting(`walk_in_queue_mode = '${mode}'`); assert.equal(offered(), null, mode); }
        setting("walk_in_queue_mode = 'clients', is_approved = false");
        assert.equal(offered(), null, 'not approved');
        for (const role of ['anon', 'authenticated']) assert.match(run(`set role ${role}; select * from public.walk_in_masters_today(${lit(q.B)});`, true).stderr, /permission denied/, role);
        assert.match(run("set role service_role; select private.walk_in_master_refusal(null, null, null, null, null);", true).stderr, /permission denied/);
    });
});

// More masters than the list may hold (20261231710000, 20261231720000): a day off takes nobody's place.
const crowd = Array.from({ length: 66 }, (_, i) => `m${i}`);
await withQueueSalon({ masters: crowd, clients: ['c1'] }, async q => {
    const { S, id } = q;
    const day = shift => `${lit(q.today)}::date + ${shift}`;
    const services = lit(`{${S.s30}}`);
    const inOrder = [...crowd].sort((x, y) => (id(x) < id(y) ? -1 : 1));
    const read = (call, shift) => JSON.parse(service(`select coalesce(json_agg(x order by x.start_at), '[]') from (select * from ${call(day(shift))}) x;`));
    const list = shift => read(d => `public.get_free_slots_any_master_v1(${lit(q.B)}, ${lit(q.A)}, ${d}, ${services}::uuid[])`, shift);
    const ribbon = shift => read(d => `public.get_public_branch_times_v1(${lit(q.A)}, ${d}, 1, ${services}::uuid[]) where start_at is not null`, shift);
    const perMaster = shift => read(d => `public.get_public_branch_starts_v1(${lit(q.A)}, ${d}, 1, ${services}::uuid[]) where start_at is not null`, shift);
    const same = (shift, message) => assert.deepEqual(ribbon(shift).map(row => row.start_at), list(shift).map(row => row.start_at), message);

    await check('sixty-two masters have a day off: the other four are offered, on the ribbon and on the time step', () => {
        // Whoever works has the last ids and a booking already: neither may push them off the list.
        const [off, here] = [inOrder.slice(0, 62), inOrder.slice(62)];
        sql(`insert into public.staff_schedule_versions(staff_id, biz_id, branch_id, kind, effective_from, days, revision, created_by)
            select s.id, s.biz_id, s.branch_id, 'day', ${day(1)}, '{"day":{"intervals":[],"breaks":[]}}', 2, private.day_off_system_actor()
              from public.staff s where s.id = any (${lit(`{${off.map(id).join(',')}}`)}::uuid[]);
            insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name)
            select s.biz_id, s.branch_id, ${lit(S.s30)}, s.id, (${day(1)} + time '10:00') at time zone ${lit(q.tz)}, (${day(1)} + time '10:30') at time zone ${lit(q.tz)}, 'confirmed', 'web', 'Занято'
              from public.staff s where s.id = any (${lit(`{${here.map(id).join(',')}}`)}::uuid[]);`);
        const rows = list(1);
        assert.ok(rows.length > 85, `the whole day but the half hour all four are busy: ${rows.length}`);
        assert.ok(rows.every(row => here.map(id).includes(row.staff_id)));
        assert.deepEqual([...new Set(perMaster(1).map(row => row.staff_id))].sort(), here.map(id).sort());
        same(1, 'one list');
    });

    await check('more than sixty at work: the ribbon and the time step take the same ones', () => {
        // Only one of the first sixty is free at noon, and she has the longest day of all.
        sql(`insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name)
            select s.biz_id, s.branch_id, ${lit(S.s30)}, s.id, (${day(2)} + time '12:00') at time zone ${lit(q.tz)}, (${day(2)} + time '12:30') at time zone ${lit(q.tz)}, 'confirmed', 'web', 'Занято'
              from public.staff s where s.biz_id = ${lit(q.B)} and s.id <> ${lit(id(inOrder[0]))};
            insert into public.bookings(biz_id, branch_id, service_id, staff_id, start_at, end_at, status, source, client_name)
            values (${lit(q.B)}, ${lit(q.A)}, ${lit(S.s30)}, ${lit(id(inOrder[0]))}, (${day(2)} + time '14:00') at time zone ${lit(q.tz)}, (${day(2)} + time '19:00') at time zone ${lit(q.tz)}, 'confirmed', 'web', 'Занято');`);
        const noon = sql(`select to_json((${day(2)} + time '12:00') at time zone ${lit(q.tz)});`);
        const at = list(2).find(row => Date.parse(row.start_at) === Date.parse(JSON.parse(noon)));
        assert.equal(at?.staff_id, id(inOrder[0]), 'noon is offered, with the only one who is free');
        assert.equal(new Set(perMaster(2).map(row => row.staff_id)).size, 60);
        same(2, 'one list');
        same(3, 'a day without bookings');
    });
});

// The tablet of the reception (docs/RECEPTION_DESK.md): what it does step by step is in scripts/sql/probe-reception-by-phone.sql, here are the same seconds.
await withQueueSalon({ masters: ['a', 'b'], clients: ['c1', 'c2', 'c3', 'c4', 'c5'] }, async q => {
    const { S, id } = q;
    const tablet = q.tablet();
    const said = one => (one.code === 0 ? 'ok' : /ERROR:\s+(\S+)/.exec(one.err)?.[1] ?? one.err);
    const press = (code, client) => asyncSql(asService(`select public.desk_code_use(${lit(code)}, ${lit(id(client))}, 'client', null, null, null, 'ru');`));

    await check('the tablet: five phones press at the same second, it opens for one of them', async () => {
        const code = tablet.code();
        const answers = await Promise.all(['c1', 'c2', 'c3', 'c4', 'c5'].map(client => press(code, client)));
        assert.deepEqual(answers.map(said).sort(), ['DESK_TAKEN', 'DESK_TAKEN', 'DESK_TAKEN', 'DESK_TAKEN', 'ok']);
    });

    await check('the tablet asks twice and the phone of the same person joins at the same second: one place', async () => {
        const visit = tablet.door().opened.id;
        const person = sql(`select user_id from public.desk_visits where id = ${lit(visit)};`);
        const join = asService(`select public.desk_visit_join(${lit(tablet.key)}, ${lit(visit)}, ${lit(randomUUID())}, ${lit(id('a'))}, ${lit(`{${S.s30}}`)}::uuid[]);`);
        const afar = asService(`select public.walk_in_join(${lit(randomUUID())}, ${json({ biz_id: q.B, branch_id: q.A, staff_id: id('b'), service_ids: [S.s30] })}, ${lit(person)}, 'client_web');`);
        const [first, second, phone] = await Promise.all([join, join, afar].map(asyncSql));
        assert.equal(sql(`select count(*) from public.walk_in_queue_entries where client_id = ${lit(person)};`), '1');
        assert.deepEqual([said(first), said(second), said(phone)], said(phone) === 'ok'
            ? ['WALK_IN_ALREADY_QUEUED', 'WALK_IN_ALREADY_QUEUED', 'ok'] : ['ok', 'ok', 'WALK_IN_ALREADY_QUEUED']);
        if (said(phone) === 'ok') return;
        const [one, two] = [first, second].map(answer => JSON.parse(answer.out));
        assert.equal(one.entry.id, two.entry.id, 'both say the same place');
        assert.deepEqual([one.replayed, two.replayed].sort(), [false, true]);
    });
});

if (failed.length) throw new Error(`queue and slots: ${failed.length} of ${failed.length + cases.length} cases failed`);
console.log(`PASS queue and slots: ${cases.length} cases\n  ${cases.join('\n  ')}`);
