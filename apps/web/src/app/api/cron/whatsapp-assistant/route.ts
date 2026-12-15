import { NextResponse } from 'next/server';

import { createErrorResponse } from '@/lib/apiErrorHandler';
import { isAuthorizedCronRequest } from '@/lib/cronAuthorization';
import { trackCronExecution } from '@/lib/cronExecutionTracking';
import { logError } from '@/lib/log';
import { whatsAppAssistantDeployment } from '@/lib/whatsappAssistant/config';
import { runWhatsAppAssistantOnce } from '@/lib/whatsappAssistant/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * «Запись через WhatsApp» worker backstop (docs/assistant/WHATSAPP_ASSISTANT.md): every 2 minutes from pg_cron, after
 * the webhook's own run. Off until the deployment is configured (WHATSAPP_ASSISTANT_ENABLED and the WhatsApp settings).
 */
export async function GET(req: Request) {
    if (!isAuthorizedCronRequest(req, process.env.CRON_SECRET || process.env.VERCEL_CRON_SECRET)) {
        return createErrorResponse('unauthorized', undefined, undefined, 401);
    }
    if (!whatsAppAssistantDeployment().ready) return NextResponse.json({ ok: true, enabled: false });
    return trackCronExecution('whatsapp-assistant', async () => {
        try {
            const result = await runWhatsAppAssistantOnce();
            // Null: the migration is not applied yet (logged once): nothing to do, not a failing cron every 2 minutes.
            if (!result) return NextResponse.json({ ok: true, enabled: false });
            // failed = a provider answer for one message (logged by the worker, the message is closed): the run itself
            // is fine. Only errors (the worker or the database broke) make the run fail.
            const ok = result.errors === 0;
            if (!ok) logError('WhatsAppAssistantCron', 'Assistant worker finished with errors', result);
            return NextResponse.json({ ok, enabled: true, ...result }, { status: ok ? 200 : 503 });
        } catch (error) {
            logError('WhatsAppAssistantCron', 'Assistant worker failed', { name: error instanceof Error ? error.name : typeof error });
            return createErrorResponse('assistant_worker_failed', undefined, undefined, 503);
        }
    });
}
