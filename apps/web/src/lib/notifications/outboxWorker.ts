import { OutboxStoreError, type EventOutcome, type OutboxStore, type ReturnReminderSend } from './outboxStore';
import { PROVIDER_DEADLINE_MS } from './outboxTransport';
import type { DeliveryChannel, OutboxEvent, PreparedDelivery, StoredDelivery } from './outboxTypes';
import { ADDRESS_CLOSED_CODES, ProviderDeliveryError, RECIPIENT_GONE_CODES } from './outboxTypes';
import { isCancelRequestType, isQueueEventType, isReminderType, isReturnReminderType, isReviewRequestType, type BookingRow, type OutboxEventType, type ReminderType } from './types';

import { logError } from '@/lib/log';

/** What a planner needs beyond the booking: the term a return reminder was checked against, the event of a cancel request. */
export type PlanContext = { returnReminder?: ReturnReminderSend; eventId?: string };

export type WorkerDeps = {
    store: OutboxStore;
    plan: (booking: BookingRow, type: OutboxEventType, context?: PlanContext) => Promise<PreparedDelivery[]>;
    send: (eventId: string, delivery: StoredDelivery) => Promise<string>;
    now?: () => number;
    /** RETURN_REMINDERS_ENABLED (docs/RETURN_REMINDERS.md); absent means off. */
    returnRemindersEnabled?: () => boolean;
    /** Whether a return reminder may use WhatsApp (its template is configured): only then are guests queued. */
    returnReminderWhatsApp?: () => boolean;
};

type ProcessResult = EventOutcome | 'lease_lost';

/**
 * Processes one claimed event: plan once, then deliver what is not yet sent. `onError` counts the
 * failures the caller reports (the cron run turns them into a failed run).
 */
