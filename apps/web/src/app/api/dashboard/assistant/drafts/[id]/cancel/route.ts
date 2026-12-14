import type { NextResponse } from 'next/server';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAssistantDraftCancelHttp } from '@/lib/assistant/assistantDraftHttp';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** «Изменить/Отмена» on an assistant booking draft: the draft can no longer be booked (docs/assistant/ASSISTANT.md). */
export async function POST(req: Request, context: unknown) {
    return withErrorHandler('AssistantDraftCancel', async () => (await runAssistantDraftCancelHttp(req, context)) as NextResponse);
}
