'use client';

import { nextPhoneAsk, phonePerson, type DeskScreen, type PhoneState } from '@shared-client/reception';
import { useCallback, useEffect, useRef, useState } from 'react';

const ROUTE = '/api/queue/desk';
const GIVE_UP_MS = 15_000;
/** Nobody has touched the page for so long: it stops asking until somebody does. */
const LEFT_ALONE_MS = 10 * 60_000;

export type Press = { as: 'client'; name?: string; phone?: string } | { as: 'work'; number: number };
/** Why the tablet has not opened. Both are null when no answer has come. */
export type Refusal = { code: string | null; message: string | null };
type Answer<T> = { ok: true; data: T } | ({ ok: false } & Refusal);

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

type Loop = { look: () => void; pressed: (as: DeskScreen) => void; closed: () => void };

/**
 * The phone of whoever stands at the tablet: what the tablet and the server say about this person, and the two presses. It asks only while somebody waits for an
 * answer (the tablet is opening, is busy, or the place is about to appear) and the page is on the screen.
 */
export function usePhone(code: string, given: PhoneState | null) {
    // What the server knew when it made the page; newer answers come through the questions below.
    const [first] = useState(given);
    const [state, setState] = useState(given);
    const [offline, setOffline] = useState(false);
    /** «Продолжить на планшете» has been pressed on this page. */
    const [pressed, setPressed] = useState(false);
    /** The tablet has not shown what was opened. */
    const [missed, setMissed] = useState(false);
    const loop = useRef<Loop | null>(null);

    useEffect(() => {
        let left = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        /** An answer to a question from before a press knows nothing about it. */
        let turn = 0;
        let current = first;
        let failed = false;
        let pressedAt: number | null = null;
        let touchedAt = Date.now();

        const plan = () => {
            clearTimeout(timer);
            const pause = nextPhoneAsk(current, failed, pressedAt === null ? null : Date.now() - pressedAt);
            if (left || pause === null || document.visibilityState !== 'visible' || Date.now() - touchedAt > LEFT_ALONE_MS) return;
            timer = setTimeout(() => void look(), pause);
        };
        const look = async () => {
            turn += 1;
            const mine = turn;
            clearTimeout(timer);
            const answer = await send<PhoneState>('GET', `${ROUTE}?code=${encodeURIComponent(code)}`);
            if (left || mine !== turn) return;
            failed = !answer.ok;
            setOffline(failed);
            if (answer.ok) {
                const [before, now] = [phonePerson(current), phonePerson(answer.data)];
                if (before?.opened && !before.opened.shown && now && !now.opened && !now.queued) setMissed(true);
                current = answer.data;
                setState(answer.data);
            }
            plan();
        };
        const opened = (screen: { as: DeskScreen; shown: boolean } | null) => {
            if (current?.status !== 'ready' || !current.person) return;
            current = { ...current, person: { ...current.person, opened: screen } };
            setState(current);
        };
        const pressedNow = (as: DeskScreen) => {
            turn += 1;
            pressedAt = Date.now();
            touchedAt = pressedAt;
            setPressed(as === 'client');
            setMissed(false);
            opened({ as, shown: false });
            plan();
        };
        loop.current = { look: () => void look(), pressed: pressedNow, closed: () => { opened(null); void look(); } };

        const touched = () => {
            const alone = Date.now() - touchedAt > LEFT_ALONE_MS;
            touchedAt = Date.now();
            if (alone) void look();
        };
        const seen = () => {
            if (document.visibilityState !== 'visible') { clearTimeout(timer); return; }
            touchedAt = Date.now();
            void look();
        };
        if (current) plan();
        // The server could not say anything while it was making the page.
        else timer = setTimeout(() => void look(), 0);
        document.addEventListener('visibilitychange', seen);
        window.addEventListener('online', seen);
        window.addEventListener('pointerdown', touched);
        return () => {
            left = true;
            loop.current = null;
            clearTimeout(timer);
            document.removeEventListener('visibilitychange', seen);
            window.removeEventListener('online', seen);
            window.removeEventListener('pointerdown', touched);
        };
    }, [code, first]);

    /** Opens the tablet; null: it is opening. */
    const press = useCallback(async (body: Press): Promise<Refusal | null> => {
        const answer = await send<{ opened: DeskScreen }>('POST', ROUTE, { code, ...body });
        if (answer.ok) { loop.current?.pressed(body.as); return null; }
        // What has changed meanwhile, or a press whose answer was lost, is seen on the page itself.
        loop.current?.look();
        return { code: answer.code, message: answer.message };
    }, [code]);

    const close = useCallback(async (): Promise<Refusal | null> => {
        const answer = await send<{ closed: boolean }>('DELETE', ROUTE);
        if (answer.ok) { loop.current?.closed(); return null; }
        loop.current?.look();
        return { code: answer.code, message: answer.message };
    }, []);

    return { state, offline, pressed, missed, press, close };
}
