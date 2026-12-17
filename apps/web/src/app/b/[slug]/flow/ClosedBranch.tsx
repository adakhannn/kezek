'use client';

import { type ClosedDay, closedDaysNotices, closedDayText, closureSentences } from '@shared-client/branchClosures';

import type { DayCounts } from './timeStepModel';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';

/** Days of the ribbon the branch is closed for: they are struck through like days off, the banner says why and until when. */
export function ClosedDaysNotice({ dates, counts, today }: { dates: string[]; counts: DayCounts | null; today: string }) {
    const { t, locale } = useLanguage();
    return closedDaysNotices(dates.map((day) => ({ day, closure: counts?.get(day)?.closure })), today, locale, t).map((item) => (
        <div key={item.text} data-testid="booking-branch-closed">
            <AlertBanner variant="info" compact message={closureSentences(item.text, item.note)} />
        </div>
    ));
}

/** «Филиал закрыт по 10 янв. включительно» instead of an empty list of times. */
export function ClosedDayText({ closed, day, today }: { closed: ClosedDay; day: string; today: string }) {
    const { t, locale } = useLanguage();
    return closedDayText(closed, day, today, locale, t);
}
