import { TELEGRAM_ASSISTANT_LIMITS, telegramAssistantReady, telegramIdOf } from './config';
import { handleTelegramInbound } from './handler';

import type { ChatDeps, StaffOutcome } from '@/lib/bookingChat/handler';
import { BookingChatStoreError, createBookingChatStore } from '@/lib/bookingChat/store';
import { runBookingChatWorker, type AssistantWorkerResult } from '@/lib/bookingChat/worker';
import { bookingListText, bookingRows, readOwnUpcoming } from '@/lib/bookingReply/bookings';
import { closeAsClient, readStaffChatStatus, sendAsClient, startTelegramStaffChat, telegramStaffChatOpen, type ClientChatResult } from '@/lib/clientChat/clientChatService';
import { logError } from '@/lib/log';
import { runClientChatNoticeWorker } from '@/lib/notifications/clientChatNotices';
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
    /** The team is told at once; a notice that fails here goes with the cron. */
    const told = async (result: ClientChatResult<unknown>): Promise<StaffOutcome> => {
        if (result.ok) {
            await runClientChatNoticeWorker({ limit: 10 });
            return 'ok';
        }
        return result.reason === 'closed' || result.reason === 'disabled' || result.reason === 'limit' ? result.reason : 'unavailable';
    };
    return {
        ...createHandlerDeps(), store: createBookingChatStore(admin, 'telegram'), findOwner: (sender) => findAccountByTelegram(admin, sender),
        changeable: async (owner, bizId, locale) => {
            const bookings = await readOwnUpcoming(admin, owner, bizId, Date.now());
            return bookings.length > 0 ? { body: bookingListText(bookings, locale), rows: bookingRows(bookings, locale) } : null;
        },
        staff: {
            enabled: async (bizId) => (await readStaffChatStatus(admin, bizId, null))?.enabled === true,
            isOpen: (bizId, accountId) => telegramStaffChatOpen(admin, bizId, accountId),
            start: async (bizId, accountId, text, history) => told(await startTelegramStaffChat(admin, bizId, accountId, text, history)),
            send: async (bizId, accountId, text) => told(await sendAsClient(admin, bizId, accountId, text)),
            close: async (bizId, accountId) => { await closeAsClient(admin, bizId, accountId); },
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
