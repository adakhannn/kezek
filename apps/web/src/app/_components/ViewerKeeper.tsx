'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { rememberViewer, SIGN_OUT_PAGE } from '@/lib/viewerMemory';

/**
 * Remembers who is signed in for the next page, and draws this one again when it was drawn from a memory that is out of date: a cabinet that has
 * been opened or closed, another name or side, a session ended on another device. `shown` is null when the page has waited for the truth.
 */
export function ViewerKeeper({ shown, truth }: { shown: string | null; truth: Promise<string | null | undefined> }) {
    const router = useRouter();
    useEffect(() => {
        let mounted = true;
        (async () => {
            const known = await truth;
            // Signing out has just forgotten the person, and the session was still there while its page was being drawn.
            if (!mounted || known === undefined || window.location.pathname === SIGN_OUT_PAGE) return;
            rememberViewer(known);
            if (shown !== null && shown !== known) router.refresh();
        })().catch(() => {
            // The connection was cut before the answer came: what is remembered stays.
        });
        return () => { mounted = false; };
    }, [router, shown, truth]);
    return null;
}
