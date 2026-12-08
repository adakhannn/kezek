'use client';

import { clsx } from 'clsx';
import type { ReactNode } from 'react';

import type { Branch, Service, Staff } from '../types';

import { durationLabel, priceLabel, type FlowLocale } from './bookingFormat';

import { ReviewRating } from '@/components/ReviewRating';
import { Button } from '@/components/ui/Button';
import { PersonAvatar } from '@/components/ui/PersonAvatar';
import { Skeleton } from '@/components/ui/Skeleton';
import { formatStaffName, getServiceName } from '@/lib/i18nHelpers';
import { shortAddress } from '@/lib/shortAddress';

type T = (key: string, fallback?: string) => string;

/**
 * One choice row of the flow (client design §4.4): the whole row is the target (≥ 56 px), the chosen
 * row gets the selected surface and an accent check (radio) or a filled box (checkbox) on the right.
 */
function OptionRow({
    selected,
    onClick,
    label,
    kind,
    testId,
    children,
    leading,
}: {
    selected: boolean;
    onClick: () => void;
    label: string;
    kind: 'radio' | 'checkbox';
    testId: string;
    children: ReactNode;
    leading?: ReactNode;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            aria-pressed={selected}
            aria-label={label}
            data-testid={testId}
            data-selected={selected}
            className={clsx(
                'kz-press kz-select flex min-h-14 w-full items-center gap-3 rounded-[var(--radius-card)] border px-4 py-3 text-left',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]',
                selected
                    ? 'border-[var(--selected-border)] bg-[var(--selected-fill)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-card)] hover:border-[var(--selected-border)]',
            )}
        >
            {leading}
            <span className="min-w-0 flex-1">{children}</span>
            <span
                aria-hidden="true"
                className={clsx(
                    'inline-flex h-6 w-6 shrink-0 items-center justify-center',
                    kind === 'checkbox' && 'rounded-[6px] border',
                    kind === 'checkbox' && (selected
                        ? 'border-transparent bg-[var(--accent-fill)] text-[var(--accent-on-fill)]'
                        : 'border-[var(--border-default)] text-transparent'),
                    kind === 'radio' && (selected ? 'text-[var(--accent-text)]' : 'text-transparent'),
                )}
            >
                <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={3} viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                </svg>
            </span>
        </button>
    );
}

