import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runStaffChatClientMessageHttp } from '@/lib/clientChat/clientChatHttp';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The client's message to the people of the business (docs/assistant/ASSISTANT.md §v7). */
export async function POST(req: Request, context: unknown) {
    return withErrorHandler('StaffChatClientMessage', () => runStaffChatClientMessageHttp(req, context));
}
