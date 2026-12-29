import { useState } from 'react';

/** What was copied last, or failed to: its button says so, whichever of them was pressed. */
export function useCopy() {
    const [last, setLast] = useState<{ text: string; ok: boolean } | null>(null);
    return {
        copied: (text: string) => last?.ok === true && last.text === text,
        failed: (text: string) => last?.ok === false && last.text === text,
        copy: async (text: string) => {
            try {
                await navigator.clipboard.writeText(text);
                setLast({ text, ok: true });
            } catch {
                setLast({ text, ok: false });
            }
        },
    };
}

export type Copy = ReturnType<typeof useCopy>;
