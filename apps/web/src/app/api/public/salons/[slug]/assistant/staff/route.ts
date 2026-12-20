import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runOwnStaffChatHttp, runStaffChatStartHttp } from '@/lib/clientChat/clientChatHttp';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The client's conversation with the people of the business (docs/assistant/ASSISTANT.md §v7). */
export async function GET(req: Request, context: unknown) {
    return withErrorHandler('StaffChatOwn', () => runOwnStaffChatHttp(req, context));
}

/** «Позвать сотрудника» (docs/assistant/ASSISTANT.md §v7). */
export async function POST(req: Request, context: unknown) {
    return withErrorHandler('StaffChatStart', () => runStaffChatStartHttp(req, context));
}
