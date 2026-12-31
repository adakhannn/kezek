import type { SupabaseClient } from '@supabase/supabase-js';

import type { ParticipantData } from './types';

import { logWarn } from '@/lib/log';
import { normalizePhoneToE164 } from '@/lib/senders/sms';

/** The client's own number, confirmed with a code and with WhatsApp messages left on in the profile. The team is not written to over WhatsApp. */
export function whatsappRecipientPhone(data: ParticipantData): string | null {
    if (!data.whatsappPhone || !data.notifyWhatsApp || !data.whatsappVerified) return null;
    return normalizePhoneToE164(data.whatsappPhone);
}

/** As far ahead as a visit can be booked: whoever booked in the app counts as reached there until the day of the visit. */
const PUSH_ADDRESS_LIVES_DAYS = 60;

/**
 * Whether the app surely reaches the person. An address of a phone proves it for a while only: when the app is deleted or its notifications are switched
 * off in the settings of the phone, the address stays, Expo goes on accepting messages for it, and nobody sees them. The app renews its address at
 * every start; one that has not been renewed for two months still gets the push, but no longer takes the place of WhatsApp or a letter.
 */
export function appReaches(tokens: ReadonlyArray<{ user_id: string; updated_at: string }>, userId: string | null | undefined, now = Date.now()): boolean {
    return tokens.some(({ user_id, updated_at }) => user_id === userId && now - Date.parse(updated_at) < PUSH_ADDRESS_LIVES_DAYS * 86_400_000);
}

/** Meta takes a message at once and says only afterwards, through its webhook, that it was not delivered. */
const WHATSAPP_ANSWER_MS = 5 * 60_000;
const WHATSAPP_PROOF_DAYS = 14;

/**
 * Whether a message in WhatsApp may take the place of a letter. While the company's account has no card, Meta accepts every message and then refuses it
 * (131042), and a client told by WhatsApp alone would hear nothing. So WhatsApp has to prove itself: the last message it was given, to anybody, has
 * not come back, and neither has the last one to this number. No proof within two weeks, or a failed reading: the letter goes as well.
 */
export async function whatsAppDelivers(admin: SupabaseClient, key: string, now = Date.now()): Promise<boolean> {
    const accepted = (until: number) => admin.from('booking_notification_deliveries').select('status')
        .eq('channel', 'whatsapp').not('provider_id', 'is', null)
        .gte('sent_at', new Date(now - WHATSAPP_PROOF_DAYS * 86_400_000).toISOString()).lte('sent_at', new Date(until).toISOString())
        .order('sent_at', { ascending: false }).limit(1);
    try {
        const [last, own] = await Promise.all([accepted(now - WHATSAPP_ANSWER_MS), accepted(now).eq('delivery_key', key)]);
        if (last.error || own.error) throw last.error ?? own.error;
        return last.data?.[0]?.status === 'sent' && own.data?.[0]?.status !== 'failed';
    } catch (error) {
        logWarn('WhatsAppRecipients', 'Whether WhatsApp delivers could not be read: the letter goes as well', { error });
        return false;
    }
}
