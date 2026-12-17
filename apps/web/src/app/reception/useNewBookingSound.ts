'use client';

import { useEffect, useRef } from 'react';

let audio: AudioContext | null = null;

/** Two short notes. A browser that has not been touched yet stays silent, and nothing depends on the sound. */
function ring() {
    try {
        audio ??= new AudioContext();
        if (audio.state === 'suspended') void audio.resume();
        [660, 880].forEach((frequency, index) => {
            const context = audio as AudioContext;
            const tone = context.createOscillator();
            const volume = context.createGain();
            const at = context.currentTime + index * 0.18;
            tone.frequency.value = frequency;
            volume.gain.setValueAtTime(0.15, at);
            volume.gain.exponentialRampToValueAtTime(0.001, at + 0.16);
            tone.connect(volume).connect(context.destination);
            tone.start(at);
            tone.stop(at + 0.17);
        });
    } catch { /* No sound on this computer. */ }
}

/** Rings when a list that is read again has something it did not have. `scope` is what the list is of: another day is not news. */
export function useNewBookingSound(scope: string, keys: readonly string[] | null): void {
    const seen = useRef<{ scope: string; keys: Set<string> } | null>(null);
    useEffect(() => {
        if (!keys) return;
        const before = seen.current;
        if (before?.scope === scope && keys.some((key) => !before.keys.has(key))) ring();
        seen.current = { scope, keys: new Set(keys) };
    }, [scope, keys]);
}
