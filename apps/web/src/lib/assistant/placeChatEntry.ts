import { clientAssistantEnabled } from '@/lib/assistant/clientAssistantConfig';
import { readClientAssistantStatus } from '@/lib/assistant/clientAssistantQuotaService';
import type { ChatLinks } from '@/lib/bookingChat/settings';
import { logWarn } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';
import { readTelegramBusinessUrls } from '@/lib/telegramAssistant/settings';
import { readWhatsAppSalonUrls } from '@/lib/whatsappAssistant/settings';

/**
 * What the chat block on the page of a place says to everybody (docs/assistant/ASSISTANT.md §v3). It goes with the data of the place, so the block is
 * drawn with the page: it stands above the services, and coming a second after them it moved them away from under the finger (B-128). Who is
 * looking, the key of a guest and an open conversation with a person are told by GET /api/public/salons/[slug]/assistant, as before.
 */
export type PlaceChatEntry = {
    /** The chat is switched on and has messages left this month. */
    chat: boolean;
    /** A visitor without an account may write in it, too. */
    guests: boolean;
    whatsapp: ChatLinks | null;
    telegram: ChatLinks | null;
};

/** Null when there is no block. Never throws: what could not be read is told by the question of the open page, only later. */
export async function readPlaceChatEntry(place: { id: string; name: string }): Promise<PlaceChatEntry | null> {
    if (!clientAssistantEnabled()) return null;
    try {
        const admin = getServiceClient();
        const [status, whatsapp, telegram] = await Promise.all([
            readClientAssistantStatus(admin, place.id),
            readWhatsAppSalonUrls(admin, place.id, place.name),
            readTelegramBusinessUrls(admin, place.id, place.name),
        ]);
        const chat = status?.available === true;
        return chat || whatsapp || telegram ? { chat, guests: chat && status?.guest === true, whatsapp, telegram } : null;
    } catch (error) {
        logWarn('PlaceChatEntry', 'What the chat block says could not be read', error);
        return null;
    }
}
