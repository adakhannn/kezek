import { NextResponse } from 'next/server';

import { createErrorResponse } from '@/lib/apiErrorHandler';
import { isAuthorizedCronRequest } from '@/lib/cronAuthorization';
import { trackCronExecution } from '@/lib/cronExecutionTracking';
import { dayOffPicksEnabled } from '@/lib/dayOff/dayOffConfig';
import { logError } from '@/lib/log';
import { enqueueDayOffWeeklySummaries, runDayOffNotificationWorker, type DayOffNotificationWorkerResult } from '@/lib/notifications/dayOffNotificationOutbox';
import { runBookingNotificationWorker } from '@/lib/notifications/outboxWorker';
import { createBookingNotificationWorkerDeps } from '@/lib/notifications/outboxWorkerDeps';
import { runShiftNotificationWorker, type ShiftNotificationWorkerResult } from '@/lib/notifications/shiftNotificationOutbox';
import { getServiceClient } from '@/lib/supabaseService';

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
    // Day-off notifications (day-off CONTRACT §5): the Sunday summaries are queued first, then everything
    // due goes out. Only behind DAY_OFF_PICKS_ENABLED, set after the day-off migrations are applied.
    const dayOff = await runDayOffNotifications();
    const dayOffNotifications = dayOff ? dayOffSummary(dayOff) : undefined;
    const sideErrors = shift.errors + (dayOff?.errors ?? 0);
    // Activation follows schema rollout and explicit deployment configuration.
    if (process.env.BOOKING_NOTIFICATION_WORKER_ENABLED !== 'true') {
        return NextResponse.json({ ok: sideErrors === 0, enabled: false, shiftNotifications, dayOffNotifications }, { status: sideErrors === 0 ? 200 : 503 });
    }

    return trackCronExecution('booking-notifications', async () => {
    try {
        const result = await runBookingNotificationWorker(createBookingNotificationWorkerDeps());
        // R25-13: an event that ended in worker_incomplete is a failed run for cron tracking,
        // like the WhatsApp inbox worker; per-event causes are already logged by the worker.
        const ok = result.errors === 0 && sideErrors === 0;
        if (result.errors !== 0) logError('BookingNotificationsCron', 'Outbox worker finished with errors', { claimed: result.claimed, errors: result.errors });
        return NextResponse.json({ ok, enabled: true, ...result, shiftNotifications, dayOffNotifications }, { status: ok ? 200 : 503 });
    } catch (error) {
        logError('BookingNotificationsCron', 'Outbox worker failed', error);
        return NextResponse.json({ ok: false, error: 'outbox_worker_failed', shiftNotifications, dayOffNotifications }, { status: 503 });
    }
    });
}

function shiftSummary(result: ShiftNotificationWorkerResult) {
    return { claimed: result.claimed, sent: result.sent, retried: result.retried, failed: result.failed, errors: result.errors };
}

async function runDayOffNotifications(): Promise<DayOffNotificationWorkerResult | null> {
    if (!dayOffPicksEnabled()) return null;
    let summaries: Awaited<ReturnType<typeof enqueueDayOffWeeklySummaries>> = { queued: 0 };
    try {
        summaries = await enqueueDayOffWeeklySummaries(getServiceClient({ timeoutMs: 5000 }));
    } catch (error) {
        logError('BookingNotificationsCron', 'Day-off weekly summaries failed', error);
        summaries = { queued: 0, error: true };
    }
    const result = await runDayOffNotificationWorker();
    return { ...result, summariesQueued: summaries.queued, errors: result.errors + (summaries.error ? 1 : 0) };
}

function dayOffSummary(result: DayOffNotificationWorkerResult) {
    return {
        claimed: result.claimed, sent: result.sent, retried: result.retried, failed: result.failed, deferred: result.deferred,
        errors: result.errors, summariesQueued: result.summariesQueued ?? 0,
    };
}
