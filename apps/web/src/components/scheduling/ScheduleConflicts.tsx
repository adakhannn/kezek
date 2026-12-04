'use client';

import type { ScheduleConflict } from './scheduleApi';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { formatLocalizedDate } from '@/lib/kyDateFormat';

/** Client bookings that stopped a schedule change: «5 дек. • 12:00». */
export function ConflictList({ conflicts, timezone }: { conflicts: ScheduleConflict[]; timezone: string }) {
    const { t, locale } = useLanguage();
    if (!conflicts.length) return null;
    const when = (iso: string) => {
        const date = new Date(iso);
        const day = formatLocalizedDate(date, locale, { day: 'numeric', month: 'short', timeZone: timezone });
        const time = formatLocalizedDate(date, locale, { hour: '2-digit', minute: '2-digit', timeZone: timezone });
        return `${day} • ${time}`;
    };
    return <div className="space-y-2">
        <AlertBanner variant="danger" compact message={t('scheduleForm.conflictTitle')} />
        <ul className="list-disc space-y-1 pl-6 text-sm text-[var(--text-primary)]">
            {conflicts.map(conflict => <li key={conflict.id}>{t('scheduleForm.booking')} {when(conflict.start_at)}</li>)}
        </ul>
    </div>;
}
