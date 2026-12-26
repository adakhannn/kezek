jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
import { runHealthCheckAlerts } from '@/lib/healthCheckAlertsCronService';
import { logError } from '@/lib/log';
const now = new Date('2026-11-10T12:00:00Z');

function dependencies(options: { failure?: string; open?: number; promos?: number; staleBiz?: boolean; missingCount?: boolean } = {}) {
    const sendAlertEmail = jest.fn().mockResolvedValue({ success: true });
    const admin = { from: jest.fn((table: string) => {
        const response = () => {
            if (options.failure === table) return { data: null, count: null, error: { message: 'Unavailable' } };
            if (table.endsWith('day_metrics')) return { data: { metric_date: table === 'biz_day_metrics' && options.staleBiz ? '2026-11-01' : '2026-11-10' }, error: null };
            if (table === 'client_promotion_usage') return { data: null, error: null };
            return { data: null, error: null, count: options.missingCount ? null : table === 'staff_shifts' ? options.open ?? 0 : table === 'branch_promotions' ? options.promos ?? 0 : 0 };
        };
        const query = { select: jest.fn(), eq: jest.fn(), lt: jest.fn(), gte: jest.fn(), order: jest.fn(), limit: jest.fn(),
            maybeSingle: jest.fn(async () => response()), then: (resolve: (value: ReturnType<typeof response>) => unknown) => Promise.resolve(response()).then(resolve) };
        for (const method of [query.select, query.eq, query.lt, query.gte, query.order, query.limit]) method.mockReturnValue(query);
        return query;
    }) };
    return { admin: admin as never, sendAlertEmail, now, tz: 'Asia/Bishkek', formatDate: () => '2026-11-08' };
}
test('HEAD counts include 1201 overdue shifts and active promotions even though response data is null', async () => {
    const deps = dependencies({ open: 1201, promos: 4 });
    const result = await runHealthCheckAlerts(deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.healthCheck.checks.shifts).toMatchObject({ openShiftsOlderThan2Days: 1201 });
    expect(result.data.healthCheck.checks.promotions).toMatchObject({ activePromotionsCount: 4, ok: false });
    expect(deps.sendAlertEmail).toHaveBeenCalledTimes(1);
});
test.each(['staff_shifts', 'branch_promotions', 'client_promotion_usage', 'analytics_events'])('%s error cannot be reported as a healthy zero', async failure => {
    const deps = dependencies({ failure });
    expect(await runHealthCheckAlerts(deps)).toMatchObject({ ok: false, status: 500 });
    expect(deps.sendAlertEmail).not.toHaveBeenCalled();
});
test('missing exact count is an unavailable check, not zero', async () => {
    expect(await runHealthCheckAlerts(dependencies({ missingCount: true }))).toMatchObject({ ok: false, status: 500 });
});
test('ratings freshness is the recalculate-ratings run, not the newest metric row (Ratings v2: quiet days write none)', async () => {
    const ran = await runHealthCheckAlerts({ ...dependencies({ staleBiz: true }), cronStatuses: [{ job: 'recalculate-ratings', status: 'healthy',
        lastSuccessAt: '2026-11-10T03:00:00Z', lastStartedAt: '2026-11-10T03:00:00Z', runningCount: 0 }] });
    expect(ran.ok && ran.data.healthCheck.checks.ratings).toMatchObject({ ok: true, daysSinceLastRun: 0 });
    const stale = await runHealthCheckAlerts({ ...dependencies(), cronStatuses: [{ job: 'recalculate-ratings', status: 'overdue',
        lastSuccessAt: '2026-11-01T03:00:00Z', lastStartedAt: '2026-11-01T03:00:00Z', runningCount: 0 }] });
    expect(stale.ok && stale.data.healthCheck.checks.ratings).toMatchObject({ ok: false, daysSinceLastRun: 9 });
});
test('a database near the end of its plan is reported every day until there is room', async () => {
    const run = [{ job: 'recalculate-ratings', status: 'healthy' as const, lastSuccessAt: '2026-11-10T03:00:00Z', lastStartedAt: '2026-11-10T03:00:00Z', runningCount: 0 }];
    const room = { ok: true, sizeMb: 71, limitMb: 500, percent: 14, largest: [] };
    const calm = dependencies();
    const quiet = await runHealthCheckAlerts({ ...calm, cronStatuses: run, database: room });
    expect(quiet.ok && quiet.data.healthCheck).toMatchObject({ ok: true, checks: { database: room } });
    expect(calm.sendAlertEmail).not.toHaveBeenCalled();
    const deps = dependencies();
    await runHealthCheckAlerts({ ...deps, cronStatuses: run, database: { ...room, ok: false, sizeMb: 412, percent: 82 } });
    expect(deps.sendAlertEmail).toHaveBeenCalledWith([expect.objectContaining({ type: 'warning', message: 'Database size: 412 of 500 MB (82%)' })]);
});
test('missed cron execution becomes an explicit alert', async () => {
    const deps = dependencies();
    const result = await runHealthCheckAlerts({ ...deps, cronStatuses: [{ job: 'close-shifts', status: 'overdue',
        lastSuccessAt: '2026-11-09T12:00:00Z', lastStartedAt: '2026-11-09T12:00:00Z', runningCount: 0 }] });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.healthCheck.checks.cronExecutions).toMatchObject({ ok: false });
    expect(deps.sendAlertEmail).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ message: 'Cron close-shifts: overdue' })]));
});

