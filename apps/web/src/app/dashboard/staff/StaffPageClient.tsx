'use client';

import { AdministratorsSection } from './AdministratorsSection';
import FlashBanner from './FlashBanner';
import StaffListClient, { type StaffRow } from './StaffListClient';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import type { AdministratorsView } from '@/lib/administrator/team';
import type { StaffApplicationSummary } from '@/lib/staffApplicationSummary';

export default function StaffPageClient({ initialRows, pendingInvitationStaffIds, showDismissed = false, staffApplications = null, administrators = null, reception = false }: {
    initialRows: StaffRow[];
    pendingInvitationStaffIds?: string[];
    showDismissed?: boolean;
    /** Null: the reader does not decide on applications; `pending: null`: they could not be counted. */
    staffApplications?: StaffApplicationSummary;
    /** For the owner only; null for everybody else. */
    administrators?: { view: AdministratorsView | null; branches: Array<{ id: string; name: string }>; timeZone: string } | null;
    /** The reader owns a business with the reception: who opens the work screen on its tablet is chosen on that page. */
    reception?: boolean;
}) {
    const { t } = useLanguage();
    const waiting = staffApplications?.pending ?? 0;
    const other = buttonStyles({ variant: 'outline' });
    const applications = '/dashboard/role-applications';

    return (
        <main className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="type-page-title text-[var(--text-primary)]">{t('staff.title')}</h1>
                <Link href="/dashboard/staff/new" className={buttonStyles()}>{t('staff.new.title')}</Link>
            </div>
            <FlashBanner showInitially={showDismissed} text={t('staff.dismissed')} />
            {waiting > 0 ? (
                <AlertBanner
                    variant="info"
                    title={`${t('dashboard.applications.title')}: ${waiting}`}
                    message={t('dashboard.applications.pending')}
                    action={<Link href={applications} className={buttonStyles({ size: 'sm' })}>{t('dashboard.applications.review')}</Link>}
                />
            ) : null}
            <nav aria-label={t('staff.list.more')} className="flex flex-wrap gap-2">
                <Link href="/dashboard/schedule" className={other} data-testid="schedule-entry">{t('teamSchedule.entry')}</Link>
                {reception ? <Link href="/dashboard/reception" className={other} data-testid="reception-entry">{t('receptionOwner.title')}</Link> : null}
                {/* The ones decided on earlier are there too. */}
                {staffApplications && waiting === 0 ? <Link href={applications} className={other}>{t('dashboard.applications.title')}</Link> : null}
            </nav>
            <StaffListClient initialRows={initialRows} pendingInvitationStaffIds={pendingInvitationStaffIds} />
            {administrators ? <AdministratorsSection {...administrators} /> : null}
        </main>
    );
}
