'use client';


import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import Link from '@/components/ui/IntentLink';

type StaffSchedulePageClientProps = {
    staffName: string;
    bizName?: string | null;
    bizCity?: string | null;
};

/** The head of a master's «График»: back goes to the team week (schedule step 5). */
export default function StaffSchedulePageClient({
    staffName,
    bizName,
    bizCity,
}: StaffSchedulePageClientProps) {
    const { t } = useLanguage();

    const displayBizName = bizName || t('staff.schedule.biz.defaultName', 'Ваш бизнес в Kezek');

    return (
        <div className="rounded-xl sm:rounded-2xl bg-[#15171c] ring-1 ring-inset ring-white/10 text-white shadow-lg">
            <div className="px-4 py-4 sm:px-6 sm:py-6 lg:px-8 lg:py-7">
                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 sm:gap-4">
                    <div className="space-y-1 sm:space-y-2">
                        <div className="flex items-center gap-2 sm:gap-3">
                            <Link
                                href="/dashboard/schedule"
                                className="inline-flex items-center justify-center w-11 h-11 md:w-8 md:h-8 rounded-lg bg-white/10 hover:bg-white/20 transition-colors flex-shrink-0"
                                title={t('teamSchedule.back')}
                                aria-label={t('teamSchedule.back')}
                            >
                                <svg className="w-4 h-4 sm:w-5 sm:h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                                </svg>
                            </Link>
                            <div className="min-w-0">
                                <h1 className="text-xl sm:text-2xl lg:text-3xl font-semibold tracking-tight">
                                    {t('staff.schedule.managerTitle', 'График')}
                                </h1>
                                <p className="text-xs sm:text-sm lg:text-base text-indigo-100/90 mt-0.5 sm:mt-1 break-words sm:truncate">
                                    {staffName}
                                </p>
                                <p className="text-[11px] sm:text-xs text-indigo-100/80 mt-0.5 break-words sm:truncate">
                                    {t('staff.schedule.biz.context', 'Бизнес')}: {displayBizName}
                                    {bizCity ? ` · ${bizCity}` : ''}
                                </p>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}

