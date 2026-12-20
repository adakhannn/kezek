import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runStaffChatClientCloseHttp } from '@/lib/clientChat/clientChatHttp';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** «Вернуться к боту» (docs/assistant/ASSISTANT.md §v7). */
export async function POST(req: Request, context: unknown) {
    return withErrorHandler('StaffChatClientClose', () => runStaffChatClientCloseHttp(req, context));
}
