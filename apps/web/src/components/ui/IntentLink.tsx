'use client';

import Link from 'next/link';
import { useState, type ComponentProps } from 'react';

/**
 * The site's link: next/link that prefetches its page when somebody reaches for it (pointer, finger, focus), not when
 * it scrolls into view. Every page here is rendered per request, so a visible link cost two server calls and brought
 * only the loading screen: a page view paid for the whole footer, the cabinet menu and each row of the catalog.
 */
export default function IntentLink({ prefetch, onMouseEnter, onTouchStart, onFocus, ...props }: ComponentProps<typeof Link>) {
    const [reached, setReached] = useState(false);
    return (
        <Link
            {...props}
            prefetch={prefetch ?? (reached ? null : false)}
            onMouseEnter={(event) => { setReached(true); onMouseEnter?.(event); }}
            onTouchStart={(event) => { setReached(true); onTouchStart?.(event); }}
            onFocus={(event) => { setReached(true); onFocus?.(event); }}
        />
    );
}
