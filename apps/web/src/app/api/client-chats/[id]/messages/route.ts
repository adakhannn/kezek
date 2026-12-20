import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runClientChatReplyHttp } from '@/lib/clientChat/clientChatHttp';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The answer of the team (docs/assistant/ASSISTANT.md §v7). */
export async function POST(req: Request, context: unknown) {
    return withErrorHandler('ClientChatReply', () => runClientChatReplyHttp(req, context));
}
