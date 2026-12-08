'use client';

import { clsx } from 'clsx';
import { useState } from 'react';

import { displayAvatarUrl } from '@/lib/supabaseProxyClient';

/**
 * A salon's logo in a soft square, or a one-letter monogram on a muted fill when there is no logo
 * (client design §2.5). The monogram stays underneath while the image loads, so nothing jumps.
 */

// Six muted hues (client design §2.1, direction C); every pair keeps the letter at ≥ 4.5:1 in light
// and in dark (ClientContrast.test.ts).
export const MONOGRAM_TONE_VALUES = [
    { light: ['#e9eaf6', '#3b3f8f'], dark: ['#272f52', '#c7d2fe'] }, // indigo
    { light: ['#f6e8ec', '#8a2846'], dark: ['#3b2433', '#fecdd3'] }, // rose
    { light: ['#f5eedf', '#7a4b06'], dark: ['#3a2f22', '#fde68a'] }, // amber
    { light: ['#e3f1ef', '#1f5e57'], dark: ['#1d3a3c', '#99f6e4'] }, // teal
    { light: ['#eee8f6', '#5b2f8f'], dark: ['#302a4d', '#ddd6fe'] }, // violet
    { light: ['#eceef1', '#3d4350'], dark: ['#243047', '#e2e8f0'] }, // slate
] as const;

const MONOGRAM_TONES = [
    'bg-[#e9eaf6] text-[#3b3f8f] dark:bg-[#272f52] dark:text-[#c7d2fe]', // indigo
    'bg-[#f6e8ec] text-[#8a2846] dark:bg-[#3b2433] dark:text-[#fecdd3]', // rose
    'bg-[#f5eedf] text-[#7a4b06] dark:bg-[#3a2f22] dark:text-[#fde68a]', // amber
    'bg-[#e3f1ef] text-[#1f5e57] dark:bg-[#1d3a3c] dark:text-[#99f6e4]', // teal
    'bg-[#eee8f6] text-[#5b2f8f] dark:bg-[#302a4d] dark:text-[#ddd6fe]', // violet
    'bg-[#eceef1] text-[#3d4350] dark:bg-[#243047] dark:text-[#e2e8f0]', // slate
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

// Words that say what kind of place it is, not its name (client design §3.8).
const SALON_KIND_WORDS = new Set(['салон', 'красоты', 'барбершоп', 'студия', 'beauty', 'salon', 'studio', 'barbershop']);
const QUOTES = /[«»"'“”„‘’]/g;

/** «Барбершоп «Тамерлан»» → «Т»: the first letter of the salon's own name, never two letters. */
export function salonMonogramLetter(name: string): string {
    const words = name.replace(QUOTES, ' ').split(/\s+/).filter(Boolean);
    const own = words.find((word) => !SALON_KIND_WORDS.has(word.toLocaleLowerCase('ru')));
    return monogramLetter(own ?? name.replace(QUOTES, ''));
}

const SIZES = {
    sm: 'h-8 w-8 text-sm rounded-[0.5rem]',
    md: 'h-12 w-12 text-xl rounded-[var(--radius-chip)]',
    lg: 'h-14 w-14 text-xl rounded-[var(--radius-card)]',
    xl: 'h-[72px] w-[72px] text-[1.75rem] rounded-[var(--radius-card)]',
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
                'relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden font-semibold leading-none',
                SIZES[size],
                MONOGRAM_TONES[monogramToneIndex(name)],
                className,
            )}
            aria-hidden="true"
            data-testid="salon-logo"
        >
            <span>{salonMonogramLetter(name)}</span>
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
