import { loadPromotionsDebugData, maskContact, PromotionsDebugReadError } from '@/lib/promotionsDebugService';

jest.mock('@/lib/log', () => ({ logError: jest.fn() }));

const CLIENT = '11111111-1111-4111-8111-111111111111';
const BOOKING = '22222222-2222-4222-8222-222222222222';
const PROMO = '33333333-3333-4333-8333-333333333333';

/** A query builder that answers every chain with the table's canned result. */
function fakeClient(results: Record<string, { data: unknown; error: unknown }>) {
    return {
        from: jest.fn((table: string) => {
            const result = results[table] ?? { data: null, error: null };
            const chain: Record<string, unknown> = {};
            for (const method of ['select', 'eq', 'or', 'order', 'not', 'limit']) chain[method] = jest.fn(() => chain);
            chain.maybeSingle = jest.fn(async () => result);
            chain.then = (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);
            return chain;
        }),
    };
}

describe('promotions debug data (fix pack R13)', () => {
    test('contacts are masked to the last 4 characters', async () => {
        expect(maskContact('+996555123456')).toBe('•••3456');
        expect(maskContact('client@example.com')).toBe('•••.com');
        expect(maskContact('abc')).toBe('•••');
        expect(maskContact(null)).toBeUndefined();

        const usage = { id: 'u1', promotion_id: PROMO, promotion_type: 'first_visit_discount', booking_id: BOOKING, used_at: '2026-12-01', usage_data: {}, branch_promotions: [], bookings: [] };
        const client = fakeClient({
            profiles: { data: { id: CLIENT, email: 'client@example.com', phone: '+996555123456', full_name: 'Айгуль' }, error: null },
            client_promotion_usage: { data: [usage, { ...usage, id: 'u2' }], error: null },
            client_referrals: { data: [{ id: 'r1', referrer_id: CLIENT, referred_id: 'x', referrer_bonus_used: true, created_at: '2026-12-01', referrer: [{ email: 'a@b.kg', phone: '+996700000001' }], referred: [] }], error: null },
            bookings: { data: [], error: null },
        });
        const result = await loadPromotionsDebugData({ serviceClient: client as never, clientId: CLIENT, branchId: null, bizId: null });
        expect(result.client).toEqual({ id: CLIENT, email: '•••.com', phone: '•••3456', name: 'Айгуль' });
        expect(result.referrals[0].referrer).toEqual({ email: '•••b.kg', phone: '•••0001' });
        expect(JSON.stringify(result)).not.toContain('+996555123456');

        // The duplicate key keeps whole UUIDs (they contain dashes).
        const duplicate = result.anomalies.find((anomaly) => anomaly.type === 'duplicate_usage');
        expect(duplicate?.data).toEqual({ bookingId: BOOKING, promotionId: PROMO, count: 2 });
    });

    test('a failed read is an error, not an empty section', async () => {
        const client = fakeClient({
            profiles: { data: null, error: null },
            client_promotion_usage: { data: null, error: { message: 'permission denied for table client_promotion_usage' } },
        });
        await expect(loadPromotionsDebugData({ serviceClient: client as never, clientId: CLIENT, branchId: null, bizId: null }))
            .rejects.toBeInstanceOf(PromotionsDebugReadError);
        await expect(loadPromotionsDebugData({ serviceClient: client as never, clientId: CLIENT, branchId: null, bizId: null }))
            .rejects.toThrow('Promotions debug data could not be read');
    });
});
