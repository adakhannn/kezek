import { withLocaleHeader } from '../../i18n/locale';
import { getMobileApiUrl } from '../apiUrl';
import { logWarn } from '../log';
import { supabase } from '../supabase';
import { parseSseFrames, type AssistantSseEvent } from './sse';

/**
 * POST to an SSE route of the web API and hand each frame over as it arrives.
 *
 * React Native's `fetch` has no streaming body, so this uses XMLHttpRequest: with an `onprogress` handler React
 * Native delivers the text response incrementally (`responseText` grows while the request is open) on Android and iOS
 * alike, with no native module beyond the app's current build. The new part of `responseText` goes through the same
 * frame parser as the website. The request carries the app's Bearer token and `X-Kezek-Locale` like `apiRequest`.
 *
 * Result:
 *   stream  — the answer was an event stream; `finished` is whether a `done` or `error` frame came (a stream that
 *             ends without one was cut: the caller shows it as interrupted);
 *   http    — a JSON answer instead (4xx/5xx before the stream: quota, limits, auth), with its status and body;
 *   network — no answer (offline, DNS, the connection dropped before any status);
 *   aborted — the caller's signal stopped it.
 *
 * Idle watchdog: when no byte arrives for `idleMs` (90 s; every progress event restarts it) the request is aborted and
 * the result is `stream` with `finished: false`, so a hung connection ends as «interrupted» instead of a spinner
 * forever. Once the result is settled (or the signal aborted) no further frame reaches `onFrame`.
 */
export const SSE_IDLE_MS = 90_000;

export type SseResult =
    | { kind: 'stream'; finished: boolean }
    | { kind: 'http'; status: number; body: SseErrorBody | null }
    | { kind: 'network' }
    | { kind: 'aborted' };

export type SseErrorBody = {
    error?: string;
    message?: string;
    details?: Record<string, unknown> | null;
};

export type SseRequest = {
    /** `/api/...` on the web API. */
    path: string;
    body: unknown;
    headers?: Record<string, string>;
    onFrame: (frame: AssistantSseEvent) => void;
    signal?: AbortSignal;
    /** The idle watchdog (tests shorten it). */
    idleMs?: number;
};

async function bearerToken(): Promise<string | null> {
    try {
        const { data } = await supabase.auth.getSession();
        return data.session?.access_token ?? null;
    } catch (error) {
        logWarn('streamSse', 'Failed to read the session token', error);
        return null;
    }
}

function parseJson(text: string): SseErrorBody | null {
    try {
        const value = JSON.parse(text) as unknown;
        return value && typeof value === 'object' ? (value as SseErrorBody) : null;
    } catch {
        return null;
    }
}

export async function postSse(request: SseRequest): Promise<SseResult> {
    if (request.signal?.aborted) return { kind: 'aborted' };
    const token = await bearerToken();
    if (request.signal?.aborted) return { kind: 'aborted' };

    return new Promise<SseResult>((resolve) => {
        const xhr = new XMLHttpRequest();
        let seen = 0;
        let buffer = '';
        let finished = false;
        let settled = false;
        let isStream: boolean | null = null;
        let idleTimer: ReturnType<typeof setTimeout> | null = null;

        const settle = (result: SseResult) => {
            if (settled) return;
            settled = true;
            if (idleTimer) clearTimeout(idleTimer);
            idleTimer = null;
            request.signal?.removeEventListener('abort', onAbort);
            resolve(result);
        };
        /** (Re)starts the idle watchdog: no byte for idleMs → abort, and the answer counts as cut off. */
        const touch = () => {
            if (settled) return;
            if (idleTimer) clearTimeout(idleTimer);
            idleTimer = setTimeout(() => {
                if (settled) return;
                if (streamAnswer()) drain(true);
                settle({ kind: 'stream', finished: false });
                xhr.abort();
            }, request.idleMs ?? SSE_IDLE_MS);
        };
        const onAbort = () => {
            xhr.abort();
            settle({ kind: 'aborted' });
        };

        /** Whether this answer is the event stream (status 200 with text/event-stream); decided once headers are in. */
        const streamAnswer = (): boolean => {
            if (isStream === null && xhr.readyState >= 2 && xhr.status > 0) {
                const type = xhr.getResponseHeader('content-type') ?? '';
                isStream = xhr.status >= 200 && xhr.status < 300 && type.includes('text/event-stream');
            }
            return isStream === true;
        };

        const drain = (flush: boolean) => {
            if (settled || !streamAnswer()) return;
            const text = xhr.responseText ?? '';
            if (text.length > seen) {
                buffer += text.slice(seen);
                seen = text.length;
            }
            if (flush) buffer += '\n\n';
            const parsed = parseSseFrames(buffer);
            buffer = parsed.rest;
            for (const frame of parsed.frames) {
                // Stopped meanwhile (the person pressed «Остановить», the screen closed): nothing more is shown.
                if (request.signal?.aborted) return;
                if (frame.event === 'done' || frame.event === 'error') finished = true;
                request.onFrame(frame);
            }
        };

        xhr.onprogress = () => {
            touch();
            drain(false);
        };
        xhr.onreadystatechange = () => {
            if (xhr.readyState >= 2 && xhr.readyState < 4) touch();
            if (xhr.readyState === 3) drain(false);
        };
        xhr.onload = () => {
            if (settled) return;
            if (streamAnswer()) {
                drain(true);
                settle({ kind: 'stream', finished });
                return;
            }
            settle({ kind: 'http', status: xhr.status, body: parseJson(xhr.responseText ?? '') });
        };
        xhr.onerror = () => {
            if (streamAnswer()) {
                // The connection dropped mid-answer: what arrived is kept, the rest is «interrupted».
                drain(true);
                settle({ kind: 'stream', finished });
                return;
            }
            settle({ kind: 'network' });
        };
        xhr.onabort = () => settle({ kind: 'aborted' });
        xhr.ontimeout = () => settle({ kind: 'network' });

        request.signal?.addEventListener('abort', onAbort);
        xhr.open('POST', `${getMobileApiUrl()}${request.path}`);
        const headers = withLocaleHeader({
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            ...(request.headers ?? {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        });
        for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
        xhr.send(JSON.stringify(request.body));
        touch();
    });
}