function createEventProcessor({ store, plan, send, now = Date.now, returnRemindersEnabled = () => false }: WorkerDeps, deadline: number, onError: () => void) {
    return async (event: OutboxEvent): Promise<ProcessResult> => {
        const finish = async (outcome: EventOutcome, code?: string, retryAfter = 0) => {
            await store.finish(event, outcome, code, retryAfter);
            return outcome;
        };
        try {
            const booking = await store.booking(event.booking_id);
            if (!booking) return await finish('obsolete', 'booking_removed');
            if (booking.notification_revision === undefined) throw new Error('Notification schema missing');
            if (!matchesEvent(booking, event)) return await finish('obsolete', 'booking_revision_changed');
            // A walk-in queue message (docs/WALK_IN_QUEUE.md §7) is about now: «come in» arrives when the
            // visit's time has come, so the started-visit rule does not apply. Instead the ticket must still
            // be in the state the message speaks about, checked before every attempt.
            const queue = isQueueEventType(event.event_type);
            if (queue) {
                const reason = await store.queueSkipReason(event);
                if (reason) return await finish('obsolete', reason);
            }
            // After a backlog or the first activation, a "confirmed"/"cancelled" message about a
            // visit that has already started is noise (R25-15): close the event without sending.
            // A review request is about a visit that took place: it is sent after the start by design.
            const review = isReviewRequestType(event.event_type);
            // A return reminder (docs/RETURN_REMINDERS.md) is about a past visit too. It is judged on every claim:
            // quiet hours and a term that got longer move it (lease released, no attempt spent); any other reason
            // (a newer visit, a booking ahead, an opt-out, the 3-day window...) ends the cycle.
            const returning = isReturnReminderType(event.event_type);
            let returnReminder: ReturnReminderSend | undefined;
            if (returning) {
                if (!returnRemindersEnabled()) return await finish('obsolete', 'feature_disabled');
                const check = await store.returnReminderCheck(event);
                if (check.action === 'defer') return 'continue';
                if (check.action === 'skip') return await finish('obsolete', check.reason);
                returnReminder = check;
            }
            if (!review && !queue && !returning && hasStarted(booking, now())) return await finish('obsolete', 'booking_in_past');
            // A review request claimed late (backlog, retry backoff) never goes out at night: the SQL
            // moves it to 10:00 of the business day and releases the lease without spending an attempt.
            if (review && await store.deferReviewQuietHours(event)) return 'continue';
            // A reminder delayed past its window (queue downtime) is noise: the 2-hour one or the
            // visit itself comes next. Same bounds as enqueue_booking_reminders().
            if (isReminderType(event.event_type) && reminderWindowPassed(booking, event.event_type, now())) {
                return await finish('obsolete', 'reminder_window_passed');
            }
            // «Закрыть и решить позже» (docs/EXPLICIT_STAFF_SCHEDULES.md): nobody is told to come to a master who does not
            // work that day. Same rule as enqueue_booking_reminders(), for an event queued just before the day was closed.
            if (isReminderType(event.event_type) && await store.bookingDayClosed(event)) {
                return await finish('obsolete', 'master_day_closed');
            }
            // «Не смогу принять» (docs/BOOKING_CANCELLATION.md): its planner reads the request of this very event.
            const request = isCancelRequestType(event.event_type);
            const planNow = () => returnReminder
                ? plan(booking, event.event_type, { returnReminder })
                : request
                    ? plan(booking, event.event_type, { eventId: event.id })
                    : plan(booking, event.event_type);
            if (!event.prepared_at) {
                // A review request is checked once more before it is prepared: a review written meanwhile,
                // the business turning requests off, an opt-out or a request sent for another visit end it.
                if (review) {
                    const reason = await store.reviewSkipReason(event);
                    if (reason) return await finish('obsolete', reason);
                }
                const planned = await planNow();
                // No channel reaches the client: nothing was asked, so the event must not count as sent.
                if ((review || queue || returning || request) && planned.length === 0) return await finish('obsolete', 'no_channel');
                await store.prepare(event, planned);
            }
            const deliveries = await store.deliveries(event);
            // Reserve time for provider deadline plus both DB acknowledgements.
            const outOfTime = () => now() + PROVIDER_DEADLINE_MS + 12_000 >= deadline;
            const failureOf = (error: unknown, channel: DeliveryChannel): ProviderDeliveryError => {
                if (error instanceof ProviderDeliveryError) return error;
                logError('BookingNotificationWorker', 'Delivery send failed with an unexpected error', { eventId: event.id, channel, error });
                return new ProviderDeliveryError('provider_outcome_unknown', channel === 'email' ? 'retry' : 'ambiguous');
            };
            // Everybody gets one message (BookingNotificationPlanner.ts), so when a chat or an install turns out to be gone, nothing else is on its way to
            // that person. By now the address is switched off (sendOutboxDelivery), so a second plan takes their next channel, and one more plan the channel
            // after it when that one is gone too. What they add goes out here, and the receipt is kept with the message it stands in for. Throws when nothing
            // went out and it was not for want of an address. Not for requests that issue a link with every plan.
            const known = new Set(deliveries.map(({ delivery_key }) => delivery_key));
            const sendInstead = async (): Promise<string | null> => {
                if (review || returning) return null;
                let receipt: string | null = null;
                let refused: ProviderDeliveryError | null = null;
                for (let again = true; again && receipt === null;) {
                    again = false;
                    // The letter first: it stands beside a channel that has not proved itself, and it is the one that may be asked to wait. While nothing has
                    // gone out the whole message is simply tried again later, and nobody reads it twice.
                    const others = (await planNow()).filter(({ key }) => !known.has(key)).sort((one, other) => Number(other.channel === 'email') - Number(one.channel === 'email'));
                    for (const { key, channel, payload } of others) {
                        known.add(key);
                        try {
                            if (outOfTime()) throw new ProviderDeliveryError('work_budget_reached', 'retry');
                            const id = await send(event.id, { delivery_key: key, channel, payload, status: 'sending', sent_at: null, first_attempt_at: null, last_error_code: null });
                            receipt ??= `${channel}:${id}`;
                        } catch (error) {
                            const failure = failureOf(error, channel);
                            if (receipt === null && failure.outcome === 'retry') throw failure;
                            if (ADDRESS_CLOSED_CODES.has(failure.code)) again = true;
                            else refused ??= failure;
                        }
                    }
                }
                if (receipt === null && refused) throw refused;
                return receipt;
            };
            let failed = false;
            let gone = false;
            let retry = false;
            let retryAfter = 0;
            for (const delivery of deliveries) {
                if (delivery.status === 'sent') continue;
                if (delivery.status === 'failed' || delivery.status === 'ambiguous') {
                    // A removed app install (push DeviceNotRegistered) stays visible per delivery only, and so does a WhatsApp message Meta took and
                    // refused afterwards (it keeps the date it was taken): a number without WhatsApp must not turn the queue red.
                    const lost = delivery.status === 'failed' && RECIPIENT_GONE_CODES.has(delivery.last_error_code ?? '');
                    gone ||= lost;
                    failed ||= !lost && !(delivery.status === 'failed' && delivery.sent_at);
                    continue;
                }
                if (outOfTime()) {
                    return await finish(retry ? 'retry' : 'continue', retry ? 'provider_retry' : 'work_budget_reached', retryAfter);
                }
                const disposition = await store.begin(event, delivery.delivery_key);
                if (disposition === 'obsolete') return await finish('obsolete', 'booking_revision_changed');
                if (disposition === 'sent') continue;
                if (disposition === 'recipient_gone') { gone = true; continue; }
                if (disposition === 'failed' || disposition === 'ambiguous') { failed = true; continue; }
                if (disposition !== 'send') throw new Error('Unknown delivery disposition');
                let providerId: string | null = null;
                try {
                    providerId = await send(event.id, delivery);
                } catch (error) {
                    let failure = failureOf(error, delivery.channel);
                    if (ADDRESS_CLOSED_CODES.has(failure.code)) {
                        try { providerId = await sendInstead(); }
                        catch (second) {
                            // The person has another channel and has not been told: busy, or it could not be found out which one, means later; refused needs a look.
                            // The database keeps only that last answer, so what came before it is in the log.
                            failure = second instanceof ProviderDeliveryError ? second : new ProviderDeliveryError('next_channel_not_planned', 'retry');
                            if (failure !== second || failure.outcome !== 'retry') {
                                logError('BookingNotificationWorker', 'No other channel took the place of a closed one', { eventId: event.id, channel: delivery.channel, error: second });
                            }
                        }
                    }
                    if (providerId === null) {
                        await store.fail(event, delivery.delivery_key, failure.outcome, failure.code);
                        const lost = RECIPIENT_GONE_CODES.has(failure.code);
                        retry ||= failure.outcome === 'retry';
                        gone ||= lost;
                        failed ||= failure.outcome !== 'retry' && !lost;
                        retryAfter = Math.max(retryAfter, failure.retryAfterSeconds);
                        continue;
                    }
                }
                // Receipt persistence is outside provider catch: losing this write
                // must retain 'sending', not turn an accepted message into a safe retry.
                await store.receipt(event, delivery.delivery_key, providerId);
            }
            if (retry) return await finish('retry', 'provider_retry', retryAfter);
            if (failed) return await finish('failed', 'delivery_requires_review');
            // The database closes an event as sent only when every message of it went out (OUTBOX_DELIVERIES_PENDING); with one that has nobody left to
            // read it the event is over all the same (B-133).
            return gone ? await finish('obsolete', 'recipient_gone') : await finish('sent', '');
        } catch (error) {
            if (error instanceof OutboxStoreError && error.code === 'OUTBOX_LEASE_LOST') return 'lease_lost';
            // R25-13: the cause must reach logs/Sentry, not only the generic worker_incomplete code.
            // The logger masks phones/e-mails in messages and details; no payload is passed here.
            const obsolete = error instanceof OutboxStoreError && error.code === 'OUTBOX_EVENT_OBSOLETE';
            if (!obsolete) {
                onError();
                logError('BookingNotificationWorker', 'Outbox event processing failed',
                    { eventId: event.id, eventType: event.event_type, attempt: event.attempts, error });
            }
            try {
                return await finish(obsolete ? 'obsolete' : 'retry', 'worker_incomplete');
            } catch { return 'lease_lost'; }
        }
    };
}

