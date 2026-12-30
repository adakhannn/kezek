import { PhoneBar } from './PhoneBar';

import { getViewerAtHand } from '@/lib/viewerAtHand';

/** The bar of a phone for the account the header has already read. */
export async function PhoneBarServer() {
    const { viewer } = await getViewerAtHand();
    return <PhoneBar roles={viewer.status === 'signed-in' ? viewer.roles : null} />;
}
