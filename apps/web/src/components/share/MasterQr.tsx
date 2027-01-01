import { Suspense } from 'react';

import { ShowQr } from './ShowQr';

import { readMasterQr } from '@/lib/masterQr';

type Props = { bizId: string; staffId: string; /** The master looks at their own page. */ own?: boolean };

/**
 * «Показать QR» of one master, for a page that does not wait for it. For a caller whose right to this master is already checked.
 * The button goes away for a master nobody can book yet.
 */
export function MasterQr(props: Props) {
    return <Suspense fallback={<ShowQr target={null} />}><Ready {...props} /></Suspense>;
}

async function Ready({ bizId, staffId, own }: Props) {
    const target = await readMasterQr(bizId, staffId);
    return target ? <ShowQr target={target} own={own} /> : null;
}
