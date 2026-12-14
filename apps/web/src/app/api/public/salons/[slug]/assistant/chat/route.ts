import type { NextResponse } from 'next/server';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runClientAssistantChatHttp } from '@/lib/assistant/clientAssistantHttpService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
/** Up to six tool rounds of the model; every model call is aborted at 240 s. */
export const maxDuration = 300;

/** One client message to the salon's booking chat, answered as server-sent events (docs/assistant/ASSISTANT.md §v3). */
export async function POST(req: Request, context: unknown) {
    // The answer is an SSE stream on success; withErrorHandler only localizes JSON answers and leaves it as is.
    return withErrorHandler('ClientAssistantChat', async () => (await runClientAssistantChatHttp(req, context)) as NextResponse);
}
