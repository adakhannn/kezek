import {
    createBranchPromotion,
    listBranchPromotions,
} from '@/lib/branchPromotionsService';

describe('branchPromotionsService', () => {
    const admin = {
        from: jest.fn(),
    };

    beforeEach(() => {
        jest.clearAllMocks();
    });

    test('returns promotions list with usage stats', async () => {
        let usageCount = 0;
        admin.from.mockImplementation((table: string) => {
            if (table === 'branches') {
                return {
                    select: jest.fn().mockReturnThis(),
                    eq: jest.fn().mockReturnThis(),
                    maybeSingle: jest.fn().mockResolvedValue({
                        data: { id: 'branch-1', biz_id: 'biz-1' },
                        error: null,
                    }),
                };
            }

            if (table === 'branch_promotions') {
                return {
                    select: jest.fn().mockReturnThis(),
                    eq: jest.fn().mockReturnThis(),
                    order: jest.fn().mockResolvedValue({
                        data: [{ id: 'promo-1', title_ru: 'Promo' }],
                        error: null,
                    }),
                };
            }

            if (table === 'client_promotion_usage') {
                usageCount += 1;
                return {
                    select: jest.fn().mockReturnThis(),
                    eq: jest.fn().mockReturnValue({
                        count: usageCount,
                    }),
                };
            }

            return admin;
        });

        const result = await listBranchPromotions({
            admin,
            branchId: 'branch-1',
            bizId: 'biz-1',
        });

        expect(result).toEqual({
            ok: true,
            payload: {
                promotions: [{ id: 'promo-1', title_ru: 'Promo', usage_count: 1 }],
            },
        });
    });

    test.each([
        ['counted', { count: 4, error: null }, 4],
        ['not counted', { count: null, error: { message: 'timeout' } }, null],
    ])('bookings promised before the section was switched off: %s; a used or running promotion has none', async (_name, counted, expected) => {
        const row = (id: string, is_active: boolean) => ({ id, is_active });
        const answers: Record<string, unknown> = {
            branches: { data: { id: 'branch-1', biz_id: 'biz-1' }, error: null },
            branch_promotions: { data: [row('stopped', false), row('off', false), row('used', false), row('running', true)], error: null },
            promotion_section_stops: { data: [{ promotion_id: 'stopped', stopped_at: '2026-12-16T10:00:00Z' }], error: null },
            bookings: counted,
        };
        const filters: Array<[string, unknown[]]> = [];
        admin.from.mockImplementation((table: string) => {
            let promotionId: unknown;
            const query: Record<string, unknown> = new Proxy({}, {
                get: (_target, name: string) => {
                    if (name === 'then') {
                        const answer = table === 'client_promotion_usage' ? { count: promotionId === 'used' ? 2 : 0, error: null } : answers[table];
                        return (resolve: (value: unknown) => void) => resolve(answer);
                    }
                    return (...args: unknown[]) => {
                        if (args[0] === 'promotion_id' && name === 'eq') promotionId = args[1];
                        if (table === 'bookings' || table === 'promotion_section_stops') filters.push([name, args]);
                        return query;
                    };
                },
            });
            return query;
        });
        const result = await listBranchPromotions({ admin, branchId: 'branch-1', bizId: 'biz-1' });
        expect(result).toEqual({ ok: true, payload: { promotions: [
            { ...row('stopped', false), usage_count: 0, promised_bookings: expected },
            { ...row('off', false), usage_count: 0 }, { ...row('used', false), usage_count: 2 }, { ...row('running', true), usage_count: 0 },
        ] } });
        expect(filters).toEqual(expect.arrayContaining([
            ['in', ['promotion_id', ['stopped', 'off']]],
            ['eq', ['biz_id', 'biz-1']], ['eq', ['branch_id', 'branch-1']], ['lte', ['created_at', '2026-12-16T10:00:00Z']],
        ]));
    });

    test('returns validation error for invalid free_after_n_visits payload', async () => {
        admin.from.mockReturnValue({
            select: jest.fn().mockReturnThis(),
            eq: jest.fn().mockReturnThis(),
            maybeSingle: jest.fn().mockResolvedValue({
                data: { id: 'branch-1', biz_id: 'biz-1' },
                error: null,
            }),
        });

        const result = await createBranchPromotion({
            admin,
            branchId: 'branch-1',
            bizId: 'biz-1',
            body: {
                promotion_type: 'free_after_n_visits',
                params: { visit_count: 0 },
                title_ru: 'Promo',
            },
        });

        expect(result).toEqual({
            ok: false,
            status: 400,
            error: 'validation',
            message: 'Количество визитов — целое число от 2 до 1000',
            details: { field: 'params.visit_count', code: 'visit_count_invalid' },
        });
        expect(admin.from).toHaveBeenCalledTimes(1);
    });
});
