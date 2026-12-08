'use client';

import { clsx } from 'clsx';
import type { ReactNode } from 'react';

import type { Branch, Staff } from '../types';

import { ReviewRating } from '@/components/ReviewRating';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { PersonAvatar } from '@/components/ui/PersonAvatar';
import { Skeleton } from '@/components/ui/Skeleton';
import { shortAddress } from '@/lib/shortAddress';

type T = (key: string, fallback?: string) => string;

/** The sheet stays this long after a tap, so the ✓ is seen before it closes (direction §3.6). */
export const SHEET_CLOSE_DELAY_MS = 180;

/**
 * One row of a choice sheet: the whole row is the target (≥ 56 px), the chosen row gets the selected
 * surface and the ink ✓ on the right.
 */
function OptionRow({ selected, onClick, label, testId, children, leading }: {
    selected: boolean;
    onClick: () => void;
    label: string;
    testId: string;
    children: ReactNode;
    leading?: ReactNode;
}) {
    return (
        <button
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={onClick}
            aria-label={label}
            data-testid={testId}
            data-selected={selected}
            className={clsx(
                'kz-press kz-select flex min-h-14 w-full items-center gap-3 rounded-[var(--radius-card)] border px-3 py-2.5 text-left',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]',
                selected
                    ? 'border-[var(--selected-border)] bg-[var(--selected-fill)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-card)] hover:border-[var(--border-default)]',
            )}
        >
            {leading}
            <span className="min-w-0 flex-1">{children}</span>
            <span aria-hidden="true" className={clsx('inline-flex h-6 w-6 shrink-0 items-center justify-center', selected ? 'kz-check-pop text-[var(--accent-text)]' : 'text-transparent')}>
                <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2.6} viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                </svg>
            </span>
        </button>
    );
}

function RowsSkeleton({ rows = 3 }: { rows?: number }) {
    return (
        <div className="space-y-2" aria-hidden="true">
            {Array.from({ length: rows }, (_, index) => (
                <Skeleton key={index} className="h-14 w-full rounded-[var(--radius-card)]" />
            ))}
        </div>
    );
}

/** A calm inline message with an optional action (empty and error states inside a step). */
export function StepNotice({ title, message, action, tone = 'neutral', testId }: {
    title?: string;
    message: string;
    action?: ReactNode;
    tone?: 'neutral' | 'danger';
    testId?: string;
}) {
    return (
        <div
            role={tone === 'danger' ? 'alert' : undefined}
            className="rounded-[var(--radius-card)] bg-[var(--surface-card)] px-4 py-4"
            data-testid={testId}
        >
            {title ? <p className="kz-type-body-strong text-[var(--text-primary)]">{title}</p> : null}
            <p className={clsx('kz-type-callout text-[var(--text-secondary)]', title && 'mt-1')}>{message}</p>
            {action ? <div className="mt-3">{action}</div> : null}
        </div>
    );
}

/**
 * «Мастер» (direction C §3.6): «Любой мастер» — «Покажем всё свободное время» — first, then the masters
 * who do every chosen service at the branch (avatar 40, name, rating); the chosen one has the ink ✓.
 */
