'use client';

import type { DeskScreen, PhoneState } from '@shared-client/reception';
import { watchPhone, type PhonePress, type PhoneRefusal, type PhoneView, type PhoneWatch } from '@shared-client/receptionPhone';
import { useCallback, useEffect, useRef, useState } from 'react';

const ROUTE = '/api/queue/desk';
const GIVE_UP_MS = 15_000;

type Answer<T> = { ok: true; data: T } | ({ ok: false } & PhoneRefusal);

async function send<T>(method: 'GET' | 'POST' | 'DELETE', url: string, body?: object): Promise<Answer<T>> {
    try {
        const response = await fetch(url, {
            method, cache: 'no-store', signal: AbortSignal.timeout(GIVE_UP_MS), ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
        });
        const payload = await response.json().catch(() => null) as { ok?: boolean; data?: T; error?: string; message?: string } | null;
        if (response.ok && payload?.ok) return { ok: true, data: payload.data as T };
        return { ok: false, code: payload?.error ?? null, message: payload?.message ?? null };
    } catch {
        return { ok: false, code: null, message: null };
    }
}

/** The phone of whoever stands at the tablet: what the tablet and the server say about this person, and the two presses. */
export function usePhone(code: string, given: PhoneState | null) {
    // What the server knew when it made the page; newer answers come through the questions of the page.
    const [first] = useState(given);
    const [view, setView] = useState<PhoneView>({ state: given, offline: false, pressed: false, missed: false });
    const watch = useRef<PhoneWatch | null>(null);

    useEffect(() => {
        const watching = watchPhone({
            first,
            ask: async () => {
                const answer = await send<PhoneState>('GET', `${ROUTE}?code=${encodeURIComponent(code)}`);
                return answer.ok ? answer.data : null;
            },
            visible: () => document.visibilityState === 'visible',
            onChange: setView,
        });
        watch.current = watching;
        const seen = () => (document.visibilityState === 'visible' ? watching.seen() : watching.hidden());
        document.addEventListener('visibilitychange', seen);
        window.addEventListener('online', seen);
        window.addEventListener('pointerdown', watching.touched);
        return () => {
            watching.stop();
            watch.current = null;
            document.removeEventListener('visibilitychange', seen);
            window.removeEventListener('online', seen);
            window.removeEventListener('pointerdown', watching.touched);
        };
    }, [code, first]);

    /** Opens the tablet; null: it is opening. */
    const press = useCallback(async (body: PhonePress): Promise<PhoneRefusal | null> => {
        const answer = await send<{ opened: DeskScreen }>('POST', ROUTE, { code, ...body });
        if (answer.ok) { watch.current?.pressed(body.as); return null; }
        // What has changed meanwhile, or a press whose answer was lost, is seen on the page itself.
        watch.current?.look();
        return { code: answer.code, message: answer.message };
    }, [code]);

    const close = useCallback(async (): Promise<PhoneRefusal | null> => {
        const answer = await send<{ closed: boolean }>('DELETE', ROUTE);
        if (answer.ok) { watch.current?.closed(); return null; }
        watch.current?.look();
        return { code: answer.code, message: answer.message };
    }, []);

    return { ...view, press, close };
}
