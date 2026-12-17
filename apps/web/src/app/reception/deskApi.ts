import { UNLOCK_HEADER } from '@/lib/reception/screenTypes';

/** How the page of the shared laptop talks to /api/reception. The key is in a cookie the page cannot read; the open screen is a number in memory. */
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
export const deskGet = <T,>(request: typeof fetch, path: string) => readDesk<T>(request(`/api/reception${path}`, { cache: 'no-store' }));
export const plainFetch: typeof fetch = (input, init) => fetch(input, init);

/** The codes after which this screen is over: the person's time is up, or the laptop itself is no longer let in. */
const GONE: ReadonlySet<string> = new Set(['desk_locked', 'desk_disconnected', 'desk_blocked', 'desk_off', 'desk_unavailable']);

export type OpenDesk = { request: typeof fetch; lock: () => void };

/**
 * The requests of one open screen. They say who opened it, and tell the page once when the server has closed it. After `lock` a late answer says
 * nothing: by then the next person may have opened the desk.
 */
export function openDesk(unlock: string, onGone: (code: string) => void): OpenDesk {
    let over = false;
    const request: typeof fetch = async (input, init) => {
        const response = await fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), [UNLOCK_HEADER]: unlock } });
        if ([401, 403, 423, 503].includes(response.status)) {
            const body = await response.clone().json().catch(() => null) as { error?: string } | null;
            if (!over && body?.error && GONE.has(body.error)) { over = true; onGone(body.error); }
        }
        return response;
    };
    const lock = () => {
        if (over) return;
        over = true;
        // The page does not wait for the answer: the screen is empty at once, with or without a connection.
        void deskPost((input, init) => request(input, { ...init, keepalive: true }), '/lock');
    };
    return { request, lock };
}

/** A number for a command that must not run twice: the same form sent again keeps it. In memory only, so nothing of a client stays on the laptop. */
export function requestIds() {
    let last: { form: string; id: string } | null = null;
    return (form: object): string => {
        const key = JSON.stringify(form);
        if (last?.form !== key) last = { form: key, id: crypto.randomUUID() };
        return last.id;
    };
}
