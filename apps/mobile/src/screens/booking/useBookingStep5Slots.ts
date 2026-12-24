import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { addMinutes } from 'date-fns';
import { BOOKING_MIN_LEAD_MIN, filterSlotsByContext, resolveScheduleContext } from '@core-domain/schedule';

import { useLanguage, type MobileI18nKey } from '../../i18n';
import { supabase } from '../../lib/supabase';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';
import { loadAnyMasterSlots, loadMasterDaySlots, type FreeSlot } from '@shared-client/slots';
import type { Slot } from '@shared-client/types';
import { ANY_STAFF, temporaryTransfersOf } from './bookingSelection';
import { useBookingWorkLocations } from './useBookingWorkLocations';

const NETWORK_ERROR_RE = /network request failed|failed to fetch|network/i;

type TimeSlot = Slot & FreeSlot;

type SlotsErrorKind =
    | 'MASTER_NOT_ASSIGNED'
    | 'NO_SCHEDULE'
    | 'SCHEDULE_CONFLICT'
    | 'TECHNICAL'
    | 'UNKNOWN';

type SlotsResult =
    | { ok: true; slots: TimeSlot[] }
    | { ok: false; error: { kind: SlotsErrorKind; messageKey: MobileI18nKey } };

type BookingDataShape = {
    business?: { id?: string | null; tz?: string | null } | null;
    serviceId?: string | null;
    serviceIds?: string[];
    services?: { id: string; duration_min: number }[];
    staff?: { id: string; branch_id: string }[];
    selectedDate?: string | null;
    staffId?: string | null;
    branchId?: string | null;
};

function mapSlotsError(error: unknown): Extract<SlotsResult, { ok: false }> {
    const err = error as { message?: string; code?: string };
    const raw = err.message || '';

    let kind: SlotsErrorKind = 'UNKNOWN';
    let messageKey: MobileI18nKey = 'booking.slots.error.unknown';

    // The database answers in Russian or English; these words match its text, not the UI.
    if (raw.includes('not assigned') || raw.includes('не прикреплён')) {
        kind = 'MASTER_NOT_ASSIGNED';
        messageKey = 'booking.slots.error.masterNotAssigned';
    } else if (raw.includes('schedule') || raw.includes('расписание')) {
        kind = 'NO_SCHEDULE';
        messageKey = 'booking.slots.error.noSchedule';
    } else if (raw.includes('conflict') || raw.includes('конфликт')) {
        kind = 'SCHEDULE_CONFLICT';
        messageKey = 'booking.slots.error.scheduleConflict';
    } else if (err.code === 'PGRST301' || err.code === 'PGRST116') {
        kind = 'TECHNICAL';
        messageKey = 'booking.slots.error.technical';
    }

    return { ok: false, error: { kind, messageKey } };
}

function isNetworkFailure(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error);
    return NETWORK_ERROR_RE.test(message);
}

/**
 * Free times of the chosen day, by the loader the website uses (shared-client/slots): one service of a
 * master — get_free_slots_service_day_v2; several services of a master — get_free_slots_complex_day_v1
 * with the total duration (C3); "any master" — get_free_slots_any_master_v1: every free start once, with
 * the least booked master of the day among those who perform every selected service (C4).
 * Slots are kept for the selected branch only: a master visiting it that day has slots there, a
 * master working at another branch that day has none (C5, `worksElsewhere`).
 */
export function useBookingStep5Slots(bookingData: BookingDataShape) {
    const { isOffline } = useNetworkStatus();
    const { t } = useLanguage();
    const [hasNetworkError, setHasNetworkError] = useState(false);

    const bizId = bookingData.business?.id ?? null;
    const branchId = bookingData.branchId ?? null;
    const day = bookingData.selectedDate ?? null;
    const staffId = bookingData.staffId ?? null;
    const serviceIds = bookingData.serviceIds ?? (bookingData.serviceId ? [bookingData.serviceId] : []);
    const serviceIdsKey = [...serviceIds].sort().join(',');
    const isComplex = serviceIds.length > 1;
    const duration = isComplex
        ? serviceIds.reduce(
              (sum, id) => sum + (bookingData.services?.find((service) => service.id === id)?.duration_min ?? 0),
              0,
          )
        : 0;
    const isAny = staffId === ANY_STAFF;
    const hasInputs = !!bizId && !!branchId && !!day && !!staffId && serviceIds.length > 0 && (!isComplex || duration > 0);

    const query = useQuery<SlotsResult>({
        queryKey: ['slots', bizId, serviceIdsKey, duration, day, staffId, branchId],
        queryFn: async () => {
            try {
                const slots = isAny
                    ? await loadAnyMasterSlots(supabase, { bizId: bizId!, branchId: branchId!, day: day!, serviceIds: serviceIdsKey.split(',') })
                    : await loadMasterDaySlots(supabase, { bizId: bizId!, staffId: staffId!, day: day!, serviceIds, durationMin: duration });
                return { ok: true, slots };
            } catch (error: unknown) {
                if (isNetworkFailure(error)) {
                    throw error;
                }

                return mapSlotsError(error);
            }
        },
        enabled: hasInputs,
        staleTime: 0,
        refetchOnWindowFocus: true,
    });

    const locationsQuery = useBookingWorkLocations(hasInputs && !isAny ? bizId : null, bookingData.business?.tz);

    const answer = query.data;
    const slots = useMemo(() => {
        if (!hasInputs || !branchId || !staffId) return [];
        return filterSlotsByContext(answer?.ok ? answer.slots : [], {
            staffId,
            branchId,
            targetBranchId: branchId,
            isTemporaryTransfer: false,
            minStart: addMinutes(new Date(), BOOKING_MIN_LEAD_MIN),
        }).sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at)) as TimeSlot[];
    }, [answer, hasInputs, branchId, staffId]);

    const worksElsewhere = useMemo(() => {
        if (isAny || !staffId || !day || !branchId || !locationsQuery.data) return false;
        const staff = bookingData.staff ?? [];
        const context = resolveScheduleContext({
            staffId,
            dayStr: day,
            selectedBranchId: branchId,
            temporaryTransfers: temporaryTransfersOf(locationsQuery.data, staff),
            staff,
        });
        return context.isTemporaryTransfer && context.targetBranchId !== branchId;
    }, [isAny, staffId, day, branchId, locationsQuery.data, bookingData.staff]);

    useEffect(() => {
        if (!query.error) {
            setHasNetworkError(false);
            return;
        }
        if (isNetworkFailure(query.error)) {
            setHasNetworkError(true);
        }
    }, [query.error]);

    return {
        slots,
        /** The times of this very choice have been read: a time that is not among them is not free. */
        loaded: !!answer?.ok,
        domainErrorMessage: answer && !answer.ok ? t(answer.error.messageKey) : null,
        isLoading: query.isLoading,
        refetch: () => query.refetch(),
        showOfflineBanner: isOffline || hasNetworkError,
        /** The chosen master works at another branch on this day (C5). */
        worksElsewhere,
    };
}
