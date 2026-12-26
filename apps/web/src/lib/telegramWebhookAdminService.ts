import { NextResponse } from 'next/server';

import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { logError } from '@/lib/log';
import { getPublicSiteOrigin } from '@/lib/siteOrigin';
import { callTelegramApi } from '@/lib/telegramBotApiService';

/**
 * Super admin: where Telegram delivers the messages of the Kelchi bot, and a button that points it at this site. The server
 * makes the calls with its own token and secret; neither is ever returned. Needed after every change of the public address:
 * with the webhook on the old one the sign-in through the bot and «Запись через Telegram» stay silent.
 */

const WEBHOOK_PATH = '/api/webhooks/telegram';
const UPDATES = ['message', 'callback_query'];
const TIMEOUT_MS = 10_000;

type WebhookInfo = { url?: string; pending_update_count?: number; last_error_message?: string; allowed_updates?: string[] };

export type TelegramWebhookStatus = {
    /** Telegram delivers messages and button presses to this site. */
    connected: boolean;
    /** The host Telegram delivers to now; null = nowhere. */
    current_host: string | null;
    /** The host this site expects. */
    expected_host: string;
    pending: number;
    last_error: string | null;
};

function hostOf(url: string): string | null {
    try { return new URL(url).host; } catch { return null; }
}

async function readStatus(): Promise<TelegramWebhookStatus> {
    const info = await callTelegramApi<WebhookInfo>('getWebhookInfo', {}, TIMEOUT_MS);
    const expected = `${getPublicSiteOrigin()}${WEBHOOK_PATH}`;
    const allowed = info.allowed_updates ?? [];
    return {
        connected: info.url === expected && (allowed.length === 0 || UPDATES.every((kind) => allowed.includes(kind))),
        current_host: info.url ? hostOf(info.url) : null,
        expected_host: new URL(expected).host,
        pending: info.pending_update_count ?? 0,
        last_error: info.last_error_message ?? null,
    };
}

const webhookSecret = () => process.env.TELEGRAM_WEBHOOK_SECRET?.trim() ?? '';

async function run(action: () => Promise<TelegramWebhookStatus>): Promise<NextResponse> {
    const access = await requireCurrentSuperAdmin();
    if (!access.ok) return access.response;
    // The characters Telegram accepts in secret_token; without a secret the webhook route refuses every update.
    if (!process.env.TELEGRAM_BOT_TOKEN?.trim() || !/^[A-Za-z0-9_-]{1,256}$/.test(webhookSecret())) {
        return createErrorResponse('service_unavailable', 'Telegram bot is not configured', undefined, 503);
    }
    try {
        return createSuccessResponse(await action());
    } catch (error) {
        logError('TelegramWebhookAdmin', 'Telegram did not answer', { message: error instanceof Error ? error.message : 'unknown' });
        return createErrorResponse('service_unavailable', 'Telegram did not answer', undefined, 502);
    }
}

/** GET /admin/api/telegram/webhook */
export const runTelegramWebhookStatusHttp = () => run(readStatus);

/** POST /admin/api/telegram/webhook: points the bot at this site, then reads the state back from Telegram. */
export const runTelegramWebhookConnectHttp = () => run(async () => {
    await callTelegramApi('setWebhook', {
        url: `${getPublicSiteOrigin()}${WEBHOOK_PATH}`, secret_token: webhookSecret(), allowed_updates: UPDATES,
    }, TIMEOUT_MS);
    return readStatus();
});
