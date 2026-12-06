import { NextResponse } from 'next/server';

import { createErrorResponse } from '@/lib/apiErrorHandler';
import { isAuthorizedCronRequest } from '@/lib/cronAuthorization';
import { trackCronExecution } from '@/lib/cronExecutionTracking';
import { logError } from '@/lib/log';
import { runBookingNotificationWorker } from '@/lib/notifications/outboxWorker';
import { createBookingNotificationWorkerDeps } from '@/lib/notifications/outboxWorkerDeps';
import { runShiftNotificationWorker, type ShiftNotificationWorkerResult } from '@/lib/notifications/shiftNotificationOutbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: Request) {
    if (!isAuthorizedCronRequest(req, process.env.CRON_SECRET || process.env.VERCEL_CRON_SECRET)) {
        return createErrorResponse('unauthorized', undefined, undefined, 401);
    }
    // Shift-close letters still due (20261217090000) go out on every run, whatever the booking flag:
    // the close already sent most of them right after the response. Missing outbox = nothing to do.
    const shift = await runShiftNotificationWorker();
    const shiftNotifications = shiftSummary(shift);
    // Activation follows schema rollout and explicit deployment configuration.
    if (process.env.BOOKING_NOTIFICATION_WORKER_ENABLED !== 'true') {
        return NextResponse.json({ ok: shift.errors === 0, enabled: false, shiftNotifications }, { status: shift.errors === 0 ? 200 : 503 });
    }

    return trackCronExecution('booking-notifications', async () => {
    try {
        const result = await runBookingNotificationWorker(createBookingNotificationWorkerDeps());
        // R25-13: an event that ended in worker_incomplete is a failed run for cron tracking,
        // like the WhatsApp inbox worker; per-event causes are already logged by the worker.
        const ok = result.errors === 0 && shift.errors === 0;
        if (result.errors !== 0) logError('BookingNotificationsCron', 'Outbox worker finished with errors', { claimed: result.claimed, errors: result.errors });
        return NextResponse.json({ ok, enabled: true, ...result, shiftNotifications }, { status: ok ? 200 : 503 });
    } catch (error) {
        logError('BookingNotificationsCron', 'Outbox worker failed', error);
        return NextResponse.json({ ok: false, error: 'outbox_worker_failed', shiftNotifications }, { status: 503 });
    }
    });
}

function shiftSummary(result: ShiftNotificationWorkerResult) {
    return { claimed: result.claimed, sent: result.sent, retried: result.retried, failed: result.failed, errors: result.errors };
}
