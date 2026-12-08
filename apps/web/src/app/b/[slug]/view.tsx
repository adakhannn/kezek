'use client';

import { salonSideFor } from '@shared-client/audience';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';

import { visibleBookingServices } from './bookingAudience';
import { BOOKING_STRIP_DAYS, bookingStripDays, filterStaffForServices, servicesWithStaff, staffForBranch, workingDaysOf } from './bookingSelection';
import { AuthChoiceModal } from './components/AuthChoiceModal';
import { GuestBookingModal } from './components/GuestBookingModal';
import { BookingFlowFrame } from './flow/BookingFlowFrame';
import { BranchStep, MasterStep, ServiceStep } from './flow/ChoiceSteps';
import { ReviewStep } from './flow/ReviewStep';
import { ExistingVisitsNotice, NearestDayButton, slotKey, TimeStep } from './flow/TimeStep';
import { dayName, servicesSummary, whenLine, type FlowLocale } from './flow/bookingFormat';
import { useBookingAvailabilityRefresh } from './hooks/useBookingAvailabilityRefresh';
import { useBookingCreation } from './hooks/useBookingCreation';
import { useBranchPromotions, useClientBookings, useServiceStaff } from './hooks/useBookingData';
import { useBookingFlowDerived } from './hooks/useBookingFlowDerived';
import { useBookingSelectionState } from './hooks/useBookingSelectionState';
import { useBookingSlotsState } from './hooks/useBookingSlotsState';
import { BOOKING_STEP, useBookingSteps } from './hooks/useBookingSteps';
import { useBookingViewerMeta } from './hooks/useBookingViewerMeta';
import { useBookingWindowLocations } from './hooks/useBookingWindowLocations';
import { useGuestBooking } from './hooks/useGuestBooking';
import { useNearestFreeDayAfter, useNearestSlotDay } from './hooks/useNearestSlotDay';
import { useServicesFilter } from './hooks/useServicesFilter';
import { useTemporaryTransfers } from './hooks/useTemporaryTransfers';
import { WalkInQueueBlock } from './queue/WalkInQueueBlock';
import type { Data, ServiceStaffRow, Slot } from './types';

import { AudienceSalonHint, AudienceSwitch, useAudienceChoice } from '@/app/_components/AudienceControls';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ToastContainer } from '@/components/ui/Toast';
import { useToast } from '@/hooks/useToast';
import { trackBookingFlowStep } from '@/lib/analyticsTrackEvent';
import { getSessionId, trackFunnelEvent } from '@/lib/funnelEvents';
import { formatStaffName } from '@/lib/i18nHelpers';
import { logDebug, logError, logWarn } from '@/lib/log';
import { shortAddress } from '@/lib/shortAddress';
import { dateAtTz, getBusinessTimezone, toLabel } from '@/lib/time';

/** What the form made of a «Записаться снова» link (see the check below). */
type RebookVerdict = 'slots' | 'choose_staff' | 'business_page';

/** Branch and master steps move on by themselves this long after the tap (client design §4.4). */
const AUTO_ADVANCE_MS = 180;

/** The chosen free time, valid only for the choices it was picked with (`sig`). */
type SlotChoice = { sig: string; startAt: string; staffId: string };

