'use client';

import { clsx } from 'clsx';
import { useState } from 'react';

import { SalonLogo } from './SalonLogo';

import { displayAvatarUrl } from '@/lib/supabaseProxyClient';

type SalonCoverProps = {
    name: string;
    coverUrl?: string | null;
    logoUrl?: string | null;
    className?: string;
};

/**
 * A salon's 16:9 cover photo (lazy, object-cover). Without a cover, or when it fails to load, the
 * same frame shows the salon's logo or monogram on a raised surface, so a list of salons with and
 * without photos keeps one rhythm. Decorative: the salon name is always next to it.
 */
export function SalonCover({ name, coverUrl, logoUrl, className }: SalonCoverProps) {
    const [loaded, setLoaded] = useState(false);
    const [failed, setFailed] = useState(false);
    const showImage = Boolean(coverUrl) && !failed;

    return (
        <span
            className={clsx(
                'relative block aspect-video w-full overflow-hidden',
                'bg-[var(--surface-raised)]',
                className,
            )}
            aria-hidden="true"
            data-testid="salon-cover"
        >
            {!showImage || !loaded ? (
                <span className="absolute inset-0 flex items-center justify-center">
                    <SalonLogo name={name} logoUrl={logoUrl} size="xl" className="shadow-[var(--shadow-sm)]" />
                </span>
            ) : null}
            {showImage ? (
                // eslint-disable-next-line @next/next/no-img-element -- salon covers come from public storage through the proxy
                <img
                    src={displayAvatarUrl(coverUrl as string)}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    ref={(element) => {
                        if (element && !loaded && element.complete && element.naturalWidth > 0) setLoaded(true);
                    }}
                    onLoad={() => setLoaded(true)}
                    onError={() => setFailed(true)}
                    className={clsx(
                        'absolute inset-0 h-full w-full object-cover transition-opacity duration-[var(--motion-base)] motion-reduce:transition-none',
                        loaded ? 'opacity-100' : 'opacity-0',
                    )}
                    data-testid="salon-cover-image"
                />
            ) : null}
        </span>
    );
}
