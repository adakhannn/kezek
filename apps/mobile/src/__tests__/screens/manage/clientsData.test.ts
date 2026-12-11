import { normalizePhoneE164 } from '@shared-client/validation';

import { createTranslate } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import { manageMenuFor } from '../../../screens/manage/manageMenu';
import {
    clientCardRef,
    clientKeyForRef,
    clientKeyOf,
    clientsFailure,
    fetchClientCard,
    fetchClientsPage,
    packageUntil,
    parseClientCard,
    parseClientsPage,
    ratingStars,
    visitWhen,
} from '../../../screens/manage/clients/clientsData';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn(async () => ({ ok: true, total: 0, items: [] })) }));
const api = apiRequest as jest.MockedFunction<typeof apiRequest>;

const NOW = new Date('2026-12-12T06:00:00Z');

describe('client card data (client card step 1)', () => {
    beforeEach(() => api.mockClear());

    test('the list is a POST with the filters in the body, never in the URL', async () => {
        await fetchClientsPage({ bizId: 'biz-1', search: '  0555 12 ', sort: 'spent', page: 3 });
        expect(api).toHaveBeenCalledWith('/api/dashboard/clients', expect.objectContaining({ method: 'POST' }));
        const [endpoint, options] = api.mock.calls[0];
        expect(endpoint).not.toMatch(/\?/);
        expect(JSON.parse(String(options?.body))).toEqual({ bizId: 'biz-1', sort: 'spent', limit: 30, offset: 60, search: '0555 12' });

        await fetchClientsPage({ bizId: 'biz-1', search: '   ', sort: 'lastVisit', page: 1 });
        expect(JSON.parse(String(api.mock.calls[1][1]?.body))).toEqual({ bizId: 'biz-1', sort: 'lastVisit', limit: 30, offset: 0 });
    });

    test('the card is a POST with the key and the history page in the body', async () => {
        api.mockResolvedValueOnce({ ok: true, client: { key: 'p:+996555123456', kind: 'guest' }, summary: {}, upcoming: [], history: [], historyTotal: 0, packages: [] });
        await fetchClientCard('biz-1', 'p:+996555123456', 50);
        const [endpoint, options] = api.mock.calls[0];
        expect(endpoint).toBe('/api/dashboard/clients/card');
        expect(options?.method).toBe('POST');
        expect(JSON.parse(String(options?.body))).toEqual({ bizId: 'biz-1', key: 'p:+996555123456', historyLimit: 50, historyOffset: 50 });
    });

    test('parsing: numbers as strings, a data envelope, rows without a key dropped', () => {
        const page = parseClientsPage({ ok: true, data: { total: '2', items: [
            { key: 'a:u-1', kind: 'account', name: 'Айпери', visits: '3', spent: '1500.50', noShows: 1 },
            { kind: 'guest' },
        ] } });
        expect(page.total).toBe(2);
        expect(page.items).toEqual([expect.objectContaining({ key: 'a:u-1', kind: 'account', visits: 3, spent: 1500.5, noShows: 1, phone: null })]);

        const card = parseClientCard({ ok: true, timezone: 'Asia/Bishkek', client: { key: 'a:u-1', kind: 'account' }, summary: { visits: 2 },
            history: [{ bookingId: 'b-1', startAt: '2026-11-27T13:00:00Z', status: 'paid', services: ['Стрижка', null], amount: null, paidByPackage: true, rating: '5' }],
            historyTotal: 1, upcoming: [], packages: [{ id: 'p-1', planName: '5 визитов', remaining: '3', total: 5, validUntil: '2026-12-31' }] });
        expect(card.history[0]).toMatchObject({ services: ['Стрижка'], amount: null, paidByPackage: true, rating: 5 });
        expect(card.packages[0]).toEqual({ id: 'p-1', planName: '5 визитов', remaining: 3, total: 5, validUntil: '2026-12-31' });
    });

    test('guest keys use the shared normalizePhoneE164 (the SQL normalize_booking_phone rules): one key per guest', () => {
        const normalizeBookingPhone = normalizePhoneE164;
        expect(normalizeBookingPhone('0555 12-34-56')).toBe('+996555123456');
        expect(normalizeBookingPhone('+996555123456')).toBe('+996555123456');
        expect(normalizeBookingPhone('555123456')).toBe('+996555123456');
        expect(normalizeBookingPhone('00996555123456')).toBe('+996555123456');
        expect(normalizeBookingPhone('+99655512345')).toBeNull();
        expect(normalizeBookingPhone('call me')).toBeNull();
        expect(normalizeBookingPhone('')).toBeNull();
        expect(normalizeBookingPhone(null)).toBeNull();

        expect(clientKeyOf({ client_id: 'u-1', client_phone: '0555123456' })).toBe('a:u-1');
        expect(clientKeyOf({ client_id: null, client_phone: '0555 12-34-56' })).toBe('p:+996555123456');
        expect(clientKeyOf({ client_id: null, client_phone: null })).toBeNull();
    });

    test('the route carries an opaque reference, not the phone', () => {
        const ref = clientCardRef('p:+996555123456');
        expect(ref).not.toMatch(/\d{6}/);
        expect(clientCardRef('p:+996555123456')).toBe(ref);
        expect(clientKeyForRef(ref)).toBe('p:+996555123456');
        expect(clientKeyForRef('unknown')).toBeNull();
        expect(clientKeyForRef(undefined)).toBeNull();
    });

    test('failures: 403 no access, 404/400 not found, anything else a retry', () => {
        expect(clientsFailure({ status: 403 })).toBe('forbidden');
        expect(clientsFailure({ status: 404 })).toBe('notFound');
        expect(clientsFailure({ status: 400 })).toBe('notFound');
        expect(clientsFailure(new Error('Network request failed'))).toBe('failed');
        // The body's error code counts too (CLIENT_CARD_FORBIDDEN / _NOT_FOUND / _BAD_KEY on the server).
        expect(clientsFailure({ details: { ok: false, error: 'forbidden' } })).toBe('forbidden');
        expect(clientsFailure({ details: { ok: false, error: 'validation' } })).toBe('notFound');
    });

    test('dates in the business zone: «27 нояб. • 19:00», the package day without a shift', () => {
        const [ru, ky, en] = (['ru', 'ky', 'en'] as const).map(createTranslate);
        expect(visitWhen('2026-11-27T13:00:00Z', ru, 'Asia/Bishkek', NOW)).toBe('27 нояб. • 19:00');
        expect(visitWhen('2026-11-27T13:00:00Z', ky, 'Asia/Bishkek', NOW)).toBe('27-ноябрь • 19:00');
        expect(visitWhen('2026-11-27T13:00:00Z', en, 'Asia/Bishkek', NOW)).toBe('Nov 27 • 19:00');
        expect(visitWhen('2025-11-27T13:00:00Z', ru, 'Asia/Bishkek', NOW)).toBe('27 нояб. 2025 • 19:00');
        expect(packageUntil('2026-12-31', ru, 'Asia/Bishkek', NOW)).toBe('31 дек.');
        expect(ratingStars(4)).toBe('★★★★☆');
        expect(ratingStars(null)).toBe('');
    });

    test('«Клиенты» is in the business menu of every managing role, after bookings', () => {
        for (const role of ['owner', 'admin', 'manager'] as const) {
            const keys = manageMenuFor(role).map((item) => item.key);
            expect(keys.indexOf('clients')).toBe(keys.indexOf('bookings') + 1);
        }
        expect(manageMenuFor('manager').find((item) => item.key === 'clients')).toMatchObject({ route: 'ManageClients', label: 'clientCard.menu' });
    });
});
