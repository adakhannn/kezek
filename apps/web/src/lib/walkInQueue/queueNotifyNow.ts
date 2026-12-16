import { after } from 'next/server';

import { logError } from '@/lib/log';
import { sendQueueEventNow } from '@/lib/notifications/outboxWorker';
import { createBookingNotificationWorkerDeps } from '@/lib/notifications/outboxWorkerDeps';

/**
 * Sends «Мастер готов» (queue_called), «Не смогу принять» and its answer, or a booking the business moved
 * (docs/BOOKING_CANCELLATION.md), right after the command committed, with the cron worker's own
 * claim, lease and idempotent delivery (docs/WALK_IN_QUEUE.md §7). Only when the booking worker is
 * switched on for this deployment (BOOKING_NOTIFICATION_WORKER_ENABLED); whatever is not sent here the
 * cron run sends. Never fails the command: the ticket is already called, the booking moved.
 */
export async function sendQueueNotificationNow(eventId: string | null): Promise<void> {
    if (!eventId || process.env.BOOKING_NOTIFICATION_WORKER_ENABLED !== 'true') return;
    try {
        await sendQueueEventNow(createBookingNotificationWorkerDeps(), eventId);
    } catch (error) {
        logError('WalkInQueueNotify', 'Immediate message failed; the cron run sends it', { eventId, error });
    }
}

/**
 * Sends the event after the response went out (Next `after`), so «Позвать» or «Перенести» answers at once.
 * Outside a request scope (scripts, tests) `after` throws: the send then runs detached.
 */
export function scheduleQueueNotification(eventId: string | null): void {
    if (!eventId) return;
    const send = () => sendQueueNotificationNow(eventId);
    try {
        after(send);
    } catch {
        void send();
    }
}
