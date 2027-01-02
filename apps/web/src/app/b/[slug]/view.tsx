'use client';

import { BOOKING_HORIZON_DAYS, normalizeClientNote, normalizePersonName } from '@core-domain/booking';
import { ribbonStepsFor } from '@shared-client/availability';
import { formatVisitWhen } from '@shared-client/visitFormat';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';

import { bookingStripDays, filterStaffForServices, servicesWithStaff, staffForBranch, workingDaysOf } from './bookingSelection';
import { AuthChoiceModal } from './components/AuthChoiceModal';
import { GuestBookingModal } from './components/GuestBookingModal';
import { BookingFlowFrame } from './flow/BookingFlowFrame';
import { BranchSheet, MasterSheet, SHEET_CLOSE_DELAY_MS, StepNotice, type BranchOption } from './flow/ChoiceSteps';
import { ClosedDaysNotice, ClosedDayText } from './flow/ClosedBranch';
import { ReviewStep, type Visitor } from './flow/ReviewStep';
import { ExistingVisitsNotice, NearestDayButton, slotKey, TimeStep } from './flow/TimeStep';
import { dayName, priceLabel, whenLine, type FlowLocale } from './flow/bookingFormat';
import {
    dayHeading,
    dayStripItems,
    durationText,
    freeCountText,
    monthCaption,
    nearestOpenDay,
    nothingInRibbon,
    openingDay,
    salonPageHref,
    TIME_STEP_DAYS,
} from './flow/timeStepModel';
import { useBookingAvailabilityRefresh } from './hooks/useBookingAvailabilityRefresh';
import { useBookingCreation } from './hooks/useBookingCreation';
import { useBranchPromotions, useClientBookings, useServiceStaff } from './hooks/useBookingData';
import { useBookingFlowDerived } from './hooks/useBookingFlowDerived';
import { useBookingSelectionState } from './hooks/useBookingSelectionState';
import { useBookingSlotsState } from './hooks/useBookingSlotsState';
import { BOOKING_STEP, useBookingSteps } from './hooks/useBookingSteps';
import { useBookingViewerMeta } from './hooks/useBookingViewerMeta';
import { useBookingWindowLocations } from './hooks/useBookingWindowLocations';
import { useClientPhone } from './hooks/useClientPhone';
import { useDayCounts } from './hooks/useDayCounts';
import { useGuestBooking } from './hooks/useGuestBooking';
import { useNearestFreeDayAfter, useNearestSlotDay } from './hooks/useNearestSlotDay';
import { useServicesFilter } from './hooks/useServicesFilter';
import { useTemporaryTransfers } from './hooks/useTemporaryTransfers';
import { QueueHint } from './queue/QueueHint';
import { mapServicesToBranch } from './salon/salonModel';
import type { Data, ServiceStaffRow, Slot } from './types';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import type { ChoiceChip } from '@/components/ui/ChoiceChips';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ToastContainer } from '@/components/ui/Toast';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { useToast } from '@/hooks/useToast';
import { trackBookingFlowStep } from '@/lib/analyticsTrackEvent';
import { bookingCountForm } from '@/lib/bookingCountForm';
import { getSessionId, trackFunnelEvent } from '@/lib/funnelEvents';
import { formatStaffName, getServiceName } from '@/lib/i18nHelpers';
import { logError, logWarn } from '@/lib/log';
import { shortAddress } from '@/lib/shortAddress';
import { dateAtTz, getBusinessTimezone, toLabel } from '@/lib/time';

/** What the form made of a «Записаться снова» link (see the check below). */
type RebookVerdict = 'slots' | 'choose_staff' | 'business_page';

/**
 * The chosen free time, valid only for the choices it was picked with (`sig`). `sent`: a request for it went out. From then on only the
 * server knows about it: after a lost answer the visit may be booked, and the list, read again, no longer has the time.
 */
type SlotChoice = { sig: string; startAt: string; staffId: string; sent?: true };

