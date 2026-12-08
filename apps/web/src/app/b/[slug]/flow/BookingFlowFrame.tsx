'use client';

import type { ReactNode } from 'react';

import { Button } from '@/components/ui/Button';
import { RibbonProgress } from '@/components/ui/RibbonProgress';

type T = (key: string, fallback?: string) => string;

type BookingFlowFrameProps = {
    /** The step title («Услуга»), the page heading. */
    title: string;
    /** 1-based position of the step among the shown steps. */
    position: number;
    total: number;
    /** «Салон · Филиал». */
    context: string;
    onBack: () => void;
    onClose: () => void;
    /** Changes with the step so the content runs its enter motion again. */
    stepKey: string | number;
    children: ReactNode;
    footer?: {
        summary?: ReactNode;
        label: string;
        disabled?: boolean;
        loading?: boolean;
        onClick: () => void;
        testId?: string;
    } | null;
    t: T;
};

/**
 * The booking flow frame (client design §4.4): back and «×» in the header with the step title, the
 * 3 px ribbon progress, the salon · branch context line, the step content and, on the steps that
 * need it, a sticky footer with the summary line and one primary button. No footer «Назад».
 */
export function BookingFlowFrame({ title, position, total, context, onBack, onClose, stepKey, children, footer, t }: BookingFlowFrameProps) {
    const progressLabel = t('booking.flow.progress', 'Шаг {current} из {total}: {label}')
        .replace('{current}', String(position))
        .replace('{total}', String(total))
        .replace('{label}', title);

    return (
        <div className="min-h-screen bg-[var(--surface-canvas)]" data-testid="booking-flow">
            <div className="mx-auto flex min-h-screen w-full max-w-[42rem] flex-col">
                {/* Sticks under the site header (64 px + its border). */}
                <header className="sticky top-16 z-20 bg-[var(--surface-canvas)] px-2 pt-2 sm:px-4">
                    <div className="flex min-h-14 items-center gap-1">
                        <IconButton label={t('booking.flow.back', 'Назад')} onClick={onBack} testId="booking-back">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M15 18l-6-6 6-6" />
                        </IconButton>
                        <h1 className="min-w-0 flex-1 truncate text-center text-[1.0625rem] font-semibold leading-6 text-[var(--text-primary)]" data-testid="booking-step-title">
                            {title}
                        </h1>
                        <IconButton label={t('booking.flow.close', 'Закрыть запись')} onClick={onClose} testId="booking-close">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 6l12 12M18 6L6 18" />
                        </IconButton>
                    </div>
                    {/* Padding, not margin: the bar is w-full, a margin pushed it past the content edge. */}
                    <div className="px-2">
                        <RibbonProgress current={position} total={total} label={progressLabel} />
                    </div>
                </header>

                <p className="truncate px-4 pt-3 text-[13px] leading-[18px] text-[var(--text-secondary)] sm:px-6" data-testid="booking-context">
                    {context}
                </p>

                <div key={stepKey} className="kz-enter flex-1 px-4 pb-6 pt-4 sm:px-6">
                    {children}
                </div>

                {footer ? (
                    <div className="sticky bottom-0 z-20 border-t border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:rounded-t-[var(--radius-card)] sm:px-6">
                        {footer.summary ? (
                            <div className="kz-fade-in mb-2 truncate text-sm font-medium text-[var(--text-primary)]" aria-live="polite" data-testid="booking-summary">
                                {footer.summary}
                            </div>
                        ) : null}
                        <Button
                            type="button"
                            size="lg"
                            fullWidth
                            disabled={footer.disabled}
                            isLoading={footer.loading}
                            onClick={footer.onClick}
                            data-testid={footer.testId}
                        >
                            {footer.label}
                        </Button>
                    </div>
                ) : null}
            </div>
        </div>
    );
}

function IconButton({ label, onClick, testId, children }: { label: string; onClick: () => void; testId: string; children: ReactNode }) {
    return (
        <button
            type="button"
            onClick={onClick}
            aria-label={label}
            data-testid={testId}
            className="kz-press inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--text-primary)] hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
            <svg className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true">
                {children}
            </svg>
        </button>
    );
}
