import { headers } from 'next/headers';

import { EARLY_RENEWAL_SCRIPT } from '@/lib/earlyRenewal';
import { RENEWAL_LEFT_HEADER } from '@/lib/sessionRenewal';

/** First in the page: the browser asks for the cookies of the renewed session while the rest of the page is still on its way (lib/earlyRenewal). */
export async function SessionRenewal() {
    return (await headers()).has(RENEWAL_LEFT_HEADER) ? <script dangerouslySetInnerHTML={{ __html: EARLY_RENEWAL_SCRIPT }} /> : null;
}
