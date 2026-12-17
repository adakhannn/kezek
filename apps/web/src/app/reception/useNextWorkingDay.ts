'use client';

import { useEffect, useState } from 'react';

import { deskGet, plainFetch } from './deskApi';

import { shiftDay } from '@/lib/administrator/deskDay';
import type { LockedDay } from '@/lib/reception/screenTypes';

const AHEAD = 7;

/** The first day within a week after `day` on which somebody works at this branch; asked a day at a time, once, and only when it is needed. */
export function useNextWorkingDay(needed: boolean, day: string, today: string): string | null {
    const [found, setFound] = useState<{ after: string; day: string | null } | null>(null);
    const from = day < today ? shiftDay(today, -1) : day;
    const known = found?.after === from;
    useEffect(() => {
        if (!needed || known) return undefined;
        const stop = new AbortController();
        void (async () => {
            for (let ahead = 1; ahead <= AHEAD; ahead += 1) {
                const next = shiftDay(from, ahead);
                const answer = await deskGet<LockedDay>(plainFetch, `/day?day=${next}`, stop.signal);
                // Only a hint: without an answer there is none.
                if (stop.signal.aborted || !answer.ok) return;
                if (!answer.data.closed && answer.data.staff.some(({ hours }) => hours.length > 0)) return setFound({ after: from, day: next });
            }
            setFound({ after: from, day: null });
        })();
        return () => stop.abort();
    }, [needed, known, from]);
    return known ? found.day : null;
}
