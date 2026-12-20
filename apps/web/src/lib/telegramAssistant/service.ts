import { TELEGRAM_ASSISTANT_LIMITS, telegramAssistantReady, telegramIdOf } from './config';
import { handleTelegramInbound } from './handler';

import type { ChatDeps } from '@/lib/bookingChat/handler';
import { BookingChatStoreError, createBookingChatStore } from '@/lib/bookingChat/store';
import { runBookingChatWorker, type AssistantWorkerResult } from '@/lib/bookingChat/worker';
import { bookingListText, bookingRows, readOwnUpcoming } from '@/lib/bookingReply/bookings';
import { logError } from '@/lib/log';
import { sendOutboxDelivery } from '@/lib/notifications/outboxTransport';
import { getServiceClient } from '@/lib/supabaseService';
import type { DbClient } from '@/lib/supabaseTypes';
import { createHandlerDeps } from '@/lib/whatsappAssistant/service';

let missingSchemaLogged = false;

/** Logs the missing migration once per server instance. */
export function reportTelegramAssistantSchemaMissing(): void {
    if (missingSchemaLogged) return;
    missingSchemaLogged = true;
    logError('TelegramAssistant', 'Telegram assistant functions are missing (migration 20261231150000 not applied); the bot works without it');
}

/** The account that linked this Telegram: profiles.telegram_id is unique, and only a verified link counts. */
export async function findAccountByTelegram(admin: Pick<DbClient, 'from'>, sender: string): Promise<string | null> {
    const telegramId = telegramIdOf(sender);
    if (telegramId === null) return null;
    const { data, error } = await admin.from('profiles').select('id').eq('telegram_id', telegramId).eq('telegram_verified', true).maybeSingle();
    if (error) throw new Error('telegram_account_lookup_failed');
    return data?.id ?? null;
}

/** The production wiring: the WhatsApp one with Telegram's data access and account lookup. */
export function createTelegramHandlerDeps(): ChatDeps {
    const admin = getServiceClient();
    return {
        ...createHandlerDeps(), store: createBookingChatStore(admin, 'telegram'), findOwner: (sender) => findAccountByTelegram(admin, sender),
        changeable: async (accountId, bizId, locale) => {
            const bookings = await readOwnUpcoming(admin, accountId, bizId, Date.now());
            return bookings.length > 0 ? { body: bookingListText(bookings, locale), rows: bookingRows(bookings, locale) } : null;
        },
    };
}

/** One worker run. Null = nothing to run: the deployment is not configured, or the database has no migration yet. */
export async function runTelegramAssistantOnce(): Promise<AssistantWorkerResult | null> {
    if (!telegramAssistantReady()) return null;
    const deps = createTelegramHandlerDeps();
    try {
        return await runBookingChatWorker({
            channel: 'telegram', logScope: 'TelegramAssistantWorker',
            store: deps.store,
            handle: (lease) => handleTelegramInbound(deps, lease),
            send: (id, delivery) => sendOutboxDelivery(id, delivery),
            resendWaitMs: TELEGRAM_ASSISTANT_LIMITS.maxResendWaitMs,
        });
    } catch (error) {
        if (!(error instanceof BookingChatStoreError) || error.code !== 'WHATSAPP_ASSISTANT_SCHEMA_MISSING') throw error;
        reportTelegramAssistantSchemaMissing();
        return null;
    }
}

/** The webhook's background run after it answered Telegram; failures are logged, the cron picks the messages up. */
export async function runTelegramAssistantInBackground(): Promise<void> {
    try {
        await runTelegramAssistantOnce();
    } catch (error) {
        logError('TelegramAssistant', 'Background worker run failed', { name: error instanceof Error ? error.name : typeof error });
    }
}
