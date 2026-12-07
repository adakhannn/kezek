'use client';

import { clsx } from 'clsx';
import { useId } from 'react';

/**
 * The success mark after a booking is created: the logo-gradient ring draws itself (420 ms), then the
 * check pops in. With prefers-reduced-motion the motion tokens collapse to 1 ms, so it simply appears.
 */
type SuccessCheckProps = {
    size?: number;
    className?: string;
};

export function SuccessCheck({ size = 72, className }: SuccessCheckProps) {
    const gradientId = useId().replace(/:/g, '');
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 72 72"
            fill="none"
            aria-hidden="true"
            className={clsx('shrink-0', className)}
            data-testid="success-check"
        >
            <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="72" y2="72" gradientUnits="userSpaceOnUse">
                    <stop offset="0" stopColor="#fc9619" />
                    <stop offset="0.55" stopColor="#e32790" />
                    <stop offset="1" stopColor="#6d35d0" />
                </linearGradient>
            </defs>
            <circle
                cx="36"
                cy="36"
                r="33"
                stroke={`url(#${gradientId})`}
                strokeWidth="4"
                strokeLinecap="round"
                transform="rotate(-90 36 36)"
                style={{
                    strokeDasharray: 208,
                    ['--kz-dash' as string]: 208,
                    animation: 'kz-check-draw var(--motion-success) var(--ease-out-strong) both',
                }}
            />
            <path
                d="M23 37.5l8.5 8.5L49 28"
                stroke="var(--accent-text)"
                strokeWidth="5"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{
                    transformOrigin: '36px 36px',
                    animation: 'kz-pop var(--motion-slow) var(--ease-out-strong) both',
                    animationDelay: 'calc(var(--motion-success) * 0.6)',
                }}
            />
        </svg>
    );
}
