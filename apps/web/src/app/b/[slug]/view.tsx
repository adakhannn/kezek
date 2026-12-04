'use client';

import { salonSideFor } from '@shared-client/audience';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';

import { visibleBookingServices } from './bookingAudience';
import { AuthChoiceModal } from './components/AuthChoiceModal';
import { BookingConfirmModal } from './components/BookingConfirmModal';
import { BookingFormSections } from './components/BookingFormSections';
import { BookingHeader } from './components/BookingHeader';
import { BookingSteps } from './components/BookingSteps';
import { GuestBookingModal } from './components/GuestBookingModal';
import { PromotionsList } from './components/PromotionsList';
import { useBookingAvailabilityRefresh } from './hooks/useBookingAvailabilityRefresh';
import { useBookingCreation } from './hooks/useBookingCreation';
import { useBranchPromotions, useClientBookings, useServiceStaff } from './hooks/useBookingData';
import { useBookingFlowDerived } from './hooks/useBookingFlowDerived';
import { useBookingSelectionState } from './hooks/useBookingSelectionState';
import { useBookingSlotsState } from './hooks/useBookingSlotsState';
import { useBookingSteps } from './hooks/useBookingSteps';
import { useBookingViewerMeta } from './hooks/useBookingViewerMeta';
import { useGuestBooking } from './hooks/useGuestBooking';
import { useNearestSlotDay } from './hooks/useNearestSlotDay';
import { useServicesFilter } from './hooks/useServicesFilter';
import { useTemporaryTransfers } from './hooks/useTemporaryTransfers';
import { WalkInQueueBlock } from './queue/WalkInQueueBlock';
import type { Data, ServiceStaffRow } from './types';

import { AudienceSalonHint, AudienceSwitch, useAudienceChoice } from '@/app/_components/AudienceControls';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { ToastContainer } from '@/components/ui/Toast';
import { useToast } from '@/hooks/useToast';
import { trackBookingFlowStep } from '@/lib/analyticsTrackEvent';
import { resolvePublicContacts } from '@/lib/businessContacts';
import { getSessionId, trackFunnelEvent } from '@/lib/funnelEvents';
import { formatStaffName } from '@/lib/i18nHelpers';
import { logDebug, logError, logWarn } from '@/lib/log';
import { dateAtTz, getBusinessTimezone, toLabel } from '@/lib/time';

/** What the form made of a «Записаться снова» link (see the check below). */
type RebookVerdict = 'slots' | 'choose_staff' | 'business_page';

