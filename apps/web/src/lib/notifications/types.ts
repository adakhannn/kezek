// apps/web/src/lib/notifications/types.ts

import type { NotificationLocale } from './notificationText';

export type NotifyType = 'hold' | 'confirm' | 'cancel';

/** Client reminders before the visit: enqueued by enqueue_booking_reminders(), never by POST /api/notify. */
export type ReminderType = 'reminder_24h' | 'reminder_2h';

/** Every booking outbox event type, and so every booking message the planner renders. */
export type BookingEventType = NotifyType | ReminderType;

export function isReminderType(type: OutboxEventType): type is ReminderType {
    return type === 'reminder_24h' || type === 'reminder_2h';
}

/**
 * Review requests after a visit (docs/REVIEW_REQUESTS.md): queued by the paid trigger and by
 * enqueue_review_reminders() (migration 20261212090100), planned by reviewRequestPlanner, not by the
 * booking planner.
 */
export type ReviewRequestType = 'review_request' | 'review_reminder';

/**
 * Walk-in queue messages (docs/WALK_IN_QUEUE.md §7, migration 20261213090100): queued by the queue
 * commands, planned by queueEventPlanner (one channel: push, else Telegram).
 */
export type QueueEventType = 'queue_joined' | 'queue_next' | 'queue_called' | 'queue_closed' | 'queue_here';

/**
 * Return reminders («Пора вернуться», docs/RETURN_REMINDERS.md): queued by enqueue_return_reminders() (migration
 * 20261226090200) for the cycle's anchor visit, checked by return_reminder_check() on every claim, planned by
 * returnReminderPlanner (one channel: push, else Telegram, else WhatsApp).
 */
export type ReturnReminderType = 'return_reminder';

/**
 * «Не смогу принять» (docs/BOOKING_CANCELLATION.md): a master's request to the managers and the refusal back to the
 * master, queued by the request commands (migration 20261231200000), planned by cancelRequestPlanner (one channel a person).
 */
export type CancelRequestEventType = 'cancel_request' | 'cancel_request_declined';

/** What the booking message builders can render. */
export type BookingMessageType = BookingEventType | CancelRequestEventType;

/** Every event type of booking_notification_outbox. */
export type OutboxEventType = BookingMessageType | ReviewRequestType | QueueEventType | ReturnReminderType;

export function isCancelRequestType(type: OutboxEventType): type is CancelRequestEventType {
    return type === 'cancel_request' || type === 'cancel_request_declined';
}

export function isReturnReminderType(type: OutboxEventType): type is ReturnReminderType {
    return type === 'return_reminder';
}

export function isQueueEventType(type: OutboxEventType): type is QueueEventType {
    return type === 'queue_joined' || type === 'queue_next' || type === 'queue_called' || type === 'queue_closed' || type === 'queue_here';
}

export function isReviewRequestType(type: OutboxEventType): type is ReviewRequestType {
    return type === 'review_request' || type === 'review_reminder';
}

/**
 * The recipient's label in an e-mail greeting. 'administrator' is anyone of the business side who is not its owner
 * (an administrator of a branch, a co-owner, the business notification address); it is not the retired business role admin
 * (20261231510000, audit A11 step 2).
 */
export type RoleKey = 'client' | 'staff' | 'owner' | 'administrator';

export interface NotifyRequest {
    type: NotifyType;
    booking_id: string;
}

export interface ServiceRow {
    name_ru: string;
    name_ky?: string | null;
    name_en?: string | null;
    duration_min: number;
    price_from: number | null;
    price_to: number | null;
}

export interface StaffRow {
    full_name: string;
    email: string | null;
    phone: string | null;
    user_id?: string | null;
}

export interface BizRow {
    /** businesses.id: the business whose owner and managers get push (O2). */
    id?: string | null;
    name: string;
    tz?: string | null;
    email_notify_to: string[] | null;
    slug: string;
    address: string | null;
    phones: string[] | null;
    contact_phone?: string | null;
    owner_id?: string | null;
}

export interface BranchRow {
    name: string;
    address: string | null;
    contact_phone?: string | null;
    inherit_business_contacts?: boolean | null;
}

export interface BookingRow {
    id: string;
    notification_revision?: number;
    status: string;
    start_at: string; // ISO
    end_at: string;   // ISO
    created_at: string;
    client_id: string | null;
    client_phone: string | null;
    client_name: string | null;
    client_email: string | null;
    /** What the client asks for with this visit: messages to the team name it, the client's own do not. */
    client_note?: string | null;
    /** The price the booking was made at (20270102100000); null for older ones. */
    price_from?: number | null;
    price_to?: number | null;
    /** Booked for someone else: client_name is the visitor, client_id the person who booked. */
    for_other?: boolean | null;
    /** How the booking was made: 'guest' = the public guest form (20261201090000); default 'web'. */
    source?: string | null;
    services: ServiceRow[] | ServiceRow | null;
    staff: StaffRow[] | StaffRow | null;
    biz: BizRow[] | BizRow | null;
    branches: BranchRow[] | BranchRow | null;
}

export interface ParticipantData {
    email: string | null;
    notificationEmails: string[];
    name: string | null;
    phone: string | null;
    /** WhatsApp is read for the client only: the team is told in the app, Telegram and by e-mail. */
    whatsappPhone: string | null;
    telegramId: number | null;
    notifyEmail: boolean;
    notifyWhatsApp: boolean;
    notifyTelegram: boolean;
    whatsappVerified: boolean;
    telegramVerified: boolean;
    /** profiles.preferred_locale of the participant, for a guest the language they booked in (B-005); absent or null means Russian. */
    locale?: NotificationLocale | null;
}

export interface EmailRecipient {
    email: string;
    name: string | null;
    role: RoleKey;
    withIcs?: boolean;
    /** Language of this recipient's message; absent means Russian. */
    locale?: NotificationLocale;
}

export interface NotificationResult {
    emailsSent: number;
    whatsappSent: number;
    telegramSent: number;
}

// Re-export BookingDetails from messageBuilders
export type { BookingDetails } from './messageBuilders';

