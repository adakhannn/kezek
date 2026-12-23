'use client';

import { AVAILABILITY_LOOKAHEAD_DAYS, emptyDay } from '@shared-client/availability';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ClosedDayText } from '@/app/b/[slug]/flow/ClosedBranch';
import { NearestDayButton } from '@/app/b/[slug]/flow/TimeStep';
import { useDayCounts } from '@/app/b/[slug]/hooks/useDayCounts';

/** A day without free time in the form of a new booking: why, and the nearest day that has some. Without the day counts only the fact is said. */
export function DeskEmptyDay({ branchId, serviceId, staffId, day, today, onDay }: {
    branchId: string; serviceId: string; staffId: string; day: string; today: string; onDay: (day: string) => void;
}) {
    const { t, locale } = useLanguage();
    const { counts } = useDayCounts({ branchId, serviceIds: [serviceId], staffId, from: today, days: AVAILABILITY_LOOKAHEAD_DAYS });
    const { reason, nearest } = emptyDay(counts, day);
    const closure = counts?.get(day)?.closure;
    return (
        <div>
            <p role="status" className="type-caption text-[var(--text-secondary)]">
                {closure ? <ClosedDayText closed={closure} day={day} today={today} /> : t(reason ? `bookings.desk.empty.${reason}` : 'bookings.desk.noSlots')}
            </p>
            {nearest ? <NearestDayButton day={nearest} onSelect={onDay} locale={locale} t={t} /> : null}
        </div>
    );
}
