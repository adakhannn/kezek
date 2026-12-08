'use client';

import { useEffect, useState } from 'react';

import type { WorkLocation } from '../bookingSelection';

import { logWarn } from '@/lib/log';
import { loadWorkLocationSnapshot } from '@/lib/scheduling/locationsClient';

export type WindowLocations = { locations: WorkLocation[]; complete: boolean };

/**
 * Where masters work on the days of the day strip (GET /api/public/work-locations), read once for
 * the whole window: the service and master steps offer visiting masters, the time step marks days
 * off. A failed read is not fatal: masters of the branch are still offered and no day is marked.
 */
export function useBookingWindowLocations(bizId: string, fromDay: string, toDay: string) {
    const key = `${bizId}|${fromDay}|${toDay}`;
    const enabled = !!bizId && !!fromDay && !!toDay;
    const [snapshot, setSnapshot] = useState<{ key: string; answer: WindowLocations | null } | null>(null);

    useEffect(() => {
        if (!enabled) return;
        let ignore = false;
        loadWorkLocationSnapshot(bizId, fromDay, toDay)
            .then((answer) => {
                if (!ignore) setSnapshot({ key, answer });
            })
            .catch((error) => {
                logWarn('Booking', 'Work locations for the day strip failed to load', error);
                if (!ignore) setSnapshot({ key, answer: null });
            });
        return () => {
            ignore = true;
        };
    }, [bizId, fromDay, toDay, enabled, key]);

    const current = enabled && snapshot?.key === key ? snapshot : null;
    return { answer: current?.answer ?? null, loading: enabled && current === null };
}
