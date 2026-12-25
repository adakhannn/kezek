'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { askDoor } from './deskApi';
import { createDoor, type Door, type DoorView } from './door';

const TOUCHES = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;

/** 32 random bytes: only the page that knows them is given what a phone opens (desk_devices.door_page). In memory, so another window or a copy of the key has others. */
function newPage(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function useDoor(refused: () => void): DoorView & { door: Door } {
    const onRefused = useRef(refused);
    useEffect(() => { onRefused.current = refused; }, [refused]);
    const [door] = useState(() => {
        const page = newPage();
        return createDoor((question, signal) => askDoor(page, question, signal));
    });
    useEffect(() => {
        const stop = door.start(() => onRefused.current());
        const touch = () => door.touch();
        TOUCHES.forEach((name) => window.addEventListener(name, touch, { passive: true }));
        return () => { stop(); TOUCHES.forEach((name) => window.removeEventListener(name, touch)); };
    }, [door]);
    const view = useSyncExternalStore(door.subscribe, door.view, door.view);
    return { ...view, door };
}
