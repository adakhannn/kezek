import { InviteClient } from './InviteClient';

import { getShellViewer } from '@/lib/shellViewer';

/** The one-time link of an owner. The token is after «#», so only the browser knows it (docs/ADMINISTRATOR.md). */
export default async function AdministratorInvitePage() {
    const viewer = await getShellViewer();
    if (viewer.status !== 'signed-in') return <InviteClient key="" signedIn={false} account={null} />;
    return <InviteClient key={viewer.userId} signedIn account={viewer.accountLabel} />;
}
