/**
 * The client's live queue model (docs/WALK_IN_QUEUE.md §5, §11): when the salon block shows, the preview
 * lines and the refusal of every `reason`, the confirmation line, the join payload with the position and its
 * Idempotency-Key, the ticket headline and why a ticket closed.
 */
import { ApiError } from '@shared-client/api';
import * as Location from 'expo-location';
import * as SecureStore from 'expo-secure-store';

import { createTranslate } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import {
    closedText,
    confirmationLine,
    joinBody,
    joinQueue,
    optionLine,
    parseClientEntry,
    parseQueueAvailability,
    parseQueuePreview,
    pickEntry,
    previewQuery,
    queueBranches,
    refusalText,
    suggestsBooking,
    ticketHeadline,
    tooFarDetails,
    type ClientQueueEntry,
    type QueueOption,
} from '../../../screens/queue/clientQueueApi';
import { joinProblem, locationProblem } from '../../../screens/queue/QueueJoinScreen';
import { readQueueLocation } from '../../../screens/queue/queueLocation';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));

const api = jest.mocked(apiRequest);
const tRu = createTranslate('ru');
const tEn = createTranslate('en');
const tKy = createTranslate('ky');
const TZ = 'Asia/Bishkek';
const NOW = new Date('2026-12-04T08:00:00Z'); // 14:00 in Bishkek

const option = (extra: Partial<QueueOption> = {}): QueueOption => ({
    staff_id: 'staff-1', available: true, reason: null, eta_start: '2026-12-04T08:40:00Z', position: 3, waiting_count: 2, ...extra,
});

const store = new Map<string, string>();
beforeEach(() => {
    api.mockReset();
    store.clear();
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async (key) => store.get(key) ?? null);
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => { store.set(key, value); });
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key) => { store.delete(key); });
    (supabase.auth.getSession as jest.Mock).mockResolvedValue({ data: { session: { user: { id: 'user-1' } } } });
});

describe('availability: when the salon shows «Живая очередь»', () => {
    test('enabled and a master on shift, or no shift needed; never when off or for another branch', () => {
        const on = parseQueueAvailability({
            enabled: true, requires_shift: true,
            branches: [{ branch_id: 'b1', open_staff: 2, needs_location: true }, { branch_id: 'b2', open_staff: 0, needs_location: false }],
        });
        expect(queueBranches(on).map((branch) => branch.branch_id)).toEqual(['b1']);
        expect(queueBranches(on, 'b2')).toEqual([]);
        expect(queueBranches(on, 'b1')[0]).toEqual({ branch_id: 'b1', open_staff: 2, needs_location: true });
        const noShift = parseQueueAvailability({ enabled: true, requires_shift: false, branches: [{ branch_id: 'b2', open_staff: 0 }] });
        expect(queueBranches(noShift, 'b2')).toHaveLength(1);
        expect(queueBranches(parseQueueAvailability({ enabled: false, requires_shift: false, branches: [] }))).toEqual([]);
        // An unexpected answer reads as off.
        expect(queueBranches(parseQueueAvailability(null))).toEqual([]);
        expect(queueBranches(undefined)).toEqual([]);
    });
});

