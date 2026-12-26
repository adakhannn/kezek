import { readKezekMonthStats } from '@/lib/kezekMonthStats';

jest.mock('@/lib/log', () => ({ logError: jest.fn() }));

function admin(report: unknown, reviews: { count: number | null; error?: unknown }, rpcError: unknown = null) {
    const rpc = jest.fn().mockResolvedValue({ data: report, error: rpcError });
    const filters: Array<[string, unknown]> = [];
    const q = {
        select: () => q,
        eq: (col: string, value: unknown) => { filters.push([col, value]); return q; },
        gte: (col: string, value: unknown) => { filters.push([col, value]); return Promise.resolve({ count: reviews.count, error: reviews.error ?? null }); },
    };
    return { rpc, filters, client: { rpc, from: () => q } as never };
}

describe('«Kelchi в этом месяце» (audit P18)', () => {
    const now = new Date('2026-12-20T20:30:00Z'); // 21 December 02:30 in Bishkek

    test('the month runs from the 1st in the business time zone; numbers come from the reports and reviews', async () => {
        const { client, rpc, filters } = admin({ bookings: { online: 12 }, clients: { new: 4 } }, { count: 3 });
        await expect(readKezekMonthStats(client, { bizId: 'biz', actorId: 'owner', timezone: 'Asia/Bishkek' }, now))
            .resolves.toEqual({ from: '2026-12-01', onlineBookings: 12, newClients: 4, reviews: 3 });
        expect(rpc).toHaveBeenCalledWith('business_reports', expect.objectContaining({ p_from: '2026-12-01', p_to: '2026-12-21', p_actor_id: 'owner', p_sections: ['clients'] }));
        expect(filters).toEqual([['booking.biz_id', 'biz'], ['created_at', '2026-11-30T18:00:00.000Z']]);
    });

    test('any failed read hides the card', async () => {
        await expect(readKezekMonthStats(admin(null, { count: 0 }, { code: '42501' }).client, { bizId: 'b', actorId: 'a', timezone: 'Asia/Bishkek' }, now)).resolves.toBeNull();
        await expect(readKezekMonthStats(admin({ bookings: { online: 1 }, clients: { new: 1 } }, { count: null, error: { code: 'x' } }).client, { bizId: 'b', actorId: 'a', timezone: 'Asia/Bishkek' }, now)).resolves.toBeNull();
        await expect(readKezekMonthStats(admin({ bookings: {} }, { count: 1 }).client, { bizId: 'b', actorId: 'a', timezone: 'Asia/Bishkek' }, now)).resolves.toBeNull();
    });
});
