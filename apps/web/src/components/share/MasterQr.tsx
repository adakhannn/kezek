import { Suspense } from 'react';

import { ShowQr } from './ShowQr';

import { logError } from '@/lib/log';
import { loadShare } from '@/lib/shareTargets';
import { getServiceClient } from '@/lib/supabaseService';

type Props = { bizId: string; staffId: string; /** The master looks at their own page. */ own?: boolean };

/**
 * «Показать QR» of one master, for a page that does not wait for it. For a caller whose right to this master is already checked.
 * The button goes away for a master nobody can book yet: their code would lead to nothing, and «Ссылка и плакат» says what is missing.
 */
export function MasterQr(props: Props) {
    return <Suspense fallback={<ShowQr target={null} />}><Ready {...props} /></Suspense>;
}

async function Ready({ bizId, staffId, own }: Props) {
    const share = await readShare(bizId, staffId);
    return share?.bookable && share.targets.length ? <ShowQr target={share.targets[0]} own={own} /> : null;
}

/** The page it stands on is the whole day of a master: a reading that fails or hangs takes this button away, never the page. */
async function readShare(bizId: string, staffId: string) {
    try { return await loadShare(getServiceClient({ timeoutMs: 5_000 }), bizId, { staffId }); }
    catch (error) { logError('MasterQr', 'The link of the master was not read', { bizId, staffId, error }); return null; }
}
