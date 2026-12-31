import type { NextResponse } from 'next/server';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { isBillingNoticeKind, sendBillingNotice, type BillingNoticeResult } from '@/lib/billing/billingNotifications';
import { claimWhatsAppUsedUp, isPastWhatsAppNotice, queueWhatsAppUsedUp, type BillingNotice } from '@/lib/billing/whatsAppUsedUp';
import { isAuthorizedCronRequest } from '@/lib/cronAuthorization';
import { trackCronExecution } from '@/lib/cronExecutionTracking';
import { logError } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';
import type { DbClient } from '@/lib/supabaseTypes';

/**
 * GET /api/cron/billing-daily (daily, apps/web/src/config/cronJobs.json): billing_daily_tick moves
 * trials, unpaid periods and grace periods, issues renewal invoices and queues reminders; each queued
 * reminder is then sent to the owner and marked. billing_notifications is unique per (business, kind,
 * period), so a reminder goes out once; a failed one is retried by the next runs (at most 5 attempts,
 * within 14 days). Before launch the tick does nothing; the owners whose WhatsApp messages of the month are used up
 * are told all the same (whatsAppUsedUp.ts), because that limit works before launch, too. They come second: every
 * place is asked about, and the reminders of the tariffs do not wait for that.
 */

type Tick = { launched: boolean; notifications?: BillingNotice[] } & Record<string, unknown>;

/** At most this many reminders per run; the rest wait for the next run. */
const MAX_NOTICES_PER_RUN = 200;

export async function runBillingDaily(admin: Pick<DbClient, 'from' | 'rpc' | 'auth'>, now: Date,
    send: (notice: Parameters<typeof sendBillingNotice>[1]) => Promise<BillingNoticeResult> = notice => sendBillingNotice(admin, notice)) {
    const { data, error } = await admin.rpc('billing_daily_tick', { p_now: now.toISOString() });
    if (error) {
        logError('BillingDaily', 'Daily tick failed', { error });
        return { ok: false as const };
    }
    const { notifications: reminders = [], ...summary } = data as unknown as Tick;
    const notifications = { queued: 0, sent: 0, failed: 0 };
    const handOut = async (notices: BillingNotice[]) => {
        const room = MAX_NOTICES_PER_RUN - notifications.sent - notifications.failed;
        notifications.queued += notices.length;
        for (const notice of notices.slice(0, room)) {
            const result = isBillingNoticeKind(notice.kind) && !isPastWhatsAppNotice(notice, now)
                ? await send({ bizId: notice.biz_id, kind: notice.kind, payload: notice.payload ?? {} })
                : { sent: true, channels: [] };
            const { error: markError } = await admin.rpc('mark_billing_notification', {
                p_id: notice.id, p_sent: result.sent, p_channels: result.channels,
            });
            if (markError) logError('BillingDaily', 'Reminder could not be marked', { id: notice.id, error: markError });
            if (result.sent) notifications.sent += 1; else notifications.failed += 1;
        }
    };
    await handOut(reminders);
    const usedUp = await queueWhatsAppUsedUp(admin);
    // After launch the tick hands out a notice of an earlier day, too: one that has just failed waits for the next run.
    const tried = new Set(reminders.map(({ id }) => id));
    await handOut((await claimWhatsAppUsedUp(admin, now)).filter(({ id }) => !tried.has(id)));
    return { ok: true as const, data: { ...summary, whatsapp_used_up: usedUp, notifications } };
}

export async function runBillingDailyCronHttp(req: Request): Promise<NextResponse> {
    if (!isAuthorizedCronRequest(req, process.env.CRON_SECRET || process.env.VERCEL_CRON_SECRET)) {
        return createErrorResponse('auth', serverCommonRu['server.common.notAuthorized'], undefined, 401);
    }
    return trackCronExecution('billing-daily', async () => {
        const result = await runBillingDaily(getServiceClient(), new Date());
        if (!result.ok) return createErrorResponse('internal', serverCommonRu['server.common.internalError'], undefined, 500);
        return createSuccessResponse(result.data);
    });
}
