import { whatsAppPhoneHash } from './config';

import { logError } from '@/lib/log';
import { normalizePhoneToE164 } from '@/lib/senders/sms';
import type { DbClient } from '@/lib/supabaseTypes';

/**
 * Privacy of «Запись через WhatsApp» (docs/assistant/WHATSAPP_ASSISTANT.md §Privacy): the tables key a client by the
 * HMAC of the WhatsApp number. An account deletion request forgets the numbers the account has proven (the
 * WhatsApp-verified profile number, the confirmed auth phone): conversations, the contact row (salon binding, STOP), open
 * drafts and queued texts. An unverified profile phone is a claim anyone can make about any number, so it never deletes
 * someone else's conversations. The daily retention cron sweeps the rest by age and repeats the forget while a deletion is pending.
 */

type PrivacyClient = Pick<DbClient, 'from' | 'rpc' | 'auth'>;
const MISSING = ['PGRST202', '42883', '42P01'];

/** The account's verified numbers as hashes (none without WHATSAPP_ASSISTANT_HASH_SECRET: then nothing was ever stored). */
export async function accountPhoneHashes(admin: PrivacyClient, userId: string): Promise<string[]> {
    const phones = new Set<string>();
    const { data: profile } = await admin.from('profiles').select('whatsapp_phone,whatsapp_verified').eq('id', userId).maybeSingle();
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
    return [...hashes];
}

/** Best effort; answers the rows removed. A database without the assistant (migration not applied) has nothing. */
export async function forgetWhatsAppAssistantForUser(admin: PrivacyClient, userId: string): Promise<number> {
    try {
        const hashes = await accountPhoneHashes(admin, userId);
        if (hashes.length === 0) return 0;
        const { data, error } = await admin.rpc('whatsapp_assistant_forget', { p_phone_hashes: hashes });
        if (error) {
            if (!MISSING.includes(String(error.code ?? ''))) logError('WhatsAppAssistantPrivacy', 'WhatsApp conversations were not forgotten; the retention cron retries', { code: error.code });
            return 0;
        }
        return typeof data === 'number' ? data : 0;
    } catch (error) {
        logError('WhatsAppAssistantPrivacy', 'WhatsApp conversations were not forgotten; the retention cron retries', { name: error instanceof Error ? error.name : typeof error });
        return 0;
    }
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
