'use client';

import { clsx } from 'clsx';
import { useState } from 'react';

import { monogramLetter, monogramToneClass } from './SalonLogo';

import { displayAvatarUrl } from '@/lib/supabaseProxyClient';

/**
 * A master's round avatar (client design §2.5): the photo fades in over the initial, which sits on
 * the same muted palette as salon monograms.
 */
const SIZES = {
    sm: 'h-8 w-8 text-sm',
    md: 'h-10 w-10 text-base',
    lg: 'h-14 w-14 text-xl',
} as const;

export function PersonAvatar({
    name,
    avatarUrl,
    size = 'md',
    className,
}: {
    name: string;
    avatarUrl?: string | null;
    size?: keyof typeof SIZES;
    className?: string;
}) {
    const [loaded, setLoaded] = useState(false);
    const [failed, setFailed] = useState(false);
    return (
        <span
            aria-hidden="true"
            className={clsx(
                'relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-semibold',
                SIZES[size],
                monogramToneClass(name),
                className,
            )}
            data-testid="person-avatar"
        >
            <span>{monogramLetter(name)}</span>
            {avatarUrl && !failed ? (
                // eslint-disable-next-line @next/next/no-img-element -- staff photos come from public storage through the proxy
                <img
                    src={displayAvatarUrl(avatarUrl)}
                    alt=""
                    loading="lazy"
                    ref={(element) => {
                        if (element && !loaded && element.complete && element.naturalWidth > 0) setLoaded(true);
                    }}
                    onLoad={() => setLoaded(true)}
                    onError={() => setFailed(true)}
                    className={clsx(
                        'absolute inset-0 h-full w-full object-cover transition-opacity duration-[var(--motion-base)]',
                        loaded ? 'opacity-100' : 'opacity-0',
                    )}
                />
            ) : null}
        </span>
    );
}
