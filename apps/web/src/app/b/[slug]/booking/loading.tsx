'use client';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Skeleton } from '@/components/ui/Skeleton';

/** Choosing a time while the step loads (audit U1): the day strip and the slot grid in their places. */
export default function BookingStepLoading() {
    const { t } = useLanguage();
    return (
        <div role="status" aria-busy="true" aria-live="polite" className="mx-auto w-full max-w-3xl px-4 py-4 sm:px-6">
            <span className="sr-only">{t('common.loading')}</span>
            <Skeleton className="h-6 w-1/2 max-w-xs" />
            <div className="mt-4 flex gap-2 overflow-hidden">
                {Array.from({ length: 7 }).map((_, index) => <Skeleton key={index} className="h-16 w-12 shrink-0" />)}
            </div>
            <div className="mt-6 grid grid-cols-4 gap-2 sm:grid-cols-6">
                {Array.from({ length: 16 }).map((_, index) => <Skeleton key={index} className="h-11" />)}
            </div>
        </div>
    );
}
