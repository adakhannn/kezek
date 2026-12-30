'use client';

import { notFound, useRouter } from 'next/navigation';
import { startTransition, use, useEffect, useState, type ComponentProps } from 'react';

import BusinessInfo from './BusinessInfo';
import { BusinessNotReady } from './BusinessNotReady';

import type { PlacePage } from '@/lib/placePage';
import type { PublicBusinessPageData } from '@/lib/publicBusinessPageData';

/** `isManager`: of a place where nobody can book yet, whether its owner is looking. */
export type PresentPlace = PlacePage & { isManager?: boolean };

type Props = Pick<ComponentProps<typeof BusinessInfo>, 'viewerAudience' | 'signedIn' | 'params'> & {
    present: PresentPlace | Promise<PresentPlace | null>;
    /** The place as it was last known, when the present answer is still on its way. */
    last: PublicBusinessPageData | null;
};

/**
 * The page of a place that waits for nobody (W-009): with the answer still on its way it is drawn as the place was last known, works like that, and
 * goes over to the answer when it has come. It is one page all the time, so what the visitor has chosen meanwhile stays. The connection of a phone may
 * break before that: the page is left as it began and works on, and asks anew when the phone is on the network again.
 */
export function PlaceAtOnce({ present, last, ...shown }: Props) {
    const coming = 'then' in present ? present : null;
    // (Not useDeferredValue: it gives no first value to a page opened by a link inside the site, which Next draws in a deferred render of its own.)
    const [beginning, setBeginning] = useState(last);
    // An answer in hand ends the beginning for good.
    if (beginning && !coming) setBeginning(null);
    useEffect(() => {
        if (!beginning || !coming) return undefined;
        let awaited = true;
        coming.then(() => { if (awaited) startTransition(() => setBeginning(null)); }, () => undefined);
        return () => { awaited = false; };
    }, [beginning, coming]);
    const router = useRouter();
    useEffect(() => {
        if (!beginning) return undefined;
        const askAnew = () => startTransition(() => router.refresh());
        window.addEventListener('online', askAnew);
        return () => window.removeEventListener('online', askAnew);
    }, [beginning, router]);
    if (beginning && coming) return <BusinessInfo {...shown} data={beginning} waitsFor={coming} />;
    const page = coming ? use(coming) : present as PresentPlace;
    if (!page) notFound();
    if (!page.data.bookable) return <BusinessNotReady biz={page.data.biz} isManager={page.isManager} />;
    return <BusinessInfo {...shown} data={page.data} branchHours={page.hours} closures={page.closures} />;
}
