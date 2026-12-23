'use client';

import { formatVisitDate } from '@shared-client/visitFormat';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { formatStaffName } from '@/lib/i18nHelpers';
import { logError } from '@/lib/log';
import type { RebookCandidate, RebookVisitService } from '@/lib/rebookPreset';

/**
 * «Записаться снова» at the top of the client cabinet (docs/REBOOK.md): the last distinct
 * (business, master, services) combinations of completed visits. Nothing is shown without them.
 */
export default function RebookBlock({ candidates }: { candidates: RebookCandidate[] }) {
    const { t, locale } = useLanguage();
    if (candidates.length === 0) return null;

    const serviceName = (service: RebookVisitService) =>
        (locale === 'ky' && service.name_ky) || (locale === 'en' && service.name_en) || service.name_ru;

    function clearDraft(bizId: string) {
        try {
            window.localStorage.removeItem(`booking_state_${bizId}`);
        } catch (error) {
            // The selection travels in the link even if browser storage is unavailable.
            logError('RebookBlock', 'failed to clear previous booking draft', error);
        }
    }

    return (
        <section
            aria-labelledby="rebook-title"
            className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 sm:p-5"
            data-testid="rebook-block"
        >
            <h2 id="rebook-title" className="kz-type-headline text-[var(--text-primary)]">
                {t('cabinet.rebook.title', 'Записаться снова')}
            </h2>
            <p className="kz-type-caption mt-1 text-[var(--text-secondary)]">
                {t('cabinet.rebook.subtitle', 'Те же мастер и услуги — останется выбрать время')}
            </p>
            <ul className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                {candidates.map((candidate) => {
                    const services = candidate.services.map(serviceName).join(' + ');
                    const actionLabel = candidate.action === 'slots'
                        ? t('cabinet.rebook.action.slots', 'Выбрать время')
                        : candidate.action === 'choose_staff'
                            ? t('cabinet.rebook.action.chooseStaff', 'Выбрать мастера')
                            : t('cabinet.rebook.action.businessPage', 'Открыть страницу');
                    return (
                        <li
                            key={candidate.booking_id}
                            className="flex flex-col gap-3 rounded-[var(--radius-card)] bg-[var(--surface-raised)] p-3"
                            data-testid="rebook-candidate"
                        >
                            <div className="min-w-0 space-y-1">
                                <p className="kz-type-body-strong truncate text-[var(--text-primary)]">{candidate.business.name}</p>
                                {services ? <p className="kz-type-body-medium text-[var(--text-primary)]">{services}</p> : null}
                                {candidate.staff && candidate.staff_available ? (
                                    <p className="type-caption text-[var(--text-secondary)]">
                                        {formatStaffName(candidate.staff.full_name, locale)}
                                        {candidate.branch ? ` • ${candidate.branch.name}` : ''}
                                    </p>
                                ) : null}
                                {candidate.action === 'choose_staff' ? (
                                    <p className="type-caption text-[var(--status-warning)]">
                                        {t('booking.rebook.staffUnavailableNamed')
                                            .replace('{name}', candidate.staff ? formatStaffName(candidate.staff.full_name, locale) : t('booking.review.master'))}
                                    </p>
                                ) : null}
                                {candidate.action === 'business_page' ? (
                                    <p className="type-caption text-[var(--status-warning)]">
                                        {t('cabinet.rebook.servicesUnavailable', 'Этой услуги больше нет — посмотрите другие на странице заведения')}
                                    </p>
                                ) : null}
                                <p className="type-caption text-[var(--text-muted)]">
                                    {t('cabinet.rebook.lastVisit', 'Последний визит: {date}')
                                        .replace('{date}', formatVisitDate(candidate.last_visit_at, locale, candidate.business.tz))}
                                </p>
                            </div>
                            <a
                                href={candidate.web_path}
                                onClick={() => clearDraft(candidate.business.id)}
                                className={buttonStyles({ variant: 'outline', size: 'md', className: 'mt-auto' })}
                            >
                                {actionLabel}
                            </a>
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}
