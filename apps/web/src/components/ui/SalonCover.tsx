'use client';

import { clsx } from 'clsx';
import { useState } from 'react';

import { displayAvatarUrl } from '@/lib/supabaseProxyClient';

type SalonCoverProps = {
    coverUrl?: string | null;
    className?: string;
    /** The first card / the salon page hero may load eagerly; everything else is lazy. */
    eager?: boolean;
};

/**
 * A salon's 16:9 cover photo («Обложка салона» in the redesign plan): object-cover, centred, fades
 * in over a raised surface. Without a cover, or when it fails to load, it renders nothing, so the
 * card keeps its logo/monogram layout instead of an empty box. Decorative: the salon name is
 * always next to it.
 */
export function SalonCover({ coverUrl, className, eager = false }: SalonCoverProps) {
    const [loaded, setLoaded] = useState(false);
    const [failed, setFailed] = useState(false);
    if (!coverUrl || failed) return null;

    return (
        <span
            className={clsx('relative block aspect-video overflow-hidden bg-[var(--surface-raised)]', className)}
            aria-hidden="true"
            data-testid="salon-cover"
        >
            {/* eslint-disable-next-line @next/next/no-img-element -- salon covers come from public storage through the proxy */}
            <img
                src={displayAvatarUrl(coverUrl)}
                alt=""
                loading={eager ? 'eager' : 'lazy'}
                decoding="async"
                ref={(element) => {
                    if (element && !loaded && element.complete && element.naturalWidth > 0) setLoaded(true);
                }}
                onLoad={() => setLoaded(true)}
                onError={() => setFailed(true)}
                className={clsx(
                    'absolute inset-0 h-full w-full object-cover object-center transition-opacity duration-[var(--motion-base)] motion-reduce:transition-none',
                    loaded ? 'opacity-100' : 'opacity-0',
                )}
                data-testid="salon-cover-image"
            />
        </span>
    );
}
