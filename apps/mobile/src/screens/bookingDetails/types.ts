import type { ClientBookingDetailsDto } from '@shared-client/types';

import type { MobileI18nKey } from '../../i18n';
import type { BookingPackage } from '../cabinet/types';

/** The details DTO with the fix pack's package fields (API_CONTRACT §6), optional for older servers. */
export type BookingDetails = Omit<ClientBookingDetailsDto, 'package'> & { package?: BookingPackage | null };

export type TimelineStep = {
    key: string;
    /** Translated with t() at render. */
    labelKey: MobileI18nKey;
    done: boolean;
};

/**
 * The status track (client design §4.5): «В ожидании → Подтверждено → Выполнено». A cancelled or
 * no-show booking shows one line instead (`trackEndOf`).
 *
 * B6: the "promo applied" step was always shown and never done. It is shown only for a booking
 * with a promotion, done once the visit is paid (when the discount is charged), as on the web card.
 */
export function buildTimelineSteps(status: string, promotionApplied = false, dayClosed = false): TimelineStep[] {
    const steps: TimelineStep[] = [
        { key: 'pending', labelKey: 'cabinet.details.timeline.pending', done: true },
        {
            key: 'confirmed',
            labelKey: 'cabinet.details.timeline.confirmed',
            // «Закрыть и решить позже»: the day was closed under the visit, so it is not shown as confirmed.
            done: (status === 'confirmed' && !dayClosed) || status === 'paid',
        },
        {
            key: 'completed',
            labelKey: status === 'cancelled' ? 'cabinet.details.timeline.cancelled' : 'cabinet.details.timeline.completed',
            done: status === 'paid' || status === 'cancelled',
        },
    ];
    if (promotionApplied && status !== 'cancelled') {
        steps.push({ key: 'promo', labelKey: 'cabinet.details.timeline.promo', done: status === 'paid' });
    }
    return steps;
}

/** A booking that left the track: cancelled or not attended. */
export function trackEndOf(status: string): 'cancelled' | 'no_show' | null {
    return status === 'cancelled' || status === 'no_show' ? status : null;
}
