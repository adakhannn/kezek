import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runHomeAssistantStatusHttp } from '@/lib/assistant/homeAssistantService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Whether the home page shows «Напишите, куда и когда хотите записаться» (docs/assistant/ASSISTANT.md §v6): {enabled}. */
export async function GET(req: Request) {
    return withRateLimit(req, RateLimitConfigs.publicRead, () =>
        withErrorHandler('HomeAssistantStatus', async () => runHomeAssistantStatusHttp()),
    '/api/public/assistant');
}