function RowsSkeleton({ rows = 4 }: { rows?: number }) {
    return (
        <div className="space-y-2" aria-hidden="true">
            {Array.from({ length: rows }, (_, index) => (
                <Skeleton key={index} className="h-16 w-full rounded-[var(--radius-card)]" />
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
            className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-4"
            data-testid={testId}
        >
            {title ? <p className="text-[15px] font-semibold leading-5 text-[var(--text-primary)]">{title}</p> : null}
            <p className={clsx('text-sm leading-5 text-[var(--text-secondary)]', title && 'mt-1')}>{message}</p>
            {action ? <div className="mt-3">{action}</div> : null}
        </div>
    );
}

export function BranchStep({ branches, selectedId, onSelect, formatName, t, children }: {
    branches: Branch[];
    selectedId: string;
    onSelect: (id: string) => void;
    formatName: (name: string) => string;
    t: T;
    children?: ReactNode;
}) {
    if (branches.length === 0) {
        return <StepNotice message={t('booking.empty.noBranches', 'Здесь пока нельзя записаться онлайн. Загляните позже.')} />;
    }
    return (
        <div className="space-y-4">
            <div className="space-y-2">
                {branches.map((branch) => {
                    const address = shortAddress(branch.address);
                    return (
                        <OptionRow
                            key={branch.id}
                            kind="radio"
                            selected={branch.id === selectedId}
                            onClick={() => onSelect(branch.id)}
                            label={[formatName(branch.name), address].filter(Boolean).join(', ')}
                            testId="branch-card"
                        >
                            <span className="block text-[15px] font-semibold leading-5 text-[var(--text-primary)]" data-testid="branch-option">
                                {formatName(branch.name)}
                            </span>
                            {address ? <span className="mt-0.5 block truncate text-sm text-[var(--text-secondary)]">{address}</span> : null}
                            <ReviewRating review_avg={branch.review_avg} review_count={branch.review_count} variant="inline" compact hideWhenNew className="mt-1" />
                        </OptionRow>
                    );
                })}
            </div>
            {children}
        </div>
    );
}

export function ServiceStep({ services, selectedIds, onToggle, loading, failed, onRetry, locale, t, header }: {
    services: Service[];
    selectedIds: string[];
    onToggle: (id: string) => void;
    loading: boolean;
    failed: boolean;
    onRetry: () => void;
    locale: FlowLocale;
    t: T;
    /** Audience switch, the salon hint, the live queue: above the list. */
    header?: ReactNode;
}) {
    let body: ReactNode;
    if (loading) {
        body = <RowsSkeleton />;
    } else if (failed) {
        body = (
            <StepNotice
                tone="danger"
                title={t('booking.error.servicesTitle', 'Не удалось загрузить услуги мастера')}
                message={t('booking.error.servicesLoad', 'Услуги не загрузились. Попробуйте ещё раз.')}
                action={<Button type="button" size="sm" variant="outline" onClick={onRetry}>{t('booking.retry', 'Повторить')}</Button>}
                testId="booking-services-error"
            />
        );
    } else if (services.length === 0) {
        body = <StepNotice message={t('booking.flow.noServices', 'В этом филиале пока нет услуг для онлайн-записи.')} />;
    } else {
        body = (
            <div className="space-y-2">
                {services.map((service) => {
                    const name = getServiceName(service, locale);
                    const meta = [durationLabel(service.duration_min, t), priceLabel(service.price_from, service.price_to, t)].filter(Boolean).join(' · ');
                    return (
                        <OptionRow
                            key={service.id}
                            kind="checkbox"
                            selected={selectedIds.includes(service.id)}
                            onClick={() => onToggle(service.id)}
                            label={`${name}, ${meta}`}
                            testId="service-card"
                        >
                            <span className="block text-[15px] font-semibold leading-5 text-[var(--text-primary)]" data-testid="service-option">{name}</span>
                            <span className="kz-tabular mt-0.5 block text-sm text-[var(--text-secondary)]">{meta}</span>
                        </OptionRow>
                    );
                })}
            </div>
        );
    }
    return (
        <div className="space-y-4">
            {header}
            {body}
        </div>
    );
}

export function MasterStep({ masters, selectedId, onSelect, loading, failed, onRetry, notice, onBackToServices, locale, t }: {
    masters: Staff[];
    selectedId: string;
    onSelect: (id: string) => void;
    loading: boolean;
    failed: boolean;
    onRetry: () => void;
    notice?: ReactNode;
    onBackToServices: () => void;
    locale: FlowLocale;
    t: T;
}) {
    const formatName = (name: string) => formatStaffName(name, locale);
    let body: ReactNode;
    if (loading) {
        body = <RowsSkeleton rows={3} />;
    } else if (failed) {
        body = (
            <StepNotice
                tone="danger"
                message={t('booking.error.technical', 'Не удалось загрузить данные. Перезагрузите страницу.')}
                action={<Button type="button" size="sm" variant="outline" onClick={onRetry}>{t('booking.retry', 'Повторить')}</Button>}
            />
        );
    } else if (masters.length === 0) {
        body = (
            <StepNotice
                message={t('booking.flow.noMasters', 'Сейчас нет мастера, который делает все выбранные услуги. Уберите одну из услуг.')}
                action={<Button type="button" size="sm" variant="outline" onClick={onBackToServices}>{t('booking.flow.backToServices', 'К услугам')}</Button>}
                testId="booking-no-masters"
            />
        );
    } else {
        body = (
            <div className="space-y-2">
                {masters.length > 1 ? (
                    <OptionRow
                        kind="radio"
                        selected={selectedId === 'any'}
                        onClick={() => onSelect('any')}
                        label={t('booking.step3.anyMaster', 'Любой мастер')}
                        testId="master-card-any"
                        leading={(
                            <span aria-hidden="true" className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--surface-raised)] text-[var(--text-secondary)]">
                                <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.4-1.8M17 20H7m10 0v-2c0-.7-.1-1.3-.4-1.8M7 20H2v-2a3 3 0 015.4-1.8M7 20v-2c0-.7.1-1.3.4-1.8m0 0a5 5 0 019.2 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
                                </svg>
                            </span>
                        )}
                    >
                        <span className="block text-[15px] font-semibold leading-5 text-[var(--text-primary)]" data-testid="master-option-any">
                            {t('booking.step3.anyMaster', 'Любой мастер')}
                        </span>
                        <span className="mt-0.5 block text-sm text-[var(--text-secondary)]">
                            {t('booking.step3.anyMasterHint', 'Покажем всё свободное время')}
                        </span>
                    </OptionRow>
                ) : null}
                {masters.map((person) => (
                    <OptionRow
                        key={person.id}
                        kind="radio"
                        selected={person.id === selectedId}
                        onClick={() => onSelect(person.id)}
                        label={formatName(person.full_name)}
                        testId="master-card"
                        leading={<PersonAvatar name={person.full_name} avatarUrl={person.avatar_url} size="md" />}
                    >
                        <span className="block truncate text-[15px] font-semibold leading-5 text-[var(--text-primary)]" data-testid="master-option">
                            {formatName(person.full_name)}
                        </span>
                        <ReviewRating review_avg={person.review_avg} review_count={person.review_count} variant="inline" compact hideWhenNew className="mt-0.5" />
                    </OptionRow>
                ))}
            </div>
        );
    }
    return (
        <div className="space-y-4">
            {notice}
            {body}
        </div>
    );
}
