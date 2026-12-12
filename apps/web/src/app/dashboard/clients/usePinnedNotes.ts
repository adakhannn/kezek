'use client';

import { useEffect, useState } from 'react';

import { fetchPinnedNotes } from './clientCardApi';

import type { ClientPinnedItem } from '@/lib/clientCard/clientCardTypes';

/** Fired after any note write on this page: visible lists re-read their «Важно» marks. */
const CHANGED_EVENT = 'kezek:client-notes-changed';

export function notifyClientNotesChanged(): void {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGED_EVENT));
}

export type PinnedNotesByBooking = Map<string, ClientPinnedItem['notes']>;

/**
 * The pinned («Важно») notes of the clients of the visible bookings: one POST /api/dashboard/clients/pinned per
 * page (split past 200 ids). A failure shows no marks and never breaks the list. Re-read when a note changes.
 */
export function usePinnedNotes(bizId: string | null | undefined, bookingIds: string[]): PinnedNotesByBooking {
    const key = [...new Set(bookingIds)].sort().join(',');
    const [state, setState] = useState<{ key: string; pins: PinnedNotesByBooking }>({ key: '', pins: new Map() });
    const [version, setVersion] = useState(0);

    useEffect(() => {
        const bump = () => setVersion((value) => value + 1);
        window.addEventListener(CHANGED_EVENT, bump);
        return () => window.removeEventListener(CHANGED_EVENT, bump);
    }, []);

    useEffect(() => {
        if (!bizId || !key) return undefined;
        let cancelled = false;
        void fetchPinnedNotes(bizId, key.split(',')).then((pins) => {
            if (!cancelled) setState({ key, pins });
        });
        return () => { cancelled = true; };
    }, [bizId, key, version]);

    return state.key === key ? state.pins : EMPTY;
}

const EMPTY: PinnedNotesByBooking = new Map();
