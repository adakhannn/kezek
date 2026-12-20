import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runClientChatThreadHttp } from '@/lib/clientChat/clientChatHttp';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** One conversation, for the team (docs/assistant/ASSISTANT.md §v7). */
export async function GET(req: Request, context: unknown) {
    return withErrorHandler('ClientChatThread', () => runClientChatThreadHttp(req, context));
}
