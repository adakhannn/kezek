'use client';

import dynamic from 'next/dynamic';
import type { ComponentType, JSX } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ErrorBoundary } from '@/components/ErrorBoundary';

type BookingFormProps = {
    data: unknown;
};

const BookingForm = dynamic(() => import('../view')) as ComponentType<BookingFormProps>;

export function BookingFormClient(props: BookingFormProps): JSX.Element {
    const { t } = useLanguage();

    return (
        <ErrorBoundary
            fallback={
                <div className="flex min-h-screen items-center justify-center px-4 [background:var(--surface-canvas)]">
                    <div className="w-full max-w-[36rem] rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-8 text-center">
                        <p className="type-label text-[var(--status-danger)]">
                            {t('booking.error.badge', 'Запись временно недоступна')}
                        </p>
                        <h1 className="type-page-title mt-3 [color:var(--text-primary)]">
                            {t('booking.error.title', 'Форма записи не загрузилась')}
                        </h1>
                        <p className="type-body mt-3 [color:var(--text-secondary)]">
                            {t('booking.error.message', 'Не удалось показать форму записи. Обновите страницу.')}
                        </p>
                        <button
                            type="button"
                            onClick={() => window.location.reload()}
                            className="mt-6 inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-control)] bg-[var(--accent-fill)] px-5 py-3 text-sm font-semibold text-[var(--accent-on-fill)] hover:bg-[var(--accent-fill-pressed)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        >
                            {t('booking.error.reload', 'Обновить страницу')}
                        </button>
                    </div>
                </div>
            }
        >
            <BookingForm {...props} />
        </ErrorBoundary>
    );
}
