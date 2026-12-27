import { PhoneBar } from './PhoneBar';

import { getShellViewer } from '@/lib/shellViewer';

/** The bar of a phone for the account the header has already read. */
export async function PhoneBarServer() {
    const viewer = await getShellViewer();
    return <PhoneBar roles={viewer.status === 'signed-in' ? viewer.roles : null} />;
}
