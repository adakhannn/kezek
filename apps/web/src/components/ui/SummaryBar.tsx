'use client';

import { clsx } from 'clsx';
import { type ReactNode, useEffect, useState } from 'react';

import { LinkPendingIndicator } from './LinkPendingIndicator';
import { buttonStyles } from './buttonStyles';

import Link from '@/components/ui/IntentLink';

/**
 * The bottom bar that carries the screen's one primary action (client design §3.5, §3.7).
 *
 * - `inline` (salon page): «1 услуга · 600–900 сом» over the service names on the left, the ink
 *   button «Выбрать время» on the right; the text shrinks first, the button never wraps.
 * - `stacked` (time and review steps): the time and the price on the first line, a caption under
 *   it, the ink button full width.
 *
 * It slides up when it appears and slides down 180 ms before it leaves (`open` false). `placement`
 * `fixed` pins it to the viewport bottom (phones), `sticky` keeps it at the bottom of its column
 * (desktop flow), `static` leaves it in the flow (desktop side card).
 */
type SummaryBarAction = {
    label: string;
    onClick?: () => void;
    href?: string;
    disabled?: boolean;
    loading?: boolean;
    testId?: string;
};

type SummaryBarProps = {
    open: boolean;
    /** The region's name for screen readers, e.g. «Выбранные услуги». */
    regionLabel: string;
    /** Main line (bodyStrong / time), announced politely when it changes. */
    title?: ReactNode;
    /** Right side of the first line in the stacked layout, e.g. the price. */
    trailing?: ReactNode;
    /** Caption under the title, one line with an ellipsis. */
    subtitle?: ReactNode;
    action: SummaryBarAction;
    layout?: 'inline' | 'stacked';
    placement?: 'fixed' | 'sticky' | 'static';
    className?: string;
};

const LEAVE_MS = 180;

export function SummaryBar({
    open,
    regionLabel,
    title,
    trailing,
    subtitle,
    action,
    layout = 'inline',
    placement = 'fixed',
    className,
}: SummaryBarProps) {
    const [mounted, setMounted] = useState(open);
    // Opening shows it at once (state adjusted while rendering); closing keeps it for the slide-down.
    if (open && !mounted) setMounted(true);
    const leaving = !open && mounted;

    useEffect(() => {
        if (!leaving) return undefined;
        const timer = window.setTimeout(() => setMounted(false), LEAVE_MS);
        return () => window.clearTimeout(timer);
    }, [leaving]);

    if (!mounted) return null;

    const buttonClass = buttonStyles({
        variant: 'primary',
        size: 'lg',
        fullWidth: layout === 'stacked',
        className: clsx('shrink-0 whitespace-nowrap', layout === 'inline' && 'px-[18px]'),
    });
    const button = action.href && !action.disabled ? (
        <Link href={action.href} className={buttonClass} data-testid={action.testId}>
            {action.label}
            <LinkPendingIndicator />
        </Link>
    ) : (
        <button
            type="button"
            className={buttonClass}
            onClick={action.onClick}
            disabled={action.disabled || action.loading}
            aria-busy={action.loading || undefined}
            data-testid={action.testId}
        >
            {action.label}
        </button>
    );

    const text = (
        <div className={clsx('min-w-0', layout === 'inline' && 'flex-1')} aria-live="polite">
            {title || trailing ? (
                <div className="flex min-w-0 items-baseline justify-between gap-3">
                    {title ? (
                        <div
                            className={clsx(
                                'kz-tabular min-w-0 truncate text-[var(--text-primary)]',
                                layout === 'stacked' ? 'kz-type-time' : 'kz-type-body-strong',
                            )}
                        >
                            {title}
                        </div>
                    ) : null}
                    {trailing ? (
                        <div className="kz-type-caption kz-tabular shrink-0 text-[var(--text-secondary)]">{trailing}</div>
                    ) : null}
                </div>
            ) : null}
            {subtitle ? <div className="kz-type-caption mt-0.5 truncate text-[var(--text-secondary)]">{subtitle}</div> : null}
        </div>
    );

    return (
        <section
            aria-label={regionLabel}
            data-testid="summary-bar"
            data-state={leaving ? 'leaving' : 'open'}
            className={clsx(
                'z-40 bg-[var(--surface-card)]',
                placement === 'fixed' &&
                    'fixed inset-x-0 bottom-0 rounded-t-[var(--radius-sheet)] border-t border-[var(--border-subtle)] px-4 pb-[max(0.625rem,env(safe-area-inset-bottom))] pt-2.5',
                placement === 'sticky' &&
                    'sticky bottom-0 rounded-[var(--radius-card)] border border-[var(--border-subtle)] px-4 py-2.5',
                placement === 'static' && 'rounded-[var(--radius-card)] border border-[var(--border-subtle)] p-4',
                leaving ? 'kz-sheet-down' : 'kz-sheet-up',
                className,
            )}
        >
            <div
                className={clsx(
                    'mx-auto w-full',
                    layout === 'inline' ? 'flex max-w-[1180px] items-center gap-3' : 'flex max-w-[760px] flex-col gap-2.5',
                )}
            >
                {text}
                {button}
            </div>
        </section>
    );
}
