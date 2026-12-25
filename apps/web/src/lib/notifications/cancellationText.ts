import { notificationText, type NotificationLocale, type NotificationTextKey } from './notificationText';
import type { CancelRequestEventType } from './types';

import type { BookingCancellation } from '@/lib/bookingHistoryService';

/** An event written before the role manager was retired (20261231330100) is told as the business-wide role it was. */
export const retiredRoleAsAdmin = <Role extends string>(role: Role): Exclude<Role, 'manager'> | 'admin' =>
    (role === 'manager' ? 'admin' : role as Exclude<Role, 'manager'>);

/** Who reads the message: the client learns the reason and where to book again, the team also who cancelled. */
export type MessageAudience = 'client' | 'team';

/** `title`: instead of «Запись отменена». Lines are plain text: each channel escapes them itself. */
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

    const role = text(`server.notifications.cancelActor.${by === 'client' && via === 'whatsapp' ? 'client_whatsapp' : retiredRoleAsAdmin(actorRole)}`);
    const named = by === 'business' && actorName;
    return {
        title: null,
        lines: [
            { label: text('server.notifications.cancelWho'), text: named ? notificationText(locale, 'server.notifications.cancelActor.named', { name: actorName, role }) : role },
            ...(by === 'business' ? [{ label: text('server.notifications.cancelReason'), text: reason ?? text('server.notifications.cancelNotStated') }] : []),
            ...(cancellation.afterMove ? [{ label: null, text: text('server.notifications.cancelAfterMove') }] : []),
        ],
        bookAgainUrl: null,
    };
}

/** The master's request, as booking_cancel_request_notice gives it. */
export type CancelRequestNotice = { staff_name: string | null; reason_code: string | null; reason_text: string | null };

/** What «Мастер не сможет принять» tells the managers, and the refusal the master: nothing here is for the client. */
export function cancelRequestParts(notice: CancelRequestNotice | null | undefined, type: CancelRequestEventType, locale: NotificationLocale): CancellationParts {
    const text = (key: NotificationTextKey) => notificationText(locale, key);
    if (type === 'cancel_request_declined') return { title: null, lines: [{ label: null, text: text('server.notifications.cancelRequestDeclinedHint') }], bookAgainUrl: null };
    const code = notice?.reason_code;
    const reason = !code ? null : code === 'other' ? notice.reason_text
        // The title already says the master cannot: their own words, not «Причина: мастер не сможет принять».
        : code === 'master_unavailable' ? text('server.notifications.cancelRequestBusy') : text(`server.notifications.cancelReason.${code}` as NotificationTextKey);
    return {
        title: null,
        lines: [
            ...(notice?.staff_name ? [{ label: text('server.notifications.cancelRequestWho'), text: notice.staff_name }] : []),
            { label: text('server.notifications.cancelReason'), text: reason ?? text('server.notifications.cancelNotStated') },
            { label: null, text: text('server.notifications.cancelRequestHint') },
        ],
        bookAgainUrl: null,
    };
}
