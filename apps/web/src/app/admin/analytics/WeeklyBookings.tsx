'use client';

import { clsx } from 'clsx';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Badge } from '@/components/ui/Badge';
import Link from '@/components/ui/IntentLink';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { countLiveBusinesses, LIVE_VISITS_A_WEEK, type AdminWeeklyBookings } from '@/lib/adminLaunchReportService';
import { formatLocalizedDate } from '@/lib/kyDateFormat';

/** The week that starts on the Monday (YYYY-MM-DD): «21–27 дек.», or «28 дек. –» and «3 янв.», which a phone puts below. */
function weekLabel(monday: string, locale: string): [string, string?] {
    const start = new Date(`${monday}T12:00:00Z`);
    if (Number.isNaN(start.getTime())) return [monday];
    const end = new Date(start.getTime() + 6 * 86_400_000);
    const day = (date: Date) => formatLocalizedDate(date, locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }, 'en-GB');
    return start.getUTCMonth() === end.getUTCMonth() ? [`${start.getUTCDate()}–${day(end)}`] : [`${day(start)} –`, day(end)];
}

/**
 * «Записи по неделям»: who really keeps the bookings in Kelchi. The visits of each business by week, the current
 * week first; ten and more a week are marked, and the line above counts such businesses for last week and for four
 * weeks in a row (docs/analytics/ADMIN_LAUNCH.md).
 */
export function WeeklyBookings({ data, className }: { data: AdminWeeklyBookings | null; className?: string }) {
    const { t, locale } = useLanguage();
    const live = data ? countLiveBusinesses(data) : null;
    const threshold = String(LIVE_VISITS_A_WEEK);
    // A phone shows this week and the last one; the name stays in sight while the others are moved in.
    const nameColumn = 'sticky left-0 bg-[var(--surface-elevated)] py-2 pr-1 text-left sm:static sm:pr-3';

    return (
        <section className={className} data-testid="weekly-bookings">
            <SectionHeader
                title={t('admin.launch.weekly.title')}
                description={t('admin.launch.weekly.hint').replace('{count}', threshold)}
                className="mb-4"
            />
            {!data || !live ? (
                <p role="status" className="type-body text-[var(--text-secondary)]">{t('admin.launch.weekly.error')}</p>
            ) : data.businesses.length === 0 ? (
                <p className="type-body text-[var(--text-secondary)]">{t('admin.launch.weekly.empty')}</p>
            ) : (
                <>
                    <p className="type-body mb-3 font-medium text-[var(--text-primary)]" data-testid="weekly-live">
                        {t('admin.launch.weekly.live').replace('{week}', String(live.lastWeek)).replace('{four}', String(live.fourWeeks))}
                    </p>
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm sm:min-w-[720px]">
                            <thead>
                                <tr className="text-left align-bottom text-[var(--text-secondary)]">
                                    <th scope="col" className={clsx(nameColumn, 'font-medium')}>{t('admin.launch.weekly.business')}</th>
                                    {data.weeks.map((monday, index) => {
                                        const [from, to] = weekLabel(monday, locale);
                                        return (
                                            <th key={monday} scope="col" className="whitespace-nowrap py-2 pl-2 text-right font-medium sm:pl-3">
                                                {index === 0 ? <span className="block whitespace-normal text-[var(--text-primary)] sm:whitespace-nowrap">{t('admin.launch.weekly.thisWeek')}</span> : null}
                                                {from}{to ? <>{' '}<span className="block sm:inline">{to}</span></> : null}
                                            </th>
                                        );
                                    })}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--border-subtle)] text-[var(--text-primary)]">
                                {data.businesses.map((business) => (
                                    <tr key={business.id}>
                                        <th scope="row" className={clsx(nameColumn, 'font-normal')}>
                                            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                                <Link href={`/admin/businesses/${business.id}`} className="break-words text-[var(--accent-primary)] hover:underline">
                                                    {business.name}
                                                </Link>
                                                {business.inCatalog ? null : <Badge variant="neutral" size="sm">{t('admin.businesses.status.linkOnly')}</Badge>}
                                            </span>
                                        </th>
                                        {business.weeks.map((week, index) => {
                                            const isLive = week.total >= LIVE_VISITS_A_WEEK;
                                            return (
                                                <td key={data.weeks[index]} className="whitespace-nowrap py-2 pl-2 text-right align-top tabular-nums sm:pl-3">
                                                    <span className={clsx(
                                                        isLive && 'rounded-[var(--radius-md)] bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-100',
                                                        week.total === 0 && 'text-[var(--text-muted)]',
                                                    )}>
                                                        {isLive ? '✓ ' : null}{week.total}
                                                    </span>
                                                    {week.online > 0 ? (
                                                        <span className="type-caption mt-0.5 block text-[var(--text-muted)]">
                                                            {t('admin.launch.weekly.online').replace('{count}', String(week.online))}
                                                        </span>
                                                    ) : null}
                                                </td>
                                            );
                                        })}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </>
            )}
        </section>
    );
}
