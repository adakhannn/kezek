import { createHmac } from 'node:crypto';

import { clientAssistantEnabled } from '@/lib/assistant/clientAssistantConfig';
import { getWhatsAppAccessToken, getWhatsAppPhoneNumberId } from '@/lib/env';

/**
 * «Запись через WhatsApp» (AI assistant v4, docs/assistant/WHATSAPP_ASSISTANT.md): a client writes to the Kezek WhatsApp
 * number and books a salon through the client booking chat engine. v1 uses the one platform number
 * (WHATSAPP_PHONE_NUMBER_ID); per-salon numbers through Embedded Signup are v2.
 *
 * Three gates, all needed:
 *   1. the deployment: WHATSAPP_ASSISTANT_ENABLED=true and the WhatsApp Cloud API configured (token, number id, the
 *      number itself for wa.me links, the app secret that signs the webhook, the verify token), the key of the phone
 *      hashes (WHATSAPP_ASSISTANT_HASH_SECRET) and the client chat deployment (ASSISTANT_ENABLED + ANTHROPIC_API_KEY);
 *   2. the platform kill switch billing_settings.whatsapp_assistant_enabled (super-admin, instant, no deploy);
 *   3. the salon's own toggle businesses.whatsapp_assistant_enabled (owner, needs the client chat in the tariff).
 */

export type WhatsAppAssistantDeployment = { ready: boolean; missing: string[] };

/** The public number in international digits (wa.me/<digits>), or null when it is not set or malformed. */
export function whatsAppAssistantNumber(): string | null {
    const digits = (process.env.WHATSAPP_ASSISTANT_NUMBER ?? '').replace(/[\s+()-]/g, '');
    return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

/** Which deployment settings are missing (names only, never values). Empty = the deployment is ready. */
export function whatsAppAssistantDeployment(): WhatsAppAssistantDeployment {
    const missing: string[] = [];
    if (process.env.WHATSAPP_ASSISTANT_ENABLED !== 'true') missing.push('WHATSAPP_ASSISTANT_ENABLED');
    if (!getWhatsAppAccessToken()?.trim()) missing.push('WHATSAPP_ACCESS_TOKEN');
    if (!/^\d{1,32}$/.test(getWhatsAppPhoneNumberId()?.trim() ?? '')) missing.push('WHATSAPP_PHONE_NUMBER_ID');
    if (!whatsAppAssistantNumber()) missing.push('WHATSAPP_ASSISTANT_NUMBER');
    if (!process.env.WHATSAPP_APP_SECRET?.trim()) missing.push('WHATSAPP_APP_SECRET');
    if (!process.env.WHATSAPP_VERIFY_TOKEN?.trim()) missing.push('WHATSAPP_VERIFY_TOKEN');
    if ((process.env.WHATSAPP_ASSISTANT_HASH_SECRET?.trim().length ?? 0) < 32) missing.push('WHATSAPP_ASSISTANT_HASH_SECRET');
    if (!clientAssistantEnabled()) missing.push('ASSISTANT_ENABLED');
    return { ready: missing.length === 0, missing };
}

export function whatsAppAssistantReady(): boolean {
    return whatsAppAssistantDeployment().ready;
}

/**
 * The key of a WhatsApp number in our tables: HMAC-SHA256 of the E.164 number keyed by WHATSAPP_ASSISTANT_HASH_SECRET (its
 * own secret, at least 32 characters, not the Meta app secret: rotating that one must not orphan the hashes), so a table
 * dump alone does not give the numbers back (a plain hash of a 12-digit number is reversible). Null without the secret.
 * Rotating it orphans the old hashes; the retention sweep deletes them (7 days conversations, 180 days contacts).
 */
export function whatsAppPhoneHash(e164: string): string | null {
    const secret = process.env.WHATSAPP_ASSISTANT_HASH_SECRET?.trim();
    if (!secret || secret.length < 32 || !/^\+[1-9]\d{6,14}$/.test(e164)) return null;
    return createHmac('sha256', secret).update(`kezek.whatsappAssistant:${e164}`, 'utf8').digest('hex');
}

/** A phone for logs: country code and the last two digits only. */
export function maskWhatsAppPhone(e164: string | null | undefined): string {
    if (!e164) return '-';
    const digits = e164.replace(/\D/g, '');
    return digits.length < 6 ? '***' : `+${digits.slice(0, 3)}***${digits.slice(-2)}`;
}

export const WHATSAPP_ASSISTANT_LIMITS = {
    /** Turns kept per (number, salon) and sent to the model: the client chat's 8 earlier messages. */
    maxHistoryMessages: 8,
    /** Characters of one stored turn. */
    maxHistoryChars: 1000,
    /** Characters of an inbound message the model reads (longer is cut, the client is told). */
    maxMessageChars: 500,
    /** WhatsApp limits: a text body 4096, an interactive body 1024, a reply button title 20, three buttons. */
    maxTextChars: 4096,
    maxInteractiveBodyChars: 1024,
    maxButtonTitleChars: 20,
    /** WhatsApp list limits: 10 rows in all sections, the opening button 20, a section or row title 24, a description 72. */
    maxListRows: 10,
    maxListTitleChars: 24,
    maxListDescriptionChars: 72,
    /** Of the description: the address next to a long name (two salons with one long name must still differ). */
    maxListAddressChars: 45,
    /** «другой салон»: how long a typed text is a salon name (from the last list, not renewed by a search). */
    choosingMs: 15 * 60_000,
    /** Inbound messages one worker run handles (each may call the model). */
    workerBatch: 4,
    /** Worker time budget inside the function's 300 s; a lease is 280 s. */
    workerBudgetMs: 240_000,
} as const;
