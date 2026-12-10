import { benefitOfBooking, readDiscountSources, withDiscountSource } from '@/lib/finance/discountSource';

function client(rows: unknown, error: unknown = null) {
    const query = { select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), in: jest.fn(async () => ({ data: rows, error })) };
    return { from: jest.fn(() => query), query };
}

describe('discount source of a shift line (promotions fix pack R11, visit packages fix pack labels)', () => {
    const lines = [
        { id: 'a', booking_id: 'b-promo', discount_amount: 300 },
        { id: 'b', booking_id: 'b-card', discount_amount: 150 },
        { id: 'c', booking_id: 'b-plain', discount_amount: 0 },
        { id: 'd', booking_id: null, discount_amount: 0 },
        { id: 'e', booking_id: 'b-prepaid', discount_amount: 0, package_amount: 800, payment_method: 'cash' },
    ];

    test('the booking snapshot names the benefit: promotion, club card or prepaid; lines get package_amount', async () => {
        const db = client([
            { id: 'b-promo', promotion_applied: { promotion_id: 'p', promotion_title: 'Happy hour' }, subscription_applied: null },
            { id: 'b-card', promotion_applied: null, subscription_applied: { kind: 'discount_card', plan_name_ru: 'Карта', plan_name_en: 'Card' } },
            { id: 'b-prepaid', promotion_applied: null, subscription_applied: { prepaid: true, plan_name_ru: '5 стрижек' } },
        ]);
        const sources = await readDiscountSources(db, 'biz', lines);
        expect(db.query.eq).toHaveBeenCalledWith('biz_id', 'biz');
        expect(db.query.in).toHaveBeenCalledWith('id', ['b-promo', 'b-card', 'b-prepaid']);
        expect(withDiscountSource(lines, sources)).toEqual([
            { id: 'a', booking_id: 'b-promo', discount_amount: 300, package_amount: 0, discount_source: 'promotion',
                benefit_kind: 'promotion', benefit_name: 'Happy hour', benefit_name_ky: null, benefit_name_en: null },
            { id: 'b', booking_id: 'b-card', discount_amount: 150, package_amount: 0, discount_source: 'package',
                benefit_kind: 'discount_card', benefit_name: 'Карта', benefit_name_ky: null, benefit_name_en: 'Card' },
            { id: 'c', booking_id: 'b-plain', discount_amount: 0, package_amount: 0 },
            { id: 'd', booking_id: null, discount_amount: 0, package_amount: 0 },
            // A prepaid line has no discount: no discount_source, only the label fields.
            { id: 'e', booking_id: 'b-prepaid', discount_amount: 0, package_amount: 800, payment_method: 'cash',
                benefit_kind: 'prepaid', benefit_name: '5 стрижек', benefit_name_ky: null, benefit_name_en: null },
        ]);
    });

    test('no benefit lines, an rpc-only client or a failed read leave the label fields out', async () => {
        const db = client([]);
        expect((await readDiscountSources(db, 'biz', [lines[2]])).size).toBe(0);
        expect(db.from).not.toHaveBeenCalled();
        expect((await readDiscountSources({ rpc: jest.fn() }, 'biz', lines)).size).toBe(0);
        const failed = await readDiscountSources(client(null, { message: 'boom' }), 'biz', lines);
        expect(withDiscountSource(lines, failed)).toEqual(lines.map((line) => ({ ...line, package_amount: line.package_amount ?? 0 })));
    });

    test('benefitOfBooking: no snapshot is no benefit', () => {
        expect(benefitOfBooking({ promotion_applied: null, subscription_applied: null })).toBeNull();
        expect(benefitOfBooking({ promotion_applied: null, subscription_applied: { kind: 'prepaid', plan_name_ru: 'P' } })?.kind).toBe('prepaid');
    });
});
