'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type Names = { business_name: string };
type Answer<T> = { ok: true; data: T } | { ok: false; message: string | null };

/** Takes the token out of the address (history, screenshots) and keeps it for this tab: signing in comes back here. */
function takeToken(stored: string): string | null {
    const token = window.location.hash.slice(1);
    if (token) window.history.replaceState(window.history.state, '', window.location.pathname);
    try {
        if (token) window.sessionStorage.setItem(stored, token);
        return token || window.sessionStorage.getItem(stored);
    } catch {
        return token || null;
    }
}

function forgetToken(stored: string) {
    try {
        window.sessionStorage.removeItem(stored);
    } catch {
        // A browser that stores nothing has nothing to forget.
    }
}

async function ask<T>(path: string, token: string): Promise<Answer<T>> {
    try {
        const response = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) });
        const json = await response.json().catch(() => null) as { ok?: boolean; message?: string; data?: T } | null;
        return response.ok && json?.ok ? { ok: true, data: json.data as T } : { ok: false, message: json?.message ?? null };
    } catch {
        return { ok: false, message: null };
    }
}

/**
 * The page behind a one-time link of a business (an administrator, a master): the token comes after «#», `<api>/preview` says what is offered,
 * `<api>/accept` takes it. Nothing is given before the press; a second press answers the same.
 */
export function useInvitationLink<Offer extends Names & { accepted: boolean }>({ api, stored, signedIn, failed }: { api: string; stored: string; signedIn: boolean; failed: string }) {
    /** undefined: not read yet; null: the address has no token. */
    const [token, setToken] = useState<string | null | undefined>(undefined);
    const [offer, setOffer] = useState<Offer | null>(null);
    /** The business whose invitation this person has accepted, now or before. */
    const [done, setDone] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const started = useRef(false);

    const open = useCallback(async (value: string | null) => {
        setToken(value);
        if (!value || !signedIn) return;
        const answer = await ask<Offer>(`${api}/preview`, value);
        if (!answer.ok) setError(answer.message ?? failed);
        else if (answer.data.accepted) {
            forgetToken(stored);
            setDone(answer.data.business_name);
        } else setOffer(answer.data);
    }, [api, stored, signedIn, failed]);

    useEffect(() => {
        // Once per opened page; another account remounts it.
        if (started.current) return;
        started.current = true;
        void Promise.resolve(takeToken(stored)).then(open);
    }, [open, stored]);

    async function accept() {
        if (!token) return;
        setBusy(true);
        setError(null);
        const answer = await ask<Names>(`${api}/accept`, token);
        if (answer.ok) {
            forgetToken(stored);
            setDone(answer.data.business_name);
        } else setError(answer.message ?? failed);
        setBusy(false);
    }

    return { token, offer, done, busy, error, accept };
}
