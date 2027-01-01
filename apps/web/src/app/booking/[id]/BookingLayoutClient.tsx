'use client';

import { canCancel as canCancelStatus, clientBookingActions, type BookingStatus } from '@core-domain/booking';
import { moveReason } from '@shared-client/bookingHistory';
import { readablePhone } from '@shared-client/phoneInput';
import type { BookingCancellationDto, BookingHistoryDto, BookingMoveDto } from '@shared-client/types';
import { formatVisitWhen } from '@shared-client/visitFormat';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type ReactNode } from 'react';

import { BookingClientCardBlock, type BookingClientCardInfo } from './BookingClientCardBlock';
import { BookingHistoryBlock } from './BookingHistoryBlock';
import { BookingSuccess } from './BookingSuccess';
import { BookingTeamActions } from './BookingTeamActions';
import { GuestCancel } from './GuestCancel';
import { GuestKeepBooking } from './GuestKeepBooking';
import { bookingCalendarPath, UpcomingIcon } from './bookingCalendarLink';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { dayName, durationLabel, priceLabel, type FlowLocale } from '@/app/b/[slug]/flow/bookingFormat';
import { salonPageHref } from '@/app/b/[slug]/flow/timeStepModel';
import RescheduleDialog from '@/app/cabinet/components/RescheduleDialog';
import ReviewDialog from '@/app/cabinet/components/ReviewDialog';
import { buttonStyles } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import Link from '@/components/ui/IntentLink';
import { PersonAvatar } from '@/components/ui/PersonAvatar';
import { StatusChip } from '@/components/ui/StatusChip';
import { phoneHref, whatsAppHref } from '@/lib/businessContacts';
import { directionsUrl, mapUrl } from '@/lib/directions';
import { formatMoneyAmount } from '@/lib/finance/financeFormat';
import { rememberGuestVisit } from '@/lib/guestVisits';
import { getServiceName } from '@/lib/i18nHelpers';
import { logError } from '@/lib/log';
import { rebookBookingPath } from '@/lib/rebookPreset';
import { formatDateInTz, getBusinessTimezone, toLabel } from '@/lib/time';
import { transliterate } from '@/lib/transliterate';
import { bookingAheadUntil, forgetVisitAhead, rememberVisitAhead } from '@/lib/viewerMemory';

/**
 * Who opened the page:
 * - `client`: the signed-in client of the booking (manages it here);
 * - `staff`: a master, manager or admin who reads it through RLS (no client actions);
 * - `guest`: anyone with the link, through the public receipt (nothing about the client; cancels with the end of the phone).
 */
export type BookingViewer = 'client' | 'staff' | 'guest';

export type BookingVisitService = {
    id?: string | null;
    name_ru: string;
    name_ky: string | null;
    name_en: string | null;
    duration_min: number | null;
    price_from?: number | null;
    price_to?: number | null;
};

type BookingLayoutProps = {
    bookingId: string;
    services: BookingVisitService[] | null;
    masterName: string;
    masterAvatarUrl?: string | null;
    /** The client's own booking for someone else: the person who comes. */
    visitorName?: string | null;
    /** What the client asked for with this visit; a guest's page, open to whoever has the link, does not get it. */
    clientNote?: string | null;
    startAt: Date;
    endAt?: Date | null;
    status: string;
    branch?: { name: string | null; address: string | null; lat?: number | null; lon?: number | null } | null;
    promotionApplied?: Record<string, unknown> | null;
    subscriptionApplied?: Record<string, unknown> | null;
    /** businesses.tz of the booking; NULL or unknown means Asia/Bishkek (ARCH-11). */
    timeZone?: string | null;
    viewer?: BookingViewer;
    /** The booking was made without an account: whoever knows the end of its phone may cancel it on this page (W-024). */
    guestMayCancel?: boolean;
    /** The signed-in client of the booking: their browser remembers that the home page has a visit to show (lib/viewerMemory). */
    clientId?: string | null;
    /**
     * A visit from the live queue (docs/WALK_IN_QUEUE.md): its time is an estimate that moves with the queue. While it is ahead the client
     * follows and leaves it in «Моя очередь»; nothing to reschedule or to put in a calendar.
     */
    walkIn?: boolean;
    /** Opened by the booking flow right after the create: «Вы записаны» instead of the hero. */
    created?: boolean;
    salonName?: string | null;
    /** Null when the salon's page does not open. */
    salonSlug?: string | null;
    /** «Позвонить» and «WhatsApp»: the branch's own contacts, else the salon's (visitContacts). The team calls its client instead. */
    phone?: string | null;
    whatsapp?: string | null;
    /** The booking's business, branch and master: reschedule slots and «Записаться снова» are theirs. */
    ids?: { bizId: string | null; branchId: string | null; staffId: string | null };
    /** The client's review of a completed visit. */
    review?: { id: string; rating: number; comment: string | null } | null;
    /** The team's view (viewer staff): the client's «Важно» notes and «Карточка клиента» (client card step 2). */
    clientCard?: BookingClientCardInfo | null;
    /** A cancelled booking: the side that cancelled and the reason (docs/BOOKING_CANCELLATION.md). */
    cancellation?: BookingCancellationDto | null;
    /** The team's view: who changed the booking, when and why. */
    history?: BookingHistoryDto | null;
    /** The business moved the booking: where it was and why; for its client and the guest with the link. */
    move?: BookingMoveDto | null;
    /**
     * The confirmed visit's day was closed under it (the master is absent or the branch closed, «Закрыть и решить позже»):
     * «Салон уточняет время» instead of «Подтверждено», without the reason. Client and guest only.
     */
    dayClosed?: boolean;
    /** The team's view: the list of bookings to go back to. */
    teamList?: string | null;
};

