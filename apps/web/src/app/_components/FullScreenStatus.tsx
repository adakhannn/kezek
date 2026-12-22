'use client';

import Image from 'next/image';

import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';

type FullScreenStatusProps = {
    title: string;
    subtitle?: string;
    message?: string;
    actionHref?: string;
    actionLabel?: string;
    /** Показывать ли спиннер */
    loading?: boolean;
};

/**
 * A transient status between screens (auth callbacks, sign-out, business pick): the auth column
 * of client design §4.8 — mark, spinner, one title — on the canvas, no card or gradient.
 */
export function FullScreenStatus({
    title,
    subtitle,
    message,
    actionHref,
    actionLabel,
    loading = true,
}: FullScreenStatusProps) {
    return (
        <div
            className="mx-auto flex min-h-[60vh] w-full max-w-[25rem] flex-col items-center justify-center px-4 py-10 text-center"
            role="status"
            aria-live="polite"
            aria-busy={loading}
        >
            <Image src="/logo-mark.png" alt="" width={82} height={56} priority className="h-14 w-auto" />
            {loading && (
                <span
                    aria-hidden="true"
                    className="mt-6 inline-block h-8 w-8 animate-spin rounded-full border-[3px] border-[var(--border-default)] border-t-[var(--accent-fill)] motion-reduce:animate-none"
                />
            )}
            <h1 className="mt-5 text-xl font-semibold leading-7 text-[var(--text-primary)]">{title}</h1>
            {subtitle && <p className="mt-1.5 text-[15px] leading-6 text-[var(--text-secondary)]">{subtitle}</p>}
            {message && <p className="mt-3 text-xs leading-5 text-[var(--text-secondary)]">{message}</p>}
            {actionHref && actionLabel && (
                <Link href={actionHref} className={buttonStyles({ variant: 'primary', className: 'mt-6' })}>
                    {actionLabel}
                </Link>
            )}
        </div>
    );
}
