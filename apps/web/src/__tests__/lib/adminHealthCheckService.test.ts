// Ratings freshness comes from the recalculate-ratings run record (Ratings v2): quiet days write no metric rows.
const freshRatingsRun = [{ job: 'recalculate-ratings', status: 'healthy', lastSuccessAt: new Date().toISOString(), lastStartedAt: null, runningCount: 0 }];
jest.mock('@/lib/cronExecutionHealth', () => ({
    ...jest.requireActual('@/lib/cronExecutionHealth'),
    readCronExecutionHealth: jest.fn(),
}));
jest.mock('@/lib/backgroundQueueHealth', () => ({ readBackgroundQueueHealth: jest.fn().mockResolvedValue([]) }));
import { runAdminHealthCheck } from '@/lib/adminHealthCheckService';
import { readCronExecutionHealth } from '@/lib/cronExecutionHealth';

describe('adminHealthCheckService', () => {
    const admin = {
        from: jest.fn(),
    };

    beforeEach(() => {
        jest.clearAllMocks();
        jest.mocked(readCronExecutionHealth).mockResolvedValue(freshRatingsRun as never);
    });

    test('returns successful health payload for healthy system', async () => {
        admin.from
            .mockReturnValueOnce({
                select: jest.fn().mockReturnThis(),
                eq: jest.fn().mockReturnThis(),
                lt: jest.fn().mockResolvedValue({ data: null, count: 0, error: null }),
            })
            .mockReturnValueOnce({
                select: jest.fn().mockReturnThis(),
                order: jest.fn().mockReturnThis(),
                limit: jest.fn().mockReturnThis(),
                maybeSingle: jest.fn().mockResolvedValue({ data: { metric_date: new Date().toISOString() }, error: null }),
            })
            .mockReturnValueOnce({
                select: jest.fn().mockReturnThis(),
                order: jest.fn().mockReturnThis(),
                limit: jest.fn().mockReturnThis(),
                maybeSingle: jest.fn().mockResolvedValue({ data: { metric_date: new Date().toISOString() }, error: null }),
            })
            .mockReturnValueOnce({
                select: jest.fn().mockReturnThis(),
                order: jest.fn().mockReturnThis(),
                limit: jest.fn().mockReturnThis(),
                maybeSingle: jest.fn().mockResolvedValue({ data: { metric_date: new Date().toISOString() }, error: null }),
            })
            .mockReturnValueOnce({
                select: jest.fn().mockReturnThis(),
                order: jest.fn().mockReturnThis(),
                limit: jest.fn().mockReturnThis(),
                maybeSingle: jest.fn().mockResolvedValue({ data: { created_at: new Date().toISOString() }, error: null }),
            })
            .mockReturnValueOnce({
                select: jest.fn().mockReturnThis(),
                eq: jest.fn().mockResolvedValue({ data: null, count: 1, error: null }),
            });

        const result = await runAdminHealthCheck({ admin });
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.data.ok).toBe(true);
            expect(result.data.checks.shifts.ok).toBe(true);
            expect(result.data.checks.ratings.ok).toBe(true);
        }
    });

    test('old metric dates are no alert while the ratings cron runs; a missing run record is', async () => {
        admin.from.mockImplementation((table: string) => {
            const result = { data: table.endsWith('day_metrics') ? { metric_date: '2020-01-01' } : null, count: 0, error: null };
            const query = { select: jest.fn(), eq: jest.fn(), lt: jest.fn(), order: jest.fn(), limit: jest.fn(),
                maybeSingle: jest.fn(async () => result), then: (resolve: (value: typeof result) => unknown) => Promise.resolve(result).then(resolve) };
            for (const method of [query.select, query.eq, query.lt, query.order, query.limit]) method.mockReturnValue(query);
            return query;
        });
        const quiet = await runAdminHealthCheck({ admin });
        expect(quiet.ok && quiet.data.checks.ratings.ok).toBe(true);
        expect(quiet.ok && quiet.data.alerts.map((alert) => alert.message)).not.toContain('Рейтинги никогда не пересчитывались');

        jest.mocked(readCronExecutionHealth).mockResolvedValue([] as never);
        const never = await runAdminHealthCheck({ admin });
        expect(never.ok && never.data.alerts.map((alert) => alert.message)).toContain('Рейтинги никогда не пересчитывались');
    });

    test.each(['staff_shifts', 'staff_day_metrics', 'branch_day_metrics', 'biz_day_metrics', 'client_promotion_usage', 'branch_promotions'])('%s dependency failure cannot make the admin dashboard healthy', async failure => {
        admin.from.mockImplementation((table: string) => {
            const result = table === failure ? { data: null, count: null, error: { message: 'unavailable' } }
                : { data: table.endsWith('day_metrics') ? { metric_date: new Date().toISOString() } : null, count: 0, error: null };
            const query = { select: jest.fn(), eq: jest.fn(), lt: jest.fn(), order: jest.fn(), limit: jest.fn(),
                maybeSingle: jest.fn(async () => result), then: (resolve: (value: typeof result) => unknown) => Promise.resolve(result).then(resolve) };
            for (const method of [query.select, query.eq, query.lt, query.order, query.limit]) method.mockReturnValue(query);
            return query;
        });
        expect(await runAdminHealthCheck({ admin })).toMatchObject({ ok: false, statusCode: 500 });
    });
});
