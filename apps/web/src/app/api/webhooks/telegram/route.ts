export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// The booking assistant answers after the response (after()): the model's whole deadline.
export const maxDuration = 300;

import { NextRequest } from 'next/server';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runTelegramWebhookPostHttp } from '@/lib/telegramWebhookHttpService';

export async function POST(req: NextRequest) {
    return withErrorHandler('TelegramWebhook', async () => runTelegramWebhookPostHttp(req));
}
