/** @jest-environment node */
import { validateCreateBookingParams } from '@core-domain/booking';

import { quickHoldInputOf } from '@/lib/assistant/clientAssistantDraftService';
import { buildEmailText } from '@/lib/notifications/messageBuilders';
import type { BookingDetails } from '@/lib/notifications/types';

const ID = '11111111-1111-4111-8111-111111111111';
const payload = { v: 1 as const, kind: 'client' as const, branch_id: ID, staff_id: ID, start_at: '2026-12-21T05:00:00Z', services: [{ service_id: ID, duration_min: 60 }] };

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
        const details = (for_other: boolean): BookingDetails => ({
            booking: { id: ID, status: 'confirmed', start_at: payload.start_at, end_at: '2026-12-21T06:00:00Z', created_at: payload.start_at,
                client_id: ID, client_phone: null, client_name: 'Айша', client_email: null, for_other, services: null, staff: null, biz: null, branches: null },
            biz: null, staff: null, service: null, branch: null, clientName: 'Нурлан', clientEmail: null, clientPhone: null,
            timezone: 'Asia/Bishkek', origin: 'https://example.invalid',
        });
        expect(buildEmailText(details(true), 'confirm', 'ru')).toContain('Имя: Айша, Записал(а): Нурлан');
        expect(buildEmailText(details(false), 'confirm', 'ru')).toContain('Имя: Нурлан');
    });
});
