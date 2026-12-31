'use client';

import { useCallback, useEffect } from 'react';

import { ClientScreen } from './ClientScreen';
import { DoorScreen } from './DoorScreen';
import { OpenScreen } from './OpenScreen';
import { PlaceScreen } from './PlaceScreen';
import { useDoor } from './useDoor';
import { useNewVersion, usePersonLanguage } from './useTablet';

import type { DoorOpening } from '@/lib/reception/doorTypes';
import type { DeskReady } from '@/lib/reception/screenTypes';
import { useAwake } from '@/lib/useAwake';

/** How long the person before is told that they are in the queue, or that their screen has closed. Whoever opens the tablet next does not wait for it. */
const LEFT_MS = 15_000;

/**
 * A connected tablet: the QR, and what a phone has opened on it. The number of the open screen is only here, in memory: a reload closes the screen, and
 * nothing of a person stays.
 */
export function Tablet({ desk, failure, build, recheck, onShown }: {
    desk: DeskReady;
    /** Why the tablet itself could not be checked the last time: '' without a connection, else the words of the server. */
    failure: string | null;
    /** The version of this page. */
    build: string | null;
    recheck: () => void;
    onShown: (opened: DoorOpening | null) => void;
}) {
    const { door, opened, left, code, moved, offline } = useDoor(recheck);
    const place = left && 'place' in left ? left : null;
    usePersonLanguage(opened?.locale ?? place?.locale ?? null);
    useAwake();
    useNewVersion(build, desk.build, !opened && !left);
    useEffect(() => { onShown(opened); }, [opened, onShown]);
    useEffect(() => {
        if (!left) return undefined;
        const timer = setTimeout(() => door.forget(), LEFT_MS);
        return () => clearTimeout(timer);
    }, [left, door]);
    const id = opened?.id;
    const workClosed = useCallback((why: string | null) => {
        if (id) door.leave(id, why === 'desk_locked' ? { closed: 'work' } : null);
        if (why && why !== 'desk_locked') recheck();
    }, [door, id, recheck]);

    if (opened?.as === 'work') return <OpenScreen key={opened.id} unlock={opened.id} name={opened.name} desk={desk} onClosed={workClosed} />;
    if (opened) return <ClientScreen key={opened.id} opened={opened} desk={desk} door={door} />;
    if (place) return <PlaceScreen place={place.place} desk={desk} onDone={() => door.forget()} />;
    return <DoorScreen desk={desk} door={door} code={code} moved={moved} offline={offline} failure={failure} closed={left && 'closed' in left ? left.closed : null} />;
}
