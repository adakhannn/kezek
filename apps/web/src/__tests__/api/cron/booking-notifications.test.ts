jest.mock('@/lib/cronExecutionTracking', () => ({ trackCronExecution: jest.fn((_job: string, action: () => Promise<Response>) => action()) }));
import { GET } from '@/app/api/cron/booking-notifications/route';
import { createOutboxAdminClient } from '@/lib/notifications/outboxStore';
import { runBookingNotificationWorker } from '@/lib/notifications/outboxWorker';

jest.mock('@/lib/notifications/outboxStore', () => ({ createOutboxAdminClient: jest.fn(), createOutboxStore: jest.fn() }));
jest.mock('@/lib/notifications/outboxWorker', () => ({ runBookingNotificationWorker: jest.fn() }));
jest.mock('@/lib/notifications/clientChatNotices', () => ({ runClientChatNoticeWorker: jest.fn() }));
jest.mock('@/lib/notifications/shiftNotificationOutbox', () => ({ runShiftNotificationWorker: jest.fn() }));
import { runShiftNotificationWorker } from '@/lib/notifications/shiftNotificationOutbox';
const shiftNotifications = { claimed: 0, sent: 0, retried: 0, failed: 0, errors: 0 };
jest.mock('@/lib/notifications/dayOffNotificationOutbox', () => ({ enqueueDayOffWeeklySummaries: jest.fn(), runDayOffNotificationWorker: jest.fn() }));
import { runDayOffNotificationWorker } from '@/lib/notifications/dayOffNotificationOutbox';
const dayOffRun = { claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0, deferred: 0, errors: 0 };
const dayOffNotifications = { claimed: 0, sent: 0, retried: 0, failed: 0, deferred: 0, errors: 0, summariesQueued: 0 };
jest.mock('@/lib/notifications/BookingNotificationPlanner', () => ({ planBookingNotifications: jest.fn() }));
jest.mock('@/lib/notifications/outboxTransport', () => ({ sendOutboxDelivery: jest.fn() }));
jest.mock('@/lib/pushTokens', () => ({ removeInvalidPushToken: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
import { logError } from '@/lib/log';
import { planBookingNotifications } from '@/lib/notifications/BookingNotificationPlanner';
import { runClientChatNoticeWorker } from '@/lib/notifications/clientChatNotices';
import { sendOutboxDelivery } from '@/lib/notifications/outboxTransport';
import { removeInvalidPushToken } from '@/lib/pushTokens';

const clientChatNotices = { claimed: 0, sent: 0, skipped: 0, retried: 0, deferred: 0, failed: 0, errors: 0 };
beforeEach(() => { jest.clearAllMocks(); jest.mocked(runDayOffNotificationWorker).mockResolvedValue(dayOffRun); jest.mocked(runClientChatNoticeWorker).mockResolvedValue(clientChatNotices); process.env.CRON_SECRET = 'synthetic-cron'; delete process.env.VERCEL_CRON_SECRET; delete process.env.BOOKING_NOTIFICATION_WORKER_ENABLED; jest.mocked(runShiftNotificationWorker).mockResolvedValue({ claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0, errors: 0 }); });
test.each(['', ' ', ' padded '])('invalid configured secret %j cannot claim work', async secret => {
    process.env.CRON_SECRET = secret;
    expect((await GET(new Request('http://localhost', { headers: { authorization: `Bearer ${secret}` } }))).status).toBe(401);
    expect(createOutboxAdminClient).not.toHaveBeenCalled();
});
test('missing bearer cannot claim even when enabled', async () => {
    process.env.BOOKING_NOTIFICATION_WORKER_ENABLED = 'true';
    expect((await GET(new Request('http://localhost'))).status).toBe(401);
    expect(runBookingNotificationWorker).not.toHaveBeenCalled();
});
test('a failed client chat notice makes the run failed', async () => {
    jest.mocked(runClientChatNoticeWorker).mockResolvedValue({ ...clientChatNotices, errors: 1 });
    expect((await GET(new Request('http://localhost', { headers: { authorization: 'Bearer synthetic-cron' } }))).status).toBe(503);
});
test('deployment defaults to disabled and never constructs a service client', async () => {
    const result = await GET(new Request('http://localhost', { headers: { authorization: 'Bearer synthetic-cron' } }));
    expect(await result.json()).toEqual({ ok: true, enabled: false, shiftNotifications, dayOffNotifications, clientChatNotices });
    expect(createOutboxAdminClient).not.toHaveBeenCalled();
});
test('authorized enabled invocation returns bounded worker outcomes', async () => {
    process.env.BOOKING_NOTIFICATION_WORKER_ENABLED = 'true';
    jest.mocked(runBookingNotificationWorker).mockResolvedValue({ claimed: 2, outcomes: ['sent', 'failed'], errors: 0, pruned: 1 });
    const result = await GET(new Request('http://localhost', { headers: { authorization: 'Bearer synthetic-cron' } }));
    expect(await result.json()).toEqual({ ok: true, enabled: true, claimed: 2, outcomes: ['sent', 'failed'], errors: 0, pruned: 1, shiftNotifications, dayOffNotifications, clientChatNotices });
    expect(runBookingNotificationWorker).toHaveBeenCalledTimes(1);
    expect(logError).not.toHaveBeenCalled();
});
test('a worker failure keeps the 503 body and logs the thrown error (ARCH-04)', async () => {
    process.env.BOOKING_NOTIFICATION_WORKER_ENABLED = 'true';
    const failure = new Error('outbox claim timed out');
    jest.mocked(runBookingNotificationWorker).mockRejectedValue(failure);
    const result = await GET(new Request('http://localhost', { headers: { authorization: 'Bearer synthetic-cron' } }));
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ ok: false, error: 'outbox_worker_failed', shiftNotifications, dayOffNotifications, clientChatNotices });
    expect(logError).toHaveBeenCalledTimes(1);
    expect(logError).toHaveBeenCalledWith('BookingNotificationsCron', 'Outbox worker failed', failure);
});
test('a run with worker errors is reported as failed to cron tracking (R25-13)', async () => {
    process.env.BOOKING_NOTIFICATION_WORKER_ENABLED = 'true';
    jest.mocked(runBookingNotificationWorker).mockResolvedValue({ claimed: 2, outcomes: ['sent', 'retry'], errors: 1, pruned: 0 });
    const result = await GET(new Request('http://localhost', { headers: { authorization: 'Bearer synthetic-cron' } }));
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ ok: false, enabled: true, claimed: 2, outcomes: ['sent', 'retry'], errors: 1, pruned: 0, shiftNotifications, dayOffNotifications, clientChatNotices });
    expect(logError).toHaveBeenCalledWith('BookingNotificationsCron', 'Outbox worker finished with errors', { claimed: 2, errors: 1 });
});

