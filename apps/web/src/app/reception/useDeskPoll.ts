'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { deskGet, type DeskAnswer } from './deskApi';

export const POLL_MS = 20_000;
type State<T> = { path: string; data: T | null; at: number | null; failure: Extract<DeskAnswer<T>, { ok: false }> | null };

/**
 * One screen of the desk, read again every 20 seconds while it is visible. What was read last stays when there is no connection, with its time; a read
 * never keeps the screen open on the server.
 */
export function useDeskPoll<T>(request: typeof fetch, path: string): State<T> & { reload: () => Promise<void> } {
    const [state, setState] = useState<State<T>>({ path, data: null, at: null, failure: null });
    const current = useRef(path);
    useEffect(() => { current.current = path; }, [path]);
    const reload = useCallback(async () => {
        const asked = path;
        const answer = await deskGet<T>(request, asked);
        if (current.current !== asked) return;
        setState((before) => answer.ok ? { path: asked, data: answer.data, at: Date.now(), failure: null }
            : { path: asked, data: before.path === asked ? before.data : null, at: before.path === asked ? before.at : null, failure: answer });
    }, [path, request]);
    useEffect(() => {
        const first = setTimeout(() => void reload(), 0);
        const poll = () => { if (document.visibilityState === 'visible') void reload(); };
        const timer = setInterval(poll, POLL_MS);
        document.addEventListener('visibilitychange', poll);
        window.addEventListener('online', poll);
        return () => { clearTimeout(first); clearInterval(timer); document.removeEventListener('visibilitychange', poll); window.removeEventListener('online', poll); };
    }, [reload]);
    return state.path === path ? { ...state, reload } : { path, data: null, at: null, failure: null, reload };
}
