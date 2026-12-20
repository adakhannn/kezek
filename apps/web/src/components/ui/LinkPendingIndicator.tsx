'use client';

import { useLinkStatus } from 'next/link';

/**
 * A spinner inside a `<Link>` while its page is loading, so a tap visibly did something (audit U1). Must be
 * rendered as a descendant of the Link.
 */
export function LinkPendingIndicator() {
    const { pending } = useLinkStatus();
    if (!pending) return null;
    return (
        <span
            aria-hidden="true"
            data-testid="link-pending"
            className="ml-2 inline-block h-4 w-4 shrink-0 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin"
        />
    );
}
