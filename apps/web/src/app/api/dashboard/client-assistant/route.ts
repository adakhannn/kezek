import { withErrorHandler } from '@/lib/apiErrorHandler';
import {
    runClientAssistantSettingsReadHttp, runClientAssistantSettingsWriteHttp,
} from '@/lib/assistant/clientAssistantHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** «Чат-запись для клиентов» in the business settings: the toggle and this month's counter (docs/assistant/ASSISTANT.md §v3). */
export async function GET(req: Request) {
    return withErrorHandler('ClientAssistantSettings', async () => runClientAssistantSettingsReadHttp(req));
}

export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('ClientAssistantSettings', async () => runClientAssistantSettingsWriteHttp(req)),
    '/api/dashboard/client-assistant');
}
