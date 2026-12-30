import { ViewerKeeper } from './ViewerKeeper';

import { readAudienceChoice } from '@/lib/clientAudience';
import { getShellViewer } from '@/lib/shellViewer';
import { getViewer, isViewerKnown } from '@/lib/viewer';
import { getViewerAtHand } from '@/lib/viewerAtHand';
import { viewerToText } from '@/lib/viewerMemory';

/** What the browser has to remember: null when nobody is signed in, undefined when nobody could tell, and then it keeps what it has. */
async function readTruth(): Promise<string | null | undefined> {
    if (!isViewerKnown(await getViewer())) return undefined;
    const viewer = await getShellViewer();
    return viewer.status === 'signed-in' ? viewerToText({ ...viewer, audience: await readAudienceChoice() }) : null;
}

/** Follows the page with what the database says about its person: the page does not wait for this (W-007). */
export async function ViewerMemory() {
    const { memory } = await getViewerAtHand();
    return <ViewerKeeper shown={memory && viewerToText(memory)} truth={readTruth()} />;
}
