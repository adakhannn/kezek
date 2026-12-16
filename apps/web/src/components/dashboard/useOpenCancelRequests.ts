'use client';

import type { BookingCancelRequestRowDto } from '@shared-client/types';
import { useEffect, useState } from 'react';

/**
 * The open «Не смогу принять» requests of a business (GET /api/bookings/cancel-requests): all of them for a manager, the
 * master's own for a master. Read again when the tab comes back. A failed read keeps what is shown: the same requests
 * are in the messages and on the booking itself.
 */
export function useOpenCancelRequests(bizId: string): BookingCancelRequestRowDto[] {
    const [requests, setRequests] = useState<BookingCancelRequestRowDto[]>([]);
    useEffect(() => {
        let active = true;
        const load = async () => {
            try {
                const response = await fetch(`/api/bookings/cancel-requests?biz_id=${encodeURIComponent(bizId)}`, { cache: 'no-store' });
                const json = (await response.json()) as { ok?: boolean; requests?: BookingCancelRequestRowDto[] };
                if (active && response.ok && json.ok && Array.isArray(json.requests)) setRequests(json.requests);
            } catch {
                // Offline: the next return to the tab reads it.
            }
        };
        const onVisible = () => { if (document.visibilityState === 'visible') void load(); };
        void load();
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            active = false;
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [bizId]);
    return requests;
}
