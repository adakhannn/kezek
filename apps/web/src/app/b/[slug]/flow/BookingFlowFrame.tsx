'use client';

import { useEffect, useRef, type ReactNode } from 'react';

import { RibbonProgress } from '@/components/ui/RibbonProgress';
import { SummaryBar } from '@/components/ui/SummaryBar';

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
    /**
     * The summary bar with the one primary button (direction §3.7): on «Время» it appears with a chosen
     * time («9 дек. • 14:00–15:00 · 600–900 сом» over «Стрижка · Айбек», «Дальше»), on «Проверка» it is
     * the button «Записаться» alone.
     */
    footer?: {
        open: boolean;
        regionLabel: string;
        title?: ReactNode;
        trailing?: ReactNode;
        subtitle?: ReactNode;
        label: string;
        disabled?: boolean;
        loading?: boolean;
        onClick: () => void;
        testId?: string;
    } | null;
    t: T;
};

/**
 * The booking flow frame (direction C §5.3, §5.4): back and «×» in the header with the step title, the
 * 3 px ribbon progress (2 of 3 on «Время», 3 of 3 on «Проверка»), the salon · branch context line, the
 * step content and the summary bar: full width with a 16 px top radius on phones, a sticky 12 px card at
 * the bottom of the 760 px column on wider screens. No footer «Назад».
 */
export function BookingFlowFrame({ title, position, total, context, onBack, onClose, stepKey, children, footer, t }: BookingFlowFrameProps) {
    const progressLabel = t('booking.flow.progress', 'Шаг {current} из {total}: {label}')
        .replace('{current}', String(position))
        .replace('{total}', String(total))
        .replace('{label}', title);

    // The steps replace each other in one page, so the browser keeps the scroll of the step before: «Проверка» opened
    // below its summary. Every next step starts at its top.
    const shownStep = useRef(stepKey);
    useEffect(() => {
        if (shownStep.current === stepKey) return;
        shownStep.current = stepKey;
        window.scrollTo({ top: 0, behavior: 'instant' });
    }, [stepKey]);

    return (
        <div className="min-h-screen bg-[var(--surface-canvas)]" data-testid="booking-flow">
            <div className="mx-auto flex min-h-screen w-full max-w-[760px] flex-col">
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
                    <SummaryBar
                        open={footer.open}
                        regionLabel={footer.regionLabel}
                        title={footer.title}
                        trailing={footer.trailing}
                        subtitle={footer.subtitle}
                        layout="stacked"
                        placement="sticky"
                        action={{ label: footer.label, onClick: footer.onClick, disabled: footer.disabled, loading: footer.loading, testId: footer.testId }}
                        className="max-sm:rounded-b-none! max-sm:rounded-t-[var(--radius-sheet)]! max-sm:border-x-0! max-sm:border-b-0! max-sm:pb-[max(0.625rem,env(safe-area-inset-bottom))]! sm:bottom-3 sm:mx-6 sm:mb-3"
                    />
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
