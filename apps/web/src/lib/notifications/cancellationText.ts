import { notificationText, type NotificationLocale, type NotificationTextKey } from './notificationText';

import type { BookingCancellation } from '@/lib/bookingHistoryService';

/** Who reads the message: the client learns the reason and where to book again, the team also who cancelled. */
export type MessageAudience = 'client' | 'team';

/** `title`: instead of «Бронь отменена». Lines are plain text: each channel escapes them itself. */
export type CancellationParts = { title: string | null; lines: { label: string | null; text: string }[]; bookAgainUrl: string | null };

const NOTHING: CancellationParts = { title: null, lines: [], bookAgainUrl: null };

/**
 * What a cancellation message adds (docs/BOOKING_CANCELLATION.md). Nothing without a recorded cancellation; a client
 * who cancelled, or whose booking the system released, gets the message as it always was.
 */
export function cancellationParts(
    cancellation: BookingCancellation | null | undefined,
    origin: string,
    locale: NotificationLocale,
    audience: MessageAudience,
): CancellationParts {
    if (!cancellation) return NOTHING;
    const text = (key: NotificationTextKey) => notificationText(locale, key);
    const { by, reason_code: code, reason_text: typed, actorRole, actorName, via } = cancellation;
    // A typed reason erased with the client's data is «not stated», as an old app's.
    const reason = code === 'other' ? typed : code ? text(`server.notifications.cancelReason.${code}`) : null;

    if (audience === 'client') {
        if (by !== 'business') return NOTHING;
        const asked = code === 'client_asked';
        return {
            title: asked ? null : text('server.notifications.titleCancelByBusiness'),
            lines: asked
                ? [{ label: null, text: text('server.notifications.cancelAsked') }]
                : reason ? [{ label: text('server.notifications.cancelReason'), text: reason }] : [],
            bookAgainUrl: cancellation.bizSlug ? `${origin}/b/${encodeURIComponent(cancellation.bizSlug)}` : null,
        };
    }

    const role = text(`server.notifications.cancelActor.${by === 'client' && via === 'whatsapp' ? 'client_whatsapp' : actorRole}`);
    const named = by === 'business' && actorName;
    return {
        title: null,
        lines: [
            { label: text('server.notifications.cancelWho'), text: named ? notificationText(locale, 'server.notifications.cancelActor.named', { name: actorName, role }) : role },
            ...(by === 'business' ? [{ label: text('server.notifications.cancelReason'), text: reason ?? text('server.notifications.cancelNotStated') }] : []),
        ],
        bookAgainUrl: null,
    };
}
