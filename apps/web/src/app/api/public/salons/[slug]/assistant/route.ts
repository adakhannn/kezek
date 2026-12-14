import type { NextResponse } from 'next/server';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runClientAssistantStatusHttp } from '@/lib/assistant/clientAssistantHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Whether the salon page shows «Записаться в чате» (docs/assistant/ASSISTANT.md §v3): {enabled, signed_in}. */
export async function GET(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.publicRead, () =>
        withErrorHandler('ClientAssistantStatus', async () => (await runClientAssistantStatusHttp(req, context)) as NextResponse),
    '/api/public/salons/[slug]/assistant');
}
