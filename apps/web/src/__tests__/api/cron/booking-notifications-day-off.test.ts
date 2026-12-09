/**
 * The booking-notifications cron also queues the Sunday day-off summaries and sends due day-off
 * notifications (day-off CONTRACT §5), only behind DAY_OFF_PICKS_ENABLED.
 */
jest.mock('@/lib/cronExecutionTracking', () => ({ trackCronExecution: jest.fn((_job: string, action: () => Promise<Response>) => action()) }));
jest.mock('@/lib/notifications/outboxWorker', () => ({ runBookingNotificationWorker: jest.fn() }));
jest.mock('@/lib/notifications/outboxWorkerDeps', () => ({ createBookingNotificationWorkerDeps: jest.fn() }));
jest.mock('@/lib/notifications/shiftNotificationOutbox', () => ({ runShiftNotificationWorker: jest.fn() }));
jest.mock('@/lib/notifications/dayOffNotificationOutbox', () => ({ runDayOffNotificationWorker: jest.fn(), enqueueDayOffWeeklySummaries: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn(() => ({ rpc: jest.fn() })) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { GET } from '@/app/api/cron/booking-notifications/route';
import { enqueueDayOffWeeklySummaries, runDayOffNotificationWorker } from '@/lib/notifications/dayOffNotificationOutbox';
import { runShiftNotificationWorker } from '@/lib/notifications/shiftNotificationOutbox';

const authorized = () => new Request('http://localhost', { headers: { authorization: 'Bearer synthetic-cron' } });
const worker = { claimed: 2, sent: 1, skipped: 0, retried: 0, failed: 0, deferred: 1, errors: 0 };

beforeEach(() => {
    jest.clearAllMocks();
    process.env.CRON_SECRET = 'synthetic-cron';
    process.env.SCHEDULE_V2_ENABLED = 'true';
    process.env.DAY_OFF_PICKS_ENABLED = 'true';
    delete process.env.BOOKING_NOTIFICATION_WORKER_ENABLED;
    jest.mocked(runShiftNotificationWorker).mockResolvedValue({ claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0, errors: 0 });
    jest.mocked(enqueueDayOffWeeklySummaries).mockResolvedValue({ queued: 1 });
    jest.mocked(runDayOffNotificationWorker).mockResolvedValue(worker);
});

afterEach(() => {
    delete process.env.DAY_OFF_PICKS_ENABLED;
    delete process.env.SCHEDULE_V2_ENABLED;
});

test('summaries are queued before the worker runs; the counts are in the answer', async () => {
    const response = await GET(authorized());
    expect(response.status).toBe(200);
    expect((await response.json()).dayOffNotifications).toEqual({ claimed: 2, sent: 1, retried: 0, failed: 0, deferred: 1, errors: 0, summariesQueued: 1 });
    expect(jest.mocked(enqueueDayOffWeeklySummaries).mock.invocationCallOrder[0])
        .toBeLessThan(jest.mocked(runDayOffNotificationWorker).mock.invocationCallOrder[0]);
});

test('a day-off worker error makes the run fail (503)', async () => {
    jest.mocked(runDayOffNotificationWorker).mockResolvedValue({ ...worker, errors: 1 });
    const response = await GET(authorized());
    expect(response.status).toBe(503);
    expect((await response.json()).ok).toBe(false);
});

test('with DAY_OFF_PICKS_ENABLED off nothing day-off runs', async () => {
    delete process.env.DAY_OFF_PICKS_ENABLED;
    const response = await GET(authorized());
    expect(response.status).toBe(200);
    expect((await response.json()).dayOffNotifications).toBeUndefined();
    expect(enqueueDayOffWeeklySummaries).not.toHaveBeenCalled();
    expect(runDayOffNotificationWorker).not.toHaveBeenCalled();
});