/** Bounded waves of two jobs, with no same-run retries, before the DB lease. */
export async function runBookingNotificationWorker(deps: WorkerDeps) {
    const { store, now = Date.now } = deps;
    const deadline = now() + 45_000;
    const seen = new Set<string>();
    const outcomes: string[] = [];
    let errors = 0;
    // Reminders due now become ordinary events of this and later runs (enqueue_booking_reminders).
    // A failure here must not hold back confirmations, so it is logged and counted, not thrown.
    let reminders = 0;
    try { reminders = await store.enqueueReminders(); }
    catch (error) {
        errors++;
        logError('BookingNotificationWorker', 'Booking reminders could not be enqueued', { error });
    }
    // Review reminders (docs/REVIEW_REQUESTS.md), the same way: a failure is counted, not thrown.
    let reviewReminders = 0;
    try { reviewReminders = await store.enqueueReviewReminders(); }
    catch (error) {
        errors++;
        logError('BookingNotificationWorker', 'Review reminders could not be enqueued', { error });
    }
    // Return reminders due now (docs/RETURN_REMINDERS.md), only while RETURN_REMINDERS_ENABLED is on; a failure
    // is counted, not thrown.
    let returnReminders = 0;
    if (deps.returnRemindersEnabled?.()) {
        try { returnReminders = await store.enqueueReturnReminders(deps.returnReminderWhatsApp?.() ?? false); }
        catch (error) {
            errors++;
            logError('BookingNotificationWorker', 'Return reminders could not be enqueued', { error });
        }
    }
    const process = createEventProcessor(deps, deadline, () => { errors++; });
    // Admission leaves time for one provider deadline plus acknowledgements.
    // SQL excludes every already-seen event, including immediate continuations.
    while (seen.size < 100 && now() + PROVIDER_DEADLINE_MS + 12_000 < deadline) {
        const events = await store.claim([...seen], Math.min(2, 100 - seen.size));
        if (events.length === 0) break;
        if (events.length > 2 || events.some(event => seen.has(event.id)) || new Set(events.map(event => event.id)).size !== events.length) {
            throw new OutboxStoreError('OUTBOX_INVALID_CLAIM');
        }
        events.forEach(event => seen.add(event.id));
        outcomes.push(...await Promise.all(events.map(process)));
    }
    const pruned = await store.prune();
    return { claimed: seen.size, outcomes, errors, pruned, reminders, reviewReminders, returnReminders };
}

