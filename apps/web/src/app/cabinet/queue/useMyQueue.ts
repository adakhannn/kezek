'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { CLIENT_QUEUE_POLL_MS, isActiveEntry, parseMyQueue, type ClientQueueEntry } from '@/lib/walkInQueue/clientQueueModel';

/**
 * The client's tickets (GET /api/queue/my): the active one and those closed in the last 30 minutes. With
 * `poll` it reloads every 15 s while the tab is visible and when it becomes visible again (docs §8); `'active'`
 * does so only while there is a ticket to follow.
 */
export function useMyQueue({ poll }: { poll: boolean | 'active' }) {
    const [items, setItems] = useState<ClientQueueEntry[] | null>(null);
    const [error, setError] = useState(false);
    const queued = useRef(true);

    const load = useCallback(async () => {
        try {
            const response = await fetch('/api/queue/my', { cache: 'no-store' });
            const payload = await response.json().catch(() => null) as { ok?: boolean; data?: unknown } | null;
            if (!response.ok || !payload?.ok) {
                setError(true);
                return;
            }
            const next = parseMyQueue(payload.data);
            queued.current = next.some(isActiveEntry);
            setItems(next);
            setError(false);
        } catch {
            setError(true);
        }
    }, []);

    useEffect(() => {
        // The first read right after mount (outside the effect body, so it is not a synchronous state update).
        const first = setTimeout(() => void load(), 0);
        if (!poll) return () => clearTimeout(first);
        const reload = () => {
            if (document.visibilityState === 'visible' && (poll === true || queued.current)) void load();
        };
        const timer = setInterval(reload, CLIENT_QUEUE_POLL_MS);
        document.addEventListener('visibilitychange', reload);
        return () => {
            clearTimeout(first);
            clearInterval(timer);
            document.removeEventListener('visibilitychange', reload);
        };
    }, [load, poll]);

    return { items, error, reload: load };
}
