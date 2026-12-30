'use client';

import { clsx } from 'clsx';
import { HTMLAttributes } from 'react';

type SkeletonProps = HTMLAttributes<HTMLDivElement> & {
    circle?: boolean;
};

export function Skeleton({ className, circle = false, ...props }: SkeletonProps) {
    return (
        <div
            className={clsx(
                // Raised blocks in the final shape; 1.2 s opacity pulse that stays with reduced motion (§3.9).
                'kz-skeleton bg-[var(--surface-raised)]',
                circle ? 'rounded-full' : 'rounded-[var(--radius-control)]',
                className,
            )}
            {...props}
        />
    );
}

/** A word that is still being asked for, in a line of text or in place of one: a bar of about its length. */
export function SkeletonWord({ className }: { className?: string }) {
    return <span aria-hidden="true" className={clsx('kz-skeleton inline-block rounded-[4px] bg-[var(--surface-raised)] align-middle', className)} />;
}

export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
    return (
        <div className={clsx('space-y-2', className)}>
            {Array.from({ length: lines }).map((_, index) => (
                <Skeleton
                    key={index}
                    className={clsx('h-4', index === lines - 1 ? 'w-2/3' : 'w-full')}
                />
            ))}
        </div>
    );
}
