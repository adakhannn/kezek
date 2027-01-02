import type { StaffDayAhead } from '@shared-client/queueBoard';

import { translatePlural, type Translate } from '../../i18n';
import { formatTime } from '../../utils/format';

/**
 * What closing the shift of today means for the clients: nobody new books for today, the queue ends, the bookings by time stay.
 * `whose`: the master closes the own shift, or the owner the shift of a master.
 */
export function shiftCloseNotes(ahead: StaffDayAhead, t: Translate, timezone: string | null | undefined, whose: 'own' | 'master'): string {
    return [
        ahead.serving ? t('queue.shiftClose.serving') : null,
        t(whose === 'own' ? 'queue.shiftClose.online' : 'queue.shiftClose.onlineMaster'),
        ahead.unknown ? t('queue.shiftClose.unknown') : null,
        ahead.waiting ? translatePlural(t, 'queue.shiftClose.message', ahead.waiting) : null,
        ahead.nextAt ? translatePlural(t, 'queue.shiftClose.booked', ahead.booked, { time: formatTime(ahead.nextAt, timezone) }) : null,
    ].filter(Boolean).join('\n\n');
}
