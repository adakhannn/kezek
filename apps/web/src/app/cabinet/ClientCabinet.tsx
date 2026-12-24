'use client';

import type { BookingStatus } from '@core-domain/booking';
import { useState } from 'react';

import ActiveQueueCard from './components/ActiveQueueCard';
import MyVisitPackagesBlock from './components/MyVisitPackagesBlock';
import RebookBlock from './components/RebookBlock';
import StaffInvitationsBlock from './components/StaffInvitationsBlock';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { dayParts, shortMonth, type FlowLocale } from '@/app/b/[slug]/flow/bookingFormat';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { StatusChip } from '@/components/ui/StatusChip';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { cabinetBookingServices, type CabinetVisitService } from '@/lib/cabinetBookingServices';
import { getServiceName } from '@/lib/i18nHelpers';
import { logError } from '@/lib/log';
import { rebookBookingPath, type RebookAction, type RebookCandidate } from '@/lib/rebookPreset';
import { formatDateInTz, getBusinessTimezone, toLabel } from '@/lib/time';

type Booking = {
    id: string;
    status: BookingStatus;
    source?: string | null;
    start_at: string;
    end_at: string;
    promotion_applied?: Record<string, unknown> | null;
    subscription_applied?: Record<string, unknown> | null;
    service_id?: string | null;
    staff_id?: string | null;
    branch_id?: string | null;
    biz_id?: string | null;
    booking_services?: CabinetVisitService[] | null;
    services?:
        | { id: string; name_ru: string; name_ky?: string | null; name_en?: string | null; duration_min: number }[]
        | { id: string; name_ru: string; name_ky?: string | null; name_en?: string | null; duration_min: number }
        | null;
    staff?: { id: string; full_name: string }[] | { id: string; full_name: string } | null;
    branches?:
        | { id: string; name: string; lat: number | null; lon: number | null; address: string | null }[]
        | { id: string; name: string; lat: number | null; lon: number | null; address: string | null }
        | null;
    businesses?: { id: string; name: string; slug: string; tz?: string | null }[] | { id: string; name: string; slug: string; tz?: string | null } | null;
    reviews?: { id: string; rating: number; comment: string | null }[] | null;
};

type Tab = 'upcoming' | 'past';
type T = (key: string, fallback?: string) => string;

function first<T>(v: T | T[] | null | undefined): T | null {
    if (!v) return null;
    return Array.isArray(v) ? (v[0] ?? null) : v;
}

/** What a list row and the next-visit card show of one booking. */
function visitOf(booking: Booking, locale: FlowLocale, t: T) {
    const business = first(booking.businesses);
    const tz = getBusinessTimezone(business?.tz);
    const day = formatDateInTz(new Date(booking.start_at), tz);
    const services = cabinetBookingServices(booking);
    const service = services.map((item) => getServiceName(item, locale)).filter(Boolean).join(', ')
        || t('cabinet.bookings.card.service', 'Услуга');
    const time = `${toLabel(new Date(booking.start_at), tz)}–${toLabel(new Date(booking.end_at), tz)}`;
    return { business, day, services, service, time, salon: business?.name ?? '' };
}

const statusKey = (status: string) => (status === 'no_show' ? 'noShow' : status);

/**
 * The date block: the day number over the month. Next-visit card: 72 px, radius 12, day in `display`
 * over the genitive month; rows: 48 px, radius 8, short month (direction C §5.7).
 */
function DateBlock({ day, month, large = false }: { day: number; month: string; large?: boolean }) {
    return (
        <span
            aria-hidden="true"
            className={`flex shrink-0 flex-col items-center justify-center bg-[var(--surface-raised)] text-[var(--text-primary)] ${large ? 'h-[72px] w-[72px] rounded-[var(--radius-card)]' : 'h-12 w-12 rounded-[var(--radius-chip)]'}`}
        >
            <span className={`kz-tabular ${large ? 'kz-type-display' : 'text-[17px] font-semibold leading-5'}`}>{day}</span>
            <span className={`${large ? 'kz-type-caption' : 'text-[11px] leading-4'} text-[var(--text-secondary)]`}>{month}</span>
        </span>
    );
}

