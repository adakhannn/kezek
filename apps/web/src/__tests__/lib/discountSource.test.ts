import { readDiscountSources, withDiscountSource } from '@/lib/finance/discountSource';

function client(rows: unknown, error: unknown = null) {
    const query = { select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), in: jest.fn(async () => ({ data: rows, error })) };
    return { from: jest.fn(() => query), query };
}

describe('discount source of a shift line (promotions fix pack R11)', () => {
    const lines = [
        { id: 'a', booking_id: 'b-promo', discount_amount: 300 },
        { id: 'b', booking_id: 'b-card', discount_amount: 150 },
        { id: 'c', booking_id: 'b-plain', discount_amount: 0 },
        { id: 'd', booking_id: null, discount_amount: 0 },
    ];

    test('a booking with a promotion snapshot is the promotion, other discounted lines the card', async () => {
        const db = client([{ id: 'b-promo', promotion_applied: { promotion_id: 'p' } }, { id: 'b-card', promotion_applied: null }]);
        const sources = await readDiscountSources(db, 'biz', lines);
        expect(db.query.eq).toHaveBeenCalledWith('biz_id', 'biz');
        expect(db.query.in).toHaveBeenCalledWith('id', ['b-promo', 'b-card']);
        expect(withDiscountSource(lines, sources)).toEqual([
            { id: 'a', booking_id: 'b-promo', discount_amount: 300, discount_source: 'promotion' },
            { id: 'b', booking_id: 'b-card', discount_amount: 150, discount_source: 'package' },
            { id: 'c', booking_id: 'b-plain', discount_amount: 0 },
            { id: 'd', booking_id: null, discount_amount: 0 },
        ]);
    });

    test('no discounted lines, an rpc-only client or a failed read leave the field out', async () => {
        const db = client([]);
        expect((await readDiscountSources(db, 'biz', [lines[2]])).size).toBe(0);
        expect(db.from).not.toHaveBeenCalled();
        expect((await readDiscountSources({ rpc: jest.fn() }, 'biz', lines)).size).toBe(0);
        const failed = await readDiscountSources(client(null, { message: 'boom' }), 'biz', lines);
        expect(withDiscountSource(lines, failed)).toEqual(lines);
    });
});
