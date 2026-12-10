import {
    deleteBranchPromotion,
    updateBranchPromotion,
} from '@/lib/branchPromotionService';

const freeRow = {
    id: 'promo-1', branch_id: 'branch-1', biz_id: 'biz-1', promotion_type: 'free_after_n_visits',
    params: { visit_count: 5 }, is_active: true, valid_from: null, valid_to: null,
};

function readChain(data: unknown, error: unknown = null) {
    return { select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), maybeSingle: jest.fn().mockResolvedValue({ data, error }) };
}

function updateChain(data: unknown, update = jest.fn().mockReturnThis()) {
    return { update, eq: jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(), single: jest.fn().mockResolvedValue({ data, error: null }) };
}

describe('branchPromotionService', () => {
    const admin = {
        from: jest.fn(),
    };
    const call = (row: unknown, body: unknown, planDenial?: () => Promise<unknown>) => updateBranchPromotion({
        admin: admin as never, branchId: 'branch-1', promotionId: 'promo-1', bizId: 'biz-1', body, planDenial,
    });

    beforeEach(() => {
        admin.from.mockReset();
    });

    test('rejects a visit count that is not an integer 2..1000 with stable field metadata before any update', async () => {
        for (const visit_count of [-1, 1, 2.5, 1001]) {
            admin.from.mockReturnValueOnce(readChain(freeRow));
            const result = await call(freeRow, { params: { visit_count } });
            expect(result).toEqual({ ok: false, status: 400, error: 'validation',
                message: 'Количество визитов — целое число от 2 до 1000', details: { field: 'params.visit_count', code: 'visit_count_invalid' } });
        }
        expect(admin.from).toHaveBeenCalledTimes(4);
    });

    test('a type change needs the new type params (R10)', async () => {
        admin.from.mockReturnValueOnce(readChain(freeRow));
        const result = await call(freeRow, { promotion_type: 'first_visit_discount' });
        expect(result).toMatchObject({ ok: false, status: 400, details: { field: 'params.discount_percent', code: 'discount_percent_invalid' } });
    });

    test('hidden types are refused on edit and type change, but can be switched off (R1)', async () => {
        admin.from.mockReturnValueOnce(readChain(freeRow));
        expect(await call(freeRow, { promotion_type: 'referral_free', params: {} })).toMatchObject({
            ok: false, status: 400, message: 'Этот тип акции пока недоступен', details: { field: 'promotion_type', code: 'promotion_type_unavailable' } });
        const birthday = { ...freeRow, promotion_type: 'birthday_discount', params: { discount_percent: 10 } };
        admin.from.mockReturnValueOnce(readChain(birthday));
        expect(await call(birthday, { title_ru: 'Новое' })).toMatchObject({ ok: false, details: { code: 'promotion_type_unavailable' } });
        const update = jest.fn().mockReturnThis();
        admin.from.mockReturnValueOnce(readChain(birthday)).mockReturnValueOnce(updateChain({ id: 'promo-1' }, update));
        expect(await call(birthday, { is_active: false })).toMatchObject({ ok: true });
        expect(update).toHaveBeenCalledWith({ is_active: false });
    });

    test('dates must be real days in order', async () => {
        admin.from.mockReturnValueOnce(readChain(freeRow));
        expect(await call(freeRow, { valid_from: '2026-12-20', valid_to: '2026-12-10' })).toMatchObject({ ok: false, details: { code: 'dates_order' } });
        admin.from.mockReturnValueOnce(readChain(freeRow));
        expect(await call(freeRow, { valid_to: '2026-13-45' })).toMatchObject({ ok: false, details: { field: 'valid_to', code: 'invalid_date' } });
        admin.from.mockReturnValueOnce(readChain({ ...freeRow, valid_from: '2026-12-20' }));
        expect(await call(freeRow, { valid_to: '2026-12-01' })).toMatchObject({ ok: false, details: { code: 'dates_order' } });
    });

    test('switching on or changing params passes the plan gate; texts, dates and switching off do not (R8)', async () => {
        const denied = { status: 403 };
        const planDenial = jest.fn().mockResolvedValue(denied);
        admin.from.mockReturnValueOnce(readChain({ ...freeRow, is_active: false }));
        expect(await call(freeRow, { is_active: true }, planDenial)).toEqual({ ok: false, denied });
        admin.from.mockReturnValueOnce(readChain(freeRow));
        expect(await call(freeRow, { params: { visit_count: 6 } }, planDenial)).toEqual({ ok: false, denied });
        expect(planDenial).toHaveBeenCalledTimes(2);

        admin.from.mockReturnValueOnce(readChain(freeRow)).mockReturnValueOnce(updateChain({ id: 'promo-1' }));
        expect(await call(freeRow, { title_ru: 'Новое', valid_to: '2027-01-01', params: { visit_count: 5 } }, planDenial)).toMatchObject({ ok: true });
        admin.from.mockReturnValueOnce(readChain(freeRow)).mockReturnValueOnce(updateChain({ id: 'promo-1' }));
        expect(await call(freeRow, { is_active: false }, planDenial)).toMatchObject({ ok: true });
        expect(planDenial).toHaveBeenCalledTimes(2);
    });

    test('N10: dates that bring an ended active promotion back into its window pass the plan gate', async () => {
        const denied = { status: 403 };
        const planDenial = jest.fn().mockResolvedValue(denied);
        const ended = { ...freeRow, valid_to: '2000-01-01', businesses: { tz: 'Asia/Bishkek' } };
        admin.from.mockReturnValueOnce(readChain(ended));
        expect(await call(ended, { valid_to: null }, planDenial)).toEqual({ ok: false, denied });
        admin.from.mockReturnValueOnce(readChain(ended));
        expect(await call(ended, { valid_from: '1999-01-01', valid_to: '2999-01-01' }, planDenial)).toEqual({ ok: false, denied });
        expect(planDenial).toHaveBeenCalledTimes(2);
        // Still ended, or switched off at the same time: no plan needed.
        admin.from.mockReturnValueOnce(readChain(ended)).mockReturnValueOnce(updateChain({ id: 'promo-1' }));
        expect(await call(ended, { valid_to: '2001-01-01' }, planDenial)).toMatchObject({ ok: true });
        admin.from.mockReturnValueOnce(readChain(ended)).mockReturnValueOnce(updateChain({ id: 'promo-1' }));
        expect(await call(ended, { valid_to: null, is_active: false }, planDenial)).toMatchObject({ ok: true });
        expect(planDenial).toHaveBeenCalledTimes(2);
    });

    test('updates promotion when payload is valid', async () => {
        const update = jest.fn().mockReturnThis();
        admin.from
            .mockReturnValueOnce(readChain(freeRow))
            .mockReturnValueOnce(updateChain({ id: 'promo-1', title_ru: 'Updated' }, update));

        const result = await call(freeRow, { title_ru: '  Updated ', title_ky: '', description_en: 'Every 5th' });

        expect(result).toEqual({
            ok: true,
            payload: {
                promotion: { id: 'promo-1', title_ru: 'Updated' },
            },
        });
        expect(update).toHaveBeenCalledWith({ title_ru: 'Updated', title_ky: null, description_en: 'Every 5th' });
    });

    test('deletes promotion after ownership check', async () => {
        admin.from
            .mockReturnValueOnce(readChain({ id: 'promo-1', branch_id: 'branch-1', biz_id: 'biz-1' }))
            .mockReturnValueOnce(deleteChain({ error: null }));

        const result = await deleteBranchPromotion({
            admin: admin as never,
            branchId: 'branch-1',
            promotionId: 'promo-1',
            bizId: 'biz-1',
        });

        expect(result).toEqual({ ok: true });
    });

    test('a promotion clients already used is switched off instead of deleted (DB-14)', async () => {
        const update = jest.fn().mockReturnThis();
        admin.from
            .mockReturnValueOnce(readChain({ id: 'promo-1', branch_id: 'branch-1', biz_id: 'biz-1' }))
            .mockReturnValueOnce(deleteChain({ error: { code: '23503', message: 'client_promotion_usage_promotion_id_fkey' } }))
            .mockReturnValueOnce({ update, ...deleteChain({ error: null }) });

        const result = await deleteBranchPromotion({ admin: admin as never, branchId: 'branch-1', promotionId: 'promo-1', bizId: 'biz-1' });

        expect(result).toEqual({ ok: true, payload: { archived: true } });
        expect(update).toHaveBeenCalledWith({ is_active: false });
    });
});

// delete()/update() then three .eq() filters (id, branch_id, biz_id); the last one resolves.
function deleteChain(result: { error: { code?: string; message: string } | null }) {
    let eqCalls = 0;
    const chain: Record<string, unknown> = {
        delete: jest.fn(() => chain),
        eq: jest.fn(() => {
            eqCalls += 1;
            return eqCalls % 3 === 0 ? Promise.resolve(result) : chain;
        }),
    };
    return chain;
}
