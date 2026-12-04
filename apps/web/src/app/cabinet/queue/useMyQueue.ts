'use client';

import { useCallback, useEffect, useState } from 'react';

import { CLIENT_QUEUE_POLL_MS, parseMyQueue, type ClientQueueEntry } from '@/lib/walkInQueue/clientQueueModel';

/**
 * The client's tickets (GET /api/queue/my): the active one and those closed in the last 30 minutes. With
 * `poll` it reloads every 15 s while the tab is visible and when it becomes visible again (docs §8).
 */
export function useMyQueue({ poll }: { poll: boolean }) {
    const [items, setItems] = useState<ClientQueueEntry[] | null>(null);
    const [error, setError] = useState(false);

    const load = useCallback(async () => {
        try {
            const response = await fetch('/api/queue/my', { cache: 'no-store' });
            const payload = await response.json().catch(() => null) as { ok?: boolean; data?: unknown } | null;
            if (!response.ok || !payload?.ok) {
                setError(true);
                return;
            }
            setItems(parseMyQueue(payload.data));
            setError(false);
        } catch {
            setError(true);
        }
    }, []);

    useEffect(() => {
        // The first read right after mount (outside the effect body, so it is not a synchronous state update).
        const first = setTimeout(() => void load(), 0);
        if (!poll) return () => clearTimeout(first);
        const timer = setInterval(() => {
            if (document.visibilityState === 'visible') void load();
        }, CLIENT_QUEUE_POLL_MS);
        const onVisible = () => {
            if (document.visibilityState === 'visible') void load();
        };
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            clearTimeout(first);
            clearInterval(timer);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [load, poll]);

    return { items, error, reload: load };
}
