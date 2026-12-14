import type { NextResponse } from 'next/server';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runClientDraftCancelHttp } from '@/lib/assistant/clientAssistantHttpService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** «Изменить» on a chat booking card: the draft can no longer be booked (docs/assistant/ASSISTANT.md §v3). */
export async function POST(req: Request, context: unknown) {
    return withErrorHandler('ClientAssistantDraftCancel', async () => (await runClientDraftCancelHttp(req, context)) as NextResponse);
}
