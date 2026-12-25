/** @jest-environment node */
import { validateCreateBookingParams } from '@core-domain/booking';

import { quickHoldInputOf } from '@/lib/assistant/clientAssistantDraftService';
import { buildEmailHtml, buildEmailText, buildPushMessage, buildTelegramText } from '@/lib/notifications/messageBuilders';
import type { BookingDetails } from '@/lib/notifications/types';

const ID = '11111111-1111-4111-8111-111111111111';
const payload = { v: 1 as const, kind: 'client' as const, branch_id: ID, staff_id: ID, start_at: '2026-12-21T05:00:00Z', services: [{ service_id: ID, duration_min: 60 }] };

const visit = (extra: Partial<BookingDetails['booking']> = {}): BookingDetails => ({
    booking: { id: ID, status: 'confirmed', start_at: payload.start_at, end_at: '2026-12-21T06:00:00Z', created_at: payload.start_at,
        client_id: ID, client_phone: null, client_name: 'Айша', client_email: null, services: null, staff: null, biz: null, branches: null, ...extra },
    biz: null, staff: null, service: null, branch: null, clientName: 'Нурлан', clientEmail: null, clientPhone: null,
    timezone: 'Asia/Bishkek', origin: 'https://example.invalid',
});

describe('the wish of the client in the messages', () => {
    const details = visit({ client_note: ' Длинные волосы <b>& кот</b> ' });

    test('the team reads it when the visit is booked and confirmed, as plain text', () => {
        for (const type of ['hold', 'confirm'] as const) {
            expect(buildEmailText(details, type, 'ru')).toContain('Пожелание клиента: Длинные волосы <b>& кот</b>');
            for (const text of [buildEmailHtml(details, type, 'ru'), buildTelegramText(details, type, 'ru')]) {
                expect(text).toContain('Длинные волосы &lt;b&gt;&amp; кот&lt;/b&gt;');
                expect(text).not.toContain('<b>& кот');
            }
        }
    });

    test('not in a later message, not in the client\'s own, not on a locked phone', () => {
        for (const text of [buildEmailText(details, 'cancel', 'ru'), buildTelegramText(details, 'cancel', 'ru'), buildEmailText(details, 'confirm', 'ru', 'client'), buildTelegramText(details, 'confirm', 'ru', 'client'), JSON.stringify(buildPushMessage(details, 'hold', 'ru'))]) {
            expect(text).not.toContain('Длинные волосы');
        }
    });

    test('a visit without one says nothing about it', () => {
        for (const client_note of [null, undefined, '  ']) {
            for (const text of [buildEmailText(visit({ client_note }), 'hold', 'ru'), buildEmailHtml(visit({ client_note }), 'hold', 'ru'), buildTelegramText(visit({ client_note }), 'hold', 'ru')]) expect(text).not.toContain('Пожелание');
        }
    });
});

describe('booking for someone else', () => {
    test('the name of the draft reaches the booking command; without one nothing is added', () => {
        const input = quickHoldInputOf(ID, { ...payload, visitor_name: 'Айша' });
        expect(input).toMatchObject({ visitor_name: 'Айша' });
        expect(validateCreateBookingParams(input).data).toMatchObject({ visitor_name: 'Айша' });
        const own = quickHoldInputOf(ID, payload);
        expect(own).not.toHaveProperty('visitor_name');
        expect(validateCreateBookingParams(own).data).not.toHaveProperty('visitor_name');
        const two = quickHoldInputOf(ID, { ...payload, visitor_name: 'Айша', services: [...payload.services, ...payload.services] });
        expect(two).toMatchObject({ visitor_name: 'Айша', services: [{ order_index: 0 }, { order_index: 1 }] });
        expect(quickHoldInputOf(ID, { ...payload, visitor_name: '<b>' })).toBeNull();
    });

    test('the e-mail names the visitor and says who booked', () => {
        expect(buildEmailText(visit({ for_other: true }), 'confirm', 'ru')).toContain('Имя: Айша, Записал(а): Нурлан');
        expect(buildEmailText(visit({ for_other: false }), 'confirm', 'ru')).toContain('Имя: Нурлан');
    });
});
