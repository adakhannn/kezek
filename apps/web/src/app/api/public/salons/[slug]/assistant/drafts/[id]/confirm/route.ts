import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runClientDraftConfirmHttp } from '@/lib/assistant/clientAssistantHttpService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 30;

/** «Записаться» on a chat booking card: the salon page's own booking command books it (docs/assistant/ASSISTANT.md §v3). */
export async function POST(req: Request, context: unknown) {
    return withErrorHandler('ClientAssistantDraftConfirm', async () => runClientDraftConfirmHttp(req, context));
}
