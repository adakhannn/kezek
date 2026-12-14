import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAssistantQuotaHttp } from '@/lib/assistant/assistantHttpService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The monthly question counter of «Помощник» (docs/assistant/ASSISTANT.md). */
export async function GET(req: Request) {
    return withErrorHandler('AssistantQuota', async () => runAssistantQuotaHttp(req));
}
