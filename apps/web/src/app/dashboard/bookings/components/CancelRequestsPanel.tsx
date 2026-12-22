'use client';

import { requestReasonLabel } from '@shared-client/bookingHistory';
import type { BookingCancelRequestRowDto } from '@shared-client/types';
import { formatVisitWhen } from '@shared-client/visitFormat';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useOpenCancelRequests } from '@/components/dashboard/useOpenCancelRequests';
import Link from '@/components/ui/IntentLink';
import { getServiceName } from '@/lib/i18nHelpers';

/** «Мастера не смогут принять»: the visits that wait for a manager's decision, the soonest first; absent when none do. */
export function CancelRequestsPanel({ bizId, timeZone, bookingPath = '/booking' }: { bizId: string; timeZone: string; /** The administrator opens their own card. */ bookingPath?: string }) {
    const { t, locale } = useLanguage();
    const requests = useOpenCancelRequests(bizId).filter((request) => request.can_decide);
    if (requests.length === 0) return null;

    const note = (request: BookingCancelRequestRowDto) => {
        const service = request.service_name_ru
            ? getServiceName({ name_ru: request.service_name_ru, name_ky: request.service_name_ky, name_en: request.service_name_en }, locale) : null;
        return [request.staff_name, service, request.client_name].filter(Boolean).join(' · ');
    };
    const reason = (request: BookingCancelRequestRowDto) => {
        const label = requestReasonLabel(request);
        if (label.kind === 'text') return label.text;
        return t(label.kind === 'busy' ? 'booking.cancelRequest.askReason' : `booking.cancelReason.${label.code}`);
    };

    return (
        <section className="space-y-2" aria-labelledby="cancel-requests-title" data-testid="cancel-requests">
            <h2 id="cancel-requests-title" className="type-section-title text-[var(--text-primary)]">
                {t('booking.cancelRequest.listTitle', 'Мастера не смогут принять')} ({requests.length})
            </h2>
            <ul className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-card)] border border-[var(--border-default)] bg-[var(--surface-card)]">
                {requests.map((request) => (
                    <li key={request.id}>
                        <Link
                            href={`${bookingPath}/${request.booking_id}`}
                            className="flex min-h-11 items-center justify-between gap-3 px-4 py-3 hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                            data-testid="cancel-request-row"
                        >
                            <span className="min-w-0">
                                <span className="block text-[15px] font-medium text-[var(--text-primary)]">{formatVisitWhen(request.start_at, request.end_at, locale, timeZone)}</span>
                                <span className="block break-words text-sm text-[var(--text-secondary)]">{note(request)}</span>
                                <span className="block break-words text-sm text-[var(--text-secondary)]">
                                    {t('booking.cancelRequest.reason', 'Причина: {reason}').replace('{reason}', () => reason(request))}
                                </span>
                            </span>
                            <span aria-hidden className="shrink-0 text-[var(--text-muted)]">›</span>
                        </Link>
                    </li>
                ))}
            </ul>
        </section>
    );
}
