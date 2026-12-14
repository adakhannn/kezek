import type { NextResponse } from 'next/server';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAssistantDraftConfirmHttp } from '@/lib/assistant/assistantDraftHttp';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 30;

/** «Записать» on an assistant booking draft: the booking is created by the dashboard booking command (docs/assistant/ASSISTANT.md). */
export async function POST(req: Request, context: unknown) {
    return withErrorHandler('AssistantDraftConfirm', async () => (await runAssistantDraftConfirmHttp(req, context)) as NextResponse);
}
