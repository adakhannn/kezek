'use client';

import { useEffect, useState } from 'react';

import { parseQueueAvailability, type QueueAvailability } from '@/lib/walkInQueue/clientQueueModel';

/** Where the live queue takes people now (GET /api/queue/availability); null while it loads and after any failure: the page works without it. */
export function useQueueAvailability(bizId: string): QueueAvailability | null {
    const [availability, setAvailability] = useState<QueueAvailability | null>(null);
    useEffect(() => {
        let alive = true;
        Promise.resolve()
            .then(() => fetch(`/api/queue/availability?biz_id=${encodeURIComponent(bizId)}`, { cache: 'no-store' }))
            .then(async (response) => (response?.ok ? response.json() : null))
            .then((payload: { ok?: boolean; data?: unknown } | null) => {
                if (alive && payload?.ok) setAvailability(parseQueueAvailability(payload.data));
            })
            .catch(() => undefined);
        return () => { alive = false; };
    }, [bizId]);
    return availability;
}
