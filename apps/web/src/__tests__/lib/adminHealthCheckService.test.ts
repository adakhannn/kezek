// Ratings freshness comes from the recalculate-ratings run record (Ratings v2): quiet days write no metric rows.
const freshRatingsRun = [{ job: 'recalculate-ratings', status: 'healthy', lastSuccessAt: new Date().toISOString(), lastStartedAt: null, runningCount: 0 }];
jest.mock('@/lib/cronExecutionHealth', () => ({
    ...jest.requireActual('@/lib/cronExecutionHealth'),
    readCronExecutionHealth: jest.fn(),
}));
jest.mock('@/lib/backgroundQueueHealth', () => ({ readBackgroundQueueHealth: jest.fn().mockResolvedValue([]) }));
jest.mock('@/lib/databaseSizeHealth', () => ({
    ...jest.requireActual('@/lib/databaseSizeHealth'),
    readDatabaseSizeHealth: jest.fn(),
}));
jest.mock('@/lib/siteAddressHealth', () => ({ ...jest.requireActual('@/lib/siteAddressHealth'), siteAddressHealth: jest.fn() }));
import { runAdminHealthCheck } from '@/lib/adminHealthCheckService';
import { readCronExecutionHealth } from '@/lib/cronExecutionHealth';
import { readDatabaseSizeHealth } from '@/lib/databaseSizeHealth';
import { siteAddressHealth } from '@/lib/siteAddressHealth';

const room = { ok: true, sizeMb: 71, limitMb: 500, percent: 14, largest: [] };
const paid = { ok: true, host: 'kelchi.kg', paidUntil: '2027-12-27', daysLeft: 300 };
/** Every source answers and nothing is wrong. */
const quietTables = (table: string) => {
    const result = { data: table.endsWith('day_metrics') ? { metric_date: new Date().toISOString() } : null, count: 0, error: null };
    const query = { select: jest.fn(), eq: jest.fn(), lt: jest.fn(), order: jest.fn(), limit: jest.fn(),
        maybeSingle: jest.fn(async () => result), then: (resolve: (value: typeof result) => unknown) => Promise.resolve(result).then(resolve) };
    for (const method of [query.select, query.eq, query.lt, query.order, query.limit]) method.mockReturnValue(query);
    return query;
};

describe('adminHealthCheckService', () => {
    const admin = {
        from: jest.fn(),
        rpc: jest.fn(),
    };

    beforeEach(() => {
        jest.clearAllMocks();
        jest.mocked(readCronExecutionHealth).mockResolvedValue(freshRatingsRun as never);
        jest.mocked(readDatabaseSizeHealth).mockResolvedValue(room);
        jest.mocked(siteAddressHealth).mockReturnValue(paid);
    });

    test('an address of the site that is about to end is a problem of the whole system', async () => {
        admin.from.mockImplementation(quietTables);
        const calm = await runAdminHealthCheck({ admin });
        expect(calm.ok && calm.data).toMatchObject({ ok: true, alerts: [], checks: { siteAddress: paid } });

        const ending = { ...paid, ok: false, daysLeft: 40 };
        jest.mocked(siteAddressHealth).mockReturnValue(ending);
        const late = await runAdminHealthCheck({ admin });
        expect(late.ok && late.data).toMatchObject({ ok: false, checks: { siteAddress: ending }, services: { core: { status: 'degraded' } },
            alerts: [{ type: 'warning', details: { daysLeft: 40 } }] });
    });

    test('a database that is running out of room is a problem of the whole system', async () => {
        admin.from.mockImplementation(quietTables);
        const calm = await runAdminHealthCheck({ admin });
        expect(calm.ok && calm.data).toMatchObject({ ok: true, alerts: [], checks: { database: room } });

        const full = { ...room, ok: false, sizeMb: 480, percent: 96 };
        jest.mocked(readDatabaseSizeHealth).mockResolvedValue(full);
        const crowded = await runAdminHealthCheck({ admin });
        expect(crowded.ok && crowded.data).toMatchObject({ ok: false, checks: { database: full }, services: { core: { status: 'fail' } },
            alerts: [{ type: 'error', message: 'Database size: 480 of 500 MB (96%)' }] });

        jest.mocked(readDatabaseSizeHealth).mockRejectedValue(new Error('DATABASE_SIZE_UNAVAILABLE'));
        expect(await runAdminHealthCheck({ admin })).toMatchObject({ ok: false, statusCode: 500 });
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
