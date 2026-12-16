import { BOOKING_CHAT_LIMITS } from './channel';
import type { BookingChatStore, ChatPayload, InboundLease } from './store';

import { logError } from '@/lib/log';
import { ProviderDeliveryError, type DeliveryChannel, type StoredDelivery } from '@/lib/notifications/outboxTypes';

/** What the channel's handler answers: provider payloads, or why nothing is said. */
export type HandleResult<Payload extends ChatPayload = ChatPayload> = {
    replies: Payload[];
    status: 'done' | 'ignored' | 'retry';
    outcome: string;
    retryAfter?: number;
};

/**
 * The worker of the booking chats in messengers: claim → handle (the model, drafts, bookings) → store the replies and begin
 * the reply (only inside the 24-hour window) → send through the provider → finish. Started by the webhook right after it
 * answered the provider (after()), and every 2 minutes by the cron as the backstop. One message per sender at a time (SQL).
 *
 * Never a double reply: the replies are stored before the first send, a retry sends the stored ones without asking the
 * model again, and once a reply may have gone out only a provider answer that certainly sent nothing is retried.
 */
export type AssistantWorkerDeps = {
    /** The delivery channel and the scope of the log lines. */
    channel: DeliveryChannel;
    logScope: string;
    store: Pick<BookingChatStore, 'claim' | 'beginReply' | 'finish'>;
    handle: (lease: InboundLease) => Promise<HandleResult>;
    send: (id: string, delivery: StoredDelivery) => Promise<string>;
    /**
     * A later part of an answer that the provider certainly refused for a moment (rate limit) is sent again after the wait it
     * asks for, up to this long: the booking buttons are the last part. Off (0) in WhatsApp, as it has always been.
     */
    resendWaitMs?: number;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
    budgetMs?: number;
    maxMessages?: number;
};

export type AssistantWorkerResult = { claimed: number; replied: number; ignored: number; deferred: number; failed: number; errors: number };

export async function runBookingChatWorker(deps: AssistantWorkerDeps): Promise<AssistantWorkerResult> {
    const now = deps.now ?? Date.now;
    const started = now();
    const budget = deps.budgetMs ?? BOOKING_CHAT_LIMITS.workerBudgetMs;
    const maxMessages = deps.maxMessages ?? 12;
    const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }));
    /** One more try for a later part when the provider names a short wait. */
    const sendPart = async (lease: InboundLease, index: number, payload: ChatPayload) => {
        const send = () => deps.send(lease.id, {
            delivery_key: `assistant_reply_${index}`, channel: deps.channel, payload,
            status: 'sending', sent_at: null, first_attempt_at: null, last_error_code: null,
        });
        try {
            await send();
        } catch (error) {
            const wait = error instanceof ProviderDeliveryError && error.outcome === 'retry' ? Math.max(1, error.retryAfterSeconds || 1) * 1000 : null;
            if (index === 0 || wait === null || wait > (deps.resendWaitMs ?? 0)) throw error;
            await sleep(wait);
            await send();
        }
    };
    const result: AssistantWorkerResult = { claimed: 0, replied: 0, ignored: 0, deferred: 0, failed: 0, errors: 0 };

    const processOne = async (lease: InboundLease) => {
        try {
            let replies: ChatPayload[] | null = lease.replies;
            if (!replies) {
                let handled: HandleResult;
                try {
                    handled = await deps.handle(lease);
                } catch (error) {
                    logError(deps.logScope, 'Inbound message handling failed', { id: lease.id, name: error instanceof Error ? error.name : typeof error });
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
                    await sendPart(lease, index, payload);
                } catch (error) {
                    const failure = error instanceof ProviderDeliveryError ? error : new ProviderDeliveryError('provider_outcome_unknown', 'ambiguous');
                    if (!(error instanceof ProviderDeliveryError)) {
                        logError(deps.logScope, 'Reply send failed with an unexpected error', { id: lease.id });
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
            logError(deps.logScope, 'Inbound message processing failed', { id: lease.id, name: error instanceof Error ? error.name : typeof error });
        }
    };

    // New claims only early in the run: a message may take the model's whole deadline.
    while (result.claimed < maxMessages && now() - started < Math.min(budget, 30_000)) {
        const leases = await deps.store.claim(Math.min(BOOKING_CHAT_LIMITS.workerBatch, maxMessages - result.claimed));
        if (leases.length === 0) break;
        result.claimed += leases.length;
        await Promise.all(leases.map(processOne));
    }
    return result;
}