describe('preview', () => {
    test('the query names one master or any=1 and repeats service_id', () => {
        expect(previewQuery('b1', null, ['s1', 's2'])).toBe('/api/queue/preview?branch_id=b1&any=1&service_id=s1&service_id=s2');
        expect(previewQuery('b1', 'staff-1', ['s1'])).toBe('/api/queue/preview?branch_id=b1&staff_id=staff-1&service_id=s1');
    });

    test('options without a staff id are dropped; the answer of «any» keeps its pick', () => {
        const preview = parseQueuePreview({ ...option(), options: [option(), { available: false, reason: 'full' }, null] });
        expect(preview.staff_id).toBe('staff-1');
        expect(preview.options).toHaveLength(1);
        expect(() => parseQueuePreview('nope')).toThrow();
    });

    test('«Свободен сейчас», «Примерно в 14:40 · перед вами N» (N = position − 1), «Примерно в 14:40»', () => {
        expect(optionLine(option({ position: 1, eta_start: '2026-12-04T08:00:30Z' }), tRu, TZ, NOW)).toBe('Свободен сейчас');
        expect(optionLine(option({ position: 3 }), tRu, TZ, NOW)).toBe('Примерно в 14:40 · перед вами 2 человека');
        expect(optionLine(option({ position: 2 }), tRu, TZ, NOW)).toBe('Примерно в 14:40 · перед вами 1 человек');
        expect(optionLine(option({ position: 6 }), tRu, TZ, NOW)).toBe('Примерно в 14:40 · перед вами 5 человек');
        // Nobody waits, but the master finishes a visit first.
        expect(optionLine(option({ position: 1 }), tRu, TZ, NOW)).toBe('Примерно в 14:40');
        expect(optionLine(option({ position: 2 }), tEn, TZ, NOW)).toBe('About 14:40 · 1 person ahead of you');
        expect(optionLine(option({ position: 3 }), tKy, TZ, NOW)).toBe('Болжол менен 14:40 · сизден мурун 2 киши');
    });

    test('every refusal reason of the contract has its own words in all three languages', () => {
        const reasons = ['disabled', 'already_queued', 'blocked', 'daily_limit', 'staff_unavailable', 'not_working_today',
            'shift_not_open', 'service_not_performed', 'full', 'no_time_today', 'wait_too_long', 'no_staff_available'];
        for (const t of [tRu, tKy, tEn]) {
            const texts = reasons.map((reason) => refusalText(reason, t));
            expect(new Set(texts).size).toBe(reasons.length);
            for (const text of texts) expect(text).not.toBe(refusalText('something_new', t));
        }
        expect(refusalText('blocked', tRu)).toContain('Попросите администратора поставить вас в очередь');
        expect(optionLine(option({ available: false, reason: 'no_time_today', eta_start: null, position: null }), tRu, TZ, NOW))
            .toBe('Сегодня уже не успеть — запишитесь на другой день');
        expect(refusalText(null, tRu)).toBe('Сейчас встать в очередь нельзя');
        expect(['full', 'no_time_today', 'wait_too_long'].every(suggestsBooking)).toBe(true);
        expect(suggestsBooking('blocked')).toBe(false);
    });

    test('the confirmation line', () => {
        expect(confirmationLine(option({ position: 2 }), 'Азамат', tRu, TZ, NOW))
            .toBe('Вы встанете в очередь к мастеру Азамат. Ожидаемое время — 14:40. Перед вами 1 человек.');
        expect(confirmationLine(option({ position: 1, eta_start: NOW.toISOString() }), 'Азамат', tRu, TZ, NOW))
            .toBe('Вы встанете в очередь к мастеру Азамат. Мастер свободен сейчас. Перед вами никого.');
        expect(confirmationLine(option({ position: 3 }), null, tEn, TZ, NOW))
            .toBe('You will join the queue of the first free master. Expected time: 14:40. 2 people ahead of you.');
    });
});

