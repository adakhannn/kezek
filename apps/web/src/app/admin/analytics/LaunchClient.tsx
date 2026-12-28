'use client';

import { useCallback, useEffect, useState } from 'react';

import { WeeklyBookings } from './WeeklyBookings';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import Link from '@/components/ui/IntentLink';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import type { AdminLaunchReport } from '@/lib/adminLaunchReportService';
import { formatLocalizedDate } from '@/lib/kyDateFormat';

type Period = '7' | '30';

const cardClass = 'rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4';
const sectionClass = 'rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-6';

const fill = (text: string, values: Record<string, string | number>) =>
    Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(String(value)), text);

/** «27 нояб.» style day label in the page language, for a YYYY-MM-DD Bishkek day. */
function dayLabel(date: string, locale: string) {
    const parsed = new Date(`${date}T12:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return date;
    return formatLocalizedDate(parsed, locale, {
        day: 'numeric', month: 'short', timeZone: 'UTC',
    }, 'en-GB');
}

function dateLabel(iso: string | null, locale: string) {
    if (!iso) return '—';
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) return '—';
    return formatLocalizedDate(parsed, locale, {
        day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Bishkek',
    }, 'en-GB');
}

export default function LaunchClient() {
    const { t, locale } = useLanguage();
    const [period, setPeriod] = useState<Period>('7');
    const [data, setData] = useState<AdminLaunchReport | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const response = await fetch(`/admin/api/analytics/launch?days=${period}`, { cache: 'no-store' });
            const body = (await response.json().catch(() => null)) as { ok?: boolean; data?: AdminLaunchReport; message?: string; error?: string } | null;
            if (!response.ok || !body?.ok || !body.data) {
                throw new Error(body?.message || body?.error || `HTTP ${response.status}`);
            }
            setData(body.data);
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setLoading(false);
        }
    }, [period]);

    useEffect(() => {
        void load();
    }, [load]);

    const unknownSource = data ? Math.max(data.bookings.created - data.bookings.online - data.bookings.staffMade, 0) : 0;
    const healthRows = data
        ? [
            { key: 'outboxStuck', label: t('admin.launch.health.outboxStuck', 'Уведомления застряли (дольше 15 мин)'), value: data.health.outboxStuck, href: '/admin/system-health' },
            { key: 'outboxFailed', label: t('admin.launch.health.outboxFailed', 'Уведомления с ошибкой за 24 ч'), value: data.health.outboxFailed24h, href: '/admin/system-health' },
            { key: 'cronFailed', label: t('admin.launch.health.cronFailed', 'Сбои фоновых задач за 24 ч'), value: data.health.cronFailed24h, href: '/admin/health-check' },
            { key: 'api5xx', label: t('admin.launch.health.api5xx', 'Ошибки сервера (5xx) за 24 ч'), value: data.health.api5xx24h, href: '/admin/monitoring',
              hint: t('admin.launch.health.api5xxHint', 'Только отслеживаемые API смен и финансов; полная картина — в Sentry.') },
        ]
        : [];

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <SegmentedControl<Period>
                    ariaLabel={t('admin.launch.period', 'Период')}
                    value={period}
                    onChange={setPeriod}
                    options={[
                        { value: '7', label: t('admin.launch.days7', '7 дней') },
                        { value: '30', label: t('admin.launch.days30', '30 дней') },
                    ]}
                />
                {data ? (
                    <p className="type-caption text-[var(--text-muted)]">
                        {fill(t('admin.launch.periodHint', 'По дням Бишкека, включая сегодня: {from} — {to}'), {
                            from: dayLabel(data.period.from, locale),
                            to: dayLabel(data.period.to, locale),
                        })}
                    </p>
                ) : null}
            </div>

            {error ? (
                <AlertBanner
                    variant="danger"
                    title={t('admin.launch.errorTitle', 'Не удалось загрузить отчёт')}
                    message={error}
                    action={
                        <Button type="button" size="sm" variant="danger" onClick={load}>
                            {t('admin.launch.retry', 'Попробовать снова')}
                        </Button>
                    }
                />
            ) : null}

            {loading && !data ? (
                <div className="rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-6 py-12 text-center">
                    <div className="mx-auto h-8 w-8 animate-spin rounded-full border-b-2 border-[var(--accent-primary)]" />
                    <p className="type-body mt-4 text-[var(--text-secondary)]">{t('admin.launch.loading', 'Загружаем отчёт…')}</p>
                </div>
            ) : null}

            {data ? (
                <>
                    <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5" aria-busy={loading}>
                        <Kpi
                            label={t('admin.launch.kpi.applications', 'Заявки бизнесов')}
                            value={data.applications.total}
                            hint={fill(t('admin.launch.kpi.applicationsHint', 'ждут {pending} · одобрено {approved} · отклонено {rejected}'), data.applications)}
                        />
                        <Kpi
                            label={t('admin.launch.kpi.clients', 'Новые клиенты')}
                            value={data.clientAccounts}
                            hint={t('admin.launch.kpi.clientsHint', 'аккаунты без сотрудников и владельцев')}
                        />
                        <Kpi
                            label={t('admin.launch.kpi.bookings', 'Создано записей')}
                            value={data.bookings.created}
                            hint={fill(t('admin.launch.kpi.bookingsHint', 'онлайн {online} · на месте {staff}'), {
                                online: data.bookings.online,
                                staff: data.bookings.staffMade,
                            })}
                            note={unknownSource > 0
                                ? fill(t('admin.launch.kpi.bookingsUnknown', 'источник неизвестен для старых записей: {count}'), { count: unknownSource })
                                : undefined}
                        />
                        <Kpi
                            label={t('admin.launch.kpi.visits', 'Визиты')}
                            value={data.bookings.done}
                            hint={fill(t('admin.launch.kpi.visitsHint', 'не пришли: {noShow}'), { noShow: data.bookings.noShow })}
                        />
                        <Kpi
                            label={t('admin.launch.kpi.active', 'Активные бизнесы')}
                            value={data.businesses.active}
                            hint={fill(t('admin.launch.kpi.activeHint', 'из {approved} одобренных, за последние 7 дней'), {
                                approved: data.businesses.approved,
                            })}
                        />
                    </section>

                    <WeeklyBookings data={data.weekly} className={sectionClass} />

                    <section className={sectionClass}>
                        <SectionHeader title={t('admin.launch.health.title', 'Работа системы')} className="mb-4" />
                        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
                            {healthRows.map((row) => (
                                <li key={row.key} className="flex items-start justify-between gap-3 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
                                    <div>
                                        <p className="type-body text-[var(--text-primary)]">{row.label}</p>
                                        <p className={`type-label mt-1 ${row.value > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                                            {row.value > 0 ? row.value : t('admin.launch.health.ok', 'В порядке')}
                                        </p>
                                        {row.hint ? <p className="type-caption mt-1 text-[var(--text-muted)]">{row.hint}</p> : null}
                                    </div>
                                    <Link href={row.href} className="type-label shrink-0 text-[var(--accent-primary)] hover:underline">
                                        {t('admin.launch.health.open', 'Подробнее')}
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    </section>

                    <section className={sectionClass}>
                        <SectionHeader
                            title={t('admin.launch.quiet.title', 'Бизнесы без записей 14 дней')}
                            description={fill(t('admin.launch.quiet.hint', 'Одобрены, но за 14 дней ни одной записи и ни одной позиции смены. Всего: {count}.'), {
                                count: data.businesses.quietTotal,
                            })}
                            className="mb-4"
                        />
                        {data.businesses.quiet.length === 0 ? (
                            <p className="type-body text-[var(--text-secondary)]">
                                {t('admin.launch.quiet.empty', 'Все одобренные бизнесы работали за последние 14 дней.')}
                            </p>
                        ) : (
                            <ul className="divide-y divide-[var(--border-subtle)]">
                                {data.businesses.quiet.map((business) => (
                                    <li key={business.id} className="flex items-center justify-between gap-3 py-3">
                                        <div className="min-w-0">
                                            <p className="type-body truncate text-[var(--text-primary)]">{business.name}</p>
                                            <p className="type-caption text-[var(--text-muted)]">
                                                {fill(t('admin.launch.quiet.approvedAt', 'одобрен {date}'), { date: dateLabel(business.approvedAt, locale) })}
                                            </p>
                                        </div>
                                        <Link href={`/admin/businesses/${business.id}`} className="type-label shrink-0 text-[var(--accent-primary)] hover:underline">
                                            {t('admin.launch.quiet.open', 'Открыть')}
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                        )}
                        {data.businesses.quietTotal > data.businesses.quiet.length ? (
                            <p className="type-caption mt-3 text-[var(--text-muted)]">
                                {fill(t('admin.launch.quiet.more', 'Показаны первые {shown} из {count}.'), {
                                    shown: data.businesses.quiet.length,
                                    count: data.businesses.quietTotal,
                                })}
                            </p>
                        ) : null}
                    </section>

                    <section className={sectionClass}>
                        <SectionHeader title={t('admin.launch.byDay.title', 'По дням')} className="mb-4" />
                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[640px] text-sm">
                                <thead>
                                    <tr className="text-left text-[var(--text-secondary)]">
                                        <th scope="col" className="py-2 pr-3 font-medium">{t('admin.launch.byDay.date', 'День')}</th>
                                        <th scope="col" className="py-2 pr-3 text-right font-medium">{t('admin.launch.byDay.applications', 'Заявки')}</th>
                                        <th scope="col" className="py-2 pr-3 text-right font-medium">{t('admin.launch.byDay.clients', 'Клиенты')}</th>
                                        <th scope="col" className="py-2 pr-3 text-right font-medium">{t('admin.launch.byDay.bookings', 'Записи')}</th>
                                        <th scope="col" className="py-2 pr-3 text-right font-medium">{t('admin.launch.byDay.online', 'Онлайн')}</th>
                                        <th scope="col" className="py-2 pr-3 text-right font-medium">{t('admin.launch.byDay.staff', 'На месте')}</th>
                                        <th scope="col" className="py-2 pr-3 text-right font-medium">{t('admin.launch.byDay.done', 'Визиты')}</th>
                                        <th scope="col" className="py-2 text-right font-medium">{t('admin.launch.byDay.noShow', 'Не пришли')}</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-[var(--border-subtle)] text-[var(--text-primary)]">
                                    {[...data.byDay].reverse().map((day) => (
                                        <tr key={day.date}>
                                            <th scope="row" className="py-2 pr-3 text-left font-normal">{dayLabel(day.date, locale)}</th>
                                            <td className="py-2 pr-3 text-right tabular-nums">{day.applications}</td>
                                            <td className="py-2 pr-3 text-right tabular-nums">{day.clientAccounts}</td>
                                            <td className="py-2 pr-3 text-right tabular-nums">{day.bookingsCreated}</td>
                                            <td className="py-2 pr-3 text-right tabular-nums">{day.online}</td>
                                            <td className="py-2 pr-3 text-right tabular-nums">{day.staffMade}</td>
                                            <td className="py-2 pr-3 text-right tabular-nums">{day.done}</td>
                                            <td className="py-2 text-right tabular-nums">{day.noShow}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </section>
                </>
            ) : null}
        </div>
    );
}

function Kpi({ label, value, hint, note }: { label: string; value: number; hint: string; note?: string }) {
    return (
        <div className={cardClass}>
            <p className="type-label text-[var(--text-secondary)]">{label}</p>
            <p className="type-metric mt-2 text-[var(--text-primary)]">{value}</p>
            <p className="type-caption mt-1 text-[var(--text-muted)]">{hint}</p>
            {note ? <p className="type-caption mt-1 text-[var(--text-muted)]">{note}</p> : null}
        </div>
    );
}