/**
 * Sends one walk-in queue event, a master's «Не смогу принять» and its answer, or the `confirm` of a booking the business
 * moved, right after the command that queued it committed (none should wait for the 2-minute cron): the same claim lease,
 * idempotent delivery and outcomes as the cron worker. claim_booking_notification (20261231220000) decides what may go at
 * once: it hands out a `confirm` only for a move with a reason. An event the cron already took, or one of another kind, is left to the cron.
 */
export async function sendQueueEventNow(deps: WorkerDeps, eventId: string): Promise<ProcessResult | 'not_claimed'> {
    const { store, now = Date.now } = deps;
    const event = await store.claimById(eventId);
    if (!event) return 'not_claimed';
    const immediate = isQueueEventType(event.event_type) || isCancelRequestType(event.event_type) || event.event_type === 'confirm';
    if (event.id !== eventId || !immediate) throw new OutboxStoreError('OUTBOX_INVALID_CLAIM');
    // A failure is logged by the processor and left as a retry for the cron run.
    return createEventProcessor(deps, now() + 25_000, () => undefined)(event);
}

function hasStarted(booking: BookingRow, nowMs: number) {
    const start = Date.parse(booking.start_at);
    return Number.isFinite(start) && start <= nowMs;
}

/** Minimum time before the visit at which a reminder is still sent (migration 20261125160000). */
export const REMINDER_MIN_LEAD_MS: Record<ReminderType, number> = { reminder_24h: 2 * 3_600_000, reminder_2h: 15 * 60_000 };

function reminderWindowPassed(booking: BookingRow, type: ReminderType, nowMs: number) {
    const start = Date.parse(booking.start_at);
    return Number.isFinite(start) && start - nowMs <= REMINDER_MIN_LEAD_MS[type];
}

function matchesEvent(booking: BookingRow, event: OutboxEvent) {
    // Walk-in queue events follow their booking to each new revision (a pull-forward moves it; see
    // booking_notification_enqueue_trigger, 20261213090100) and walk_in_queue_skip_reason() judges the
    // ticket, so neither the claimed revision nor the booking state decides here.
    if (isQueueEventType(event.event_type)) return true;
    // «Не смогу принять» (docs/BOOKING_CANCELLATION.md): an event follows its booking too (booking_cancel_requests_follow,
    // 20261231200000), so a booking confirmed between the claim and this read must not lose the managers' message. The planner
    // asks the database whether the request still stands, and prepare / begin compare the revision with the moved row.
    if (isCancelRequestType(event.event_type)) return ['hold', 'confirmed'].includes(booking.status);
    if (booking.notification_revision !== event.booking_revision) return false;
    if (event.event_type === 'hold') return ['hold', 'pending_hold'].includes(booking.status);
    if (event.event_type === 'cancel') return booking.status === 'cancelled';
    // Review requests and return reminders: only a visit still marked done (paid); a cancellation also changed
    // the revision. A return reminder's anchor edited after it was queued ends that event (one per cycle).
    if (isReviewRequestType(event.event_type) || isReturnReminderType(event.event_type)) return booking.status === 'paid';
    // confirm and both reminders: only a booking still confirmed at send time. A reschedule or a
    // cancellation changed the revision and failed above.
    return booking.status === 'confirmed';
}
