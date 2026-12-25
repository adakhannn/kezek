'use client';

import type { DeskDay } from '@shared-client/reception';
import { useCallback, useEffect, useState } from 'react';

const POLL_MS = 30_000;
const GIVE_UP_MS = 15_000;

async function readDay(branch: string, wanted: string | null): Promise<DeskDay | null> {
    try {
        const query = new URLSearchParams({ branch_id: branch, ...(wanted ? { day: wanted } : {}) });
        const response = await fetch(`/api/dashboard/reception/day?${query}`, { cache: 'no-store', signal: AbortSignal.timeout(GIVE_UP_MS) });
        const payload = await response.json().catch(() => null) as { ok?: boolean; data?: DeskDay } | null;
        return response.ok && payload?.ok ? payload.data ?? null : null;
    } catch {
        return null;
    }
}

/**
 * The day of one branch: the first one comes with the page, the others are asked for. Today is asked again every 30 seconds while the page is on the screen; a past
 * day does not change by itself. `wanted`: null is today, as the salon has it.
 */
export function useDeskDay(branch: string, wanted: string | null, given: DeskDay | null) {
    const key = `${branch}:${wanted ?? ''}`;
    const [answer, setAnswer] = useState(given ? { key, day: given } : null);
    const [failed, setFailed] = useState<string | null>(given ? null : key);
    const [again, setAgain] = useState(0);
    const day = answer?.key === key ? answer.day : null;
    const missing = day === null;

    useEffect(() => {
        let gone = false;
        const load = async () => {
            const next = await readDay(branch, wanted);
            if (gone) return;
            setFailed(next ? null : key);
            if (next) setAnswer({ key, day: next });
        };
        const look = () => { if (document.visibilityState === 'visible') void load(); };
        const first = missing ? setTimeout(() => void load(), 0) : undefined;
        const timer = wanted ? undefined : setInterval(look, POLL_MS);
        if (!wanted) document.addEventListener('visibilitychange', look);
        return () => {
            gone = true;
            clearTimeout(first);
            clearInterval(timer);
            document.removeEventListener('visibilitychange', look);
        };
    }, [branch, wanted, key, missing, again]);

    /** `late`: the last question got no answer, what is shown is older. `failed`: there is nothing to show. */
    return { day, late: failed === key && !missing, failed: failed === key && missing, retry: useCallback(() => { setFailed(null); setAgain((times) => times + 1); }, []) };
}
