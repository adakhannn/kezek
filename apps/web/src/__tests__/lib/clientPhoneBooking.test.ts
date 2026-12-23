/** @jest-environment node */
import { createQuickHoldBooking } from '@/lib/quickHoldClient';
import { quickHoldSchema } from '@/lib/validation/bookingSchemas';

/* The number a client without one gives before the booking (20261231670000): it is not what the attempt is about. */

const ID = '11111111-1111-4111-8111-111111111111';
const visit = { biz_id: ID, branch_id: ID, service_id: ID, staff_id: ID, start_at: '2026-12-21T05:00:00Z' };

test('the same visit sent again with the number is the same request: the identity and its receipt never see the number', async () => {
    const requestHeaders = jest.fn(async (_input: object) => ({ 'Idempotency-Key': ID }));
    const acknowledgeRequest = jest.fn(async (_input: object) => undefined);
    const fetchImpl = jest.fn(async (_url: string, _init: RequestInit) => ({ ok: true, status: 200, json: async () => ({ ok: true, booking_id: ID, confirmed: true }) }));
    await createQuickHoldBooking({ ...visit, client_phone: '+996555123456' }, {
        requestHeaders, acknowledgeRequest: acknowledgeRequest as never, fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(requestHeaders.mock.calls[0][0]).toEqual(visit);
    expect(acknowledgeRequest.mock.calls[0][0]).toEqual(visit);
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1].body))).toEqual({ ...visit, client_phone: '+996555123456' });
});

test('the number is optional and comes as the field gives it, +996…', () => {
    expect(quickHoldSchema.parse({ ...visit, client_phone: '+996555123456' })).toMatchObject({ client_phone: '+996555123456' });
    expect(quickHoldSchema.parse(visit)).not.toHaveProperty('client_phone');
    for (const client_phone of ['12', '0555 12-34-56', '']) expect(quickHoldSchema.safeParse({ ...visit, client_phone }).success).toBe(false);
});
