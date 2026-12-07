'use client';

import { clsx } from 'clsx';
import { useState } from 'react';

import { displayAvatarUrl } from '@/lib/supabaseProxyClient';

/**
 * A salon's logo in a soft square, or a one-letter monogram on a muted fill when there is no logo
 * (client design §2.5). The monogram stays underneath while the image loads, so nothing jumps.
 */

// Six muted hues; every pair keeps the letter at ≥ 4.5:1 in light and in dark.
const MONOGRAM_TONES = [
    'bg-[#eef2ff] text-[#3730a3] dark:bg-[#1e2442] dark:text-[#c7d2fe]', // indigo
    'bg-[#fff1f2] text-[#9f1239] dark:bg-[#2a1b27] dark:text-[#fecdd3]', // rose
    'bg-[#fffbeb] text-[#92400e] dark:bg-[#2a2418] dark:text-[#fde68a]', // amber
    'bg-[#f0fdfa] text-[#115e59] dark:bg-[#132a2a] dark:text-[#99f6e4]', // teal
    'bg-[#f5f3ff] text-[#5b21b6] dark:bg-[#231d3a] dark:text-[#ddd6fe]', // violet
    'bg-[#f1f5f9] text-[#334155] dark:bg-[#1e293b] dark:text-[#e2e8f0]', // slate
] as const;

export function monogramToneIndex(name: string): number {
    let hash = 0;
    for (const char of name.trim().toLowerCase()) {
        hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
    }
    return hash % MONOGRAM_TONES.length;
}

/** The muted fill and letter colour for a name (salons and people share the palette). */
export function monogramToneClass(name: string): string {
    return MONOGRAM_TONES[monogramToneIndex(name)];
}

export function monogramLetter(name: string): string {
    const first = Array.from(name.trim())[0];
    return first ? first.toLocaleUpperCase('ru') : 'K';
}

const SIZES = {
    sm: 'h-8 w-8 text-sm rounded-[0.5rem]',
    md: 'h-12 w-12 text-lg rounded-[0.75rem]',
    lg: 'h-14 w-14 text-xl rounded-[var(--radius-logo)]',
    xl: 'h-[72px] w-[72px] text-[1.75rem] rounded-[var(--radius-logo)]',
} as const;

export type SalonLogoSize = keyof typeof SIZES;

type SalonLogoProps = {
    name: string;
    logoUrl?: string | null;
    size?: SalonLogoSize;
    className?: string;
};

export function SalonLogo({ name, logoUrl, size = 'lg', className }: SalonLogoProps) {
    const [loaded, setLoaded] = useState(false);
    const [failed, setFailed] = useState(false);
    const showImage = Boolean(logoUrl) && !failed;

    return (
        <span
            className={clsx(
                'relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden font-bold',
                SIZES[size],
                MONOGRAM_TONES[monogramToneIndex(name)],
                className,
            )}
            aria-hidden="true"
            data-testid="salon-logo"
        >
            <span>{monogramLetter(name)}</span>
            {showImage ? (
                // eslint-disable-next-line @next/next/no-img-element -- salon logos come from public storage through the proxy
                <img
                    src={displayAvatarUrl(logoUrl as string)}
                    alt=""
                    loading="lazy"
                    // A cached image can finish before hydration attaches onLoad.
                    ref={(element) => {
                        if (element && !loaded && element.complete && element.naturalWidth > 0) setLoaded(true);
                    }}
                    onLoad={() => setLoaded(true)}
                    onError={() => setFailed(true)}
                    className={clsx(
                        'absolute inset-0 h-full w-full object-cover transition-opacity duration-[var(--motion-base)]',
                        loaded ? 'opacity-100' : 'opacity-0',
                    )}
                    data-testid="salon-logo-image"
                />
            ) : null}
        </span>
    );
}
