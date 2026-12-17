'use client';

import type { CancelReason } from '@core-domain/booking';
import { useCallback, useEffect, useRef, useState } from 'react';

import { parseQueueBoard, type QueueAction, type QueueBoard, type QueueCommandAnswer } from './walkInQueueModel';

/** Docs §8: the queue screens poll every 15 s while visible, and right after every action. */
export const QUEUE_POLL_MS = 15_000;

export type QueueAddInput = {
    branch_id: string;
    staff_id: string | null;
    service_ids: string[];
    client_id?: string | null;
    client_name?: string | null;
    client_phone?: string | null;
    client_email?: string | null;
};

/** `unknown`: no answer of the server itself came, so the command may have been done. Said only by the shared laptop. */
type ApiAnswer<T> = { ok: true; data: T } | { ok: false; message: string | null; unknown?: boolean };

async function readAnswer<T>(response: Response): Promise<ApiAnswer<T>> {
    const payload = await response.json().catch(() => null) as { ok?: boolean; data?: T; message?: unknown } | null;
    if (response.ok && payload?.ok) return { ok: true, data: payload.data as T };
    return { ok: false, message: typeof payload?.message === 'string' ? payload.message : null, ...(response.status >= 500 && !payload ? { unknown: true } : {}) };
}

function newRequestId(): string {
    return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (Number(c) ^ (Math.random() * 16) >> (Number(c) / 4)).toString(16));
}

type QueueApi = '/api/dashboard/queue' | '/api/administrator/queue' | '/api/reception/queue';
/** The browser's fetch, found at the time of the call. */
const browserFetch: typeof fetch = (input, init) => fetch(input, init);

/**
 * The reception's live queue of one branch: the board (GET /api/dashboard/queue, or /api/administrator/queue), polled while the tab is
 * visible, and the commands. A failed poll keeps the last board on screen with an error. The shared laptop (/api/reception/queue) sends
 * with a `request` of its own, and its branch is the laptop's: the server is not told one.
 */
export function useWalkInQueue(branchId: string | null, api: QueueApi = '/api/dashboard/queue', request: typeof fetch = browserFetch) {
    const [board, setBoard] = useState<QueueBoard | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(false);
    const [updatedAt, setUpdatedAt] = useState<number | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const laptop = api === '/api/reception/queue';
    // After an unknown outcome «Позвать следующего» once more could call a second client: the buttons wait for a board asked after it.
    const [unsure, setUnsure] = useState(false);
    const unsureFrom = useRef(0);
    const asked = useRef(0);
    const applied = useRef(0);
    const branchRef = useRef(branchId);
    branchRef.current = branchId;

    const load = useCallback(async () => {
        const branch = branchRef.current;
        if (!branch) return;
        const turn = ++asked.current;
        const at = Date.now();
        setLoading(true);
        try {
            const response = await request(api === '/api/reception/queue' ? api : `${api}?branch_id=${encodeURIComponent(branch)}`, { cache: 'no-store' });
            const answer = await readAnswer<unknown>(response);
            // An older answer never takes the place of a newer one.
            if (branch !== branchRef.current || turn < applied.current) return;
            applied.current = turn;
            const parsed = answer.ok ? parseQueueBoard(answer.data) : null;
            if (!parsed) {
                setError(true);
                return;
            }
            setBoard(parsed);
            setError(false);
            setUpdatedAt(at);
            if (turn > unsureFrom.current) setUnsure(false);
        } catch {
            if (branch === branchRef.current && turn >= applied.current) setError(true);
        } finally {
            if (branch === branchRef.current) setLoading(false);
        }
    }, [api, request]);

    useEffect(() => {
        setBoard(null);
        setError(false);
        if (!branchId) return undefined;
        void load();
        const timer = setInterval(() => {
            if (typeof document === 'undefined' || document.visibilityState === 'visible') void load();
        }, QUEUE_POLL_MS);
        const onVisible = () => {
            if (document.visibilityState === 'visible') void load();
        };
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('online', onVisible);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('online', onVisible);
        };
    }, [branchId, load]);

    const lost = useCallback((waits: boolean) => {
        if (!laptop) return { ok: false as const, message: null };
        if (waits) { unsureFrom.current = asked.current; setUnsure(true); }
        return { ok: false as const, message: null, unknown: true };
    }, [laptop]);

    /** One command; the board is reloaded after it whatever the answer. */
    const command = useCallback(async (key: string, url: string, body: object = {}): Promise<ApiAnswer<QueueCommandAnswer>> => {
        setBusy(key);
        try {
            const response = await request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
            const answer = await readAnswer<QueueCommandAnswer>(response);
            return !answer.ok && answer.unknown ? lost(true) : answer;
        } catch {
            return lost(true);
        } finally {
            setBusy(null);
            void load();
        }
    }, [load, lost, request]);

    /** `reason`: «Убрать» cancels the client's booking, and the server asks why. */
    const act = useCallback((entryId: string, action: QueueAction, reason?: CancelReason) =>
        command(`${entryId}:${action}`, `${api}/${encodeURIComponent(entryId)}/${action}`, reason), [api, command]);

    const callNext = useCallback((staffId: string) =>
        command(`${staffId}:next`, `${api}/staff/${encodeURIComponent(staffId)}/call-next`), [api, command]);

    /** Adds a ticket. The same request id is reused when the caller retries the same form. */
    const add = useCallback(async (input: QueueAddInput, requestId: string = newRequestId()) => {
        setBusy('add');
        try {
            const { branch_id, ...ticket } = input;
            const response = await request(api, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'Idempotency-Key': requestId },
                body: JSON.stringify(api === '/api/reception/queue' ? ticket : { branch_id, ...ticket }),
            });
            const answer = await readAnswer<{ entry: QueueCommandAnswer['entry']; replayed: boolean }>(response);
            return !answer.ok && answer.unknown ? lost(false) : answer;
        } catch {
            // The same form keeps its number, so it is safe to send again.
            return lost(false);
        } finally {
            setBusy(null);
            void load();
        }
    }, [api, load, lost, request]);

    return { board, loading, error, updatedAt, busy, unsure, reload: load, act, callNext, add, newRequestId };
}
