import type { SupabaseClient } from '@supabase/supabase-js';

import { planBookingNotifications } from './BookingNotificationPlanner';
import { createOutboxAdminClient, createOutboxStore } from './outboxStore';
import { sendOutboxDelivery } from './outboxTransport';
import type { WorkerDeps } from './outboxWorker';
import { planQueueEvent } from './queueEventPlanner';
import { planReviewRequest } from './reviewRequestPlanner';
import { isQueueEventType, isReviewRequestType } from './types';

import { removeInvalidPushToken } from '@/lib/pushTokens';

/**
 * The production store, planners and transport of the booking outbox worker: the cron run and the
 * immediate send of a walk-in queue message use the same ones.
 */
export function createBookingNotificationWorkerDeps(admin: SupabaseClient = createOutboxAdminClient()): WorkerDeps {
    return {
        store: createOutboxStore(admin),
        // Review requests (docs/REVIEW_REQUESTS.md) and walk-in queue messages (docs/WALK_IN_QUEUE.md §7)
        // have their own one-channel planners.
        plan: (booking, type) => isReviewRequestType(type)
            ? planReviewRequest(admin, booking, type)
            : isQueueEventType(type)
                ? planQueueEvent(admin, booking, type)
                : planBookingNotifications(admin, booking, type),
        // Expo DeviceNotRegistered: the install is gone, its token is deleted.
        send: (eventId, delivery) => sendOutboxDelivery(eventId, delivery, fetch, { removePushToken: token => removeInvalidPushToken(admin, token) }),
    };
}
