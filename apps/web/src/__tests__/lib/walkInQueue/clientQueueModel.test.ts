import { clientQueueRu } from '@/app/_components/i18n/dictionaries/clientQueue.ru';
import {
    closedText, confirmationLine, isFreeNow, joinBody, joinFormKey, needsAdministrator, optionLine, parseClientEntry, parseQueueAvailability,
    pickEntry, queueBranches, refusalText, suggestsBooking, ticketHeadline, tooFarDetails, type ClientQueueEntry,
} from '@/lib/walkInQueue/clientQueueModel';

const t = (key: string) => (clientQueueRu as Record<string, string>)[key] ?? key;
const NOW = Date.parse('2026-12-04T08:00:00Z');
const entry = (over: Record<string, unknown>) => parseClientEntry({ id: 'e', status: 'waiting', services: [], ...over }) as ClientQueueEntry;

test('availability: a strange answer is «off»; a branch counts only with a master on shift when the salon needs one', () => {
    expect(parseQueueAvailability({ enabled: 'yes' })).toEqual({ enabled: false, requires_shift: false, branches: [] });
    const on = parseQueueAvailability({ enabled: true, branches: [{ branch_id: 'a', open_staff: 0 }, { branch_id: 'b', open_staff: 2, needs_location: true }, { nope: 1 }] });
    expect(queueBranches(on).map((branch) => branch.branch_id)).toEqual(['b']);
    expect(queueBranches({ ...on, requires_shift: false })).toHaveLength(2);
});

test('every refusal has words; unknown reasons read as «нельзя сейчас»; booking and the administrator where they help', () => {
    for (const reason of ['disabled', 'already_queued', 'blocked', 'daily_limit', 'staff_unavailable', 'not_working_today', 'shift_not_open', 'shift_closed', 'service_not_performed', 'full', 'no_time_today', 'wait_too_long', 'no_staff_available']) {
        expect(refusalText(reason, t)).not.toMatch(/^queue\./);
    }
    expect(refusalText('from_the_future', t)).toBe(clientQueueRu['queue.client.reason.unknown']);
    expect(['full', 'no_time_today', 'wait_too_long', 'shift_closed'].every(suggestsBooking)).toBe(true);
    expect(['blocked', 'shift_not_open', null].some(suggestsBooking)).toBe(false);
    expect(needsAdministrator('walk_in_too_far')).toBe(true);
    expect(needsAdministrator('walk_in_full')).toBe(false);
});

test('a master free within a minute is «Свободен сейчас»; otherwise the time and the plural people ahead', () => {
    const free = { staff_id: 's', available: true, reason: null, eta_start: '2026-12-04T08:00:30Z', position: 1, waiting_count: 0, booked_ahead: 0, delay_min: 0 } as Parameters<typeof isFreeNow>[0];
    expect(isFreeNow(free, NOW)).toBe(true);
    // The visit before should have ended three minutes ago and has not.
    expect(isFreeNow({ ...free, delay_min: 3 }, NOW)).toBe(false);
    expect(optionLine({ ...free, delay_min: 3 }, t, 'ru', 'Asia/Bishkek', NOW)).toBe('Примерно в 14:00');
    expect(optionLine(free, t, 'ru', 'Asia/Bishkek', NOW)).toBe('Свободен сейчас');
    expect(optionLine({ ...free, eta_start: '2026-12-04T08:40:00Z', position: 6 }, t, 'ru', 'Asia/Bishkek', NOW)).toBe('Примерно в 14:40 · перед вами 5 человек');
    expect(optionLine({ ...free, eta_start: '2026-12-04T08:40:00Z', position: 3 }, t, 'ru', 'Asia/Bishkek', NOW)).toBe('Примерно в 14:40 · перед вами 2 человека');
});

