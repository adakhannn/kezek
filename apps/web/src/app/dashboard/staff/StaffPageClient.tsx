'use client';


import { AdministratorsSection } from './AdministratorsSection';
import FlashBanner from './FlashBanner';
import StaffListClient from './StaffListClient';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import Link from '@/components/ui/IntentLink';
import type { AdministratorsView } from '@/lib/administrator/team';

type Row = {
    id: string;
    full_name: string;
    is_active: boolean | null;
    branch_id: string;
    branches: { name: string } | null;
};

export default function StaffPageClient({
    initialRows,
    pendingInvitationStaffIds,
    showDismissed,
    bizName,
    bizCity,
    staffApplications,
    administrators = null,
    reception = false,
}: {
    initialRows: Row[];
    pendingInvitationStaffIds?: string[];
    showDismissed?: boolean;
    bizName?: string | null;
    bizCity?: string | null;
    staffApplications?: import('@/lib/staffApplicationSummary').StaffApplicationSummary;
    /** For the owner only; null for everybody else. */
    administrators?: { view: AdministratorsView | null; branches: Array<{ id: string; name: string }>; timeZone: string } | null;
    /** The reader owns a business with the reception: who opens the work screen on its tablet is chosen on that page. */
    reception?: boolean;
}) {
    const { t } = useLanguage();

    const displayBizName = bizName || t('finance.biz.defaultName', 'Ваш бизнес в Kezek');

    return (
        <main className="mx-auto max-w-7xl px-4 py-6 lg:px-8 lg:py-8 space-y-6">
            {/* Заголовок и кнопка добавления */}
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h1 className="text-2xl font-semibold text-[var(--text-primary)]">
                        {t('staff.title', 'Сотрудники')}
                    </h1>
                    <p className="mt-1 text-sm text-[var(--text-muted)]">
                        {t('staff.subtitle', 'Управление сотрудниками и их услугами')}
                    </p>
                    <p className="mt-1 text-xs text-[var(--text-muted)]">
                        {t('staff.biz.context', 'Бизнес')}: {displayBizName}
                        {bizCity ? ` · ${bizCity}` : ''}
                    </p>
                </div>
                <div className="flex items-center gap-3">
                    <Link
                        href="/dashboard/staff/new"
                        className="inline-flex items-center gap-2 rounded-lg bg-[var(--ink-fill)] px-4 py-2 text-sm font-semibold text-[var(--on-ink)] shadow-sm transition hover:bg-[var(--ink-fill-pressed)]"
                    >
                        <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                        </svg>
                        {t('staff.addStaff', 'Добавить сотрудника')}
                    </Link>
                </div>
            </div>

            <FlashBanner showInitially={showDismissed ?? false} text={t('staff.dismissed', 'Сотрудник уволен.')} />

            {staffApplications && (
                <Link href="/dashboard/role-applications"
                    className="flex min-h-16 flex-col gap-3 rounded-2xl border border-[var(--border-default)] bg-[var(--surface-raised)] p-4 transition hover:bg-[var(--border-subtle)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                        <h2 className="font-semibold text-[var(--text-primary)]">
                            {t('dashboard.applications.title', 'Заявки сотрудников')}
                            {staffApplications.pending != null && staffApplications.pending > 0 && (
                                <span className="ml-2 inline-flex min-w-7 items-center justify-center rounded-full bg-[var(--ink-fill)] px-2 py-0.5 text-sm text-[var(--on-ink)]">{staffApplications.pending}</span>
                            )}
                        </h2>
                        <p className="mt-1 text-sm text-[var(--text-secondary)]">
                            {staffApplications.pending === null
                                ? t('dashboard.applications.unavailable', 'Не удалось загрузить количество. Откройте список заявок.')
                                : staffApplications.pending > 0
                                    ? t('dashboard.applications.pending', 'Ожидают вашего решения. Рассмотрите заявки и выберите филиал для новых сотрудников.')
                                    : t('dashboard.applications.empty', 'Новых заявок нет. История рассмотрения доступна здесь.')}
                        </p>
                    </div>
                    <span className="shrink-0 font-semibold text-[var(--accent-text)]">{t('dashboard.applications.open', 'Открыть заявки')} →</span>
                </Link>
            )}
            <Link href="/dashboard/schedule" data-testid="schedule-entry"
                className="flex min-h-16 items-center justify-between gap-3 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 transition hover:border-[var(--border-strong)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]">
                <div className="min-w-0">
                    <h2 className="font-semibold text-[var(--text-primary)]">{t('teamSchedule.entry')}</h2>
                    <p className="mt-1 text-sm text-[var(--text-secondary)]">{t('teamSchedule.entryHint')}</p>
                </div>
                <span aria-hidden="true" className="shrink-0 font-semibold text-[var(--accent-text)]">→</span>
            </Link>
            {reception ? (
                <Link href="/dashboard/reception" data-testid="reception-entry"
                    className="flex min-h-16 items-center justify-between gap-3 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 transition hover:border-[var(--border-strong)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]">
                    <div className="min-w-0">
                        <h2 className="font-semibold text-[var(--text-primary)]">{t('receptionOwner.title')}</h2>
                        <p className="mt-1 text-sm text-[var(--text-secondary)]">{t('receptionOwner.entryHint')}</p>
                    </div>
                    <span aria-hidden="true" className="shrink-0 font-semibold text-[var(--accent-text)]">→</span>
                </Link>
            ) : null}
            <StaffListClient initialRows={initialRows} pendingInvitationStaffIds={pendingInvitationStaffIds} />
            {administrators ? <AdministratorsSection {...administrators} /> : null}
        </main>
    );
}