/**
 * «Мои записи» (client design §4.6, direction C §5.7): the next visit as a card, «Предстоящие | Прошедшие», rows that
 * open the booking (cancel, reschedule, review and «Записаться снова» live there), «Повторить» on a
 * completed row, then «Записаться снова» and the visit packages.
 */
export default function ClientCabinet({
    userId: _userId,
    upcoming,
    past,
    rebook,
    rebookCandidates = [],
    queued = false,
}: {
    userId: string;
    upcoming: Booking[];
    past: Booking[];
    /** «Записаться снова» per completed visit (null = hidden); undefined when the check failed. */
    rebook?: Record<string, { action: RebookAction; href: string } | null>;
    rebookCandidates?: RebookCandidate[];
    /** The client stands in a live queue: its card replaces the visit, whose time is only an estimate. */
    queued?: boolean;
}) {
    const { t, locale } = useLanguage();
    const flowLocale: FlowLocale = locale === 'ky' || locale === 'en' ? locale : 'ru';
    const [tab, setTab] = useState<Tab>('upcoming');

    // The count is a badge after the label (only when > 0); the accessible name keeps «Предстоящие · 2».
    const segment = (key: Tab, count: number) => {
        const label = t(`cabinet.list.${key}`, key === 'upcoming' ? 'Предстоящие' : 'Прошедшие');
        return {
            value: key,
            label,
            count,
            ariaLabel: count > 0 ? t('cabinet.list.withCount', '{label} · {count}').replace('{label}', label).replace('{count}', String(count)) : undefined,
        };
    };

    const next = upcoming[0] ?? null;
    const nextVisit = next ? visitOf(next, flowLocale, t) : null;
    const nextParts = nextVisit ? dayParts(nextVisit.day, flowLocale) : null;
    const list = tab === 'upcoming' ? upcoming : past;

    function rebookHref(booking: Booking, services: { id: string }[], slug: string | undefined): string | null {
        if (booking.status !== 'paid' || !slug) return null;
        if (rebook) return rebook[booking.id]?.href ?? null;
        // The server check failed: the link carries the visit and the booking form re-checks it.
        return rebookBookingPath(slug, {
            branchId: booking.branch_id ?? first(booking.branches)?.id ?? null,
            staffId: booking.staff_id ?? first(booking.staff)?.id ?? null,
            serviceIds: services.map((service) => service.id),
        });
    }

    function clearDraft(bizId: string | null | undefined) {
        try {
            if (bizId) window.localStorage.removeItem(`booking_state_${bizId}`);
        } catch (error) {
            // The selection travels in the link even if browser storage is unavailable.
            logError('ClientCabinet', 'rebook: failed to clear previous draft', error);
        }
    }

    return (
        <div className="space-y-6">
            {/* The «Мои записи» tab above names the page. */}
            <h1 className="sr-only">{t('cabinet.bookings.title', 'Мои записи')}</h1>
            <ActiveQueueCard expected={queued} />
            <StaffInvitationsBlock />

            {next && nextVisit && nextParts ? (
                <section aria-labelledby="cabinet-next-visit">
                    <h2 id="cabinet-next-visit" className="kz-type-caption mb-2 text-[var(--text-secondary)]">
                        {t('cabinet.list.nextVisit', 'Следующий визит')}
                    </h2>
                    <Link
                        href={`/booking/${next.id}`}
                        className="flex items-center gap-4 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 transition-colors hover:border-[var(--border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        data-testid="cabinet-next-visit"
                    >
                        <DateBlock day={nextParts.day} month={nextParts.dayMonth.replace(/^\d+[-\s]?/, '')} large />
                        <span className="min-w-0 flex-1 space-y-0.5">
                            <span className="kz-type-headline kz-tabular block text-[var(--text-primary)]" data-testid="cabinet-next-visit-time">{nextVisit.time}</span>
                            <span className="kz-type-body-medium line-clamp-2 text-[var(--text-primary)]" data-testid="cabinet-next-visit-service">{nextVisit.service}</span>
                            {nextVisit.salon ? <span className="kz-type-caption block truncate text-[var(--text-secondary)]">{nextVisit.salon}</span> : null}
                        </span>
                        {next.status === 'hold' ? <StatusChip status="hold" label={t('booking.status.hold', 'В ожидании')} /> : null}
                    </Link>
                </section>
            ) : null}

            <SegmentedControl<Tab>
                options={[segment('upcoming', upcoming.length), segment('past', past.length)]}
                value={tab}
                onChange={setTab}
                ariaLabel={t('cabinet.list.segmentLabel', 'Какие записи показать')}
                fullWidth
            />

            <section data-testid={`cabinet-list-${tab}`}>
                {list.length === 0 ? (
                    tab === 'upcoming' ? (
                        <EmptyState
                            icon={
                                <svg aria-hidden="true" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                                </svg>
                            }
                            title={t('cabinet.list.emptyTitle', 'Записей пока нет')}
                            description={t('cabinet.list.emptyMessage', 'Выберите услугу и время — ближайший визит появится здесь.')}
                            action={
                                <Link href="/" className={buttonStyles({ variant: 'primary', size: 'lg' })}>
                                    {t('cabinet.list.emptyAction', 'Открыть каталог')}
                                </Link>
                            }
                        />
                    ) : (
                        <EmptyState
                            compact
                            icon={
                                <svg aria-hidden="true" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                                </svg>
                            }
                            title={t('cabinet.bookings.empty.past.title', 'История записей пока пуста')}
                            description={t('cabinet.bookings.empty.past.desc', 'Здесь будут ваши прошедшие и отменённые записи, в том числе отмены будущих визитов')}
                        />
                    )
                ) : (
                    <ul className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]">
                        {list.map((booking) => {
                            const visit = visitOf(booking, flowLocale, t);
                            // Upcoming rows show only «В ожидании»; past rows show everything but «Выполнено» (an unclosed visit too).
                            const showStatus = tab === 'upcoming' ? booking.status === 'hold' : booking.status !== 'paid';
                            const again = tab === 'past' ? rebookHref(booking, visit.services, visit.business?.slug) : null;
                            return (
                                <li key={booking.id} className="flex items-center gap-2 pr-2" data-testid="cabinet-booking-row">
                                    <Link
                                        href={`/booking/${booking.id}`}
                                        className="flex min-h-[72px] min-w-0 flex-1 items-center gap-3 rounded-[var(--radius-card)] px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
                                    >
                                        <DateBlock day={dayParts(visit.day, flowLocale).day} month={shortMonth(visit.day, flowLocale)} />
                                        <span className="min-w-0 flex-1">
                                            <span className="kz-type-body-medium block truncate text-[var(--text-primary)]">{visit.service}</span>
                                            <span className="kz-type-caption kz-tabular block truncate text-[var(--text-secondary)]">
                                                {[visit.time, visit.salon, booking.source === 'walk_in' ? t('queue.workspace.title') : null].filter(Boolean).join(' · ')}
                                            </span>
                                        </span>
                                        {showStatus ? <StatusChip status={booking.status} label={t(`booking.status.${statusKey(booking.status)}`, booking.status)} /> : null}
                                    </Link>
                                    {again ? (
                                        <Link
                                            href={again}
                                            onClick={() => clearDraft(booking.biz_id ?? visit.business?.id)}
                                            aria-label={t('cabinet.list.rebookLabel', 'Повторить: {service}').replace('{service}', visit.service)}
                                            className="kz-type-callout inline-flex min-h-11 shrink-0 items-center rounded-[var(--radius-chip)] px-2 font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                                            data-testid="cabinet-row-rebook"
                                        >
                                            {t('cabinet.list.rebook', 'Повторить')}
                                        </Link>
                                    ) : null}
                                </li>
                            );
                        })}
                    </ul>
                )}
            </section>

            <RebookBlock candidates={rebookCandidates} />
            <MyVisitPackagesBlock />
        </div>
    );
}
