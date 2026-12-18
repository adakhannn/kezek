'use client';

import { useSelectedStaffId } from '../staffSelectionContext';

import StaffDaysOff from './StaffDaysOff';
import StaffTimeOffRequests from './StaffTimeOffRequests';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import ScheduleCalendar from '@/components/scheduling/ScheduleCalendar';

/** «Попросить выходной» always (schedule step 9); daysOff: the day-off picks are deployed (DAY_OFF_PICKS_ENABLED); the block still hides itself on 503/403. */
export default function ExplicitStaffSchedule({ branches, daysOff = false }: { branches: { id: string; name: string }[]; daysOff?: boolean }) {
    const { t } = useLanguage();
    const staffId = useSelectedStaffId();
    return (
        <main className="mx-auto max-w-5xl p-6 space-y-4">
            <h1 className="text-2xl font-semibold">{t('staff.schedule.title', 'Моё расписание')}</h1>
            <StaffTimeOffRequests />
            {daysOff && <StaffDaysOff />}
            <ScheduleCalendar endpoint="/api/staff/me/schedule" branches={branches} staffId={staffId} />
        </main>
    );
}
