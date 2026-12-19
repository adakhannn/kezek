export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runTelegramWebhookConnectHttp, runTelegramWebhookStatusHttp } from '@/lib/telegramWebhookAdminService';

/** Super admin: where Telegram delivers the bot's messages. */
export async function GET() {
    return withErrorHandler('AdminTelegramWebhookStatus', async () => runTelegramWebhookStatusHttp());
}

/** Super admin: points the bot at this site. */
export async function POST() {
    return withErrorHandler('AdminTelegramWebhookConnect', async () => runTelegramWebhookConnectHttp());
}