export default function BookingForm({ data }: { data: Data }) {
    const { biz, branches, services: allServices, staff } = data;
    const { t, locale } = useLanguage();
    // «Для кого» (docs/AUDIENCE_SPLIT.md): the form offers the services for the client's side or for
    // everyone. It is a visibility choice: the switch shows the other side, the server books any service.
    const { audience, choose: chooseAudience, saving: audienceSaving } = useAudienceChoice({
        initial: data.viewerAudience ?? null,
        signedIn: !!data.viewerSignedIn,
    });
    const showAudienceSwitch = allServices.some((service) => service.audience && service.audience !== 'all');
    const toast = useToast();
    const searchParams = useSearchParams();
    const router = useRouter();
    const pathname = usePathname();

    const formatBranchName = (name: string) => formatStaffName(name, locale);

    const dateLocale = locale;

    const { isAuthed } = useBookingViewerMeta(biz.id);

    const {
        branchId,
        day,
        dayStr,
        todayStr,
        maxStr,
        restoredFromStorage,
        serviceId,
        serviceIds,
        servicesByBranch,
        setBranchId,
        setDay,
        setServiceIds,
        setStaffId,
        staffByBranch,
        staffId,
    } = useBookingSelectionState({
        bizId: biz.id,
        bizTz: biz.tz,
        branches,
        searchParams,
        services: allServices,
        staff,
    });
    // «Записаться снова» (docs/REBOOK.md): a completed visit's preset arrives as `?rebook=1` with branch,
    // services and, while the master still takes them online, the master. Read once: the URL is
    // rewritten as the client moves through the steps.
    const [rebookLink] = useState(() => ({
        active: searchParams.get('rebook') === '1',
        hasDay: searchParams.has('day'),
        staffId: searchParams.get('staff') ?? '',
        serviceIds: [...new Set(searchParams.getAll('service'))],
    }));
    const [rebookVerdict, setRebookVerdict] = useState<RebookVerdict | null>(null);
    const rebookChecked = !rebookLink.active || rebookVerdict !== null;
    const rebookStaffNotice = rebookVerdict === 'choose_staff';
    // Services for the client's side or for everyone, plus those already chosen (a link, a restored
    // selection): a requested service of the other side is kept, not silently dropped.
    const services = useMemo(
        () => visibleBookingServices(allServices, audience, serviceIds),
        [allServices, audience, serviceIds],
    );
    const salonSide = serviceIds.length > 0
        ? null
        : salonSideFor(biz.audience, allServices.map((service) => service.audience), audience);

    const { data: branchPromotions = [], error: branchPromotionsError } = useBranchPromotions(branchId || null);
    useEffect(() => {
        // Promotions stay optional on this page, but a failed load is reported, not silently lost (FE-08).
        if (branchPromotionsError) logWarn('Booking', 'Branch promotions failed to load; they are hidden', branchPromotionsError);
    }, [branchPromotionsError]);
    const selectedBranch = useMemo(
        () => branches.find((branch) => branch.id === branchId) ?? null,
        [branchId, branches],
    );
    const publicContacts = useMemo(
        () => resolvePublicContacts(biz, selectedBranch),
        [biz, selectedBranch],
    );

    const staffIds = useMemo(() => staff.map((person) => person.id), [staff]);
    const {
        data: serviceStaffData, isLoading: serviceStaffFirstLoad, isError: serviceStaffError,
        isFetching: serviceStaffFetching, refetch: refetchServiceStaff,
    } = useServiceStaff(biz.id, staffIds);
    // FE-08: without the service-staff map nobody knows which services a master performs. A failed
    // load is an error with a retry, not "this specialist has no services", and it must not drop
    // services restored from the URL or a saved selection.
    const serviceStaffMissing = serviceStaffError && !serviceStaffData;
    const serviceStaffLoading = serviceStaffFirstLoad || (serviceStaffMissing && serviceStaffFetching);
    const serviceStaffFailed = serviceStaffMissing && !serviceStaffFetching;
    const serviceStaff: ServiceStaffRow[] | null = serviceStaffLoading || serviceStaffMissing ? null : (serviceStaffData || null);

    const serviceToStaffMap = useMemo(() => {
        if (!serviceStaff || serviceStaff.length === 0) return null;
        const map = new Map<string, Set<string>>();
        for (const row of serviceStaff) {
            if (!row.is_active) continue;
            if (!map.has(row.service_id)) map.set(row.service_id, new Set());
            map.get(row.service_id)?.add(row.staff_id);
        }
        return map;
    }, [serviceStaff]);

    const businessTz = getBusinessTimezone(biz.tz);

    const { temporaryTransfers, workingLocations, loading: transfersLoading, error: transfersError } = useTemporaryTransfers({
        branchId,
        bizId: biz.id,
        staff,
        dayStr,
    });

    const staffForSchedule = useMemo(
        () => staff.map((person) => ({ id: person.id, branch_id: person.branch_id })),
        [staff],
    );

    const servicesFiltered = useServicesFilter({
        services,
        staffId,
        branchId,
        dayStr,
        staff: staffForSchedule,
        serviceToStaffMap,
        temporaryTransfers,
    });

    const { data: clientBookingsCount = null, isLoading: clientBookingsLoading, isError: clientBookingsError, refetch: refetchClientBookings } = useClientBookings(
        biz.id,
        dayStr || null,
        isAuthed,
        businessTz,
    );

    const { refreshSlots, slots, slotsError, slotsLoading, hasMore, loadingMore, loadMore, moreError } = useBookingSlotsState({
        bizId: biz.id,
        branchId,
        dayStr,
        serviceId,
        serviceIds,
        servicesFiltered,
        serviceStaff,
        staff,
        staffForSchedule,
        staffId,
        t,
        temporaryTransfers,
        // Slots for services that cannot be checked against the master are not offered (fail closed).
        prerequisiteError: serviceStaffFailed ? t('booking.error.servicesTitle', 'Не удалось загрузить услуги мастера') : null,
    });

    const refreshAvailability = useBookingAvailabilityRefresh({ isAuthed, refreshSlots, refetchClientBookings });
    const retryAvailability = () => {
        if (serviceStaffFailed) void refetchServiceStaff();
        refreshAvailability();
    };

    const {
        dayLabel,
        selectedServicesForStep4,
        serviceCurrent,
        servicesForBooking,
        staffCurrent,
        staffFiltered: staffOnDay,
        totalDurationStep4,
        totalPriceFromStep4,
        totalPriceToStep4,
    } = useBookingFlowDerived({
        selectionReady: restoredFromStorage && rebookChecked && !serviceStaffLoading && !serviceStaffMissing && !transfersLoading && !transfersError,
        branchId,
        businessTz,
        day,
        dayStr,
        dateLocale,
        serviceId,
        serviceIds,
        services,
        servicesByBranch,
        servicesFiltered,
        setServiceIds,
        staff,
        staffByBranch,
        staffId,
        temporaryTransfers,
        workingLocations,
        staffAvailabilityReady: !transfersLoading && !transfersError,
    });

    // A master is offered only when they perform a service the client sees. After «Записаться снова»
    // whose master is gone, masters who perform every preset service come first (if there are any).
    const staffFiltered = useMemo(() => {
        const forSide = audience && serviceToStaffMap
            ? staffOnDay.filter((member) => services.some((service) => serviceToStaffMap.get(service.id)?.has(member.id)))
            : staffOnDay;
        if (!rebookStaffNotice || !serviceToStaffMap || serviceIds.length === 0) return forSide;
        const performAll = forSide.filter((member) => serviceIds.every((id) => serviceToStaffMap.get(id)?.has(member.id)));
        return performAll.length > 0 ? performAll : forSide;
    }, [audience, serviceToStaffMap, services, staffOnDay, rebookStaffNotice, serviceIds]);

    const guestBooking = useGuestBooking({
        businessTz,
        bizId: biz.id,
        services: servicesForBooking,
        staffId,
        branchId,
        t,
        feedback: toast,
        onBookingCreated: () => {
            refreshAvailability();
        },
    });

    const [authChoiceModalOpen, setAuthChoiceModalOpen] = useState(false);
    const [selectedSlotTime, setSelectedSlotTime] = useState<Date | null>(null);
    const [selectedSlotStaffId, setSelectedSlotStaffId] = useState<string | null>(null);
    const [pendingBooking, setPendingBooking] = useState<{ slotTime: Date; staffId: string } | null>(null);

    const { createBooking, loading: bookingLoading } = useBookingCreation({
        businessTz,
        bizId: biz.id,
        branchId,
        services: servicesForBooking,
        staffId,
        isAuthed,
        t,
        feedback: toast,
        onSlotUnavailable: () => {
            setPendingBooking(null);
            refreshAvailability();
        },
        onAuthChoiceRequest: (slotTime, slotStaffId) => {
            setSelectedSlotTime(slotTime);
            setSelectedSlotStaffId(slotStaffId || null);
            if (slotStaffId && staffId === 'any') {
                setStaffId(slotStaffId);
            }
            setAuthChoiceModalOpen(true);
        },
        onBookingCreated: () => {
            refreshAvailability();
        },
    });

    function redirectToAuth() {
        if (typeof window === 'undefined') return;
        try {
            const key = `booking_state_${biz.id}`;
            const payload = {
                branchId,
                serviceIds,
                staffId,
                day: dayStr,
                step,
            };
            window.localStorage.setItem(key, JSON.stringify(payload));
        } catch (error) {
            logError('Booking', 'save booking state failed', error);
        }
        const redirect = encodeURIComponent(window.location.pathname + window.location.search);
        router.push(`/auth/sign-in?mode=phone&redirect=${redirect}`);
    }

    const stepFromUrl = searchParams.get('step');
    const initialStep = useMemo(() => {
        const parsed = stepFromUrl ? parseInt(stepFromUrl, 10) : NaN;
        return Number.isFinite(parsed) ? Math.min(5, Math.max(1, parsed)) : 1;
    }, [stepFromUrl]);

    const { step, stepsMeta, canGoNext, canGoPrev, goNext, goPrev, goToStep, totalSteps, dayInRange } = useBookingSteps({
        branchId,
        dayStr,
        minDayStr: todayStr,
        maxDayStr: maxStr,
        staffId,
        staffAvailable: !transfersLoading && !transfersError && (staffId === 'any'
            ? staffFiltered.length > 0 : staffFiltered.some(member => member.id === staffId)),
        serviceIds,
        servicesFiltered,
        t,
        initialStep,
        initialBranchValid: !searchParams.get('branch') || branches.some(branch => branch.id === searchParams.get('branch')),
    });

    // «Записаться снова»: once the link is restored and the master's services are known, the preset is
    // checked the way the server did — no service left → the business page; the master gone, hidden
    // from online booking, moved or no longer doing every service → choose a master. The verdict is
    // taken once, during render (React re-renders before committing), so the service check in
    // useBookingFlowDerived never sees the rejected master and never drops the preset services.
    if (rebookLink.active && rebookVerdict === null && restoredFromStorage && !serviceStaffLoading) {
        const available = rebookLink.serviceIds.filter((id) =>
            allServices.some((service) => service.id === id && service.branch_id === branchId));
        // The link's master, not the current choice: the selection hook's one-time URL restore can be
        // undone by a remounted effect (React Strict Mode in development), the link cannot.
        const linkStaffId = rebookLink.staffId;
        let kind: RebookVerdict = available.length === 0 ? 'business_page' : 'slots';
        if (kind === 'slots' && linkStaffId !== 'any') {
            const member = linkStaffId ? staff.find((person) => person.id === linkStaffId) : undefined;
            // Without the service-staff map (a failed read) the time step fails closed by itself.
            const performs = serviceStaff === null || available.every((id) =>
                serviceStaff.some((row) => row.is_active && row.service_id === id && row.staff_id === linkStaffId));
            if (!member || member.branch_id !== branchId || !performs) kind = 'choose_staff';
        }
        setRebookVerdict(kind);
        if (kind !== 'business_page' && (available.length !== serviceIds.length || available.some((id, index) => serviceIds[index] !== id))) {
            setServiceIds(available);
        }
        if (kind === 'slots' && staffId !== linkStaffId) setStaffId(linkStaffId);
        if (kind === 'choose_staff') {
            if (staffId) setStaffId('');
            if (step > 3) goToStep(3);
        }
    }
    useEffect(() => {
        if (rebookVerdict === 'business_page') router.replace(`/b/${encodeURIComponent(biz.slug)}`);
    }, [rebookVerdict, router, biz.slug]);

    // «Записаться снова» lands on the time step at the master's nearest day with free time.
    const rebookDurationMin = serviceIds.reduce((sum, id) => sum + (allServices.find((service) => service.id === id)?.duration_min ?? 0), 0);
    const nearest = useNearestSlotDay({
        enabled: rebookLink.active && !rebookLink.hasDay && rebookChecked && step === 5,
        bizId: biz.id,
        branchId,
        staffId,
        serviceIds,
        totalDurationMin: rebookDurationMin,
        fromDay: todayStr,
        maxDay: maxStr,
    });
    const nearestAppliedRef = useRef(false);
    useEffect(() => {
        if (nearestAppliedRef.current || nearest.status !== 'found' || !nearest.day) return;
        nearestAppliedRef.current = true;
        if (nearest.day !== dayStr) setDay(dateAtTz(nearest.day, '00:00', businessTz));
    }, [nearest.status, nearest.day, dayStr, setDay, businessTz]);

    useEffect(() => {
        // Do not overwrite the return URL with the initial empty render.
        if (!restoredFromStorage) return;
        const next = new URLSearchParams();
        next.set('step', String(step));
        if (branchId) next.set('branch', branchId);
        if (dayStr) next.set('day', dayStr);
        if (staffId) next.set('staff', staffId);
        if (serviceIds.length > 0) {
            serviceIds.forEach((id) => next.append('service', id));
        }
        const query = next.toString();
        router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    }, [restoredFromStorage, step, branchId, dayStr, staffId, serviceIds, pathname, router]);

    const stepIndicatorText = useMemo(
        () =>
            (t('booking.step.indicator', 'Шаг {current} из {total}') as string)
                .replace('{current}', String(step))
                .replace('{total}', String(totalSteps)),
        [t, step, totalSteps],
    );

    const handleBranchSelect = (id: string) => {
        setBranchId(id);
        trackBookingFlowStep({ bizId: biz.id, branchId: id, step: 'branch' });
        trackFunnelEvent({
            event_type: 'branch_select',
            source: 'public',
            biz_id: biz.id,
            branch_id: id,
            session_id: getSessionId(),
        });
    };

    const handleDayChange = (nextDay: Date) => {
        setDay(nextDay);
        trackBookingFlowStep({
            bizId: biz.id,
            branchId: branchId || undefined,
            step: 'date',
        });
    };

    const handleStaffSelect = (id: string) => {
        setStaffId(id);
        trackBookingFlowStep({
            bizId: biz.id,
            branchId: branchId || undefined,
            step: 'staff',
            staffId: id === 'any' ? null : id,
        });
        trackFunnelEvent({
            event_type: 'staff_select',
            source: 'public',
            biz_id: biz.id,
            branch_id: branchId || null,
            staff_id: id === 'any' ? null : id,
            session_id: getSessionId(),
        });
    };

    const handleServiceToggle = (id: string) => {
        const next = serviceIds.includes(id)
            ? serviceIds.filter((currentId) => currentId !== id)
            : [...serviceIds, id];

        setServiceIds(next);
        logDebug('Booking', 'Service toggled', { serviceId: id, next });
        trackBookingFlowStep({
            bizId: biz.id,
            branchId: branchId || undefined,
            step: 'service',
            serviceId: id,
        });
        trackFunnelEvent({
            event_type: 'service_select',
            source: 'public',
            biz_id: biz.id,
            branch_id: branchId || null,
            service_id: id,
            service_ids: next,
            services_count: next.length,
            staff_id: staffId === 'any' ? null : staffId || null,
            session_id: getSessionId(),
        });
    };

    const handleSlotSelect = (slotTime: Date, slotStaffId: string) => {
        trackBookingFlowStep({
            bizId: biz.id,
            branchId: branchId || undefined,
            step: 'slot',
        });
        trackFunnelEvent({
            event_type: 'slot_select',
            source: 'public',
            biz_id: biz.id,
            branch_id: branchId || null,
            service_id: serviceId || null,
            service_ids: serviceIds,
            services_count: serviceIds.length,
            staff_id: slotStaffId || (staffId === 'any' ? null : staffId || null),
            slot_start_at: slotTime.toISOString(),
            session_id: getSessionId(),
        });
        if (isAuthed) {
            setPendingBooking({ slotTime, staffId: slotStaffId });
        } else {
            void createBooking(slotTime, slotStaffId);
        }
    };

    return (
        <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,rgba(99,102,241,0.08),transparent_28%),radial-gradient(circle_at_top_right,rgba(244,114,182,0.07),transparent_24%),linear-gradient(180deg,var(--surface-canvas),color-mix(in_srgb,var(--surface-muted)_72%,var(--surface-canvas)))]">
            <div className="mx-auto max-w-[var(--container-xl)] space-y-5 px-4 py-6 sm:px-6 sm:py-8 lg:px-8 lg:py-10">
                <BookingHeader biz={biz} contacts={publicContacts} branchName={selectedBranch?.name} t={t} />

                {/* Guest sign-in guidance lives in the time step and the summary, where it applies. */}
                {branchId && branchPromotions.length > 0 ? (
                    <PromotionsList promotions={branchPromotions} t={t} />
                ) : null}

                {/* «Живая очередь» (docs/WALK_IN_QUEUE.md §11): only on the first step, and only when the salon has it on. */}
                {step === 1 ? (
                    <WalkInQueueBlock
                        bizId={biz.id}
                        slug={biz.slug}
                        timezone={biz.tz}
                        branches={branches}
                        services={allServices}
                        staff={staff}
                        signedIn={isAuthed || Boolean(data.viewerSignedIn)}
                    />
                ) : null}

                {showAudienceSwitch ? (
                    <AudienceSwitch
                        value={audience}
                        onChange={(value) => void chooseAudience(value)}
                        disabled={audienceSaving}
                        className="w-full sm:w-auto"
                    />
                ) : null}

                {salonSide ? (
                    <AudienceSalonHint side={salonSide} onSwitch={(value) => void chooseAudience(value)} />
                ) : (<>
                {rebookStaffNotice && !staffId ? (
                    <AlertBanner
                        variant="warning"
                        compact
                        message={t('booking.rebook.staffUnavailable', 'Мастер больше не принимает онлайн — выберите другого')}
                    />
                ) : null}
                {step === 5 && nearest.status === 'searching' ? (
                    <AlertBanner variant="info" compact message={t('booking.rebook.searching', 'Ищем ближайшее свободное время…')} />
                ) : null}
                {step === 5 && nearest.status === 'found' && nearest.day === dayStr ? (
                    <AlertBanner
                        variant="success"
                        compact
                        message={t('booking.rebook.foundDay', 'Ближайшее свободное время — {day}').replace('{day}', dayLabel)}
                    />
                ) : null}
                {step === 5 && nearest.status === 'none' ? (
                    <AlertBanner
                        variant="warning"
                        compact
                        message={t('booking.rebook.nothingSoon', 'В ближайшие две недели у мастера нет свободного времени. Выберите другой день или другого мастера.')}
                    />
                ) : null}
                <BookingSteps
                    stepsMeta={stepsMeta}
                    step={step}
                    totalSteps={totalSteps}
                    canGoNext={canGoNext}
                    goToStep={goToStep}
                    stepIndicatorText={stepIndicatorText}
                />

                <BookingFormSections
                    bizId={biz.id}
                    branchId={branchId}
                    branches={branches}
                    branchPromotions={branchPromotions}
                    businessTz={businessTz}
                    canGoNext={canGoNext}
                    canGoPrev={canGoPrev}
                    clientBookingsCount={clientBookingsCount}
                    clientBookingsLoading={clientBookingsLoading}
                    clientBookingsFailed={clientBookingsError && clientBookingsCount === null}
                    onRetryClientBookings={() => void refetchClientBookings()}
                    createBooking={createBooking}
                    day={day}
                    dayLabel={dayLabel}
                    dayStr={dayStr}
                    dayInRange={dayInRange}
                    formatBranchName={formatBranchName}
                    goNext={goNext}
                    goPrev={goPrev}
                    isAuthed={isAuthed}
                    bookingLoading={bookingLoading}
                    serviceCurrent={serviceCurrent}
                    serviceId={serviceId}
                    serviceIds={serviceIds}
                    serviceStaff={serviceStaff}
                    servicesFiltered={servicesFiltered}
                    servicesLoading={serviceStaffLoading}
                    servicesFailed={serviceStaffFailed}
                    onRetryServices={() => void refetchServiceStaff()}
                    selectedServicesForStep4={selectedServicesForStep4}
                    slots={slots}
                    slotsError={slotsError}
                    slotsLoading={slotsLoading || nearest.status === 'searching'}
                    slotsHasMore={hasMore}
                    slotsLoadingMore={loadingMore}
                    slotsMoreError={moreError}
                    onLoadMoreSlots={loadMore}
                    staff={staff}
                    staffCurrent={staffCurrent}
                    staffFiltered={staffFiltered}
                    staffLoading={transfersLoading}
                    staffError={!!transfersError}
                    staffId={staffId}
                    step={step}
                    t={t}
                    totalDurationStep4={totalDurationStep4}
                    totalPriceFromStep4={totalPriceFromStep4}
                    totalPriceToStep4={totalPriceToStep4}
                    totalSteps={totalSteps}
                    onBranchSelect={handleBranchSelect}
                    onDayChange={handleDayChange}
                    onServiceToggle={handleServiceToggle}
                    onSlotSelect={handleSlotSelect}
                    onStaffSelect={handleStaffSelect}
                    onRetrySlots={retryAvailability}
                />
                </>)}
            </div>

            <AuthChoiceModal
                isOpen={authChoiceModalOpen}
                onClose={() => {
                    setAuthChoiceModalOpen(false);
                    setSelectedSlotTime(null);
                    setSelectedSlotStaffId(null);
                }}
                onAuth={() => {
                    redirectToAuth();
                }}
                onGuestBooking={() => {
                    if (selectedSlotTime) {
                        guestBooking.openModal(selectedSlotTime, selectedSlotStaffId || undefined);
                    }
                }}
                t={t}
                slotTimeLabel={selectedSlotTime ? toLabel(selectedSlotTime) : null}
            />

            <BookingConfirmModal
                open={pendingBooking !== null}
                busy={bookingLoading}
                onClose={() => setPendingBooking(null)}
                onConfirm={() => {
                    if (pendingBooking && !bookingLoading) {
                        void createBooking(pendingBooking.slotTime, pendingBooking.staffId);
                    }
                }}
                dayLabel={dayLabel}
                timeLabel={pendingBooking ? toLabel(pendingBooking.slotTime, businessTz) : ''}
                branchName={selectedBranch?.name ?? ''}
                staffName={staff.find((member) => member.id === pendingBooking?.staffId)?.full_name ?? ''}
                serviceNames={servicesForBooking.map((service) =>
                    locale === 'ky' ? service.name_ky || service.name_ru : locale === 'en' ? service.name_en || service.name_ru : service.name_ru,
                )}
                t={t}
            />

            <GuestBookingModal
                isOpen={guestBooking.modalOpen}
                loading={guestBooking.loading}
                form={guestBooking.form}
                onClose={guestBooking.closeModal}
                onFormChange={guestBooking.setForm}
                onSubmit={guestBooking.createGuestBooking}
                t={t}
                slotTimeLabel={guestBooking.slotTime ? toLabel(guestBooking.slotTime) : null}
                captcha={{
                    required: guestBooking.captchaRequired,
                    token: guestBooking.captchaToken,
                    resetKey: guestBooking.captchaResetKey,
                    locale,
                    onToken: guestBooking.setCaptchaToken,
                }}
            />
            <ToastContainer toasts={toast.toasts} onRemove={toast.removeToast} />
        </main>
    );
}
