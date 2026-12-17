import type { SupabaseClient } from '@supabase/supabase-js';

import { BookingDataService } from './BookingDataService';
import type { DeliveryOutcome, OutboxEvent, PreparedDelivery, StoredDelivery } from './outboxTypes';
import type { BookingRow } from './types';

import { getServiceClient } from '@/lib/supabaseService';

export class OutboxStoreError extends Error {
    constructor(readonly code: string) { super(code); this.name = 'OutboxStoreError'; }
}
export type EventOutcome = 'sent' | 'retry' | 'continue' | 'obsolete' | 'failed';

/** The term of a return reminder that may go out (return_reminder_check); absent for an already prepared event. */
export type ReturnReminderSend = { action: 'send'; dueOn?: string; days?: number; serviceId?: string | null; elapsedDays?: number };
/** return_reminder_check: a defer already moved the event back to pending and released the lease. */
export type ReturnReminderCheck = ReturnReminderSend | { action: 'defer' } | { action: 'skip'; reason: string };
export interface OutboxStore {
    claim(excludeIds: string[], limit: number): Promise<OutboxEvent[]>;
    booking(id: string): Promise<BookingRow | null>;
    prepare(event: OutboxEvent, deliveries: PreparedDelivery[]): Promise<void>;
    deliveries(event: OutboxEvent): Promise<StoredDelivery[]>;
    begin(event: OutboxEvent, key: string): Promise<string>;
    receipt(event: OutboxEvent, key: string, providerId: string): Promise<void>;
    fail(event: OutboxEvent, key: string, outcome: DeliveryOutcome, code: string): Promise<void>;
    finish(event: OutboxEvent, outcome: EventOutcome, code?: string, retryAfter?: number): Promise<void>;
    prune(): Promise<number>;
    /** Enqueues due client reminders (24 h / 2 h before the visit); returns how many were added. */
    enqueueReminders(): Promise<number>;
    /** Whether the master does not work on the day of the booking: its visit waits for a manager, the client gets no reminder (booking_day_closed). */
    bookingDayClosed(event: OutboxEvent): Promise<boolean>;
    /** Enqueues review reminders 24 h after a sent review request without a review (docs/REVIEW_REQUESTS.md). */
    enqueueReviewReminders(): Promise<number>;
    /** Why a review request/reminder of the booking must not go out now, or null (review_request_skip_reason). */
    reviewSkipReason(event: OutboxEvent): Promise<string | null>;
    /**
     * Moves a claimed review request/reminder that would go out in the quiet hours 22:00-09:00 of the
     * business to 10:00 (back to pending, no attempt spent); the new time, or null when it may go now.
     */
    deferReviewQuietHours(event: OutboxEvent): Promise<string | null>;
    /** Why a walk-in queue event must not go out now, or null (walk_in_queue_skip_reason). */
    queueSkipReason(event: OutboxEvent): Promise<string | null>;
    /** Claims one pending walk-in queue event by id with the worker lease, or null (claim_booking_notification). */
    claimById(eventId: string): Promise<OutboxEvent | null>;
    /** Queues the return reminders due now (docs/RETURN_REMINDERS.md); guests only when WhatsApp can reach them. */
    enqueueReturnReminders(guestWhatsApp: boolean): Promise<number>;
    /** The check of a claimed return reminder on every claim: quiet hours and not-yet-due defer, other reasons skip. */
    returnReminderCheck(event: OutboxEvent): Promise<ReturnReminderCheck>;
}

/** Every DB HTTP request has its own deadline, including auth-admin lookups in preparation. */
export function createOutboxAdminClient(): SupabaseClient {
    return getServiceClient({ timeoutMs: 5000 });
}

