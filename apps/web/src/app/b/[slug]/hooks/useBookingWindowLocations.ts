'use client';

import { useEffect, useState } from 'react';

import type { WorkLocation } from '../bookingSelection';

import { logWarn } from '@/lib/log';
import { loadWorkLocationSnapshot } from '@/lib/scheduling/locationsClient';

export type WindowLocations = { locations: WorkLocation[]; complete: boolean };
type Snapshot = { bizId: string; toDay: string; answer: WindowLocations | null };

/**
 * Where masters work on the days of the day strip (GET /api/public/work-locations), read once for
 * the whole window: the service and master steps offer visiting masters, the time step marks days
 * off. A failed read is not fatal: masters of the branch are still offered and no day is marked. When the
 * strip grows, the former answer stays until the longer one comes; `until` is the last day it knows.
 */
export function useBookingWindowLocations(bizId: string, fromDay: string, toDay: string) {
    const enabled = !!bizId && !!fromDay && !!toDay;
    const [snapshot, setSnapshot] = useState<Snapshot | null>(null);

    useEffect(() => {
        if (!enabled) return;
        let ignore = false;
        loadWorkLocationSnapshot(bizId, fromDay, toDay)
            .then((answer) => {
                if (!ignore) setSnapshot({ bizId, toDay, answer });
            })
            .catch((error) => {
                logWarn('Booking', 'Work locations for the day strip failed to load', error);
                if (!ignore) setSnapshot((former) => (former?.bizId === bizId && former.answer ? former : { bizId, toDay, answer: null }));
            });
        return () => {
            ignore = true;
        };
    }, [bizId, fromDay, toDay, enabled]);

    const current = enabled && snapshot?.bizId === bizId ? snapshot : null;
    return { answer: current?.answer ?? null, until: current?.toDay ?? null, loading: enabled && current === null };
}