test('the run receipt carries how many reminders were enqueued; the worker gets the real planner', async () => {
    process.env.BOOKING_NOTIFICATION_WORKER_ENABLED = 'true';
    jest.mocked(runBookingNotificationWorker).mockResolvedValue({ claimed: 1, outcomes: ['sent'], errors: 0, pruned: 0, reminders: 5 });
    const result = await GET(new Request('http://localhost', { headers: { authorization: 'Bearer synthetic-cron' } }));
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ ok: true, enabled: true, claimed: 1, outcomes: ['sent'], errors: 0, pruned: 0, reminders: 5, shiftNotifications, dayOffNotifications, clientChatNotices });
    const deps = jest.mocked(runBookingNotificationWorker).mock.calls[0][0];
    await deps.plan({ id: 'booking' } as never, 'reminder_24h');
    expect(planBookingNotifications).toHaveBeenCalledWith(undefined, { id: 'booking' }, 'reminder_24h');
});
test('sends through the transport, which forgets tokens Expo no longer knows and switches Telegram off for a closed chat', async () => {
    process.env.BOOKING_NOTIFICATION_WORKER_ENABLED = 'true';
    const not = jest.fn().mockResolvedValue({ error: null });
    const eq = jest.fn(() => ({ not }));
    const update = jest.fn(() => ({ eq }));
    const admin = { from: jest.fn(() => ({ update })) };
    jest.mocked(createOutboxAdminClient).mockReturnValue(admin as never);
    jest.mocked(runBookingNotificationWorker).mockResolvedValue({ claimed: 0, outcomes: [], errors: 0, pruned: 0, reminders: 0 });
    await GET(new Request('http://localhost', { headers: { authorization: 'Bearer synthetic-cron' } }));
    const { send } = jest.mocked(runBookingNotificationWorker).mock.calls[0][0];
    const delivery = { delivery_key: 'push:x', channel: 'push' } as never;
    await send('event', delivery);
    const [eventId, sent, fetchImpl, options] = jest.mocked(sendOutboxDelivery).mock.calls[0];
    expect([eventId, sent, fetchImpl]).toEqual(['event', delivery, fetch]);
    await options!.removePushToken!('ExponentPushToken[synthetic]');
    expect(removeInvalidPushToken).toHaveBeenCalledWith(admin, 'ExponentPushToken[synthetic]');
    await options!.closeTelegramChat!(700100200);
    expect([admin.from.mock.calls, update.mock.calls, eq.mock.calls]).toEqual([[['profiles']], [[{ notify_telegram: false, telegram_closed_at: expect.any(String) }]], [['telegram_id', 700100200]]]);
    not.mockResolvedValue({ error: { message: 'down' } });
    await expect(options!.closeTelegramChat!(700100200)).rejects.toThrow('TELEGRAM_CHAT_NOT_CLOSED');
});

test('shift-close letters still due go out even when the booking worker is off (20261217090000)', async () => {
    jest.mocked(runShiftNotificationWorker).mockResolvedValue({ claimed: 2, sent: 1, skipped: 0, retried: 1, failed: 0, errors: 0 });
    const result = await GET(new Request('http://localhost', { headers: { authorization: 'Bearer synthetic-cron' } }));
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ ok: true, enabled: false, shiftNotifications: { claimed: 2, sent: 1, retried: 1, failed: 0, errors: 0 }, dayOffNotifications, clientChatNotices });
    expect(runBookingNotificationWorker).not.toHaveBeenCalled();
});
test('a shift outbox error fails the run', async () => {
    process.env.BOOKING_NOTIFICATION_WORKER_ENABLED = 'true';
    jest.mocked(runShiftNotificationWorker).mockResolvedValue({ claimed: 1, sent: 0, skipped: 0, retried: 0, failed: 0, errors: 1 });
    jest.mocked(runBookingNotificationWorker).mockResolvedValue({ claimed: 0, outcomes: [], errors: 0, pruned: 0 });
    const result = await GET(new Request('http://localhost', { headers: { authorization: 'Bearer synthetic-cron' } }));
    expect(result.status).toBe(503);
    expect((await result.json()).ok).toBe(false);
});
test('the shift step never runs for an unauthorized call', async () => {
    expect((await GET(new Request('http://localhost'))).status).toBe(401);
    expect(runShiftNotificationWorker).not.toHaveBeenCalled();
});
