import type { HandleResult } from './handler';
import type { InboundLease } from './store';

import { runBookingChatWorker, type AssistantWorkerDeps as ChatWorkerDeps, type AssistantWorkerResult } from '@/lib/bookingChat/worker';

export type { AssistantWorkerResult } from '@/lib/bookingChat/worker';

/** The worker of «Запись через WhatsApp»: the shared one (src/lib/bookingChat/worker.ts) over the Cloud API. */
export type AssistantWorkerDeps = Omit<ChatWorkerDeps, 'channel' | 'logScope' | 'handle'> & { handle: (lease: InboundLease) => Promise<HandleResult> };

export function runWhatsAppAssistantWorker(deps: AssistantWorkerDeps): Promise<AssistantWorkerResult> {
    return runBookingChatWorker({
        ...deps,
        // The stored replies of a WhatsApp row are the payloads this channel built.
        handle: (lease) => deps.handle(lease as InboundLease),
        channel: 'whatsapp', logScope: 'WhatsAppAssistantWorker',
    });
}
