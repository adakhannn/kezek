'use client';

import { clsx } from 'clsx';
import { ReactNode } from 'react';

/**
 * What an empty list means and the one next step (client design §3.9): a 24 px icon in a 48 px raised
 * circle, a headline, one ink2 line, the action (ink primary when it is the only action on the
 * screen, otherwise outline — the caller passes the button). A surface panel, radius 12, no shadow.
 */
type EmptyStateProps = {
    icon?: ReactNode;
    title: string;
    description?: string;
    action?: ReactNode;
    secondaryAction?: ReactNode;
    compact?: boolean;
    className?: string;
};

const defaultIcon = (
    <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.7} d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
    </svg>
);

export function EmptyState({
    icon = defaultIcon,
    title,
    description,
    action,
    secondaryAction,
    compact = false,
    className,
}: EmptyStateProps) {
    return (
        <div
            className={clsx(
                'rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] text-center',
                compact ? 'px-5 py-6' : 'px-6 py-10 sm:px-10',
                className,
            )}
            data-testid="empty-state"
        >
            <div className="mx-auto mb-3 inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--surface-raised)] text-[var(--text-secondary)] [&>svg]:h-6 [&>svg]:w-6">
                {icon}
            </div>
            <h3 className="kz-type-headline text-balance text-[var(--text-primary)]">{title}</h3>
            {description ? (
                <p className="kz-type-body mx-auto mt-1 max-w-[36rem] text-pretty text-[var(--text-secondary)]">{description}</p>
            ) : null}
            {action || secondaryAction ? (
                <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                    {action}
                    {secondaryAction}
                </div>
            ) : null}
        </div>
    );
}
