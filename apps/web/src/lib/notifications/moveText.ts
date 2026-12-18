import { retiredRoleAsAdmin, type CancellationParts } from './cancellationText';
import { formatNotificationDateTime, notificationText, type NotificationLocale, type NotificationTextKey } from './notificationText';

import type { BookingMove } from '@/lib/bookingHistoryService';

/** Who reads the message about a move: each learns what it means for them. */
export type MoveAudience = 'client' | 'old_master' | 'new_master' | 'master' | 'manager';

/**
 * What a booking moved by the business says (docs/BOOKING_CANCELLATION.md): the message itself names the new time and
 * master, these lines say where it was, why, and what the client can do. Plain text: each channel escapes it itself.
 */
export function moveParts(move: BookingMove, timezone: string, locale: NotificationLocale, audience: MoveAudience): CancellationParts {
    const text = (key: NotificationTextKey, values?: Record<string, string>) => notificationText(locale, key, values);
    const time = move.old_start_at !== move.start_at;
    const asked = move.reason_code === 'client_asked';
    const was = [
        time ? formatNotificationDateTime(move.old_start_at, timezone, locale) : null,
        move.staff_changed && audience !== 'old_master' ? move.old_staff_name : null,
    ].filter(Boolean).join(', ');
    const reason = move.reason_code === 'other' ? move.reason_text
        : move.reason_code ? text(`server.notifications.cancelReason.${move.reason_code}` as NotificationTextKey) : null;
    const lines: CancellationParts['lines'] = was ? [{ label: text('server.notifications.moveWas'), text: was }] : [];

    if (audience === 'client') {
        if (asked) lines.push({ label: null, text: text('server.notifications.moveAsked') });
        else if (reason) lines.push({ label: text('server.notifications.cancelReason'), text: reason });
        lines.push({ label: null, text: text('server.notifications.moveRefuse') });
        return { title: text(asked ? 'server.notifications.titleMoveAsked' : time ? 'server.notifications.titleMoveClient' : 'server.notifications.titleMoveClientMaster'), lines, bookAgainUrl: null };
    }

    const role = text(`server.notifications.cancelActor.${retiredRoleAsAdmin(move.actorRole)}`);
    lines.push({ label: text('server.notifications.moveWho'), text: move.actorName ? text('server.notifications.cancelActor.named', { name: move.actorName, role }) : role });
    lines.push({ label: text('server.notifications.cancelReason'), text: reason ?? text('server.notifications.cancelNotStated') });
    if (move.clientTold && audience === 'manager') lines.push({ label: null, text: text('server.notifications.moveClientTold') });
    const title = audience === 'new_master' ? 'server.notifications.titleMoveNewMaster'
        : audience === 'old_master' ? 'server.notifications.titleMoveOldMaster'
            : time ? 'server.notifications.titleMoved' : 'server.notifications.titleMovedMaster';
    return { title: text(title), lines, bookAgainUrl: null };
}