describe('join', () => {
    const form = { branch_id: 'b1', staff_id: null, service_ids: ['s1', 's2'] };
    const entry = { id: 'entry-1', status: 'waiting', booking_id: 'booking-1', staff_id: 'staff-1', start_at: '2026-12-04T08:40:00Z', end_at: '2026-12-04T09:10:00Z', joined_at: NOW.toISOString(), services: [] };

    test('the body carries the position only when there is one (the route is strict)', () => {
        expect(joinBody(form, null)).toEqual({ branch_id: 'b1', staff_id: null, service_ids: ['s1', 's2'] });
        expect(joinBody(form, { lat: 40.51, lon: 72.8, accuracy_m: 18.6 }))
            .toEqual({ branch_id: 'b1', staff_id: null, service_ids: ['s1', 's2'], lat: 40.51, lon: 72.8, accuracy_m: 19 });
        expect(joinBody(form, { lat: 40.51, lon: 72.8, accuracy_m: null })).not.toHaveProperty('accuracy_m');
    });

    test('a UUID v4 Idempotency-Key, reused when the same form is retried, new after the ticket came', async () => {
        api.mockRejectedValueOnce(new ApiError('Network request failed', 0));
        await expect(joinQueue(form, { lat: 40.51, lon: 72.8, accuracy_m: 20 })).rejects.toThrow();
        api.mockResolvedValueOnce({ ok: true, data: { entry, replayed: true } });
        // The retry moved a little: the position differs, the key does not.
        await expect(joinQueue({ ...form, service_ids: ['s2', 's1'] }, { lat: 40.5101, lon: 72.8, accuracy_m: 15 })).resolves.toMatchObject({ id: 'entry-1' });
        const [first, second] = api.mock.calls;
        expect(first[0]).toBe('/api/queue/join');
        const key = (call: typeof first) => ((call[1] as RequestInit).headers as Record<string, string>)['Idempotency-Key'];
        expect(key(first)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        expect(key(second)).toBe(key(first));
        expect(JSON.parse((first[1] as RequestInit).body as string)).toEqual({ ...form, lat: 40.51, lon: 72.8, accuracy_m: 20 });
        expect((first[1] as RequestInit).method).toBe('POST');

        api.mockResolvedValueOnce({ ok: true, data: { entry, replayed: false } });
        await joinQueue(form, null);
        expect(key(api.mock.calls[2])).not.toBe(key(first));
    });

    test('refusals: too far with the distance, location, blocked, already queued, a full master', () => {
        const err = (status: number, error: string, message: string, details?: unknown) => new ApiError(message, status, { ok: false, error, message, details });
        const far = err(403, 'walk_in_too_far', 'server text', { distance_m: 850, radius_m: 500 });
        expect(tooFarDetails(far)).toEqual({ distance: 850, radius: 500 });
        expect(joinProblem(far, tRu)).toEqual({
            message: 'Встать в очередь можно только рядом с салоном: до филиала 850 м, нужно не дальше 500 м.',
            admin: true, booking: false, alreadyQueued: false,
        });
        expect(joinProblem(err(400, 'location_imprecise', 'Геопозиция определена слишком неточно.'), tRu))
            .toMatchObject({ message: 'Геопозиция определена слишком неточно.', admin: true });
        expect(joinProblem(err(403, 'walk_in_blocked', 'Нельзя.'), tRu).admin).toBe(true);
        expect(joinProblem(err(409, 'walk_in_already_queued', 'Уже есть активное место в очереди'), tRu))
            .toMatchObject({ message: 'Уже есть активное место в очереди', alreadyQueued: true, admin: false });
        expect(joinProblem(err(409, 'walk_in_full', 'К этому мастеру уже много ожидающих.'), tRu)).toMatchObject({ booking: true });
        expect(joinProblem(err(429, 'walk_in_daily_limit', 'Сегодня вы уже трижды вставали в очередь'), tRu).message)
            .toBe('Сегодня вы уже трижды вставали в очередь');
        expect(joinProblem(new Error('boom'), tRu).admin).toBe(false);
    });

    test('the position: denied, services off and no fix each say so and send the client to the administrator', async () => {
        expect(await readQueueLocation()).toMatchObject({ status: 'ok', position: { lat: 42.8746, lon: 74.5698, accuracy_m: null } });
        jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValueOnce({ status: 'denied', granted: false, canAskAgain: false } as never);
        const denied = await readQueueLocation();
        expect(denied).toEqual({ status: 'denied' });
        expect(locationProblem(denied, tRu)).toMatchObject({ admin: true, message: expect.stringContaining('геопозиции') });
        jest.mocked(Location.hasServicesEnabledAsync).mockResolvedValueOnce(false);
        expect(await readQueueLocation()).toEqual({ status: 'services_off' });
        expect(locationProblem({ status: 'unavailable' }, tEn)?.message).toBe('Could not get your location. Try again by a window or outside.');
        expect(locationProblem({ status: 'ok', position: { lat: 1, lon: 1, accuracy_m: 5 } }, tRu)).toBeNull();
    });
});

describe('the ticket', () => {
    const ticket = (extra: Partial<ClientQueueEntry> = {}): ClientQueueEntry => parseClientEntry({
        id: 'entry-1', status: 'waiting', close_reason: null, booking_id: 'booking-1', staff_id: 'staff-1',
        start_at: '2026-12-04T08:40:00Z', end_at: '2026-12-04T09:10:00Z', eta_start: null, position: 3, people_ahead: 2,
        joined_at: NOW.toISOString(), services: [], business: { name: 'Low Fade', slug: 'low-fade', tz: TZ },
        branch: { name: 'Центр', address: 'Ленина 1' }, staff: { id: 'staff-1', name: 'Азамат' }, ...extra,
    })!;

    test('the headline by state and place', () => {
        expect(ticketHeadline(ticket({ people_ahead: 0, position: 1 }), tRu)).toBe('Вы следующий');
        expect(ticketHeadline(ticket(), tRu)).toBe('Перед вами 2 человека');
        expect(ticketHeadline(ticket({ status: 'called', people_ahead: 0 }), tRu)).toBe('Мастер готов — подходите');
        expect(ticketHeadline(ticket({ status: 'serving', people_ahead: null, position: null }), tRu)).toBe('У мастера');
    });

    test('a closed ticket says why', () => {
        const reasons: Record<string, string> = {
            client_left: 'Вы вышли из очереди',
            no_show: 'Мастер позвал вас, но вы не подошли — место в очереди закрыто',
            removed: 'Салон убрал вас из очереди',
            shift_closed: 'Мастер закрыл смену — очередь на сегодня закрыта',
            day_ended: 'Рабочий день закончился — место в очереди закрыто',
            booking_cancelled: 'Запись отменена — место в очереди закрыто',
        };
        for (const [reason, text] of Object.entries(reasons)) {
            expect(closedText(ticket({ status: 'removed', close_reason: reason }), tRu)).toBe(text);
        }
        expect(closedText(ticket({ status: 'done' }), tRu)).toBe('Визит завершён. Спасибо, что пришли!');
        expect(closedText(ticket({ status: 'expired', close_reason: 'new_reason' }), tRu)).toBe('Место в очереди закрыто');
    });

    test('the screen shows the ticket asked for, else the active one, else the latest closed', () => {
        const closedOld = ticket({ id: 'a', status: 'left', closed_at: '2026-12-04T07:40:00Z' });
        const closedNew = ticket({ id: 'b', status: 'removed', closed_at: '2026-12-04T07:55:00Z' });
        const active = ticket({ id: 'c' });
        expect(pickEntry([closedOld, active, closedNew])?.id).toBe('c');
        expect(pickEntry([closedOld, active, closedNew], 'b')?.id).toBe('b');
        expect(pickEntry([closedOld, closedNew], 'missing')?.id).toBe('b');
        expect(pickEntry([])).toBeNull();
        expect(parseClientEntry({ id: 1 })).toBeNull();
    });
});
