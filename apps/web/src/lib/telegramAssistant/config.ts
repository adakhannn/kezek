import { createHmac } from 'node:crypto';

import { clientAssistantEnabled } from '@/lib/assistant/clientAssistantConfig';

/**
 * «Запись через Telegram» (docs/assistant/TELEGRAM_ASSISTANT.md): the booking assistant of the messengers in the Kelchi bot,
 * the one that signs people in and sends booking notifications.
 *
 * Three gates, all needed:
 *   1. the deployment: TELEGRAM_ASSISTANT_ENABLED=true, the bot (token, webhook secret, username), the key of the sender
 *      hashes (WHATSAPP_ASSISTANT_HASH_SECRET, shared with WhatsApp) and the client chat (ASSISTANT_ENABLED + ANTHROPIC_API_KEY);
 *   2. the platform kill switch billing_settings.telegram_assistant_enabled (super-admin, instant, no deploy);
 *   3. the business's own toggle businesses.telegram_assistant_enabled (owner, needs the client chat in the tariff).
 */

const token = () => process.env.TELEGRAM_BOT_TOKEN?.trim() ?? '';

/** The bot's public username for t.me links, or null. */
export function telegramBotUsername(): string | null {
    const name = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, '') ?? '';
    return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(name) ? name : null;
}

/** The public half of the bot token (its numeric id): update ids are unique per bot only. */
export function telegramBotId(): string | null {
    return /^(\d{1,20}):./.exec(token())?.[1] ?? null;
}

/** Which deployment settings are missing (names only, never values). Empty = the deployment is ready. */
export function telegramAssistantDeployment(): { ready: boolean; missing: string[] } {
    const missing: string[] = [];
    if (process.env.TELEGRAM_ASSISTANT_ENABLED !== 'true') missing.push('TELEGRAM_ASSISTANT_ENABLED');
    if (!telegramBotId()) missing.push('TELEGRAM_BOT_TOKEN');
    if (!process.env.TELEGRAM_WEBHOOK_SECRET?.trim()) missing.push('TELEGRAM_WEBHOOK_SECRET');
    if (!telegramBotUsername()) missing.push('NEXT_PUBLIC_TELEGRAM_BOT_USERNAME');
    if ((process.env.WHATSAPP_ASSISTANT_HASH_SECRET?.trim().length ?? 0) < 32) missing.push('WHATSAPP_ASSISTANT_HASH_SECRET');
    if (!clientAssistantEnabled()) missing.push('ASSISTANT_ENABLED');
    return { ready: missing.length === 0, missing };
}

export function telegramAssistantReady(): boolean {
    return telegramAssistantDeployment().ready;
}

/**
 * The key of a Telegram user in our tables: HMAC-SHA256 of the id with the same secret as WhatsApp and a label of its own, so
 * the two never meet. Null without the secret. Rotating the secret orphans the hashes of both channels (the sweep deletes them).
 */
export function telegramSenderHash(telegramId: number | string): string | null {
    const secret = process.env.WHATSAPP_ASSISTANT_HASH_SECRET?.trim();
    const id = String(telegramId);
    if (!secret || secret.length < 32 || !/^[1-9]\d{0,19}$/.test(id)) return null;
    return createHmac('sha256', secret).update(`kezek.telegramAssistant:${id}`, 'utf8').digest('hex');
}

/** The Telegram user id of an inbox sender («tg:<id>»), or null. */
export function telegramIdOf(sender: string): number | null {
    const id = Number(/^tg:([1-9]\d{0,15})$/.exec(sender)?.[1]);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** Bot API limits: a text of 4096 characters; button titles are cut by the phone, so they are kept short. */
export const TELEGRAM_ASSISTANT_LIMITS = { maxTextChars: 4096, maxButtonTitleChars: 40, maxResendWaitMs: 20_000 } as const;
