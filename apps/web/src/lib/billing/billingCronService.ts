import type { NextResponse } from 'next/server';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { isBillingNoticeKind, sendBillingNotice, type BillingNoticeResult } from '@/lib/billing/billingNotifications';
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
 * within 3 days). Before launch the tick does nothing.
 */

type Notice = { id: string; biz_id: string; kind: string; period_key: string; payload: Record<string, unknown> };
type Tick = { launched: boolean; notifications?: Notice[] } & Record<string, unknown>;

/** At most this many reminders per run; the rest wait for the next run. */
const MAX_NOTICES_PER_RUN = 200;

export async function runBillingDaily(admin: Pick<DbClient, 'from' | 'rpc' | 'auth'>, now: Date,
    send: (notice: Parameters<typeof sendBillingNotice>[1]) => Promise<BillingNoticeResult> = notice => sendBillingNotice(admin, notice)) {
    const { data, error } = await admin.rpc('billing_daily_tick', { p_now: now.toISOString() });
    if (error) {
        logError('BillingDaily', 'Daily tick failed', { error });
        return { ok: false as const };
    }
    const tick = data as unknown as Tick;
    const notices = (tick.notifications ?? []).slice(0, MAX_NOTICES_PER_RUN);
    let sent = 0;
    let failed = 0;
    for (const notice of notices) {
        const result = isBillingNoticeKind(notice.kind)
            ? await send({ bizId: notice.biz_id, kind: notice.kind, payload: notice.payload ?? {} })
            : { sent: true, channels: [] };
        const { error: markError } = await admin.rpc('mark_billing_notification', {
            p_id: notice.id, p_sent: result.sent, p_channels: result.channels,
        });
        if (markError) logError('BillingDaily', 'Reminder could not be marked', { id: notice.id, error: markError });
        if (result.sent) sent += 1; else failed += 1;
    }
    const { notifications: _queued, ...summary } = tick;
    return { ok: true as const, data: { ...summary, notifications: { queued: tick.notifications?.length ?? 0, sent, failed } } };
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
