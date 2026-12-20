import { whatsAppAssistantReady } from './config';
import { handleInbound, type HandlerDeps } from './handler';
import { createWhatsAppAssistantStore, reportWhatsAppAssistantSchemaMissing, WhatsAppAssistantStoreError } from './store';
import { runWhatsAppAssistantWorker, type AssistantWorkerResult } from './worker';

import { runAssistantLoop } from '@/lib/assistant/assistantChatService';
import { createAssistantClient } from '@/lib/assistant/assistantClient';
import { clientAssistantEnabled, clientAssistantModel } from '@/lib/assistant/clientAssistantConfig';
import { settleClientMessage } from '@/lib/assistant/clientAssistantQuotaService';
import type { ClientToolContext } from '@/lib/assistant/clientAssistantTools';
import { logError } from '@/lib/log';
import { sendOutboxDelivery } from '@/lib/notifications/outboxTransport';
import { readBranchWeekHours } from '@/lib/publicBranchHours';
import { readPublicBusinessPage } from '@/lib/publicBusinessPageData';
import { runQuickBookGuest } from '@/lib/quickBookGuestService';
import { createSignedInQuickHold } from '@/lib/quickHoldHttpService';
import { readClosuresAhead } from '@/lib/scheduling/branchClosuresPublic';
import { getPublicSiteOrigin } from '@/lib/siteOrigin';
import { createSupabaseAdminClient, createSupabaseAnonClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';
import { findUniqueWhatsAppOwnerByPhone } from '@/lib/whatsAppIdentityOwnershipService';


/** The production wiring of the handler (tests build their own HandlerDeps). */
export function createHandlerDeps(): HandlerDeps {
    const admin = getServiceClient();
    const anon = createSupabaseAnonClient();
    return {
        store: createWhatsAppAssistantStore(admin),
        admin: admin as unknown as HandlerDeps['admin'],
        anon: anon as unknown as ClientToolContext['anon'],
        origin: getPublicSiteOrigin(),
        readSalonPage: (slug) => readPublicBusinessPage(anon, slug),
        readHours: (bizId, branchIds) => readBranchWeekHours(bizId, branchIds, admin),
        readClosures: (branchIds, from) => readClosuresAhead(admin, branchIds, from),
        findOwner: (phone) => findUniqueWhatsAppOwnerByPhone(admin, phone),
        rememberLocale: async (accountId, locale) => {
            // A language somebody picked stays; a failure here must not cost the booking.
            try {
                const { error } = await admin.from('profiles').update({ preferred_locale: locale }).eq('id', accountId).is('preferred_locale', null);
                if (error) logError('BookingChat', 'The language was not saved', { code: error.code });
            } catch (error) {
                logError('BookingChat', 'The language was not saved', { name: error instanceof Error ? error.name : typeof error });
            }
        },
        modelEnabled: clientAssistantEnabled,
        model: clientAssistantModel(),
        createClient: createAssistantClient,
        runLoop: runAssistantLoop,
        settle: (params) => settleClientMessage(admin, params),
        bookSignedIn: createSignedInQuickHold,
        bookGuest: (identity, input) => runQuickBookGuest({ admin: createSupabaseAdminClient(), identity }, input),
    };
}

/** One worker run. Null = nothing to run: the deployment is not configured, or the database has no assistant migration yet. */
export async function runWhatsAppAssistantOnce(): Promise<AssistantWorkerResult | null> {
    if (!whatsAppAssistantReady()) return null;
    const deps = createHandlerDeps();
    try {
        return await runWhatsAppAssistantWorker({
            store: deps.store,
            handle: (lease) => handleInbound(deps, lease),
            send: (id, delivery) => sendOutboxDelivery(id, delivery),
        });
    } catch (error) {
        if (!(error instanceof WhatsAppAssistantStoreError) || error.code !== 'WHATSAPP_ASSISTANT_SCHEMA_MISSING') throw error;
        reportWhatsAppAssistantSchemaMissing();
        return null;
    }
}

/** The webhook's background run after it answered Meta; failures are logged, the cron picks the messages up. */
export async function runWhatsAppAssistantInBackground(): Promise<void> {
    try {
        await runWhatsAppAssistantOnce();
    } catch (error) {
        logError('WhatsAppAssistant', 'Background worker run failed', { name: error instanceof Error ? error.name : typeof error });
    }
}
