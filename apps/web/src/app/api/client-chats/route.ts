import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runClientChatInboxHttp } from '@/lib/clientChat/clientChatHttp';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The conversations clients handed over to a business (docs/assistant/ASSISTANT.md §v7). */
export async function GET(req: Request) {
    return withErrorHandler('ClientChatInbox', () => runClientChatInboxHttp(req));
}