export function MasterSheet({ open, onClose, masters, selectedId, onSelect, loading, failed, onRetry, formatName, t }: {
    open: boolean;
    onClose: () => void;
    masters: Staff[];
    selectedId: string;
    onSelect: (id: string) => void;
    loading: boolean;
    failed: boolean;
    onRetry: () => void;
    formatName: (name: string) => string;
    t: T;
}) {
    const title = t('booking.sheet.master', 'Мастер');
    const anyLabel = t('booking.step3.anyMaster', 'Любой мастер');
    const anyHint = t('booking.step3.anyMasterHint', 'Покажем всё свободное время');
    let body: ReactNode;
    if (loading) {
        body = <RowsSkeleton />;
    } else if (failed) {
        body = (
            <StepNotice
                tone="danger"
                message={t('booking.error.technical', 'Не удалось загрузить данные. Перезагрузите страницу.')}
                action={<Button type="button" size="sm" variant="outline" onClick={onRetry}>{t('booking.retry', 'Повторить')}</Button>}
            />
        );
    } else {
        body = (
            <div role="radiogroup" aria-label={title} className="space-y-2" data-testid="booking-master-sheet">
                <OptionRow
                    selected={selectedId === 'any'}
                    onClick={() => onSelect('any')}
                    label={`${anyLabel}, ${anyHint}`}
                    testId="master-card-any"
                    leading={(
                        <span aria-hidden="true" className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--surface-raised)] text-[var(--text-primary)]">
                            <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.4-1.8M17 20H7m10 0v-2c0-.7-.1-1.3-.4-1.8M7 20H2v-2a3 3 0 015.4-1.8M7 20v-2c0-.7.1-1.3.4-1.8m0 0a5 5 0 019.2 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
                            </svg>
                        </span>
                    )}
                >
                    <span className="kz-type-body-strong block text-[var(--text-primary)]">{anyLabel}</span>
                    <span className="kz-type-caption mt-0.5 block text-[var(--text-secondary)]">{anyHint}</span>
                </OptionRow>
                {masters.map((person) => (
                    <OptionRow
                        key={person.id}
                        selected={person.id === selectedId}
                        onClick={() => onSelect(person.id)}
                        label={formatName(person.full_name)}
                        testId="master-card"
                        leading={<PersonAvatar name={person.full_name} avatarUrl={person.avatar_url} size="md" />}
                    >
                        <span className="kz-type-body-strong line-clamp-2 text-[var(--text-primary)]" data-testid="master-option">
                            {formatName(person.full_name)}
                        </span>
                        <ReviewRating review_avg={person.review_avg} review_count={person.review_count} variant="inline" compact hideWhenNew className="mt-0.5" />
                    </OptionRow>
                ))}
            </div>
        );
    }
    return (
        <Dialog open={open} onClose={onClose} title={title} variant="sheet" size="sm">
            {body}
        </Dialog>
    );
}

export type BranchOption = { branch: Branch; serviceIds: string[] };

/**
 * «Филиал» (direction C §3.6): the branches where every chosen service exists (same name), name + short
 * address, the current one with the ink ✓. Choosing one carries the services over (the caller switches).
 */
export function BranchSheet({ open, onClose, options, selectedId, onSelect, formatName, t }: {
    open: boolean;
    onClose: () => void;
    options: BranchOption[];
    selectedId: string;
    onSelect: (option: BranchOption) => void;
    formatName: (name: string) => string;
    t: T;
}) {
    const title = t('booking.sheet.branch', 'Филиал');
    return (
        <Dialog open={open} onClose={onClose} title={title} variant="sheet" size="sm">
            <div className="space-y-3" data-testid="booking-branch-sheet">
                <div role="radiogroup" aria-label={title} className="space-y-2">
                    {options.map((option) => {
                        const address = shortAddress(option.branch.address);
                        return (
                            <OptionRow
                                key={option.branch.id}
                                selected={option.branch.id === selectedId}
                                onClick={() => onSelect(option)}
                                label={[formatName(option.branch.name), option.branch.address?.trim()].filter(Boolean).join(', ')}
                                testId="branch-card"
                            >
                                <span className="kz-type-body-strong block text-[var(--text-primary)]" data-testid="branch-option">
                                    {formatName(option.branch.name)}
                                </span>
                                {address ? <span className="kz-type-caption mt-0.5 block truncate text-[var(--text-secondary)]">{address}</span> : null}
                            </OptionRow>
                        );
                    })}
                </div>
                {options.length <= 1 ? (
                    <p className="kz-type-caption text-[var(--text-secondary)]">{t('booking.sheet.branchEmpty', 'В других филиалах этих услуг нет')}</p>
                ) : null}
            </div>
        </Dialog>
    );
}
