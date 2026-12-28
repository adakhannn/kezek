'use client';

import Link from 'next/link';
import { useRef, useState, type ComponentProps } from 'react';

import { isOpening } from '@/lib/openingPage';

/**
 * The site's link: next/link that prefetches its page when somebody reaches for it with the mouse or the keyboard, not when
 * it scrolls into view. Every page here is rendered per request, so a visible link cost two server calls and brought
 * only the loading screen: a page view paid for the whole footer, the cabinet menu and each row of the catalog.
 * A finger prefetches nothing: the press comes a tenth of a second after the touch, before any answer could, and those two
 * calls only stood in the way of the page itself (B-102).
 * A second press while the page is opening starts nothing: it would ask the server for the same page again (B-101).
 */
export default function IntentLink({ prefetch, onPointerEnter, onFocus, onNavigate, ...props }: ComponentProps<typeof Link>) {
    const [reached, setReached] = useState(false);
    // After a touch the browser plays a mouse and the focus as well, just before the click.
    const byFinger = useRef(false);
    return (
        <Link
            {...props}
            prefetch={prefetch ?? (reached ? null : false)}
            onPointerEnter={(event) => {
                byFinger.current = event.pointerType === 'touch';
                if (!byFinger.current) setReached(true);
                onPointerEnter?.(event);
            }}
            onFocus={(event) => {
                if (!byFinger.current) setReached(true);
                onFocus?.(event);
            }}
            onNavigate={(event) => {
                if (typeof props.href === 'string' && isOpening(props.href)) event.preventDefault();
                else onNavigate?.(event);
            }}
        />
    );
}
