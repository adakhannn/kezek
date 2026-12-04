jest.mock('next/server', () => ({ after: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn() }));
jest.mock('@/lib/notifications/outboxWorker', () => ({ sendQueueEventNow: jest.fn() }));
jest.mock('@/lib/notifications/outboxWorkerDeps', () => ({ createBookingNotificationWorkerDeps: jest.fn(() => ({ deps: true })) }));

import { after } from 'next/server';

import { logError } from '@/lib/log';
import { sendQueueEventNow } from '@/lib/notifications/outboxWorker';
import { scheduleQueueNotification, sendQueueNotificationNow } from '@/lib/walkInQueue/queueNotifyNow';

const ORIGINAL = process.env.BOOKING_NOTIFICATION_WORKER_ENABLED;

beforeEach(() => {
    jest.clearAllMocks();
    process.env.BOOKING_NOTIFICATION_WORKER_ENABLED = 'true';
});
afterAll(() => { process.env.BOOKING_NOTIFICATION_WORKER_ENABLED = ORIGINAL; });

test('«Мастер готов» is sent after the response, not before it', async () => {
    scheduleQueueNotification('event-1');
    expect(after).toHaveBeenCalledTimes(1);
    expect(sendQueueEventNow).not.toHaveBeenCalled();
    await jest.mocked(after).mock.calls[0][0]();
    expect(sendQueueEventNow).toHaveBeenCalledWith({ deps: true }, 'event-1');
});

test('nothing to send, nothing scheduled', () => {
    scheduleQueueNotification(null);
    expect(after).not.toHaveBeenCalled();
});

test('outside a request scope the send runs detached', async () => {
    jest.mocked(after).mockImplementationOnce(() => { throw new Error('outside a request scope'); });
    scheduleQueueNotification('event-2');
    await Promise.resolve();
    expect(sendQueueEventNow).toHaveBeenCalledWith({ deps: true }, 'event-2');
});

test('the send is off without the worker and never throws', async () => {
    process.env.BOOKING_NOTIFICATION_WORKER_ENABLED = 'false';
    await sendQueueNotificationNow('event-3');
    expect(sendQueueEventNow).not.toHaveBeenCalled();
    process.env.BOOKING_NOTIFICATION_WORKER_ENABLED = 'true';
    jest.mocked(sendQueueEventNow).mockRejectedValueOnce(new Error('down'));
    await expect(sendQueueNotificationNow('event-4')).resolves.toBeUndefined();
    expect(logError).toHaveBeenCalled();
});
