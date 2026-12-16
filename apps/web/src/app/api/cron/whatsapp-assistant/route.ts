import { NextResponse } from 'next/server';

import { createErrorResponse } from '@/lib/apiErrorHandler';
import type { AssistantWorkerResult } from '@/lib/bookingChat/worker';
import { isAuthorizedCronRequest } from '@/lib/cronAuthorization';
import { trackCronExecution } from '@/lib/cronExecutionTracking';
import { logError } from '@/lib/log';
import { telegramAssistantReady } from '@/lib/telegramAssistant/config';
import { runTelegramAssistantOnce } from '@/lib/telegramAssistant/service';
import { whatsAppAssistantDeployment } from '@/lib/whatsappAssistant/config';
import { runWhatsAppAssistantOnce } from '@/lib/whatsappAssistant/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * The worker backstop of the booking assistant in WhatsApp and in Telegram (docs/assistant/WHATSAPP_ASSISTANT.md,
 * TELEGRAM_ASSISTANT.md): every 2 minutes from pg_cron, after the webhooks' own runs. A channel runs only when its deployment
 * is configured (WHATSAPP_ASSISTANT_ENABLED, TELEGRAM_ASSISTANT_ENABLED and their settings); the two run side by side and
 * neither a failure nor a full queue of one keeps the other waiting. The WhatsApp counts stay at the top level.
 */
async function runChannel(scope: string, run: () => Promise<AssistantWorkerResult | null>) {
    try {
        // Null: the migration is not applied yet (logged once): nothing to do, not a failing cron every 2 minutes.
        const result = await run();
        // failed = a provider answer for one message (logged by the worker, the message is closed): the run itself is fine.
        // Only errors (the worker or the database broke) make the run fail: the route logs them and answers 503.
        return { result, failed: false };
    } catch (error) {
        logError(scope, 'Assistant worker failed', { name: error instanceof Error ? error.name : typeof error });
        return { result: null, failed: true };
    }
}

export async function GET(req: Request) {
    if (!isAuthorizedCronRequest(req, process.env.CRON_SECRET || process.env.VERCEL_CRON_SECRET)) {
        return createErrorResponse('unauthorized', undefined, undefined, 401);
    }
    const whatsAppReady = whatsAppAssistantDeployment().ready;
    const telegramReady = telegramAssistantReady();
    if (!whatsAppReady && !telegramReady) return NextResponse.json({ ok: true, enabled: false });
    return trackCronExecution('whatsapp-assistant', async () => {
        const [whatsApp, telegram] = await Promise.all([
            whatsAppReady ? runChannel('WhatsAppAssistantCron', runWhatsAppAssistantOnce) : null,
            telegramReady ? runChannel('TelegramAssistantCron', runTelegramAssistantOnce) : null,
        ]);
        if (whatsApp?.failed || telegram?.failed) return createErrorResponse('assistant_worker_failed', undefined, undefined, 503);
        const ok = !whatsApp?.result?.errors && !telegram?.result?.errors;
        if (!ok) logError('BookingAssistantCron', 'Assistant worker finished with errors', { whatsApp: whatsApp?.result, telegram: telegram?.result });
        return NextResponse.json({
            ok, enabled: !!whatsApp?.result || !!telegram?.result, ...whatsApp?.result, ...(telegram?.result ? { telegram: telegram.result } : {}),
        }, { status: ok ? 200 : 503 });
    });
}
