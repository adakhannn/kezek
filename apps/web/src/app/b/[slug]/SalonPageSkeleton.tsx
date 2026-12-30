'use client';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Skeleton, SkeletonText } from '@/components/ui/Skeleton';

/** The salon page while it loads (audit U1): the cover, the name, the tabs and service rows in their final places. As tall as the screen, or the footer under it jumps. */
export function SalonPageSkeleton({ rows = 5 }: { rows?: number }) {
    const { t } = useLanguage();
    return (
        <div role="status" aria-busy="true" aria-live="polite" className="mx-auto min-h-screen w-full max-w-6xl px-4 py-4 sm:px-6">
            <span className="sr-only">{t('common.loading')}</span>
            <Skeleton className="h-40 w-full sm:h-56" />
            <div className="mt-4 flex items-center gap-3">
                <Skeleton circle className="h-14 w-14 shrink-0" />
                <div className="min-w-0 flex-1 space-y-2">
                    <Skeleton className="h-6 w-2/3 max-w-sm" />
                    <Skeleton className="h-4 w-1/2 max-w-xs" />
                </div>
            </div>
            <div className="mt-6 flex gap-2">
                <Skeleton className="h-9 w-24" />
                <Skeleton className="h-9 w-24" />
                <Skeleton className="h-9 w-20" />
            </div>
            <div className="mt-6 space-y-3">
                {Array.from({ length: rows }).map((_, index) => (
                    <div key={index} className="flex items-center justify-between gap-4">
                        <SkeletonText lines={2} className="flex-1" />
                        <Skeleton className="h-9 w-20 shrink-0" />
                    </div>
                ))}
            </div>
        </div>
    );
}
