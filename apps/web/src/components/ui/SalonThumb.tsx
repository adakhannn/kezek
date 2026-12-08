'use client';

import { clsx } from 'clsx';
import { useState } from 'react';

import { monogramToneClass, salonMonogramLetter } from './SalonLogo';

import { displayAvatarUrl } from '@/lib/supabaseProxyClient';

/**
 * The salon's square picture (client design §3.8): the cover photo (centre crop) → the logo
 * (contained on the surface with 6 px padding) → a one-letter monogram on a muted fill. The box is
 * sized before anything loads and the monogram stays underneath, so a slow or broken image falls
 * back to the next source without a jump. Never an empty box. Decorative next to the salon name.
 */
type SalonThumbProps = {
    name: string;
    coverUrl?: string | null;
    logoUrl?: string | null;
    /** 48 in rows and sheets (radius 8), 72 on the salon page (radius 12). */
    size?: 48 | 72;
    eager?: boolean;
    className?: string;
};

const SIZE_CLASS = {
    48: 'h-12 w-12 rounded-[var(--radius-chip)] text-xl',
    72: 'h-[72px] w-[72px] rounded-[var(--radius-card)] text-[1.75rem]',
} as const;

export function SalonThumb({ name, coverUrl, logoUrl, size = 48, eager = false, className }: SalonThumbProps) {
    const [coverFailed, setCoverFailed] = useState(false);
    const [logoFailed, setLogoFailed] = useState(false);
    const [loaded, setLoaded] = useState<string | null>(null);

    const cover = coverUrl && !coverFailed ? coverUrl : null;
    const logo = !cover && logoUrl && !logoFailed ? logoUrl : null;
    const source = cover ?? logo;
    const kind = cover ? 'cover' : logo ? 'logo' : 'monogram';

    return (
        <span
            className={clsx(
                'relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden font-semibold leading-none',
                SIZE_CLASS[size],
                monogramToneClass(name),
                className,
            )}
            aria-hidden="true"
            data-testid="salon-thumb"
            data-kind={kind}
        >
            <span>{salonMonogramLetter(name)}</span>
            {source ? (
                <span
                    className={clsx(
                        'absolute inset-0 transition-opacity duration-[var(--motion-base)] motion-reduce:transition-none',
                        loaded === source ? 'opacity-100' : 'opacity-0',
                        logo && 'bg-[var(--surface-card)] p-1.5 shadow-[inset_0_0_0_1px_var(--border-subtle)]',
                    )}
                >
                    {/* eslint-disable-next-line @next/next/no-img-element -- salon pictures come from public storage through the proxy */}
                    <img
                        key={source}
                        src={displayAvatarUrl(source)}
                        alt=""
                        loading={eager ? 'eager' : 'lazy'}
                        decoding="async"
                        ref={(element) => {
                            if (element && loaded !== source && element.complete && element.naturalWidth > 0) setLoaded(source);
                        }}
                        onLoad={() => setLoaded(source)}
                        onError={() => (cover ? setCoverFailed(true) : setLogoFailed(true))}
                        className={clsx('h-full w-full', cover ? 'object-cover object-center' : 'object-contain')}
                        data-testid="salon-thumb-image"
                    />
                </span>
            ) : null}
        </span>
    );
}
