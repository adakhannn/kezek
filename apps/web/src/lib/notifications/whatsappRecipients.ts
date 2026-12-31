import type { ParticipantData } from './types';

import { normalizePhoneToE164 } from '@/lib/senders/sms';

/** The client's own number, confirmed with a code and with WhatsApp messages left on in the profile. The team is not written to over WhatsApp. */
export function whatsappRecipientPhone(data: ParticipantData): string | null {
    if (!data.whatsappPhone || !data.notifyWhatsApp || !data.whatsappVerified) return null;
    return normalizePhoneToE164(data.whatsappPhone);
}

/** As far ahead as a visit can be booked: whoever booked in the app counts as reached there until the day of the visit. */
const PUSH_ADDRESS_LIVES_DAYS = 60;

/**
 * Whether the app surely reaches the client. An address of a phone proves it for a while only: when the app is deleted or its notifications are switched
 * off in the settings of the phone, the address stays, Expo goes on accepting messages for it, and nobody sees them. The app renews its address at
 * every start; one that has not been renewed for two months still gets the push, but no longer takes the place of a message in WhatsApp.
 */
export function appReachesClient(tokens: ReadonlyArray<{ user_id: string; updated_at: string }>, clientId: string | null, now = Date.now()): boolean {
    return tokens.some(({ user_id, updated_at }) => user_id === clientId && now - Date.parse(updated_at) < PUSH_ADDRESS_LIVES_DAYS * 86_400_000);
}
