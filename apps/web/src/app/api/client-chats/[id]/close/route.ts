import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runClientChatCloseHttp } from '@/lib/clientChat/clientChatHttp';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** «Завершить разговор» (docs/assistant/ASSISTANT.md §v7). */
export async function POST(req: Request, context: unknown) {
    return withErrorHandler('ClientChatClose', () => runClientChatCloseHttp(req, context));
}