type Place = { name: string | null; address: string | null; lat?: number | null; lon?: number | null };

function Icon({ children }: { children: ReactNode }) {
    return (
        <svg aria-hidden="true" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
            {children}
        </svg>
    );
}

const tileClass =
    'flex min-h-16 flex-1 flex-col items-center justify-center gap-1 rounded-[var(--radius-card)] bg-[var(--surface-raised)] px-2 py-2 text-[13px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-emphasis)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

/** A link inside a row: the row's own padding is part of it, so a finger does not have to hit one line of text. */
const ROW_LINK = '-mb-3 block py-3 text-[var(--accent-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

function DetailRow({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
    return (
        <div className="flex items-start justify-between gap-4 px-4 py-3" data-testid={testId}>
            <dt className="shrink-0 text-[15px] text-[var(--text-secondary)]">{label}</dt>
            <dd className="min-w-0 text-right text-[15px] text-[var(--text-primary)]">{children}</dd>
        </div>
    );
}

/**
 * Booking details (client design §4.5): hero on the page (status, date, time, services, length and
 * price), quick actions (directions, call, WhatsApp), the status track, details rows and, for the
 * booking's client, reschedule / cancel while allowed and review / «Записаться снова» after the visit.
 * Right after the booking flow, «Вы записаны» stands in for the hero.
 */
export default function BookingLayoutClient({
    bookingId,
    services,
    masterName,
    visitorName = null,
    clientNote = null,
    masterAvatarUrl = null,
    startAt,
    endAt,
    status,
    branch,
    promotionApplied,
    subscriptionApplied,
    timeZone,
    viewer = 'guest',
    guestMayCancel = false,
    clientId = null,
    walkIn = false,
    created = false,
    salonName = null,
    salonSlug = null,
    phone = null,
    whatsapp = null,
    ids,
    review = null,
    clientCard = null,
    cancellation = null,
    history = null,
    move = null,
    dayClosed = false,
    teamList = null,
}: BookingLayoutProps) {
    const { t, locale } = useLanguage();
    const router = useRouter();
    const flowLocale: FlowLocale = locale === 'ky' || locale === 'en' ? locale : 'ru';
    const tz = getBusinessTimezone(timeZone);
    const [confirmCancel, setConfirmCancel] = useState(false);
    const [cancelling, setCancelling] = useState(false);
    const [cancelError, setCancelError] = useState<string | null>(null);
    const [rescheduleOpen, setRescheduleOpen] = useState(false);
    const [reviewOpen, setReviewOpen] = useState(false);

    const visitServices = services ?? [];
    const serviceNames = visitServices.map((service) => getServiceName(service, flowLocale)).filter(Boolean);
    const totalMin = visitServices.reduce((sum, service) => sum + (service.duration_min && service.duration_min > 0 ? service.duration_min : 0), 0);
    const priceFrom = visitServices.reduce((sum, service) => sum + (service.price_from ?? 0), 0);
    const priceTo = visitServices.reduce((sum, service) => sum + (service.price_to ?? service.price_from ?? 0), 0);
    const meta = [totalMin > 0 ? durationLabel(totalMin, t) : null, priceLabel(priceFrom, priceTo, t)].filter(Boolean).join(' · ');

    const day = formatDateInTz(startAt, tz);
    const date = dayName(day, flowLocale);
    const time = endAt ? `${toLabel(startAt, tz)}–${toLabel(endAt, tz)}` : toLabel(startAt, tz);
    const waitsForSalon = dayClosed && status === 'confirmed' && viewer !== 'staff';
    const statusKey = waitsForSalon ? 'dayClosed' : status === 'no_show' ? 'noShow' : status;
    const master = locale === 'en' && masterName ? transliterate(masterName) : masterName;
    const hasMaster = !!master && master !== '—';

    const place: Place | null = branch ? { name: branch.name, address: branch.address, lat: branch.lat, lon: branch.lon } : null;
    const directions = place && viewer !== 'staff' ? directionsUrl(place) : null;
    const branchMap = place ? mapUrl(place) : null;
    // Whom the team expects, as in the app: the name and the phone the salon already has in its own lists.
    const expected = viewer === 'staff' ? { name: clientCard?.clientName?.trim() || null, phone: clientCard?.clientPhone?.trim() || null } : null;
    const teamClient = expected?.name || expected?.phone ? expected : null;
    // The client and the guest reach the salon, the team reaches its client.
    const callTo = viewer === 'staff' ? expected?.phone : phone;
    const writeTo = viewer === 'staff' ? expected?.phone : whatsapp;
    const callHref = callTo ? phoneHref(callTo.replace(/[^\d+]/g, '')) : null;
    const whatsappHref = writeTo?.replace(/\D/g, '') ? whatsAppHref(writeTo) : null;
    const newTab = t('booking.visit.newTab', 'откроется в новой вкладке');
    const directionsLabel = t('booking.visit.quick.directions', 'Маршрут');

    // The same rules as «Мои записи» and the app (R25-10): the client cancels or reschedules until the
    // start; then, or for a booking with a benefit, only the business does.
    const actions = clientBookingActions({ status, startAt, promotionApplied, subscriptionApplied });
    const isClient = viewer === 'client';
    const live = status === 'hold' || status === 'confirmed';
    const inQueue = isClient && walkIn && live;
    const canCancel = isClient && !inQueue && canCancelStatus(status as BookingStatus) && actions.canCancel;
    const guestCancels = viewer === 'guest' && guestMayCancel && canCancelStatus(status as BookingStatus) && actions.canCancel;
    const canReschedule = isClient && !walkIn && actions.canReschedule && !!(ids?.bizId && ids.branchId && ids.staffId);
    const completed = status === 'paid';
    const canReview = isClient && completed;
    // Still ahead: «Сохраните запись» of a guest, «Добавить в календарь» of a client.
    const ahead = live && !actions.started;
    // The link of «Вы записаны» may be opened again later: a cancelled or finished visit is not greeted.
    const greeted = created && ahead;
    const guestVisitEndsAt = viewer === 'guest' && ahead ? (endAt ?? startAt).getTime() : null;
    useEffect(() => {
        if (guestVisitEndsAt !== null) rememberGuestVisit({ id: bookingId, endsAt: guestVisitEndsAt }, greeted);
    }, [bookingId, greeted, guestVisitEndsAt]);
    const expectedUntil = bookingAheadUntil(startAt);
    useEffect(() => {
        if (!clientId) return;
        if (live) rememberVisitAhead(clientId, expectedUntil);
        else forgetVisitAhead(clientId, expectedUntil);
    }, [clientId, expectedUntil, live]);
    const keepBooking = viewer === 'guest' && ahead ? <GuestKeepBooking bookingId={bookingId} shareTitle={[salonName?.trim(), date, time].filter(Boolean).join(', ')} /> : null;
    const serviceIds = visitServices.map((service) => service.id).filter((id): id is string => !!id);
    // A completed visit goes to «Время» with the same master and services (the W4 rebook entry).
    const bookAgainHref = isClient && completed && salonSlug
        ? rebookBookingPath(salonSlug, { branchId: ids?.branchId ?? null, staffId: ids?.staffId ?? null, serviceIds })
        : null;
    // A cancelled or missed visit has no preset (M5 #7): the salon page with its branch and services
    // ticked, «Любой мастер»; the salon page drops what is gone.
    const repeatHref = isClient && (status === 'cancelled' || status === 'no_show') && salonSlug
        ? salonPageHref({ slug: salonSlug, branchId: ids?.branchId ?? null, serviceIds, staffId: null })
        : null;
    // A guest whose booking is cancelled, by the salon or by themselves: the salon page, the only preset a receipt may carry.
    const guestAgainHref = viewer === 'guest' && status === 'cancelled' && salonSlug ? `/b/${salonSlug}` : null;
    const rescheduleBooking = useMemo(
        () => (ids?.bizId && ids.branchId && ids.staffId
            ? {
                  id: bookingId,
                  bizId: ids.bizId,
                  branchId: ids.branchId,
                  staffId: ids.staffId,
                  startAt: startAt.toISOString(),
                  // The command keeps the booked duration; slots are sought for the same.
                  durationMin: Math.max(1, Math.round(((endAt ?? startAt).getTime() - startAt.getTime()) / 60_000)),
                  timeZone: tz,
                  serviceIds,
              }
            : null),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- dates and ids by value
        [bookingId, ids?.bizId, ids?.branchId, ids?.staffId, startAt.getTime(), endAt?.getTime(), tz, serviceIds.join(',')],
    );

    let notice: string | null = null;
    if (viewer === 'staff') {
        // Not next to buttons that do change it, nor on a cancelled or finished booking: no cabinet changes it any more.
        if ((status === 'hold' || status === 'confirmed') && !Object.values(history?.actions ?? {}).some(Boolean)) notice = t('booking.visit.staffView');
    } else if (!inQueue && actions.started && (status === 'hold' || status === 'confirmed')) {
        notice = t('booking.details.startedNotice');
    } else if (isClient && !walkIn && actions.rescheduleNeedsBusiness) {
        notice = t('booking.details.benefitRescheduleNotice');
    } else if (viewer === 'guest' && actions.canCancel) {
        notice = t(guestMayCancel ? 'booking.contactHint' : 'booking.contactHintAccount');
    }

    const promotionTitle = promotionApplied && typeof promotionApplied === 'object'
        ? String(promotionApplied.promotion_title || promotionApplied.promotion_type || '').trim()
        : '';
    // Booking commands record the package plan name per language and the amount charged (0 is a value).
    const packageName = subscriptionApplied && typeof subscriptionApplied === 'object'
        ? String(subscriptionApplied[`plan_name_${flowLocale}`] || subscriptionApplied.plan_name_ru || '').trim()
        : '';
    const finalAmountLine = (record: Record<string, unknown> | null | undefined) =>
        record && typeof record.final_amount === 'number'
            ? [t('booking.finalAmount', 'Итоговая сумма:'), formatMoneyAmount(record.final_amount, locale), t('booking.currency', 'сом')].join(' ')
            : null;
    const promotionAmount = finalAmountLine(promotionApplied);
    // A prepaid visit owes nothing for the covered service (visit packages fix pack): say so, and what is still
    // paid at the salon for the services the package does not cover. Same wording as the app.
    const subscription = subscriptionApplied && typeof subscriptionApplied === 'object' ? subscriptionApplied as Record<string, unknown> : null;
    const prepaid = subscription?.kind === 'prepaid' || subscription?.prepaid === true;
    const remainingAfter = typeof subscription?.remaining_after === 'number' ? subscription.remaining_after : null;
    const payable = prepaid && typeof subscription?.final_amount === 'number'
        ? Math.max(0, Math.round((subscription.final_amount - Number(subscription.package_amount ?? subscription.visit_amount ?? subscription.final_amount)) * 100) / 100)
        : 0;
    const packageAmount = prepaid
        ? (payable > 0 ? t('cabinet.details.payableOtherServices', 'К оплате за другие услуги: {amount}').replace('{amount}', [formatMoneyAmount(payable, locale), t('booking.currency', 'сом')].join(' ')) : null)
        : finalAmountLine(subscriptionApplied);
    const packageTitle = prepaid && packageName
        ? (remainingAfter != null
            ? t('cabinet.details.paidByPackageRemaining', 'Оплачено пакетом «{name}», осталось визитов: {remaining}').replace('{name}', packageName).replace('{remaining}', String(remainingAfter))
            : t('cabinet.details.paidByPackage', 'Оплачено пакетом «{name}»').replace('{name}', packageName))
        : packageName ? t('booking.visit.packageNamed', 'По пакету визитов «{name}»').replace('{name}', packageName) : t('booking.visit.package', 'По пакету визитов');

    const trackEnd = status === 'cancelled' || status === 'no_show' ? status : null;
    // The client and the guest learn that the salon cancelled and why; the team reads it in the history.
    const salonCancelled = status === 'cancelled' && viewer !== 'staff' && cancellation?.by === 'business' ? cancellation : null;
    const cancelReason = salonCancelled?.reason_code === 'other' ? salonCancelled.reason_text
        : salonCancelled?.reason_code && salonCancelled.reason_code !== 'client_asked' ? t(`booking.cancelReason.${salonCancelled.reason_code}`) : null;
    const movedTime = !!move && move.old_start_at !== move.start_at;
    const movedWhy = move ? moveReason(move) : null;
    const track = [
        { key: 'pending', label: t('booking.visit.track.pending', 'В ожидании'), done: true },
        { key: 'confirmed', label: t('booking.visit.track.confirmed', 'Подтверждено'), done: (status === 'confirmed' && !waitsForSalon) || status === 'paid' },
        { key: 'completed', label: t('booking.visit.track.completed', 'Выполнено'), done: status === 'paid' },
    ];
    const currentStep = track.filter((step) => step.done).length - 1;

    async function cancelBooking() {
        setCancelling(true);
        setCancelError(null);
        try {
            const response = await fetch(`/api/bookings/${bookingId}/cancel`, { method: 'POST' });
            const payload = (await response.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
            if (!response.ok || !payload?.ok) {
                setCancelError(payload?.message || t('booking.visit.cancelError'));
                setConfirmCancel(false);
                return;
            }
            setConfirmCancel(false);
            router.refresh();
        } catch (error) {
            logError('BookingDetails', 'cancel failed', error);
            setCancelError(t('booking.visit.cancelError'));
            setConfirmCancel(false);
        } finally {
            setCancelling(false);
        }
    }

    const backLink = isClient
        ? { href: '/cabinet/bookings', label: t('booking.details.backToBookings') }
        : teamList
            ? { href: teamList, label: t('booking.visit.teamList') }
            : { href: '/', label: t('booking.goHome', 'Go to home') };

    return (
        <div className="flex justify-center px-4">
            <div className="w-full max-w-[36rem] space-y-6 py-6 sm:py-10">
                {greeted ? (
                    <BookingSuccess
                        startAt={startAt}
                        endAt={endAt ?? null}
                        status={status}
                        salonName={salonName}
                        masterName={masterName}
                        timeZone={timeZone ?? null}
                        guest={viewer === 'guest'}
                    />
                ) : (
                    <>
                        {teamList ? (
                            <Link href={teamList} className="-mb-3 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-[var(--accent-text)] hover:underline" data-testid="booking-team-list">
                                <span aria-hidden="true">‹</span>
                                {backLink.label}
                            </Link>
                        ) : null}
                        <h1 className="kz-type-headline text-center text-[var(--text-primary)]">
                            {t('booking.title')}
                        </h1>
                        <section className="space-y-2" data-testid="booking-hero" aria-label={t('booking.title')}>
                            <div className="flex flex-wrap items-center gap-2">
                                {inQueue ? null : <StatusChip status={waitsForSalon ? 'hold' : status} label={t(`booking.status.${statusKey}`, status)} />}
                                {walkIn ? <span className="kz-type-caption font-medium text-[var(--text-secondary)]" data-testid="booking-walk-in">{t('queue.workspace.title')}</span> : null}
                            </div>
                            <p className="kz-type-display text-[var(--text-primary)]" data-testid="booking-hero-date">{date}</p>
                            <p className="kz-type-time text-[var(--text-primary)]" data-testid="booking-hero-time">{time}</p>
                            {serviceNames.length > 0 ? (
                                <p className="kz-type-body-medium line-clamp-2 text-[var(--text-primary)]" data-testid="booking-hero-services">{serviceNames.join(', ')}</p>
                            ) : null}
                            {visitorName ? <p className="kz-type-body text-[var(--text-primary)]" data-testid="booking-visitor">{t('clientChat.draft.for').replace('{name}', visitorName)}</p> : null}
                            {meta ? <p className="kz-type-body kz-tabular text-[var(--text-secondary)]" data-testid="booking-hero-meta">{meta}</p> : null}
                            {inQueue ? <p className="kz-type-body text-[var(--text-secondary)]">{t('queue.client.visit.hint')}</p> : null}
                            {waitsForSalon ? (
                                <p className="kz-type-body text-[var(--text-secondary)]" data-testid="booking-day-closed">
                                    {t('booking.visit.dayClosedHint')}
                                </p>
                            ) : null}
                        </section>
                    </>
                )}

                {greeted ? keepBooking : null}

                {directions || callHref || whatsappHref ? (
                    <nav className="flex gap-3" aria-label={viewer === 'staff' ? t('booking.visit.quick.client') : t('booking.visit.quick.label', 'Связаться с заведением')} data-testid="booking-quick-actions">
                        {directions ? (
                            <a href={directions} target="_blank" rel="noopener noreferrer" className={tileClass} aria-label={`${directionsLabel} (${newTab})`}>
                                <Icon><path d="M12 21s-6-5.4-6-10a6 6 0 1112 0c0 4.6-6 10-6 10z" /><circle cx="12" cy="11" r="2.2" /></Icon>
                                <span aria-hidden="true">{directionsLabel}</span>
                            </a>
                        ) : null}
                        {callHref ? (
                            <a href={callHref} className={tileClass}>
                                <Icon><path d="M5 4h3l2 5-2.5 1.5a11 11 0 005 5L14 13l5 2v3a2 2 0 01-2 2A15 15 0 013 6a2 2 0 012-2z" /></Icon>
                                <span>{t('booking.visit.quick.call', 'Позвонить')}</span>
                            </a>
                        ) : null}
                        {whatsappHref ? (
                            <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className={tileClass} aria-label={`${t('booking.visit.quick.whatsapp', 'WhatsApp')} (${newTab})`}>
                                <Icon><path d="M4 20l1.3-3.9A8 8 0 1112 20a8 8 0 01-3.9-1z" /><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.5-2-1-1 1a4 4 0 01-2-2l1-1-1-2L9 9.5z" /></Icon>
                                <span aria-hidden="true">{t('booking.visit.quick.whatsapp', 'WhatsApp')}</span>
                            </a>
                        ) : null}
                    </nav>
                ) : null}

                {move && viewer !== 'staff' ? (
                    <section className="space-y-2 rounded-[var(--radius-card)] border border-[var(--border-default)] bg-[var(--surface-card)] p-4 text-[15px] text-[var(--text-primary)]" data-testid="booking-moved">
                        <h2 className="kz-type-title">
                            {move.reason_code === 'client_asked' ? t('booking.moved.asked', 'Запись изменена по вашей просьбе')
                                : movedTime ? t('booking.moved.time', 'Салон перенёс запись') : t('booking.moved.master', 'Вас примет другой мастер')}
                        </h2>
                        {movedTime ? <p data-testid="booking-moved-time">{formatVisitWhen(move.old_start_at, null, locale, tz)} → <span className="font-medium">{formatVisitWhen(move.start_at, null, locale, tz)}</span></p> : null}
                        {move.staff_changed && move.new_staff_name ? <p>{[move.old_staff_name, move.new_staff_name].filter(Boolean).join(' → ')}</p> : null}
                        {movedWhy ? (
                            <p className="break-words text-[var(--text-secondary)]">
                                {t('booking.cancelled.reason', 'Причина: {reason}').replace('{reason}', () => movedWhy.kind === 'text' ? movedWhy.text : t(`booking.cancelReason.${movedWhy.code}`))}
                            </p>
                        ) : null}
                        <p className="text-sm text-[var(--text-secondary)]">
                            {viewer === 'guest' ? t(guestMayCancel ? 'booking.moved.guestHint' : 'booking.contactHintAccount')
                                : move.reason_code === 'client_asked' ? t('booking.moved.askedHint', 'Если вы не просили, напишите салону или отмените запись.')
                                    : t('booking.moved.hint', 'Если всё подходит, ничего делать не нужно.')}
                        </p>
                        {canCancel ? (
                            <button type="button" className={buttonStyles({ variant: 'outline', size: 'lg', fullWidth: true })} disabled={cancelling} onClick={() => void cancelBooking()} data-testid="booking-moved-refuse">
                                {t('booking.moved.refuse', 'Не подходит, отменить запись')}
                            </button>
                        ) : null}
                        {cancelError ? <p role="alert" className="text-sm text-[var(--status-danger)]">{cancelError}</p> : null}
                    </section>
                ) : null}

                {trackEnd ? (
                    <div
                        className={`rounded-[var(--radius-card)] px-4 py-3 text-[15px] font-medium ${trackEnd === 'cancelled' ? 'bg-[var(--status-danger-soft)] text-[var(--status-danger)]' : 'bg-[var(--surface-raised)] text-[var(--text-secondary)]'}`}
                        data-testid="booking-track-end"
                    >
                        <p>
                            {trackEnd === 'no_show' ? t('booking.visit.track.noShow', 'Клиент не пришёл')
                                : salonCancelled?.reason_code === 'client_asked' ? t('booking.cancelled.asked', 'Запись отменена по вашей просьбе. Если вы не просили, напишите салону.')
                                : walkIn && viewer !== 'staff' ? t(cancellation?.by === 'client' ? 'queue.client.closed.clientLeft' : 'queue.client.closed.other')
                                : salonCancelled ? t('booking.cancelled.byBusiness', 'Салон отменил запись')
                                : t('booking.visit.track.cancelled', 'Запись отменена')}
                        </p>
                        {cancelReason ? (
                            <p className="mt-1 break-words font-normal text-[var(--text-primary)]" data-testid="booking-cancel-reason">
                                {t('booking.cancelled.reason', 'Причина: {reason}').replace('{reason}', () => cancelReason)}
                            </p>
                        ) : null}
                    </div>
                ) : inQueue ? (
                    <Link href="/cabinet/queue" className={buttonStyles({ variant: 'primary', size: 'lg', fullWidth: true })} data-testid="booking-my-queue">
                        {t('queue.client.openTicket')}
                    </Link>
                ) : (
                    <ol className="flex items-start" aria-label={t('booking.visit.track.label', 'Статус записи')} data-testid="booking-track">
                        {track.map((step, index) => (
                            <li key={step.key} className="flex flex-1 flex-col items-center gap-2 text-center" aria-current={index === currentStep ? 'step' : undefined}>
                                <div className="flex w-full items-center">
                                    <span className={`h-0.5 flex-1 ${index === 0 ? 'bg-transparent' : step.done ? 'bg-[var(--ink-fill)]' : 'bg-[var(--border-strong)]'}`} />
                                    <span
                                        aria-hidden="true"
                                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${step.done ? 'bg-[var(--ink-fill)] text-[var(--on-selected)]' : 'border-2 border-[var(--border-strong)] bg-[var(--surface-card)]'}`}
                                    >
                                        {step.done ? (
                                            <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={3} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
                                        ) : null}
                                    </span>
                                    <span className={`h-0.5 flex-1 ${index === track.length - 1 ? 'bg-transparent' : track[index + 1].done ? 'bg-[var(--ink-fill)]' : 'bg-[var(--border-strong)]'}`} />
                                </div>
                                <span className={`text-[13px] leading-[18px] ${step.done ? 'font-medium text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}>{step.label}</span>
                            </li>
                        ))}
                    </ol>
                )}

                <dl className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]" data-testid="booking-details">
                    {greeted && serviceNames.length > 0 ? (
                        <DetailRow label={serviceNames.length > 1 ? t('booking.review.services', 'Услуги') : t('booking.review.service', 'Услуга')} testId="booking-details-services">
                            <span className="block">{serviceNames.join(', ')}</span>
                            {meta ? <span className="kz-tabular block text-sm text-[var(--text-secondary)]">{meta}</span> : null}
                        </DetailRow>
                    ) : null}
                    {greeted && visitorName ? (
                        <DetailRow label={t('booking.review.visitor', 'Кто придёт')} testId="booking-details-visitor">{visitorName}</DetailRow>
                    ) : null}
                    {teamClient ? (
                        <DetailRow label={t('booking.toDecide.client')} testId="booking-details-client">
                            {teamClient.name ? <span className="block break-words">{teamClient.name}</span> : null}
                            {teamClient.phone ? (
                                <a href={phoneHref(teamClient.phone)} className={`kz-tabular text-sm ${ROW_LINK} ${teamClient.name ? '-mt-2' : '-mt-3'}`}>{readablePhone(teamClient.phone)}</a>
                            ) : null}
                        </DetailRow>
                    ) : null}
                    {salonName ? (
                        <DetailRow label={t('booking.visit.salon', 'Где')}>
                            {salonSlug ? (
                                <Link href={`/b/${salonSlug}`} className={`-mt-3 font-medium ${ROW_LINK}`}>
                                    {salonName}
                                </Link>
                            ) : salonName}
                        </DetailRow>
                    ) : null}
                    {hasMaster ? (
                        <DetailRow label={t('booking.visit.master', 'Мастер')} testId="booking-details-master">
                            <span className="inline-flex items-center gap-2">
                                <PersonAvatar name={master} avatarUrl={masterAvatarUrl} size="sm" />
                                <span>{master}</span>
                            </span>
                        </DetailRow>
                    ) : null}
                    {branch?.name || branch?.address ? (
                        <DetailRow label={t('booking.details.branch')} testId="booking-details-branch">
                            {branch.name ? <span className="block">{branch.name}</span> : null}
                            {branch.address ? (
                                branchMap ? (
                                    <a href={branchMap} target="_blank" rel="noopener noreferrer" className={`text-sm ${ROW_LINK} ${branch.name ? '-mt-2' : '-mt-3'}`}>
                                        {branch.address}
                                        <span className="sr-only"> ({newTab})</span>
                                    </a>
                                ) : <span className="block text-sm text-[var(--text-secondary)]">{branch.address}</span>
                            ) : null}
                        </DetailRow>
                    ) : null}
                    {clientNote ? (
                        // Up to 300 characters of the client's own text: under its label, not beside it.
                        <div className="px-4 py-3" data-testid="booking-details-note">
                            <dt className="text-[15px] text-[var(--text-secondary)]">{isClient ? t('booking.note.mine') : t('booking.note.team')}</dt>
                            <dd className="mt-0.5 break-words text-[15px] text-[var(--text-primary)]">{clientNote}</dd>
                        </div>
                    ) : null}
                    {promotionTitle ? (
                        <div className="flex items-start gap-3 px-4 py-3 text-[15px] text-[var(--text-primary)]" data-testid="booking-details-promotion">
                            {/* The promotion tag in the promo tone (direction C §5.6). */}
                            <svg aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-[var(--promo-fg)]" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                                <path d="M20.6 13.4l-7.2 7.2a2 2 0 01-2.8 0L3 13V3h10l7.6 7.6a2 2 0 010 2.8z" />
                                <circle cx="7.5" cy="7.5" r="1.5" />
                            </svg>
                            <span className="min-w-0">
                                {t('booking.visit.promotion', 'Акция: {title}').replace('{title}', promotionTitle)}
                                {promotionApplied?.discount_percent ? ` — ${String(promotionApplied.discount_percent)}%` : ''}
                                {promotionAmount ? <span className="kz-tabular block text-sm text-[var(--text-secondary)]">{promotionAmount}</span> : null}
                            </span>
                        </div>
                    ) : null}
                    {subscriptionApplied ? (
                        <div className="px-4 py-3 text-[15px] text-[var(--text-primary)]" data-testid="booking-details-package">
                            {packageTitle}
                            {packageAmount ? <span className="kz-tabular block text-sm text-[var(--text-secondary)]">{packageAmount}</span> : null}
                        </div>
                    ) : null}
                </dl>

                {greeted ? null : keepBooking}

                {viewer === 'staff' && clientCard ? (
                    <BookingClientCardBlock bookingId={bookingId} startAt={startAt.toISOString()} client={clientCard} />
                ) : null}

                {viewer === 'staff' && history ? <BookingTeamActions bookingId={bookingId} history={history} startAt={startAt.toISOString()} timeZone={tz} /> : null}

                {viewer === 'staff' && history ? <BookingHistoryBlock history={history} timeZone={tz} /> : null}

                {notice ? (
                    <p className="text-sm text-[var(--text-secondary)]" data-testid="booking-details-hint">{notice}</p>
                ) : null}

                {canReview || bookAgainHref || repeatHref || guestAgainHref ? (
                    // One ink button: «Оставить отзыв» while there is no review, else «Записаться снова».
                    <div className="flex flex-col gap-2">
                        {canReview && !review ? (
                            <button type="button" className={buttonStyles({ variant: 'primary', size: 'lg', fullWidth: true })} onClick={() => setReviewOpen(true)} data-testid="booking-review-open">
                                {t('booking.visit.review', 'Оставить отзыв')}
                            </button>
                        ) : null}
                        {bookAgainHref ? (
                            <Link href={bookAgainHref} className={buttonStyles({ variant: canReview && !review ? 'outline' : 'primary', size: 'lg', fullWidth: true })} data-testid="booking-book-again">
                                {t('booking.visit.bookAgain', 'Записаться снова')}
                            </Link>
                        ) : null}
                        {repeatHref ? (
                            <Link href={repeatHref} className={buttonStyles({ variant: 'primary', size: 'lg', fullWidth: true })} data-testid="booking-repeat">
                                {t('cabinet.visit.repeat', 'Повторить запись')}
                            </Link>
                        ) : null}
                        {guestAgainHref ? (
                            <Link href={guestAgainHref} className={buttonStyles({ variant: 'primary', size: 'lg', fullWidth: true })} data-testid="booking-guest-again">
                                {t('booking.visit.bookAgain', 'Записаться снова')}
                            </Link>
                        ) : null}
                        {canReview && review ? (
                            <button type="button" className={buttonStyles({ variant: 'outline', size: 'lg', fullWidth: true })} onClick={() => setReviewOpen(true)} data-testid="booking-review-open">
                                {t('booking.visit.reviewEdit', 'Изменить отзыв')}
                            </button>
                        ) : null}
                    </div>
                ) : null}

                {guestCancels ? <div data-testid="booking-guest-manage"><GuestCancel bookingId={bookingId} /></div> : null}

                {canReschedule || canCancel || (isClient && !inQueue && ahead) ? (
                    <div className="flex flex-col gap-2" data-testid="booking-manage">
                        {isClient && !inQueue && ahead ? (
                            <a href={bookingCalendarPath(bookingId)} className={buttonStyles({ variant: 'outline', size: 'lg', fullWidth: true })} data-testid="booking-calendar">
                                <UpcomingIcon name="calendar" />
                                {t('booking.keep.calendar')}
                            </a>
                        ) : null}
                        {canReschedule ? (
                            <button type="button" className={buttonStyles({ variant: 'outline', size: 'lg', fullWidth: true })} onClick={() => setRescheduleOpen(true)}>
                                {t('booking.visit.reschedule', 'Перенести запись')}
                            </button>
                        ) : null}
                        {canCancel ? (
                            <button
                                type="button"
                                className="inline-flex min-h-11 w-full items-center justify-center rounded-[var(--radius-control)] px-4 text-[15px] font-medium text-[var(--status-danger)] hover:bg-[var(--status-danger-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                                onClick={() => setConfirmCancel(true)}
                                data-testid="booking-cancel"
                            >
                                {t('booking.visit.cancel', 'Отменить запись')}
                            </button>
                        ) : null}
                        {cancelError && !move ? <p role="alert" className="text-center text-sm text-[var(--status-danger)]">{cancelError}</p> : null}
                    </div>
                ) : null}

                {/* «Вы записаны» of a client already offers «На главную». */}
                {/* The team has its way back at the top. */}
                {teamList || (greeted && viewer !== 'guest' && backLink.href === '/') ? null : (
                    <div className="flex justify-center">
                        <Link href={backLink.href} className={buttonStyles({ variant: 'ghost', size: 'md' })}>
                            {backLink.label}
                        </Link>
                    </div>
                )}
            </div>

            <ConfirmDialog
                open={confirmCancel}
                onClose={() => setConfirmCancel(false)}
                onConfirm={cancelBooking}
                title={t('booking.visit.cancelTitle', 'Отменить запись?')}
                message={t('booking.visit.cancelMessage', 'Заведение получит уведомление.')}
                confirmLabel={t('booking.visit.cancel', 'Отменить запись')}
                cancelLabel={t('booking.visit.cancelKeep', 'Не отменять')}
                confirmVariant="danger"
                isLoading={cancelling}
            />
            {rescheduleOpen && canReschedule && rescheduleBooking ? (
                <RescheduleDialog
                    open={rescheduleOpen}
                    onClose={() => setRescheduleOpen(false)}
                    onRescheduled={() => {
                        setRescheduleOpen(false);
                        router.refresh();
                    }}
                    booking={rescheduleBooking}
                />
            ) : null}
            {reviewOpen ? (
                <ReviewDialog
                    bookingId={bookingId}
                    existingReview={review}
                    onClose={() => setReviewOpen(false)}
                    onReviewCreated={() => {
                        setReviewOpen(false);
                        router.refresh();
                    }}
                />
            ) : null}
        </div>
    );
}
