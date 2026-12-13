import type { NextResponse } from 'next/server';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAssistantChatHttp } from '@/lib/assistant/assistantHttpService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
/** Up to six tool rounds of the model; the loop itself stops at 200 s. */
export const maxDuration = 300;

/** One question to «Помощник», answered as server-sent events (docs/assistant/ASSISTANT.md). */
export async function POST(req: Request) {
    // The answer is an SSE stream on success; withErrorHandler only localizes JSON answers and leaves it as is.
    return withErrorHandler('AssistantChat', async () => (await runAssistantChatHttp(req)) as NextResponse);
}
