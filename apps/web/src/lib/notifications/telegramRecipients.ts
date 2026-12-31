import type { SupabaseClient } from '@supabase/supabase-js';

import type { ParticipantData } from './types';

import { logWarn } from '@/lib/log';

type TelegramRecipient = { role: 'client' | 'staff' | 'owner'; data: ParticipantData };

/** Identical booking messages target a chat, not a role. Filter eligibility before deduplicating. */
export function uniqueTelegramRecipients(
    client: ParticipantData,
    staff: ParticipantData,
    owner: ParticipantData,
): TelegramRecipient[] {
    const seen = new Set<number>();
    const recipients: TelegramRecipient[] = [
        { role: 'client', data: client },
        { role: 'staff', data: staff },
        { role: 'owner', data: owner },
    ];
    return recipients.filter(({ role, data }) => {
        if (!data.telegramId || !data.notifyTelegram ||
            (role === 'client' && !data.telegramVerified) || seen.has(data.telegramId)) return false;
        // Staff/owner eligibility matches their existing notification service policy.
        seen.add(data.telegramId);
        return true;
    });
}

/**
 * The person has blocked the bot or never started it (B-125). Telegram is switched off in their profile, so everything that asks which channel
 * reaches them stops counting on it: the next message looks for another one. The date says that Telegram did it and not the person: only then does
 * openTelegramChat switch it on again. A switch that is off already gets no date. The person's own turn of the switch takes the date away (trigger
 * profiles_telegram_closed_mark, 20261231920000).
 */
export async function closeTelegramChat(admin: SupabaseClient, telegramId: number): Promise<void> {
    const { error } = await admin.from('profiles')
        .update({ notify_telegram: false, telegram_closed_at: new Date().toISOString() })
        .eq('telegram_id', telegramId)
        .not('notify_telegram', 'is', false);
    if (error) throw new Error('TELEGRAM_CHAT_NOT_CLOSED');
}

/**
 * The chat is open again: the person has written to the bot, or has connected Telegram anew. Whoever Telegram had switched off gets its messages back;
 * whoever switched it off themselves does not. Never throws: the bot has an answer to give whatever happens here.
 */
export async function openTelegramChat(admin: SupabaseClient, telegramId: number): Promise<void> {
    try {
        const { error } = await admin.from('profiles')
            .update({ notify_telegram: true, telegram_closed_at: null })
            .eq('telegram_id', telegramId)
            .not('telegram_closed_at', 'is', null);
        if (error) throw error;
    } catch (error) {
        logWarn('TelegramRecipients', 'Telegram could not be switched on again for an open chat', { error });
    }
}