function nextDayOf(day: string): string {
    return new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
    return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/**
 * The public booking flow (client design §4.4, D1): Филиал (skipped with one branch) → Услуга →
 * Мастер → Время (day strip and free times) → Проверка. The review step is the only confirmation;
 * a created booking opens its page with «Вы записаны». Booking rules, RPCs and the API are as before.
 */
export default function BookingForm({ data }: { data: Data }) {
    const { biz, branches, services: allServices, staff } = data;
    const { t, locale } = useLanguage();
    const flowLocale = locale as FlowLocale;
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
    const showBranchStep = branches.length > 1;

    const formatBranchName = (name: string) => formatStaffName(name, locale);

    const { isAuthed } = useBookingViewerMeta(biz.id);

    const {
        branchId,
        day,
        dayStr,
        todayStr,
        maxStr,
        restoredFromStorage,
        restoredSlot,
        serviceIds,
        setBranchId,
        setDay,
        setServiceIds,
        setStaffId,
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

    // The day strip: 30 days from today (further when a link asks for a later day), within the horizon.
    const stripDays = useMemo(
        () => bookingStripDays(todayStr, maxStr, Math.max(BOOKING_STRIP_DAYS, dayStr >= todayStr ? daysBetween(todayStr, dayStr) + 1 : 0)),
        [todayStr, maxStr, dayStr],
    );
    const windowLocations = useBookingWindowLocations(biz.id, todayStr, stripDays[stripDays.length - 1] ?? todayStr);
    const staffAtBranch = useMemo(
        () => (branchId ? staffForBranch(staff, branchId, windowLocations.answer?.locations ?? []) : []),
        [staff, branchId, windowLocations.answer],
    );

    // «Услуга»: the branch's services someone there performs. «Мастер»: who performs every chosen one.
    const servicesAtBranch = useMemo(() => {
        const atBranch = services.filter((service) => service.branch_id === branchId);
        return serviceStaff ? servicesWithStaff(atBranch, serviceStaff, staffAtBranch) : atBranch;
    }, [services, branchId, serviceStaff, staffAtBranch]);
    const masters = useMemo(
        () => (serviceStaff ? filterStaffForServices(staffAtBranch, serviceStaff, serviceIds) : []),
        [serviceStaff, staffAtBranch, serviceIds],
    );
    const servicesReady = serviceIds.length > 0 && serviceIds.every((id) => servicesAtBranch.some((service) => service.id === id));
    const staffReady = staffId === 'any' ? masters.length > 0 : masters.some((member) => member.id === staffId);

    const { temporaryTransfers } = useTemporaryTransfers({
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
        serviceId: serviceIds[0] ?? '',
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

    const { selectedServices, totalDuration, totalPriceFrom, totalPriceTo } = useBookingFlowDerived({
        businessTz,
        day,
        dateLocale: locale,
        serviceIds,
        services: allServices,
        staff,
        staffId,
    });

    // The chosen time belongs to the branch, master, services and day it was picked for.
    const slotSig = JSON.stringify([branchId, staffId, [...serviceIds].sort(), dayStr]);
    const [slotChoice, setSlotChoice] = useState<SlotChoice | null>(null);
    const selectedSlot = slotChoice?.sig === slotSig ? slotChoice : null;
    const slotListed = !!selectedSlot && (slotsLoading || slots.some((slot) =>
        Date.parse(slot.start_at) === Date.parse(selectedSlot.startAt) && slot.staff_id === selectedSlot.staffId));
    const dayInRange = !!dayStr && dayStr >= todayStr && dayStr <= maxStr;
    const slotReady = !!selectedSlot && dayInRange && slotListed;
    const slotMaster = selectedSlot ? staff.find((member) => member.id === selectedSlot.staffId) ?? null : null;

    const guestBooking = useGuestBooking({
        businessTz,
        bizId: biz.id,
        services: selectedServices,
        staffId,
        branchId,
        t,
        feedback: toast,
        onBookingCreated: () => {
            refreshAvailability();
        },
    });

    const [authChoiceModalOpen, setAuthChoiceModalOpen] = useState(false);
    const [authSlot, setAuthSlot] = useState<{ time: Date; staffId: string | null } | null>(null);
    const [exitOpen, setExitOpen] = useState(false);

    const { createBooking, loading: bookingLoading } = useBookingCreation({
        businessTz,
        bizId: biz.id,
        branchId,
        services: selectedServices,
        staffId,
        isAuthed,
        t,
        feedback: toast,
        onSlotUnavailable: () => {
            // The time was taken meanwhile: back to the free times of the same day.
            setSlotChoice(null);
            refreshAvailability();
        },
        onAuthChoiceRequest: (slotTime, slotStaffId) => {
            setAuthSlot({ time: slotTime, staffId: slotStaffId || null });
            setAuthChoiceModalOpen(true);
        },
        onBookingCreated: () => {
            refreshAvailability();
        },
    });

    const stepFromUrl = searchParams.get('step');
    const initialStep = useMemo(() => {
        const parsed = stepFromUrl ? parseInt(stepFromUrl, 10) : NaN;
        return Number.isFinite(parsed) ? Math.min(5, Math.max(1, parsed)) : 1;
    }, [stepFromUrl]);

    const flowReady = restoredFromStorage && rebookChecked && !serviceStaffLoading && !windowLocations.loading;
    // Until the selection (link, saved choice, the only branch) and the data the steps check have
    // arrived, a step shows its loading state, never an empty list or «На этот день мест нет».
    const stepBodyLoading = !flowReady || !branchId;
    const steps = useBookingSteps({
        showBranchStep,
        branchId,
        servicesReady,
        staffReady,
        slotReady,
        ready: flowReady,
        t,
        initialStep,
    });
    const { step } = steps;

    function redirectToAuth() {
        if (typeof window === 'undefined') return;
        try {
            const key = `booking_state_${biz.id}`;
            const payload = {
                branchId,
                serviceIds,
                staffId,
                day: dayStr,
                step: BOOKING_STEP.review,
                slotStartAt: authSlot?.time.toISOString() ?? selectedSlot?.startAt,
                slotStaffId: authSlot?.staffId ?? selectedSlot?.staffId,
            };
            window.localStorage.setItem(key, JSON.stringify(payload));
        } catch (error) {
            logError('Booking', 'save booking state failed', error);
        }
        const redirect = encodeURIComponent(window.location.pathname + window.location.search);
        router.push(`/auth/sign-in?mode=phone&redirect=${redirect}`);
    }

    // «Записаться снова»: once the link is restored and the master's services are known, the preset is
    // checked the way the server did — no service left → the business page; the master gone, hidden
    // from online booking, moved or no longer doing every service → choose a master. The verdict is
    // taken once, during render (React re-renders before committing).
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
        // Without a master the flow stops at «Мастер» by itself.
        if (kind === 'choose_staff' && staffId) setStaffId('');
    }
    useEffect(() => {
        if (rebookVerdict === 'business_page') router.replace(`/b/${encodeURIComponent(biz.slug)}`);
    }, [rebookVerdict, router, biz.slug]);

    // The time chosen before sign-in comes back with the rest of the selection. These one-time
    // adjustments run during render, like the rebook verdict (React re-renders before committing).
    const [restoredSlotApplied, setRestoredSlotApplied] = useState(false);
    const [dayTouched, setDayTouched] = useState(() => searchParams.has('day'));
    if (restoredFromStorage && restoredSlot && !restoredSlotApplied) {
        setRestoredSlotApplied(true);
        setSlotChoice({ sig: slotSig, startAt: restoredSlot.startAt, staffId: restoredSlot.staffId });
        setDayTouched(true);
    }

    // «Время» opens on a day with free time: the master's nearest one (the rebook search), or the first
    // day someone works for «Любой мастер». A day from a link or a restored choice is kept.
    const nearest = useNearestSlotDay({
        enabled: step === BOOKING_STEP.time && !dayTouched && rebookChecked && !!staffId && staffId !== 'any',
        bizId: biz.id,
        branchId,
        staffId,
        serviceIds,
        totalDurationMin: totalDuration,
        fromDay: todayStr,
        maxDay: maxStr,
    });
    if (!dayTouched && nearest.status !== 'idle' && nearest.status !== 'searching') {
        setDayTouched(true);
        if (nearest.day && nearest.day !== dayStr) setDay(dateAtTz(nearest.day, '00:00', businessTz));
    }

    const workingDays = useMemo(
        () => workingDaysOf(
            windowLocations.answer,
            branchId,
            staffId === 'any' ? masters.map((member) => member.id) : staffId ? [staffId] : null,
        ),
        [windowLocations.answer, branchId, staffId, masters],
    );
    if (!dayTouched && step === BOOKING_STEP.time && staffId === 'any' && !windowLocations.loading) {
        setDayTouched(true);
        const first = workingDays ? stripDays.find((item) => workingDays.has(item)) : undefined;
        if (first && first !== dayStr) setDay(dateAtTz(first, '00:00', businessTz));
    }

    // An empty day: the master's next day with free time, or the next working day for «Любой мастер».
    const dayEmpty = step === BOOKING_STEP.time && dayTouched && !slotsLoading && !slotsError && slots.length === 0 && !hasMore;
    const nearestAfter = useNearestFreeDayAfter({
        enabled: dayEmpty && staffId !== 'any',
        bizId: biz.id,
        branchId,
        staffId,
        serviceIds,
        totalDurationMin: totalDuration,
        fromDay: dayStr ? nextDayOf(dayStr) : '',
        maxDay: maxStr,
    });
    const nextWorkingDay = stripDays.find((item) => item > dayStr && (!workingDays || workingDays.has(item)));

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

    const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => {
        if (advanceTimer.current) clearTimeout(advanceTimer.current);
    }, []);
    const advanceLater = (from: typeof step, to: typeof step) => {
        if (advanceTimer.current) clearTimeout(advanceTimer.current);
        advanceTimer.current = setTimeout(() => steps.goForward(from, to), AUTO_ADVANCE_MS);
    };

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
        advanceLater(BOOKING_STEP.branch, BOOKING_STEP.service);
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
        advanceLater(BOOKING_STEP.master, BOOKING_STEP.time);
    };

    const handleDaySelect = (nextDay: string) => {
        setDayTouched(true);
        setDay(dateAtTz(nextDay, '00:00', businessTz));
        trackBookingFlowStep({ bizId: biz.id, branchId: branchId || undefined, step: 'date' });
    };

    const handleSlotSelect = (slot: Slot) => {
        setSlotChoice({ sig: slotSig, startAt: slot.start_at, staffId: slot.staff_id });
        trackBookingFlowStep({ bizId: biz.id, branchId: branchId || undefined, step: 'slot' });
        trackFunnelEvent({
            event_type: 'slot_select',
            source: 'public',
            biz_id: biz.id,
            branch_id: branchId || null,
            service_id: serviceIds[0] || null,
            service_ids: serviceIds,
            services_count: serviceIds.length,
            staff_id: slot.staff_id || (staffId === 'any' ? null : staffId || null),
            slot_start_at: slot.start_at,
            session_id: getSessionId(),
        });
    };

    const hasChoice = serviceIds.length > 0 || !!staffId || !!selectedSlot || (showBranchStep && !!branchId);
    const leaveFlow = () => router.push(`/b/${encodeURIComponent(biz.slug)}`);
    const requestClose = () => {
        if (hasChoice) setExitOpen(true);
        else leaveFlow();
    };
    const handleBack = () => {
        if (!steps.goPrev()) requestClose();
    };

    const selectedEnd = selectedSlot ? new Date(Date.parse(selectedSlot.startAt) + totalDuration * 60_000).toISOString() : null;
    const selectedWhen = selectedSlot ? whenLine(dayStr, selectedSlot.startAt, totalDuration > 0 ? selectedEnd : null, businessTz, flowLocale) : '';
    const firstStepExtras = (
        // «Живая очередь» (docs/WALK_IN_QUEUE.md §11): on the first step, only when the salon has it on.
        <WalkInQueueBlock
            bizId={biz.id}
            slug={biz.slug}
            timezone={biz.tz}
            branches={branches}
            services={allServices}
            staff={staff}
            signedIn={isAuthed || Boolean(data.viewerSignedIn)}
        />
    );

    let content: React.ReactNode = null;
    let footer: Parameters<typeof BookingFlowFrame>[0]['footer'] = null;
    if (step === BOOKING_STEP.branch) {
        content = (
            <BranchStep branches={branches} selectedId={branchId} onSelect={handleBranchSelect} formatName={formatBranchName} t={t}>
                {firstStepExtras}
            </BranchStep>
        );
    } else if (step === BOOKING_STEP.service) {
        const header = (
            <>
                {showAudienceSwitch ? (
                    <AudienceSwitch value={audience} onChange={(value) => void chooseAudience(value)} disabled={audienceSaving} className="w-full sm:w-auto" />
                ) : null}
                {!showBranchStep ? firstStepExtras : null}
            </>
        );
        content = salonSide ? (
            <div className="space-y-4">
                {header}
                <AudienceSalonHint side={salonSide} onSwitch={(value) => void chooseAudience(value)} />
            </div>
        ) : (
            <ServiceStep
                services={servicesAtBranch}
                selectedIds={serviceIds}
                onToggle={handleServiceToggle}
                loading={stepBodyLoading}
                failed={serviceStaffFailed}
                onRetry={() => void refetchServiceStaff()}
                locale={flowLocale}
                t={t}
                header={header}
            />
        );
        footer = {
            summary: selectedServices.length > 0
                ? servicesSummary(selectedServices.length, totalDuration, totalPriceFrom, totalPriceTo, t, flowLocale)
                : t('booking.flow.chooseService', 'Выберите хотя бы одну услугу'),
            label: t('booking.flow.next', 'Дальше'),
            disabled: !servicesReady,
            // A master chosen on the salon page who does these services skips «Мастер».
            onClick: () => steps.goForward(BOOKING_STEP.service, staffReady ? BOOKING_STEP.time : BOOKING_STEP.master),
            testId: 'booking-next',
        };
    } else if (step === BOOKING_STEP.master) {
        content = (
            <MasterStep
                masters={masters}
                selectedId={staffId}
                onSelect={handleStaffSelect}
                loading={stepBodyLoading}
                failed={serviceStaffFailed}
                onRetry={() => void refetchServiceStaff()}
                onBackToServices={() => steps.goToStep(BOOKING_STEP.service)}
                notice={rebookStaffNotice && !staffId ? (
                    <AlertBanner variant="warning" compact message={t('booking.rebook.staffUnavailable', 'Мастер больше не принимает онлайн — выберите другого')} />
                ) : null}
                locale={flowLocale}
                t={t}
            />
        );
    } else if (step === BOOKING_STEP.time) {
        const searching = nearest.status === 'searching';
        let emptyDayAction: React.ReactNode = null;
        if (staffId === 'any') {
            if (nextWorkingDay) {
                emptyDayAction = <NearestDayButton day={nextWorkingDay} onSelect={handleDaySelect} locale={flowLocale} t={t} label={t('booking.time.nextDay', 'Следующий день')} />;
            }
        } else if (nearestAfter.status === 'searching') {
            emptyDayAction = <p className="text-sm text-[var(--text-secondary)]" aria-live="polite">{t('booking.rebook.searching', 'Ищем ближайшее свободное время…')}</p>;
        } else if (nearestAfter.status === 'found' && nearestAfter.day) {
            emptyDayAction = <NearestDayButton day={nearestAfter.day} onSelect={handleDaySelect} locale={flowLocale} t={t} />;
        } else if (nearestAfter.status === 'none') {
            emptyDayAction = <p className="text-sm text-[var(--text-secondary)]">{t('booking.rebook.nothingSoon', 'В ближайшие две недели у мастера нет свободного времени. Выберите другой день или другого мастера.')}</p>;
        }
        content = (
            <TimeStep
                days={stripDays}
                todayStr={todayStr}
                selectedDay={dayStr}
                workingDays={workingDays}
                onSelectDay={handleDaySelect}
                slots={slots}
                selectedKey={selectedSlot ? slotKey({ start_at: selectedSlot.startAt, staff_id: selectedSlot.staffId }) : null}
                onSelectSlot={handleSlotSelect}
                loading={stepBodyLoading || slotsLoading || searching || (!dayTouched && staffId === 'any')}
                error={slotsError}
                onRetry={retryAvailability}
                anyMaster={staffId === 'any'}
                staff={staff}
                timezone={businessTz}
                hasMore={hasMore}
                loadingMore={loadingMore}
                moreError={moreError}
                onLoadMore={loadMore}
                emptyDayAction={emptyDayAction}
                notices={(
                    <>
                        {rebookLink.active && nearest.status === 'found' && nearest.day === dayStr ? (
                            <AlertBanner variant="success" compact message={t('booking.rebook.foundDay', 'Ближайшее свободное время — {day}').replace('{day}', dayName(dayStr, flowLocale))} />
                        ) : null}
                        {rebookLink.active && nearest.status === 'none' ? (
                            <AlertBanner variant="warning" compact message={t('booking.rebook.nothingSoon', 'В ближайшие две недели у мастера нет свободного времени. Выберите другой день или другого мастера.')} />
                        ) : null}
                        {isAuthed && !clientBookingsLoading ? (
                            <ExistingVisitsNotice
                                count={clientBookingsCount}
                                failed={clientBookingsError && clientBookingsCount === null}
                                onRetry={() => void refetchClientBookings()}
                                t={t}
                            />
                        ) : null}
                    </>
                )}
                locale={flowLocale}
                t={t}
            />
        );
        footer = {
            summary: selectedSlot ? selectedWhen : t('booking.flow.chooseTime', 'Выберите время'),
            label: t('booking.flow.next', 'Дальше'),
            disabled: !slotReady,
            onClick: steps.goNext,
            testId: 'booking-next',
        };
    } else {
        content = (
            <ReviewStep
                when={selectedWhen}
                services={selectedServices}
                totalDuration={totalDuration}
                priceFrom={totalPriceFrom}
                priceTo={totalPriceTo}
                master={slotMaster}
                salonName={biz.name}
                branchName={selectedBranch ? formatBranchName(selectedBranch.name) : null}
                branchAddress={shortAddress(selectedBranch?.address ?? biz.address)}
                canChangeBranch={showBranchStep}
                onChange={(row) => steps.goToStep(
                    row === 'when' ? BOOKING_STEP.time : row === 'service' ? BOOKING_STEP.service : row === 'master' ? BOOKING_STEP.master : BOOKING_STEP.branch,
                )}
                promotions={branchPromotions}
                guestNote={isAuthed ? null : t('booking.review.guestNote', 'После «Записаться» войдите в аккаунт или продолжите без регистрации — понадобятся имя и телефон.')}
                locale={flowLocale}
                t={t}
            />
        );
        footer = {
            label: t('booking.flow.book', 'Записаться'),
            loading: bookingLoading,
            disabled: !selectedSlot,
            onClick: () => {
                if (selectedSlot && !bookingLoading) void createBooking(new Date(selectedSlot.startAt), selectedSlot.staffId);
            },
            testId: 'booking-submit',
        };
    }

    return (
        <>
            <BookingFlowFrame
                title={steps.label}
                position={steps.position}
                total={steps.total}
                context={[biz.name, selectedBranch ? formatBranchName(selectedBranch.name) : null].filter(Boolean).join(' · ')}
                onBack={handleBack}
                onClose={requestClose}
                stepKey={step}
                footer={footer}
                t={t}
            >
                {content}
            </BookingFlowFrame>

            <ConfirmDialog
                open={exitOpen}
                onClose={() => setExitOpen(false)}
                onConfirm={() => {
                    setExitOpen(false);
                    leaveFlow();
                }}
                title={t('booking.exit.title', 'Выйти из записи?')}
                message={t('booking.exit.message', 'Выбранное не сохранится.')}
                cancelLabel={t('booking.exit.stay', 'Остаться')}
                confirmLabel={t('booking.exit.leave', 'Выйти')}
            />

            <AuthChoiceModal
                isOpen={authChoiceModalOpen}
                onClose={() => {
                    setAuthChoiceModalOpen(false);
                    setAuthSlot(null);
                }}
                onAuth={() => {
                    redirectToAuth();
                }}
                onGuestBooking={() => {
                    if (authSlot) {
                        guestBooking.openModal(authSlot.time, authSlot.staffId || undefined);
                    }
                }}
                t={t}
                slotTimeLabel={authSlot ? toLabel(authSlot.time, businessTz) : null}
            />

            <GuestBookingModal
                isOpen={guestBooking.modalOpen}
                loading={guestBooking.loading}
                form={guestBooking.form}
                onClose={guestBooking.closeModal}
                onFormChange={guestBooking.setForm}
                onSubmit={guestBooking.createGuestBooking}
                t={t}
                slotTimeLabel={guestBooking.slotTime ? toLabel(guestBooking.slotTime, businessTz) : null}
                captcha={{
                    required: guestBooking.captchaRequired,
                    token: guestBooking.captchaToken,
                    resetKey: guestBooking.captchaResetKey,
                    locale,
                    onToken: guestBooking.setCaptchaToken,
                }}
            />
            <ToastContainer toasts={toast.toasts} onRemove={toast.removeToast} />
        </>
    );
}