function nextDayOf(day: string): string {
    return new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

/**
 * The public booking flow of direction C (docs/design/CLIENT_DESIGN_DIRECTION.md §4, §5.3, §5.4).
 * Services are chosen on the salon page; the flow is «Время» (chips for services, master and branch, the
 * day ribbon with free-time counts and the free times) → «Проверка» (the only confirmation)
 * → «Вы записаны» on the booking page. A link without services goes to the salon page. Booking rules,
 * slot reads, RPCs and the create call are as before.
 */
export default function BookingForm({ data }: { data: Data }) {
    const { biz, branches, services: allServices, staff } = data;
    const { t, locale } = useLanguage();
    const flowLocale = locale as FlowLocale;
    const toast = useToast();
    const searchParams = useSearchParams();
    const router = useRouter();
    const pathname = usePathname();
    const severalBranches = branches.length > 1;
    const formatName = (name: string) => formatStaffName(name, locale);
    const { isAuthed } = useBookingViewerMeta(biz.id);

    // The link as it came (direction §4.2), read once: the URL is rewritten as the client moves.
    const [entry] = useState(() => ({
        services: [...new Set(searchParams.getAll('service'))],
        branch: searchParams.get('branch'),
        staff: searchParams.get('staff'),
        step: Number(searchParams.get('step')),
    }));
    // Old links, promotions «Записаться», the map, «Лучшие мастера»: no services → the salon page.
    const noServicesLink = entry.services.length === 0;

    const {
        branchId,
        day,
        dayStr,
        todayStr,
        maxStr,
        restoredFromStorage,
        restoredNote,
        restoredSlot,
        serviceIds,
        setBranchId,
        setDay,
        setServiceIds,
        setStaffId,
        staffId: rawStaffId,
    } = useBookingSelectionState({
        bizId: biz.id,
        bizTz: biz.tz,
        branches,
        searchParams,
        services: allServices,
        staff,
    });
    // «Любой мастер» whenever no master was preset (direction §4.4).
    const staffId = rawStaffId || 'any';
    const anyMaster = staffId === 'any';
    // «Записаться снова» (docs/REBOOK.md): a completed visit's preset arrives as `?rebook=1` with branch,
    // services and, while the master still takes them online, the master.
    const [rebookLink] = useState(() => ({
        active: searchParams.get('rebook') === '1',
        staffId: searchParams.get('staff') ?? '',
        serviceIds: [...new Set(searchParams.getAll('service'))],
    }));
    const [rebookVerdict, setRebookVerdict] = useState<RebookVerdict | null>(null);
    const rebookChecked = !rebookLink.active || rebookVerdict !== null;
    const rebookStaffNotice = rebookVerdict === 'choose_staff' && anyMaster;

    const { data: branchPromotions = [], error: branchPromotionsError } = useBranchPromotions(branchId || null, biz.tz);
    useEffect(() => {
        // Promotions stay optional on this page, but a failed load is reported, not silently lost (FE-08).
        if (branchPromotionsError) logWarn('Booking', 'Branch promotions failed to load; they are hidden', branchPromotionsError);
    }, [branchPromotionsError]);
    const selectedBranch = useMemo(() => branches.find((branch) => branch.id === branchId) ?? null, [branchId, branches]);

    const {
        data: serviceStaffData, isLoading: serviceStaffFirstLoad, isError: serviceStaffError,
        isFetching: serviceStaffFetching, refetch: refetchServiceStaff,
    } = useServiceStaff(biz.id, staff);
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

    // The ribbon: two weeks, then two more with each «Ещё», to the last day of booking. A carried later day opens its weeks.
    const bookingDays = useMemo(() => bookingStripDays(todayStr, maxStr, BOOKING_HORIZON_DAYS + 1), [todayStr, maxStr]);
    const [openedSteps, setOpenedSteps] = useState(1);
    const ribbonSteps = Math.max(openedSteps, ribbonStepsFor(bookingDays, dayStr));
    if (ribbonSteps !== openedSteps) setOpenedSteps(ribbonSteps);
    const dates = useMemo(() => bookingDays.slice(0, ribbonSteps * TIME_STEP_DAYS), [bookingDays, ribbonSteps]);
    const showMoreDays = dates.length < bookingDays.length ? () => setOpenedSteps(ribbonSteps + 1) : undefined;
    const lastDate = dates[dates.length - 1] ?? todayStr;
    const windowLocations = useBookingWindowLocations(biz.id, todayStr, lastDate);
    const staffAtBranch = useMemo(
        () => (branchId ? staffForBranch(staff, branchId, windowLocations.answer?.locations ?? []) : []),
        [staff, branchId, windowLocations.answer],
    );

    // The branch's services someone there performs; the masters who perform every chosen one.
    const servicesAtBranch = useMemo(() => {
        const atBranch = allServices.filter((service) => service.branch_id === branchId);
        return serviceStaff ? servicesWithStaff(atBranch, serviceStaff, staffAtBranch) : atBranch;
    }, [allServices, branchId, serviceStaff, staffAtBranch]);
    const masters = useMemo(
        () => (serviceStaff ? filterStaffForServices(staffAtBranch, serviceStaff, serviceIds) : []),
        [serviceStaff, staffAtBranch, serviceIds],
    );

    const { temporaryTransfers } = useTemporaryTransfers({ branchId, bizId: biz.id, staff, dayStr });
    const staffForSchedule = useMemo(() => staff.map((person) => ({ id: person.id, branch_id: person.branch_id })), [staff]);
    const servicesFiltered = useServicesFilter({
        services: allServices,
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

    const flowReady = restoredFromStorage && rebookChecked && !serviceStaffLoading && !windowLocations.loading && !!branchId;

    const { refreshSlots, slots, slotsError, slotsLoading } = useBookingSlotsState({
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
    const chosenSlot = slotChoice?.sig === slotSig ? slotChoice : null;
    // «Любой мастер»: the choice is the time. Its master comes from the list as it is now: another one may have become free or less busy.
    const listedSlot = chosenSlot ? slots.find((slot) =>
        Date.parse(slot.start_at) === Date.parse(chosenSlot.startAt) && (anyMaster || slot.staff_id === chosenSlot.staffId)) : undefined;
    const selectedSlot = chosenSlot && listedSlot && !chosenSlot.sent
        ? { ...chosenSlot, startAt: listedSlot.start_at, staffId: listedSlot.staff_id } : chosenSlot;
    // Booked: the page stays as it is until the page of the visit opens.
    const [booked, setBooked] = useState(false);
    const slotListed = !!chosenSlot && (!!chosenSlot.sent || slotsLoading || !!listedSlot);
    const dayInRange = !!dayStr && dayStr >= todayStr && dayStr <= maxStr;
    const slotReady = !!selectedSlot && dayInRange && slotListed;
    const slotMaster = selectedSlot ? staff.find((member) => member.id === selectedSlot.staffId) ?? null : null;

    const handleSlotSent = () => {
        if (selectedSlot) setSlotChoice({ ...selectedSlot, sent: true });
    };
    /** The server refused the time: back to the free times of the same day. */
    const handleSlotTaken = () => {
        setSlotChoice(null);
        refreshAvailability();
    };
    useEffect(() => {
        if (!booked) return;
        // «Назад» of the browser may bring this very page back.
        const handleReturn = (event: PageTransitionEvent) => {
            if (!event.persisted) return;
            setBooked(false);
            setSlotChoice(null);
            refreshAvailability();
        };
        window.addEventListener('pageshow', handleReturn);
        return () => window.removeEventListener('pageshow', handleReturn);
    }, [booked, refreshAvailability]);

    // «Пожелание» as typed; null = the field is closed. Until the client touches it, the one typed before the sign-in.
    const [typedNote, setTypedNote] = useState<string | null | undefined>(undefined);
    const note = typedNote === undefined ? restoredNote : typedNote;
    const clientNote = normalizeClientNote(note ?? '') ?? undefined;

    const guestBooking = useGuestBooking({
        businessTz,
        bizId: biz.id,
        services: selectedServices,
        staffId,
        branchId,
        clientNote,
        t,
        feedback: toast,
        onBookingSent: handleSlotSent,
        onSlotUnavailable: handleSlotTaken,
        onBookingCreated: () => setBooked(true),
    });

    const [authChoiceModalOpen, setAuthChoiceModalOpen] = useState(false);
    const [authSlot, setAuthSlot] = useState<{ time: Date; staffId: string | null } | null>(null);

    // The time went away meanwhile (the client signed in, or came back to this tab): said, and the free times are shown. A window over
    // the last step was about that time.
    const [timesGone, setTimesGone] = useState(0);
    if (flowReady && chosenSlot && !slotListed && !slotsError) {
        setSlotChoice(null);
        setTimesGone((count) => count + 1);
        setAuthChoiceModalOpen(false);
        guestBooking.hide();
    }
    const { showError } = toast;
    useEffect(() => {
        if (timesGone > 0) showError(t('booking.error.timeGone'));
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each time, not again for another language
    }, [timesGone]);

    const [exitOpen, setExitOpen] = useState(false);
    const [visitor, setVisitor] = useState<Visitor>(null);
    const clientPhone = useClientPhone(isAuthed, t);

    const { createBooking, loading: bookingLoading } = useBookingCreation({
        businessTz,
        bizId: biz.id,
        branchId,
        services: selectedServices,
        staffId,
        isAuthed,
        t,
        feedback: toast,
        onBookingSent: handleSlotSent,
        onSlotUnavailable: handleSlotTaken,
        onPhoneRequired: clientPhone.ask,
        onAuthChoiceRequest: (slotTime, slotStaffId) => {
            setAuthSlot({ time: slotTime, staffId: slotStaffId || null });
            setAuthChoiceModalOpen(true);
        },
        onBookingCreated: () => setBooked(true),
    });

    const steps = useBookingSteps({ slotReady, ready: flowReady, t, initialStep: entry.step });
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
                ...(note ? { note, noteAt: Date.now() } : {}),
            };
            window.localStorage.setItem(key, JSON.stringify(payload));
        } catch (error) {
            logError('Booking', 'save booking state failed', error);
        }
        const redirect = encodeURIComponent(window.location.pathname + window.location.search);
        router.push(`/auth/sign-in?mode=phone&redirect=${redirect}`);
    }

    // «Записаться снова»: once the link is restored and the master's services are known, the preset is
    // checked the way the server did — no service left → the salon page; the master gone, hidden from
    // online booking, moved or no longer doing every service → «Любой мастер» with a notice. The verdict
    // is taken once, during render (React re-renders before committing).
    if (rebookLink.active && rebookVerdict === null && restoredFromStorage && !serviceStaffLoading && branchId) {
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
        if (kind === 'slots' && rawStaffId !== linkStaffId) setStaffId(linkStaffId);
        if (kind === 'choose_staff') setStaffId('any');
    }

    // The choice as the flow can book it, once everything it depends on is known: services offered at the
    // branch (none left → the salon page), a master who does them all (else «Любой мастер»).
    // A link whose branch has closed names no other place to book (B-122).
    let leaveForServices = noServicesLink || rebookVerdict === 'business_page' || (restoredFromStorage && !branchId);
    if (flowReady && !leaveForServices) {
        const valid = serviceIds.filter((id) => servicesAtBranch.some((service) => service.id === id));
        if (valid.length === 0) leaveForServices = true;
        else if (valid.length !== serviceIds.length) setServiceIds(valid);
        if (!anyMaster && serviceStaff && !masters.some((member) => member.id === staffId)) setStaffId('any');
    }
    const leaveHref = salonPageHref({
        slug: biz.slug,
        branchId: branches.some((branch) => branch.id === (branchId || entry.branch)) ? (branchId || entry.branch) : null,
        serviceIds: [],
        staffId: rebookVerdict === 'business_page' ? null : entry.staff,
    });
    useEffect(() => {
        if (leaveForServices) router.replace(leaveHref);
    }, [leaveForServices, leaveHref, router]);

    // The time chosen before sign-in comes back with the rest of the selection. These one-time
    // adjustments run during render, like the rebook verdict (React re-renders before committing).
    const [restoredSlotApplied, setRestoredSlotApplied] = useState(false);
    if (restoredFromStorage && restoredSlot && !restoredSlotApplied) {
        setRestoredSlotApplied(true);
        setSlotChoice({ sig: slotSig, startAt: restoredSlot.startAt, staffId: restoredSlot.staffId });
    }

    // ---------- the day ribbon (direction §3.6) ----------
    const countsInput = flowReady && !leaveForServices && serviceIds.length > 0
        ? { branchId, serviceIds, staffId: anyMaster ? null : staffId, from: todayStr, days: dates.length }
        : null;
    const dayCounts = useDayCounts(countsInput);
    const counts = dayCounts.counts;
    const workingDays = useMemo(
        () => workingDaysOf(windowLocations.answer, branchId, anyMaster ? masters.map((member) => member.id) : [staffId]),
        [windowLocations.answer, branchId, anyMaster, staffId, masters],
    );
    const isDayOff = (date: string) => !!workingDays && date <= (windowLocations.until ?? '') && !workingDays.has(date);

    // «Записаться снова» opens on the master's nearest day with free time (the same search as before);
    // without S counts, a chosen master's nearest day is searched the same way.
    const [nearestApplied, setNearestApplied] = useState(false);
    const nearest = useNearestSlotDay({
        enabled: flowReady && !anyMaster && !restoredSlotApplied && (rebookVerdict === 'slots' || dayCounts.failed),
        bizId: biz.id,
        branchId,
        staffId,
        serviceIds,
        totalDurationMin: totalDuration,
        fromDay: todayStr,
        maxDay: lastDate,
    });
    const searchingNearest = nearest.status === 'searching';
    if (!nearestApplied && (nearest.status === 'found' || nearest.status === 'none')) {
        setNearestApplied(true);
        if (nearest.day && nearest.day !== dayStr) setDay(dateAtTz(nearest.day, '00:00', businessTz));
    }

    // With counts: the carried day when it has free time, else the first day with free time; again after
    // the master or the branch changes. A time restored after sign-in keeps its day.
    const [openedFor, setOpenedFor] = useState<string | null>(null);
    if (counts && dayCounts.key && openedFor !== dayCounts.key && !dayCounts.loading && !searchingNearest) {
        setOpenedFor(dayCounts.key);
        const next = restoredSlotApplied && openedFor === null ? null : openingDay(dates, dayStr, counts);
        if (next && next !== dayStr) setDay(dateAtTz(next, '00:00', businessTz));
    }
    // Without counts (S failed) and «Любой мастер»: the first day someone works, as before.
    const [fallbackApplied, setFallbackApplied] = useState(false);
    if (dayCounts.failed && anyMaster && !fallbackApplied && !windowLocations.loading && !restoredSlotApplied) {
        setFallbackApplied(true);
        if (!dates.includes(dayStr) || isDayOff(dayStr)) {
            const first = dates.find((date) => !isDayOff(date));
            if (first && first !== dayStr) setDay(dateAtTz(first, '00:00', businessTz));
        }
    }
    const daySettled = restoredSlotApplied
        || (counts !== null && openedFor === dayCounts.key)
        || (dayCounts.failed && (anyMaster ? fallbackApplied : nearestApplied || nearest.status === 'idle'));

    useEffect(() => {
        // Do not overwrite the return URL with the initial empty render or a link that leaves.
        if (!restoredFromStorage || leaveForServices) return;
        const next = new URLSearchParams();
        next.set('step', String(step));
        if (branchId) next.set('branch', branchId);
        if (dayStr) next.set('day', dayStr);
        next.set('staff', staffId);
        serviceIds.forEach((id) => next.append('service', id));
        router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    }, [restoredFromStorage, leaveForServices, step, branchId, dayStr, staffId, serviceIds, pathname, router]);

    // ---------- sheets ----------
    const [sheet, setSheet] = useState<'master' | 'branch' | null>(null);
    const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => {
        if (closeTimer.current) clearTimeout(closeTimer.current);
    }, []);
    const closeSoon = () => {
        if (closeTimer.current) clearTimeout(closeTimer.current);
        closeTimer.current = setTimeout(() => setSheet(null), SHEET_CLOSE_DELAY_MS);
    };

    const branchOptions = useMemo<BranchOption[]>(() => branches.flatMap((branch) => {
        if (branch.id === branchId) return [{ branch, serviceIds: [...serviceIds] }];
        const mapped = mapServicesToBranch(serviceIds, allServices, branch.id);
        return mapped.length === serviceIds.length && mapped.length > 0 ? [{ branch, serviceIds: mapped }] : [];
    }), [branches, branchId, serviceIds, allServices]);

    const handleStaffSelect = (id: string) => {
        if (id !== staffId) {
            setStaffId(id);
            trackBookingFlowStep({ bizId: biz.id, branchId: branchId || undefined, step: 'staff', staffId: id === 'any' ? null : id });
            trackFunnelEvent({
                event_type: 'staff_select',
                source: 'public',
                biz_id: biz.id,
                branch_id: branchId || null,
                staff_id: id === 'any' ? null : id,
                session_id: getSessionId(),
            });
        }
        closeSoon();
    };

    const handleBranchSelect = (option: BranchOption) => {
        if (option.branch.id !== branchId && option.serviceIds.length > 0) {
            const keepStaff = staffId;
            // The same services at that branch; a master who does not work there becomes «Любой мастер».
            setBranchId(option.branch.id);
            setServiceIds(option.serviceIds);
            setStaffId(keepStaff);
            trackBookingFlowStep({ bizId: biz.id, branchId: option.branch.id, step: 'branch' });
            trackFunnelEvent({
                event_type: 'branch_select',
                source: 'public',
                biz_id: biz.id,
                branch_id: option.branch.id,
                session_id: getSessionId(),
            });
        }
        closeSoon();
    };

    const handleDaySelect = (nextDay: string) => {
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
            staff_id: slot.staff_id || (anyMaster ? null : staffId),
            slot_start_at: slot.start_at,
            session_id: getSessionId(),
        });
    };

    // ---------- navigation ----------
    /** The salon page with this choice preticked (services chip, «Изменить» on Услуга, «Назад» on «Время»). */
    const servicesHref = salonPageHref({ slug: biz.slug, branchId, serviceIds, staffId, day: dayStr });
    const goToServices = () => router.push(servicesHref);
    const hasChoice = serviceIds.length > 0 || !!selectedSlot;
    const leaveFlow = () => router.push(`/b/${encodeURIComponent(biz.slug)}`);
    const requestClose = () => {
        if (hasChoice) setExitOpen(true);
        else leaveFlow();
    };
    const handleBack = () => {
        if (!steps.goPrev()) goToServices();
    };

    // ---------- «Время» ----------
    const timeLoading = !flowReady || slotsLoading || (dayCounts.loading && openedFor !== dayCounts.key) || searchingNearest || !daySettled;
    const live = dayStr && !timeLoading && !slotsError ? { day: dayStr, count: slots.length } : null;
    const ribbon = dayStripItems({ dates, today: todayStr, locale: flowLocale, t, counts, isDayOff, live });
    const dayCount = counts?.get(dayStr);
    const countLabel = timeLoading || slots.length === 0 ? null : freeCountText(slots.length, flowLocale, t);
    const chosenNames = selectedServices.map((service) => getServiceName(service, flowLocale));
    const masterName = anyMaster ? null : formatName(staff.find((person) => person.id === staffId)?.full_name ?? '');
    const servicesChipLabel = selectedServices.length === 1
        ? chosenNames[0]
        : t(`booking.flow.services.${bookingCountForm(selectedServices.length, flowLocale)}`, '{count}').replace('{count}', String(selectedServices.length));
    const durationLabel = totalDuration > 0 ? durationText(totalDuration, t) : undefined;
    const masterChipLabel = masterName || t('booking.step3.anyMaster', 'Любой мастер');
    const servicesHint = t('booking.chips.servicesHint', 'Вернуться к выбору услуг');
    const masterHint = t('booking.chips.masterHint', 'Выбрать мастера');
    const branchHint = t('booking.chips.branchHint', 'Выбрать филиал');
    const chips: ChoiceChip[] = [
        {
            key: 'services',
            label: servicesChipLabel,
            detail: durationLabel,
            onPress: goToServices,
            ariaLabel: `${[servicesChipLabel, durationLabel].filter(Boolean).join(' ')}. ${servicesHint}`,
        },
        {
            key: 'master',
            label: masterChipLabel,
            menu: true,
            onPress: () => setSheet('master'),
            ariaLabel: `${masterChipLabel}. ${masterHint}`,
        },
        ...(severalBranches && selectedBranch ? [{
            key: 'branch',
            label: formatName(selectedBranch.name),
            menu: true,
            onPress: () => setSheet('branch'),
            ariaLabel: `${formatName(selectedBranch.name)}. ${branchHint}`,
        }] : []),
    ];

    // An empty day: no master for these services, nothing in two weeks, or the nearest day with free time.
    const dayEmpty = step === BOOKING_STEP.time && !timeLoading && !slotsError && slots.length === 0;
    const nearestAfter = useNearestFreeDayAfter({
        enabled: dayEmpty && !counts && !anyMaster,
        bizId: biz.id,
        branchId,
        staffId,
        serviceIds,
        totalDurationMin: totalDuration,
        fromDay: dayStr ? nextDayOf(dayStr) : '',
        maxDay: maxStr,
    });
    const salonPhone = selectedBranch?.contact_phone || biz.contact_phone || biz.phones?.[0] || null;
    let emptyContent: React.ReactNode;
    if (serviceStaff && masters.length === 0) {
        emptyContent = (
            <StepNotice
                message={t('booking.flow.noMasters', 'Сейчас нет мастера, который делает все выбранные услуги. Уберите одну из услуг.')}
                action={<Button type="button" size="sm" variant="outline" onClick={goToServices}>{t('booking.flow.backToServices', 'К услугам')}</Button>}
                testId="booking-no-masters"
            />
        );
    } else if (nothingInRibbon(dates, counts)) {
        emptyContent = (
            <div className="space-y-3" data-testid="booking-none-soon">
                <p className="kz-type-body-strong text-[var(--text-primary)]" aria-live="polite">{ribbonSteps === 1
                    ? t('booking.time.noneTwoWeeks', 'На 2 недели вперёд мест нет')
                    : t('booking.time.noneUntil', 'До {day} мест нет').replace('{day}', dayName(lastDate, flowLocale))}</p>
                {showMoreDays ? (
                    <Button type="button" variant="outline" onClick={showMoreDays} data-testid="booking-more-days-empty">
                        {t('booking.time.moreDaysFull', 'Показать ещё 2 недели')}
                    </Button>
                ) : null}
                {!anyMaster ? (
                    <Button type="button" variant="outline" onClick={() => setSheet('master')} data-testid="booking-other-master">
                        {t('booking.time.otherMaster', 'Выбрать другого мастера')}
                    </Button>
                ) : salonPhone ? (
                    <a href={`tel:${salonPhone.replace(/[^\d+]/g, '')}`} className={buttonStyles({ variant: 'outline' })} data-testid="booking-call-salon">
                        {t('booking.time.callSalon', 'Позвонить')}
                    </a>
                ) : null}
            </div>
        );
    } else {
        let action: React.ReactNode = null;
        const nextOpen = counts ? nearestOpenDay(dates, dayStr, counts) : null;
        if (nextOpen) {
            action = <NearestDayButton day={nextOpen} onSelect={handleDaySelect} locale={flowLocale} t={t} />;
        } else if (!counts && anyMaster) {
            const nextWorkingDay = dates.find((item) => item > dayStr && !isDayOff(item));
            if (nextWorkingDay) {
                action = <NearestDayButton day={nextWorkingDay} onSelect={handleDaySelect} locale={flowLocale} t={t} label={t('booking.time.nextDay', 'Следующий день')} />;
            }
        } else if (!counts && nearestAfter.status === 'searching') {
            action = <p className="kz-type-callout text-[var(--text-secondary)]" aria-live="polite">{t('booking.rebook.searching', 'Ищем ближайшее свободное время…')}</p>;
        } else if (!counts && nearestAfter.status === 'found' && nearestAfter.day) {
            action = <NearestDayButton day={nearestAfter.day} onSelect={handleDaySelect} locale={flowLocale} t={t} />;
        } else if (!counts && nearestAfter.status === 'none') {
            action = <p className="kz-type-callout text-[var(--text-secondary)]">{t('booking.rebook.nothingSoon', 'В ближайшие две недели у мастера нет свободного времени. Выберите другой день или другого мастера.')}</p>;
        }
        emptyContent = (
            <>
                <p className="kz-type-body-strong text-[var(--text-primary)]" aria-live="polite">
                    {dayCount?.closure ? <ClosedDayText closed={dayCount.closure} day={dayStr} today={todayStr} /> : t('booking.time.noSlots', 'На этот день мест нет')}
                </p>
                {action}
            </>
        );
    }

    const price = priceLabel(totalPriceFrom, totalPriceTo, t);
    const selectedEnd = selectedSlot ? new Date(Date.parse(selectedSlot.startAt) + totalDuration * 60_000).toISOString() : null;
    const selectedWhen = selectedSlot ? whenLine(dayStr, selectedSlot.startAt, totalDuration > 0 ? selectedEnd : null, businessTz, flowLocale) : '';

    let content: React.ReactNode;
    let footer: Parameters<typeof BookingFlowFrame>[0]['footer'];
    if (step === BOOKING_STEP.time) {
        content = (
            <TimeStep
                chips={chips}
                monthCaption={monthCaption(dates, flowLocale)}
                days={ribbon}
                selectedDay={dayStr}
                onSelectDay={handleDaySelect}
                onMoreDays={showMoreDays}
                countsLoading={dayCounts.loading}
                heading={dayStr ? dayHeading(dayStr, flowLocale) : null}
                countLabel={countLabel}
                slots={slots}
                selectedKey={selectedSlot ? slotKey({ start_at: selectedSlot.startAt, staff_id: selectedSlot.staffId }) : null}
                onSelectSlot={handleSlotSelect}
                loading={timeLoading}
                error={slotsError}
                onRetry={retryAvailability}
                anyMaster={anyMaster}
                staff={staff}
                timezone={businessTz}
                empty={emptyContent}
                notices={(
                    <>
                        <ClosedDaysNotice dates={dates} counts={counts} today={todayStr} />
                        {rebookStaffNotice ? (
                            <AlertBanner variant="info" compact message={t('booking.rebook.staffUnavailable')} />
                        ) : null}
                        {rebookLink.active && nearest.status === 'found' && nearest.day === dayStr ? (
                            <AlertBanner variant="success" compact message={t('booking.rebook.foundDay', 'Ближайшее свободное время — {day}').replace('{day}', dayName(dayStr, flowLocale))} />
                        ) : null}
                        {rebookLink.active && rebookVerdict === 'slots' && nearest.status === 'none' ? (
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
                        {biz.walk_in && branchId && dayStr === todayStr ? <QueueHint bizId={biz.id} slug={biz.slug} branchId={branchId} /> : null}
                    </>
                )}
                locale={flowLocale}
                t={t}
            />
        );
        const assigned = slotMaster ? formatName(slotMaster.full_name) : null;
        footer = {
            open: !!selectedSlot,
            regionLabel: t('booking.time.summaryRegion', 'Выбранное время'),
            title: selectedSlot ? formatVisitWhen(selectedSlot.startAt, selectedEnd, flowLocale, businessTz) : null,
            trailing: price,
            subtitle: [chosenNames.join(', '), assigned].filter(Boolean).join(' · '),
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
                branchName={selectedBranch ? formatName(selectedBranch.name) : null}
                branchAddress={shortAddress(selectedBranch?.address ?? biz.address)}
                canChangeBranch={severalBranches && branchOptions.length > 1}
                onChange={(row) => {
                    // Direction §4.3: Когда → «Время»; Услуга → the salon page; Мастер / Где → «Время» with the sheet.
                    if (row === 'service') {
                        goToServices();
                        return;
                    }
                    steps.goToTime();
                    if (row === 'master') setSheet('master');
                    if (row === 'where') setSheet('branch');
                }}
                visitor={visitor}
                onVisitorChange={(name) => setVisitor(name === null ? null : { name, error: null })}
                phone={clientPhone.field}
                phoneInput={clientPhone.input}
                clientNote={note}
                onClientNoteChange={setTypedNote}
                promotions={branchPromotions}
                signedIn={isAuthed}
                guestNote={isAuthed ? null : t('booking.review.guestNote', 'После «Записаться» войдите в аккаунт или продолжите без регистрации — понадобятся имя и телефон.')}
                locale={flowLocale}
                t={t}
            />
        );
        footer = {
            open: true,
            regionLabel: t('booking.step.review', 'Проверка'),
            label: t('booking.flow.book', 'Записаться'),
            loading: bookingLoading || booked,
            disabled: !selectedSlot,
            onClick: () => {
                if (!selectedSlot || bookingLoading || booked) return;
                const visitorName = isAuthed && visitor ? normalizePersonName(visitor.name) : undefined;
                if (visitorName === null) {
                    setVisitor((current) => current && { ...current, error: t('booking.review.visitorInvalid', 'Укажите имя буквами, без цифр') });
                }
                const phone = clientPhone.read();
                if (visitorName === null || phone === null) return;
                void createBooking(new Date(selectedSlot.startAt), selectedSlot.staffId, { visitorName, clientPhone: phone, clientNote });
            },
            testId: 'booking-submit',
        };
    }

    if (leaveForServices) {
        // On its way to the salon page: nothing to choose here.
        return <div className="min-h-screen bg-[var(--surface-canvas)]" data-testid="booking-redirect" aria-busy="true" />;
    }

    return (
        <>
            <BookingFlowFrame
                title={steps.label}
                position={steps.position}
                total={steps.total}
                context={[biz.name, selectedBranch ? formatName(selectedBranch.name) : null].filter(Boolean).join(' · ')}
                onBack={handleBack}
                onClose={requestClose}
                stepKey={step}
                footer={footer}
                t={t}
            >
                {content}
            </BookingFlowFrame>

            <MasterSheet
                open={sheet === 'master'}
                onClose={() => setSheet(null)}
                masters={masters}
                selectedId={staffId}
                onSelect={handleStaffSelect}
                loading={serviceStaffLoading}
                failed={serviceStaffFailed}
                onRetry={() => void refetchServiceStaff()}
                formatName={formatName}
                t={t}
            />
            {severalBranches ? (
                <BranchSheet
                    open={sheet === 'branch'}
                    onClose={() => setSheet(null)}
                    options={branchOptions}
                    selectedId={branchId}
                    onSelect={handleBranchSelect}
                    formatName={formatName}
                    t={t}
                />
            ) : null}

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
