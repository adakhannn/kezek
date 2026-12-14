import { WHATSAPP_ASSISTANT_LIMITS } from './config';
import type { HandleResult } from './handler';
import type { InboundLease, WhatsAppAssistantStore, WhatsAppPayload } from './store';

import { logError } from '@/lib/log';
import { ProviderDeliveryError, type StoredDelivery } from '@/lib/notifications/outboxTypes';

/**
 * The worker of «Запись через WhatsApp»: claim → handle (the model, drafts, bookings) → store the replies and begin the
 * reply (only inside the 24-hour window) → send through the Cloud API → finish. Started by the webhook right after it
 * answered Meta (after()), and every 2 minutes by the cron as the backstop. One message per number at a time (SQL).
 *
 * Never a double reply: the replies are stored before the first send, a retry sends the stored ones without asking the
 * model again, and once a reply may have gone out only a provider answer that certainly sent nothing is retried.
 */
export type AssistantWorkerDeps = {
    store: Pick<WhatsAppAssistantStore, 'claim' | 'beginReply' | 'finish'>;
    handle: (lease: InboundLease) => Promise<HandleResult>;
    send: (id: string, delivery: StoredDelivery) => Promise<string>;
    now?: () => number;
    budgetMs?: number;
    maxMessages?: number;
};

export type AssistantWorkerResult = { claimed: number; replied: number; ignored: number; deferred: number; failed: number; errors: number };

export async function runWhatsAppAssistantWorker(deps: AssistantWorkerDeps): Promise<AssistantWorkerResult> {
    const now = deps.now ?? Date.now;
    const started = now();
    const budget = deps.budgetMs ?? WHATSAPP_ASSISTANT_LIMITS.workerBudgetMs;
    const maxMessages = deps.maxMessages ?? 12;
    const result: AssistantWorkerResult = { claimed: 0, replied: 0, ignored: 0, deferred: 0, failed: 0, errors: 0 };

    const processOne = async (lease: InboundLease) => {
        try {
            let replies: WhatsAppPayload[] | null = lease.replies;
            if (!replies) {
                let handled: HandleResult;
                try {
                    handled = await deps.handle(lease);
                } catch (error) {
                    logError('WhatsAppAssistantWorker', 'Inbound message handling failed', { id: lease.id, name: error instanceof Error ? error.name : typeof error });
                    await deps.store.finish(lease, 'retry', 'handler_failed', 60);
                    result.deferred += 1;
                    result.errors += 1;
                    return;
                }
                if (handled.status === 'retry') {
                    await deps.store.finish(lease, 'retry', handled.outcome, handled.retryAfter ?? 60);
                    result.deferred += 1;
                    return;
                }
                if (handled.replies.length === 0) {
                    await deps.store.finish(lease, handled.status === 'ignored' ? 'ignored' : 'done', handled.outcome);
                    result.ignored += 1;
                    return;
                }
                replies = handled.replies;
                const begun = await deps.store.beginReply(lease, replies.slice(0, 5));
                if (!begun) {
                    await deps.store.finish(lease, 'ignored', 'window_closed');
                    result.ignored += 1;
                    return;
                }
                replies = begun;
            } else {
                const begun = await deps.store.beginReply(lease, replies);
                if (!begun) {
                    await deps.store.finish(lease, 'ignored', 'window_closed');
                    result.ignored += 1;
                    return;
                }
                replies = begun;
            }

            for (const [index, payload] of replies.entries()) {
                try {
                    await deps.send(lease.id, {
                        delivery_key: `assistant_reply_${index}`, channel: 'whatsapp', payload,
                        status: 'sending', sent_at: null, first_attempt_at: null, last_error_code: null,
                    });
                } catch (error) {
                    const failure = error instanceof ProviderDeliveryError ? error : new ProviderDeliveryError('provider_outcome_unknown', 'ambiguous');
                    if (!(error instanceof ProviderDeliveryError)) {
                        logError('WhatsAppAssistantWorker', 'Reply send failed with an unexpected error', { id: lease.id });
                    }
                    if (index === 0 && failure.outcome === 'retry') {
                        // Nothing went out: the stored replies are sent by a later run.
                        await deps.store.finish(lease, 'retry', failure.code, failure.retryAfterSeconds || 30);
                        result.deferred += 1;
                    } else if (index === 0) {
                        await deps.store.finish(lease, failure.outcome === 'ambiguous' ? 'ambiguous' : 'failed', failure.code);
                        result.failed += 1;
                    } else {
                        // Part of the answer went out: never repeat it.
                        await deps.store.finish(lease, 'done', 'partial_reply');
                        result.replied += 1;
                    }
                    return;
                }
            }
            await deps.store.finish(lease, 'done', 'replied');
            result.replied += 1;
        } catch (error) {
            result.errors += 1;
            logError('WhatsAppAssistantWorker', 'Inbound message processing failed', { id: lease.id, name: error instanceof Error ? error.name : typeof error });
        }
    };

    // New claims only early in the run: a message may take the model's whole deadline.
    while (result.claimed < maxMessages && now() - started < Math.min(budget, 30_000)) {
        const leases = await deps.store.claim(Math.min(WHATSAPP_ASSISTANT_LIMITS.workerBatch, maxMessages - result.claimed));
        if (leases.length === 0) break;
        result.claimed += leases.length;
        await Promise.all(leases.map(processOne));
    }
    return result;
}