test('a successful cron cannot conceal ambiguous delivery or a delayed queue', async () => {
    const deps = dependencies();
    const counts = { pending: 1, due: 1, processing: 0, failed: 0, ambiguous: 1, oldest_due_age_seconds: 601 };
    const result = await runHealthCheckAlerts({ ...deps, queueStatuses: [
        { job: 'booking-notifications', status: 'failed', counts },
        { job: 'whatsapp-inbox', status: 'backlog', counts: { ...counts, ambiguous: 0 } },
    ] });
    expect(result.ok).toBe(true);
    if (result.ok) {
        expect(result.data.healthCheck.ok).toBe(false);
        expect(result.data.healthCheck.checks.backgroundQueues).toMatchObject({ ok: false });
    }
    expect(deps.sendAlertEmail).toHaveBeenCalledWith(expect.arrayContaining([
        expect.objectContaining({ message: 'Queue booking-notifications: failed (failed=0, ambiguous=1, due=1, oldestDueAgeSeconds=601)' }),
        expect.objectContaining({ message: 'Queue whatsapp-inbox: backlog (failed=0, ambiguous=0, due=1, oldestDueAgeSeconds=601)' }),
    ]));
});

test('without the alert inbox a failed queue reaches Sentry with numeric counts at depth 1 (KEZEK-WEB-A)', async () => {
    const deps = dependencies();
    deps.sendAlertEmail.mockResolvedValue({ success: false, error: 'ALERT_EMAIL_TO or EMAIL_FROM not configured' });
    const counts = { pending: 3, due: 1, processing: 0, failed: 2, ambiguous: 0, oldest_due_age_seconds: 42 };
    const result = await runHealthCheckAlerts({ ...deps, queueStatuses: [{ job: 'booking-notifications', status: 'failed', counts }] });
    expect(result).toMatchObject({ ok: true, data: { alertSent: false } });
    const call = (logError as jest.Mock).mock.calls.find(([, message]) => String(message).includes('Queue booking-notifications'));
    expect(call).toBeDefined();
    const [scope, message, details] = call!;
    expect(scope).toBe('HealthCheckAlert');
    expect(message).toBe('[error] Queue booking-notifications: failed (failed=2, ambiguous=0, due=1, oldestDueAgeSeconds=42)');
    expect(details).toEqual({ job: 'booking-notifications', status: 'failed', pending: 3, due: 1, processing: 0,
        failed: 2, ambiguous: 0, oldest_due_age_seconds: 42 });
    expect(Object.values(details).every(value => typeof value !== 'object')).toBe(true);
});
