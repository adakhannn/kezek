import type { SupabaseClient } from '@supabase/supabase-js';

import { planBookingNotifications } from './BookingNotificationPlanner';
import { planCancelRequest } from './cancelRequestPlanner';
import { createOutboxAdminClient, createOutboxStore } from './outboxStore';
import { sendOutboxDelivery } from './outboxTransport';
import type { WorkerDeps } from './outboxWorker';
import { planQueueEvent } from './queueEventPlanner';
import { planReturnReminder } from './returnReminderPlanner';
import { planReviewRequest } from './reviewRequestPlanner';
import { closeTelegramChat } from './telegramRecipients';
import { isCancelRequestType, isQueueEventType, isReturnReminderType, isReviewRequestType } from './types';

import { getWhatsAppReturnReminderTemplateName } from '@/lib/env';
import { removeInvalidPushToken } from '@/lib/pushTokens';
import { returnRemindersEnabled } from '@/lib/returnReminders/returnRemindersConfig';

/**
 * The production store, planners and transport of the booking outbox worker: the cron run and the
 * immediate send of a walk-in queue message use the same ones.
 */
export function createBookingNotificationWorkerDeps(admin: SupabaseClient = createOutboxAdminClient()): WorkerDeps {
    return {
        store: createOutboxStore(admin),
        // Review requests (docs/REVIEW_REQUESTS.md) and walk-in queue messages (docs/WALK_IN_QUEUE.md §7)
        // have their own one-channel planners.
        plan: (booking, type, context) => isReviewRequestType(type)
            ? planReviewRequest(admin, booking, type)
            : isQueueEventType(type)
                ? planQueueEvent(admin, booking, type)
                : isReturnReminderType(type)
                    ? planReturnReminder(admin, booking, context?.returnReminder ?? { action: 'send' })
                    : isCancelRequestType(type)
                        ? planCancelRequest(admin, booking, type, context?.eventId ?? '')
                        : planBookingNotifications(admin, booking, type),
        // Expo DeviceNotRegistered: the install is gone, its token is deleted. A blocked bot: Telegram is switched off for the person.
        send: (eventId, delivery) => sendOutboxDelivery(eventId, delivery, fetch, {
            removePushToken: token => removeInvalidPushToken(admin, token),
            closeTelegramChat: telegramId => closeTelegramChat(admin, telegramId),
        }),
        // Return reminders (docs/RETURN_REMINDERS.md): off until RETURN_REMINDERS_ENABLED; guests only over WhatsApp.
        returnRemindersEnabled,
        returnReminderWhatsApp: () => getWhatsAppReturnReminderTemplateName() !== '',
    };
}