test('at the tablet a master may be chosen before the shift is open, and the line says so', () => {
    const early = { staff_id: 's', available: true, reason: null, eta_start: '2026-12-04T08:00:30Z', position: 1, waiting_count: 0, booked_ahead: 0, delay_min: 0, shift_open: false } as Parameters<typeof isFreeNow>[0];
    expect(optionLine(early, t, 'ru', 'Asia/Bishkek', NOW)).toBe('Смена ещё не открыта');
    expect(optionLine({ ...early, eta_start: '2026-12-04T08:40:00Z', position: 2 }, t, 'ru', 'Asia/Bishkek', NOW)).toBe('Примерно в 14:40 · перед вами 1 человек · смена ещё не открыта');
    expect(optionLine({ ...early, shift_open: true }, t, 'ru', 'Asia/Bishkek', NOW)).toBe('Свободен сейчас');
    expect(optionLine({ ...early, available: false, reason: 'full' }, t, 'ru', 'Asia/Bishkek', NOW)).toBe(clientQueueRu['queue.client.reason.full']);
});

test('«Я у мастера»: when it was said and until when it can be; an older server says neither', () => {
    expect(entry({ here_at: '2026-12-04T09:10:00Z', here_until: null })).toMatchObject({ here_at: '2026-12-04T09:10:00Z', here_until: null });
    expect(entry({})).toMatchObject({ here_at: null, here_until: null });
});

test('the join form names the reason of a wait: people ahead, bookings ahead, or the master who is not free yet', () => {
    const later = { staff_id: 's', available: true, reason: null, eta_start: '2026-12-04T08:40:00Z', position: 1, waiting_count: 0, booked_ahead: 0 } as Parameters<typeof confirmationLine>[0];
    const line = (over: Record<string, unknown>) => confirmationLine({ ...later, ...over }, 'Азамат', t, 'ru', 'Asia/Bishkek', NOW);
    expect(line({ eta_start: '2026-12-04T08:00:30Z' })).toBe('Вы встанете в очередь к мастеру Азамат. Мастер свободен сейчас. В очереди перед вами никого.');
    expect(line({})).toBe('Вы встанете в очередь к мастеру Азамат. Ожидаемое время — 14:40. В очереди перед вами никого, мастер освободится к этому времени.');
    expect(line({ booked_ahead: 1 })).toBe('Вы встанете в очередь к мастеру Азамат. Ожидаемое время — 14:40. В очереди перед вами никого. До вас ещё 1 запись на время.');
    expect(line({ position: 2 })).toBe('Вы встанете в очередь к мастеру Азамат. Ожидаемое время — 14:40. Перед вами 1 человек.');
});

test('join body: the position only when there is one; the key follows the form, not the order of services', () => {
    const form = { branch_id: 'b', staff_id: null, service_ids: ['x', 'y'] };
    expect(joinBody(form, null)).toEqual(form);
    expect(joinBody(form, { lat: 1, lon: 2, accuracy_m: null })).toEqual({ ...form, lat: 1, lon: 2 });
    expect(joinFormKey(form)).toBe(joinFormKey({ ...form, service_ids: ['y', 'x'] }));
    expect(joinFormKey(form)).not.toBe(joinFormKey({ ...form, staff_id: 's' }));
    expect(tooFarDetails({ ok: false, error: 'walk_in_too_far', details: { distance_m: 900, radius_m: 500 } })).toEqual({ distance: 900, radius: 500 });
    expect(tooFarDetails({ ok: false, error: 'walk_in_full' })).toBeNull();
});

test('the ticket shown: the asked one, else the active one, else the latest closed; closed tickets say why', () => {
    const active = entry({ id: 'a', status: 'called' });
    const old = entry({ id: 'o', status: 'left', closed_at: '2026-12-04T07:00:00Z' });
    const recent = entry({ id: 'r', status: 'expired', close_reason: 'day_ended', closed_at: '2026-12-04T07:30:00Z' });
    expect(pickEntry([old, active, recent])?.id).toBe('a');
    expect(pickEntry([old, recent])?.id).toBe('r');
    expect(pickEntry([old, recent], 'o')?.id).toBe('o');
    expect(pickEntry([])).toBeNull();
    expect(closedText(recent, t)).toBe(clientQueueRu['queue.client.closed.dayEnded']);
    expect(closedText(entry({ status: 'skipped' }), t)).toBe(clientQueueRu['queue.client.closed.noShow']);
    expect(closedText(entry({ status: 'removed', close_reason: 'something_new' }), t)).toBe(clientQueueRu['queue.client.closed.other']);
    expect(ticketHeadline(entry({ people_ahead: 0 }), t, 'ru')).toBe('Вы следующий');
    expect(ticketHeadline(entry({ status: 'serving' }), t, 'ru')).toBe('У мастера');
});
