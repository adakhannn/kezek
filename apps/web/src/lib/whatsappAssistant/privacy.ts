import { whatsAppPhoneHash } from './config';

import { logError } from '@/lib/log';
import { normalizePhoneToE164 } from '@/lib/senders/sms';
import type { DbClient } from '@/lib/supabaseTypes';
import { telegramSenderHash } from '@/lib/telegramAssistant/config';

/**
 * Privacy of the booking chats in WhatsApp and Telegram (docs/assistant/WHATSAPP_ASSISTANT.md, TELEGRAM_ASSISTANT.md): the
 * tables key a client by the HMAC of the WhatsApp number or the Telegram id. An account deletion request forgets the senders
 * the account has proven (the WhatsApp-verified profile number, the confirmed auth phone, the linked Telegram): conversations, the contact row (salon binding, STOP), open
 * drafts and queued texts. An unverified profile phone is a claim anyone can make about any number, so it never deletes
 * someone else's conversations. The daily retention cron sweeps the rest by age and repeats the forget while a deletion is pending.
 */

type PrivacyClient = Pick<DbClient, 'from' | 'rpc' | 'auth'>;
const MISSING = ['PGRST202', '42883', '42P01'];

/** The account's verified numbers and its linked Telegram as hashes (none without WHATSAPP_ASSISTANT_HASH_SECRET: then nothing was ever stored). */
async function accountPhoneHashes(admin: PrivacyClient, userId: string): Promise<string[]> {
    const phones = new Set<string>();
    const { data: profile } = await admin.from('profiles').select('whatsapp_phone,whatsapp_verified,telegram_id,telegram_verified').eq('id', userId).maybeSingle();
    if (profile?.whatsapp_phone && profile.whatsapp_verified === true) phones.add(profile.whatsapp_phone);
    try {
        const { data } = await admin.auth.admin.getUserById(userId);
        const phone = data.user?.phone_confirmed_at ? data.user.phone : null;
        if (phone) phones.add(phone.startsWith('+') ? phone : `+${phone}`);
    } catch {
        // The profile numbers are still forgotten; the retention cron repeats it.
    }
    const hashes = new Set<string>();
    for (const phone of phones) {
        const e164 = normalizePhoneToE164(phone);
        const hash = e164 ? whatsAppPhoneHash(e164) : null;
        if (hash) hashes.add(hash);
    }
    const telegram = profile?.telegram_id && profile.telegram_verified === true ? telegramSenderHash(profile.telegram_id) : null;
    if (telegram) hashes.add(telegram);
    return [...hashes];
}

/**
 * Who of the messengers this account is, for a deletion by the platform (userLifecycleHttpService.ts): read while the account still names
 * its number and Telegram, forgotten once it is gone. Never throws; what nobody found goes by age.
 */
export async function assistantSendersOf(admin: PrivacyClient, userId: string): Promise<string[]> {
    try {
        return await accountPhoneHashes(admin, userId);
    } catch (error) {
        logError('WhatsAppAssistantPrivacy', 'The messengers of an account were not read', { name: error instanceof Error ? error.name : typeof error });
        return [];
    }
}

/** Forgets what the bots keep about these senders. Best effort, never throws; answers the rows removed (0 on a database without the assistant). */
export async function forgetAssistantSenders(admin: Pick<PrivacyClient, 'rpc'>, hashes: string[]): Promise<number> {
    if (hashes.length === 0) return 0;
    try {
        const { data, error } = await admin.rpc('whatsapp_assistant_forget', { p_phone_hashes: hashes });
        if (!error) return typeof data === 'number' ? data : 0;
        if (!MISSING.includes(String(error.code ?? ''))) logError('WhatsAppAssistantPrivacy', 'Messenger conversations were not forgotten; they go by age', { code: error.code });
    } catch (error) {
        logError('WhatsAppAssistantPrivacy', 'Messenger conversations were not forgotten; they go by age', { name: error instanceof Error ? error.name : typeof error });
    }
    return 0;
}

/**
 * Telegram disconnected from the account: its conversations go now, because the id is gone from the profile and no later
 * step can find them. Best effort, never throws; what is left goes by age (7 days conversations, 180 days the contact row).
 */
export async function forgetTelegramAssistantChat(admin: Pick<PrivacyClient, 'rpc'>, telegramId: number): Promise<void> {
    const hash = telegramSenderHash(telegramId);
    if (hash) await forgetAssistantSenders(admin, [hash]);
}

/** An account whose own deletion is pending; the retention cron repeats it daily until the account is gone. */
export async function forgetWhatsAppAssistantForUser(admin: PrivacyClient, userId: string): Promise<number> {
    return forgetAssistantSenders(admin, await assistantSendersOf(admin, userId));
}

/**
 * The retention step: the age sweep (drafts, 7-day conversations, 180-day contacts, 30-day inbox rows) and the forget of
 * accounts whose deletion is pending. Counts the rows touched.
 */
export async function whatsAppAssistantRetention(admin: PrivacyClient): Promise<{ data: number | null; error: { message?: string } | null }> {
    const { data, error } = await admin.rpc('whatsapp_assistant_sweep', { p_limit: 500 });
    if (error) {
        if (MISSING.includes(String(error.code ?? ''))) return { data: 0, error: null };
        return { data: null, error };
    }
    let total = typeof data === 'number' ? data : 0;
    const { data: pending, error: pendingError } = await admin.from('account_deletion_requests').select('user_id').eq('status', 'pending').limit(200);
    if (pendingError) return { data: null, error: pendingError };
    for (const row of pending ?? []) total += await forgetWhatsAppAssistantForUser(admin, row.user_id);
    return { data: total, error: null };
}