export function createOutboxStore(admin: SupabaseClient): OutboxStore {
    const rpc = async (name: string, args: Record<string, unknown> = {}) => {
        const { data, error } = await admin.rpc(name, args);
        if (error) throw new OutboxStoreError(['OUTBOX_LEASE_LOST', 'OUTBOX_EVENT_OBSOLETE'].includes(error.message) ? error.message : 'OUTBOX_DATABASE_FAILED');
        return data;
    };
    const identity = (event: OutboxEvent) => ({ p_event_id: event.id, p_lease_token: event.lease_token });
    return {
        claim: async (excludeIds, limit) => (await rpc('claim_booking_notification_batch', { p_limit: limit, p_lease_seconds: 90, p_exclude_ids: excludeIds })) as OutboxEvent[],
        booking: id => new BookingDataService(admin).getBookingById(id),
        prepare: async (event, deliveries) => { await rpc('prepare_booking_notification_deliveries', { ...identity(event), p_deliveries: deliveries }); },
        deliveries: async event => {
            const data = await rpc('read_booking_notification_deliveries', identity(event));
            if (!Array.isArray(data) || data.length > 200) throw new OutboxStoreError('OUTBOX_DATABASE_FAILED');
            return data as StoredDelivery[];
        },
        begin: async (event, key) => rpc('begin_booking_notification_delivery', { ...identity(event), p_delivery_key: key }),
        receipt: async (event, key, providerId) => { await rpc('record_booking_notification_delivery', { ...identity(event), p_delivery_key: key, p_provider_id: providerId }); },
        fail: async (event, key, outcome, code) => { await rpc('fail_booking_notification_delivery', { ...identity(event), p_delivery_key: key, p_outcome: outcome, p_error_code: code }); },
        finish: async (event, outcome, code = '', retryAfter = 0) => { await rpc('finish_booking_notification', { ...identity(event), p_outcome: outcome, p_error_code: code, p_retry_after_seconds: retryAfter }); },
        prune: async () => rpc('prune_booking_notifications', { p_limit: 100 }),
        enqueueReminders: async () => {
            const data = await rpc('enqueue_booking_reminders', { p_limit: 200 });
            if (typeof data !== 'number' || !Number.isInteger(data) || data < 0) throw new OutboxStoreError('OUTBOX_DATABASE_FAILED');
            return data;
        },
        bookingDayClosed: async event => {
            const { data, error } = await admin.rpc('booking_day_closed', { p_booking_id: event.booking_id });
            // A database before 20261231280000 has no such days: the reminder goes as before.
            if (error?.code === 'PGRST202') return false;
            if (error || typeof data !== 'boolean') throw new OutboxStoreError('OUTBOX_DATABASE_FAILED');
            return data;
        },
        enqueueReviewReminders: async () => {
            const data = await rpc('enqueue_review_reminders', { p_limit: 200 });
            if (typeof data !== 'number' || !Number.isInteger(data) || data < 0) throw new OutboxStoreError('OUTBOX_DATABASE_FAILED');
            return data;
        },
        reviewSkipReason: async event => {
            const data = await rpc('review_request_skip_reason', { p_booking_id: event.booking_id, p_event_type: event.event_type });
            if (data !== null && typeof data !== 'string') throw new OutboxStoreError('OUTBOX_DATABASE_FAILED');
            return data || null;
        },
        deferReviewQuietHours: async event => {
            const data = await rpc('defer_review_request_quiet_hours', identity(event));
            if (data !== null && typeof data !== 'string') throw new OutboxStoreError('OUTBOX_DATABASE_FAILED');
            return data || null;
        },
        queueSkipReason: async event => {
            const data = await rpc('walk_in_queue_skip_reason', { p_event_id: event.id });
            if (data !== null && typeof data !== 'string') throw new OutboxStoreError('OUTBOX_DATABASE_FAILED');
            return data || null;
        },
        claimById: async eventId => {
            const data = await rpc('claim_booking_notification', { p_event_id: eventId, p_lease_seconds: 90 });
            if (data === null) return null;
            if (typeof data !== 'object' || Array.isArray(data) || typeof (data as OutboxEvent).id !== 'string') throw new OutboxStoreError('OUTBOX_DATABASE_FAILED');
            return data as OutboxEvent;
        },
        enqueueReturnReminders: async guestWhatsApp => {
            const data = await rpc('enqueue_return_reminders', { p_limit: 200, p_guest_whatsapp: guestWhatsApp });
            if (typeof data !== 'number' || !Number.isInteger(data) || data < 0) throw new OutboxStoreError('OUTBOX_DATABASE_FAILED');
            return data;
        },
        returnReminderCheck: async event => parseReturnReminderCheck(await rpc('return_reminder_check', identity(event))),
    };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The strict shape of return_reminder_check; anything else is a database failure. */
export function parseReturnReminderCheck(data: unknown): ReturnReminderCheck {
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new OutboxStoreError('OUTBOX_DATABASE_FAILED');
    const row = data as Record<string, unknown>;
    if (row.action === 'defer') return { action: 'defer' };
    if (row.action === 'skip') {
        if (typeof row.reason !== 'string' || !row.reason) throw new OutboxStoreError('OUTBOX_DATABASE_FAILED');
        return { action: 'skip', reason: row.reason.slice(0, 60) };
    }
    if (row.action !== 'send') throw new OutboxStoreError('OUTBOX_DATABASE_FAILED');
    if (row.due_on === undefined) return { action: 'send' };
    const { due_on: dueOn, days, service_id: serviceId, elapsed_days: elapsedDays } = row;
    if (typeof dueOn !== 'string' || !DAY.test(dueOn) || typeof days !== 'number' || !Number.isInteger(days)
        || (serviceId !== null && typeof serviceId !== 'string') || typeof elapsedDays !== 'number' || !Number.isInteger(elapsedDays)) {
        throw new OutboxStoreError('OUTBOX_DATABASE_FAILED');
    }
    return { action: 'send', dueOn, days, serviceId, elapsedDays };
}
