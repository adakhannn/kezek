import 'server-only';

import { cookies, headers } from 'next/headers';
import { cache } from 'react';

import { opensAnew, recallViewer } from '@/lib/heldSession';
import { getShellViewer, type ShellViewer } from '@/lib/shellViewer';
import { getViewer, isViewerKnown } from '@/lib/viewer';
import type { RememberedViewer } from '@/lib/viewerMemory';

/**
 * Who to draw the page for, without waiting (W-007). After a quiet while the way to the database takes from 0,3 to a second whatever it is asked, and
 * the first word of every page waited for it: a signed-in person looked at a blank screen while a guest was reading. So the browser remembers what
 * the header showed last time (lib/viewerMemory), the page begins with that, and the answer of the database follows and corrects it (ViewerMemory).
 *
 * For display only. Whoever decides what a person may see or do asks getViewer() or getShellViewer(), as before; `viewerAtHand.test.ts` holds the
 * list of the files that may draw from here.
 */
export type ViewerAtHand = {
    viewer: ShellViewer;
    /** What the browser remembers, when the page is drawn from that; null when `viewer` is the truth. */
    memory: RememberedViewer | null;
};

export const getViewerAtHand = cache(async (): Promise<ViewerAtHand> => {
    const store = await cookies();
    const memory = (await recallViewer((name) => store.get(name)?.value))?.memory;
    // Without an answer the last known header is better than one of a guest or of a person without cabinets.
    if (memory && (opensAnew(await headers()) || !isViewerKnown(await getViewer()))) return { viewer: { status: 'signed-in', ...memory }, memory };
    return { viewer: await getShellViewer(), memory: null };
});
