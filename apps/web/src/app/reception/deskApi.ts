import { PAGE_HEADER, VISIT_HEADER, type DeskScreen, type DoorAnswer } from '@/lib/reception/doorTypes';
import { UNLOCK_HEADER } from '@/lib/reception/screenTypes';

/**
 * How long the page waits. A read: 10 seconds, half of the 20 between two polls, so that reads never pile up and a dead one is known before the next.
 * A command: 15 seconds; the server itself waits 5 for a lock, and a cold start needs a few more.
 */
export const READ_LIMIT_MS = 10_000;
export const COMMAND_LIMIT_MS = 15_000;

/**
 * fetch with the limit. The limit also covers the body: the signal stays with the answer. An abort by the caller and one by the limit look the same:
 * nothing is known about what the server did.
 */
export const plainFetch: typeof fetch = (input, init) => {
    const stop = new AbortController();
    const gone = new Promise<never>((_resolve, reject) => {
        stop.signal.addEventListener('abort', () => reject(new DOMException('No answer in time', 'AbortError')), { once: true });
    });
    // Whoever loses the race is not an unhandled error.
    gone.catch(() => undefined);
    if (init?.signal?.aborted) stop.abort();
    init?.signal?.addEventListener('abort', () => stop.abort(), { once: true });
    setTimeout(() => stop.abort(), (init?.method ?? 'GET') === 'GET' ? READ_LIMIT_MS : COMMAND_LIMIT_MS);
    return Promise.race([fetch(input, { ...init, signal: stop.signal }), gone]);
};

/** How the page of the shared tablet talks to /api/reception. The key is in a cookie the page cannot read; the open screen is a number in memory. */
export type DeskAnswer<T> = { ok: true; data: T } | { ok: false; status: number; code: string | null; message: string | null; details: { until?: string; left?: number } | null };

/** Never throws: no connection is an answer with status 0. */
export async function readDesk<T>(sent: Promise<Response>): Promise<DeskAnswer<T>> {
    try {
        const response = await sent;
        const body = await response.json().catch(() => null) as { ok?: boolean; data?: T; error?: string; message?: string; details?: { until?: string; left?: number } } | null;
        if (response.ok && body?.ok) return { ok: true, data: body.data as T };
        return { ok: false, status: response.status, code: body?.error ?? null, message: body?.message ?? null, details: body?.details ?? null };
    } catch {
        return { ok: false, status: 0, code: null, message: null, details: null };
    }
}

export const deskPost = <T,>(request: typeof fetch, path: string, body?: object, headers: Record<string, string> = {}) =>
    readDesk<T>(request(`/api/reception${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body ?? {}) }));
export const deskGet = <T,>(request: typeof fetch, path: string, signal?: AbortSignal) => readDesk<T>(request(`/api/reception${path}`, { cache: 'no-store', signal }));

/** A command without an answer of the server itself (none came, or only a gateway spoke): it may have been done, so it is never called failed. */
export const isUnknown = (answer: DeskAnswer<unknown>): boolean => !answer.ok && (answer.status === 0 || (answer.status >= 500 && answer.code === null));

export type Why = 'now' | 'wake' | 'tick';
/**
 * One read at a time, the last one asked wins. `tick` leaves a read that is still under way alone; `wake` (the computer is back) replaces it, because
 * what was sent before a sleep is usually dead; `now` always asks anew. Null: not asked, or replaced by a later one. By the clock, not by timers:
 * those stand still in a sleep.
 */
export function oneAtATime(limit = READ_LIMIT_MS) {
    let flight: { began: number; stop: AbortController } | null = null;
    return {
        async ask<T>(read: (signal: AbortSignal) => Promise<T>, why: Why): Promise<T | null> {
            const age = flight ? Date.now() - flight.began : Infinity;
            if ((why === 'tick' && age < limit) || (why === 'wake' && age < 1_000)) return null;
            flight?.stop.abort();
            const mine = { began: Date.now(), stop: new AbortController() };
            flight = mine;
            const answer = await read(mine.stop.signal);
            if (flight !== mine) return null;
            flight = null;
            return answer;
        },
        stop() { flight?.stop.abort(); flight = null; },
    };
}

const COMEBACKS = ['online', 'focus', 'pageshow'] as const;
/** The moments at which a computer comes back: woken, looked at again, on the network again. */
export function onComeback(run: () => void): () => void {
    const look = () => { if (document.visibilityState === 'visible') run(); };
    document.addEventListener('visibilitychange', look);
    COMEBACKS.forEach((name) => window.addEventListener(name, look));
    return () => {
        document.removeEventListener('visibilitychange', look);
        COMEBACKS.forEach((name) => window.removeEventListener(name, look));
    };
}

/** «Has anybody opened me?», asked by the page that shows the QR (door.ts). */
export const askDoor = (page: string, question: object, signal: AbortSignal) =>
    deskPost<DoorAnswer>((input, init) => plainFetch(input, { ...init, signal }), '/door', question, { [PAGE_HEADER]: page });

/** The codes after which this screen is over: the person's time is up, or the tablet itself is no longer let in. */
const GONE: ReadonlySet<string> = new Set(['desk_locked', 'desk_visit_over', 'desk_disconnected', 'desk_blocked', 'desk_off', 'desk_unavailable']);
/** The number of the screen goes in a header of its own, so that a client's screen can never pass for the one of the team. */
const SCREENS: Readonly<Record<DeskScreen, { header: string; close: string }>> = { work: { header: UNLOCK_HEADER, close: '/lock' }, client: { header: VISIT_HEADER, close: '/visit/close' } };

export type OpenedScreen = { request: typeof fetch; lock: () => void };
const LOCK_AGAIN_MS = 5_000;

/**
 * The requests of one open screen. They say who opened it, and tell the page once when the server has closed it. After `lock` a late answer says
 * nothing: by then the next person may have opened the tablet.
 */
export function openScreen(as: DeskScreen, id: string, onGone: (code: string) => void): OpenedScreen {
    let over = false;
    const request: typeof fetch = async (input, init) => {
        const response = await plainFetch(input, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), [SCREENS[as].header]: id } });
        if ([401, 403, 423, 503].includes(response.status)) {
            const body = await response.clone().json().catch(() => null) as { error?: string } | null;
            if (!over && body?.error && GONE.has(body.error)) { over = true; onGone(body.error); }
        }
        return response;
    };
    const lock = () => {
        if (over) return;
        over = true;
        // The page does not wait for the answer: the screen is empty at once, with or without a connection. Said again after a lost answer, else the next
        // person hears for a while that the tablet is busy.
        const say = (again: number) => void deskPost((input, init) => request(input, { ...init, keepalive: true }), SCREENS[as].close)
            .then((answer) => { if (again > 0 && isUnknown(answer)) setTimeout(() => say(again - 1), LOCK_AGAIN_MS); });
        say(3);
    };
    return { request, lock };
}

/** A number for a command that must not run twice: the same form sent again keeps it. In memory only, so nothing of a client stays on the tablet. */
export function requestIds() {
    let last: { form: string; id: string } | null = null;
    return (form: object): string => {
        const key = JSON.stringify(form);
        if (last?.form !== key) last = { form: key, id: crypto.randomUUID() };
        return last.id;
    };
}
