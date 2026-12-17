'use client';

import { NOTHING_TO_DECIDE, readBookingsToDecide, type BookingsToDecide } from '@shared-client/scheduleConflicts';
import { useEffect, useState } from 'react';

const CHANGED = 'kezek:bookings-to-decide';

/** Called after days are closed or opened on this page: the red block shows it at once. */
export function refreshBookingsToDecide() {
    window.dispatchEvent(new Event(CHANGED));
}

/**
 * «Нужно решить» (GET /api/bookings/to-decide), of the business or of one master. Read again when the tab comes back:
 * a booking is moved or cancelled on its own page. A failed read keeps what is shown.
 */
export function useBookingsToDecide(bizId: string, staffId?: string): BookingsToDecide {
    const [list, setList] = useState<BookingsToDecide>(NOTHING_TO_DECIDE);
    useEffect(() => {
        let active = true;
        const load = async () => {
            try {
                const query = new URLSearchParams({ biz_id: bizId, ...(staffId ? { staff_id: staffId } : {}) });
                const response = await fetch(`/api/bookings/to-decide?${query.toString()}`, { cache: 'no-store' });
                const json = (await response.json()) as { ok?: boolean };
                if (active && response.ok && json.ok) setList(readBookingsToDecide(json));
            } catch {
                // Offline: the next return to the tab reads it.
            }
        };
        const onVisible = () => { if (document.visibilityState === 'visible') void load(); };
        const onChanged = () => void load();
        void load();
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener(CHANGED, onChanged);
        return () => {
            active = false;
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener(CHANGED, onChanged);
        };
    }, [bizId, staffId]);
    return list;
}
