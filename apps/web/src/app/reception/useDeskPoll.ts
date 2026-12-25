'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { deskGet, oneAtATime, onComeback, READ_LIMIT_MS, type DeskAnswer, type Why } from './deskApi';

import { onActiveAgain, shouldPollNow } from '@/lib/userActivity';

export const POLL_MS = 20_000;
/** While the connection is alive nothing on the screen is older than one poll and one answer. Older is said aloud. */
export const STALE_MS = POLL_MS + READ_LIMIT_MS;
type Refused = Extract<DeskAnswer<unknown>, { ok: false }>;
type State<T> = { path: string; data: T | null; at: number | null; failure: Refused | null };
export type DeskPoll<T> = State<T> & { late: boolean; reload: () => Promise<DeskAnswer<T> | null> };

/** True when what was read at `at` is too old to be shown without a word. By the clock, so it is true right after a sleep. */
export function useLate(at: number | null, limit = STALE_MS): boolean {
    const [late, setLate] = useState(false);
    useEffect(() => {
        const look = () => setLate(at !== null && Date.now() - at > limit);
        const first = setTimeout(look, 0);
        const timer = setInterval(look, 1_000);
        const forget = onComeback(look);
        return () => { clearTimeout(first); clearInterval(timer); forget(); };
    }, [at, limit]);
    return late;
}

/**
 * One screen of the desk, read again every 20 seconds while it is visible and in use. What was read last stays when there is no connection, with its time; a read
 * never keeps the screen open on the server. `always`: also when nobody touches the tablet, for what the hall reads from a distance.
 */
export function useDeskPoll<T>(request: typeof fetch, path: string, { every = POLL_MS, always = false }: { every?: number; always?: boolean } = {}): DeskPoll<T> {
    const [state, setState] = useState<State<T>>({ path, data: null, at: null, failure: null });
    const [reads] = useState(() => oneAtATime());
    const late = useLate(state.path === path ? state.at : null, every + READ_LIMIT_MS);
    const current = useRef(path);
    useEffect(() => { current.current = path; }, [path]);
    const load = useCallback(async (why: Why) => {
        const asked = path;
        // As old as the question: what happened while the answer travelled is not in it.
        const at = Date.now();
        const answer = await reads.ask((signal) => deskGet<T>(request, asked, signal), why);
        if (!answer || current.current !== asked) return null;
        setState((before) => answer.ok ? { path: asked, data: answer.data, at, failure: null }
            : { path: asked, data: before.path === asked ? before.data : null, at: before.path === asked ? before.at : null, failure: answer });
        return answer;
    }, [path, reads, request]);
    useEffect(() => {
        const first = setTimeout(() => void load('now'), 0);
        // Hidden or untouched for 10 minutes: no reads (audit A4); the screen says how old its data is.
        const timer = setInterval(() => { if (always ? document.visibilityState === 'visible' : shouldPollNow()) void load('tick'); }, every);
        const forget = onComeback(() => void load('wake'));
        const back = onActiveAgain(() => void load('wake'));
        return () => { clearTimeout(first); clearInterval(timer); forget(); back(); };
    }, [load, every, always]);
    useEffect(() => () => reads.stop(), [reads]);
    const reload = useCallback(() => load('now'), [load]);
    return state.path === path ? { ...state, late, reload } : { path, data: null, at: null, failure: null, late: false, reload };
}
