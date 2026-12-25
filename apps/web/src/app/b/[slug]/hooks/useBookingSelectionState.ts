'use client';

import { BOOKING_HORIZON_DAYS, CLIENT_NOTE_MAX } from '@core-domain/booking';
import { addDays } from 'date-fns';
import type { ReadonlyURLSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { Branch, Service, Staff } from '../types';

import { logError } from '@/lib/log';
import { dateAtTz, formatDateInTz, getBusinessTimezone, todayStringInTz, todayTz } from '@/lib/time';

/** How long a wish typed before the sign-in waits for its client: the next person at a shared device must not read it. */
const NOTE_KEPT_MS = 60 * 60 * 1000;

type UseBookingSelectionStateParams = {
    bizId: string;
    bizTz?: string | null;
    branches: Branch[];
    searchParams: ReadonlyURLSearchParams;
    services: Service[];
    staff: Staff[];
};

export function useBookingSelectionState({
    bizId,
    bizTz,
    branches,
    searchParams,
    services,
    staff,
}: UseBookingSelectionStateParams) {
    const businessTz = getBusinessTimezone(bizTz);
    const branchFromUrl = searchParams.get('branch');
    const firstServiceFromUrl = searchParams.get('service');

    const [branchId, setBranchId] = useState<string>('');
    const [initialBranchSet, setInitialBranchSet] = useState(false);
    const [serviceIds, setServiceIds] = useState<string[]>([]);
    const [staffId, setStaffId] = useState<string>('');
    const [day, setDay] = useState<Date>(todayTz(businessTz));
    const [restoredFromStorage, setRestoredFromStorage] = useState(false);
    // The time chosen before sign-in (the review step sends a guest to sign in and back).
    const [restoredSlot, setRestoredSlot] = useState<{ startAt: string; staffId: string } | null>(null);
    /** The wish typed before the client went to sign in. */
    const [restoredNote, setRestoredNote] = useState<string | null>(null);

    const urlRestoredRef = useRef(false);
    const skipBranchClearOnceRef = useRef(false);

    const serviceId = serviceIds[0] ?? '';
    const dayStr = formatDateInTz(day, businessTz);
    const todayStr = todayStringInTz(businessTz);
    const maxStr = formatDateInTz(addDays(todayTz(businessTz), BOOKING_HORIZON_DAYS), businessTz);

    const servicesByBranch = useMemo(
        () => services.filter((service) => service.branch_id === branchId),
        [services, branchId],
    );
    const staffByBranch = useMemo(
        () => staff.filter((member) => member.branch_id === branchId),
        [staff, branchId],
    );

    // Hydration uses the raw setter below so URL/OAuth choices survive loading.
    // A user changing the branch must invalidate its dependent choices together.
    const selectBranch = useCallback((nextBranchId: string) => {
        if (nextBranchId === branchId) return;
        setStaffId('');
        setServiceIds([]);
        setBranchId(nextBranchId);
    }, [branchId]);

    useEffect(() => {
        if (initialBranchSet) return;
        const fromUrl = branchFromUrl && branches.some((branch) => branch.id === branchFromUrl) ? branchFromUrl : null;
        // One branch, or a link with services but no branch (direction C §4.4, a service belongs to one
        // branch): the branch is known, so it is chosen here like a URL branch — with the raw setter,
        // keeping services and master from the link.
        const only = branches.length === 1 ? branches[0].id : null;
        const firstService = services.find((service) => service.id === firstServiceFromUrl);
        const fromService = firstService && branches.some((branch) => branch.id === firstService.branch_id) ? firstService.branch_id : null;
        const chosen = fromUrl ?? only ?? fromService;
        if (chosen) setBranchId(chosen);
        if (chosen || !branchFromUrl) setInitialBranchSet(true);
    }, [branchFromUrl, branches, initialBranchSet, firstServiceFromUrl, services]);

    useEffect(() => {
        if (restoredFromStorage) return;
        if (skipBranchClearOnceRef.current) {
            skipBranchClearOnceRef.current = false;
            return;
        }
        setStaffId('');
        setServiceIds([]);
    }, [branchId, restoredFromStorage]);

    useEffect(() => {
        if (urlRestoredRef.current) return;
        urlRestoredRef.current = true;

        const dayParam = searchParams.get('day');
        if (dayParam) {
            try {
                setDay(dateAtTz(dayParam, '00:00', businessTz));
            } catch {
                // ignore invalid date
            }
        }

        const staffParam = searchParams.get('staff');
        if (staffParam) {
            setStaffId(staffParam);
        }

        const servicesFromUrl = searchParams.getAll('service');
        if (servicesFromUrl.length > 0) {
            const valid = servicesFromUrl.filter((id) => services.some((service) => service.id === id));
            if (valid.length > 0) {
                setServiceIds(valid);
            }
        }

        skipBranchClearOnceRef.current = true;
    }, [searchParams, businessTz, services]);

    const branchIds = useMemo(() => new Set(branches.map((branch) => branch.id)), [branches]);
    const serviceIdSet = useMemo(() => new Set(services.map((service) => service.id)), [services]);
    const staffIdSet = useMemo(() => new Set(staff.map((member) => member.id)), [staff]);

    useEffect(() => {
        if (restoredFromStorage) return;
        if (typeof window === 'undefined') return;

        try {
            const key = `booking_state_${bizId}`;
            const raw = window.localStorage.getItem(key);
            if (!raw) {
                setRestoredFromStorage(true);
                return;
            }

            const parsed = JSON.parse(raw) as {
                branchId?: string;
                day?: string;
                serviceId?: string;
                serviceIds?: string[];
                staffId?: string;
                step?: number;
                slotStartAt?: string;
                slotStaffId?: string;
                note?: string;
                noteAt?: number;
            };

            if (parsed.branchId && branchIds.has(parsed.branchId)) {
                setBranchId(parsed.branchId);
            }

            const restoredServiceIds: string[] = [];
            if (Array.isArray(parsed.serviceIds)) {
                for (const id of parsed.serviceIds) {
                    if (typeof id === 'string' && serviceIdSet.has(id)) {
                        restoredServiceIds.push(id);
                    }
                }
            } else if (parsed.serviceId && serviceIdSet.has(parsed.serviceId)) {
                restoredServiceIds.push(parsed.serviceId);
            }
            if (restoredServiceIds.length > 0) {
                setServiceIds(restoredServiceIds);
            }

            if (parsed.staffId && staffIdSet.has(parsed.staffId)) {
                setStaffId(parsed.staffId);
            }

            if (typeof parsed.slotStartAt === 'string' && Number.isFinite(Date.parse(parsed.slotStartAt))
                && typeof parsed.slotStaffId === 'string' && staffIdSet.has(parsed.slotStaffId)) {
                setRestoredSlot({ startAt: parsed.slotStartAt, staffId: parsed.slotStaffId });
            }

            if (typeof parsed.note === 'string' && parsed.note && typeof parsed.noteAt === 'number' && Date.now() - parsed.noteAt < NOTE_KEPT_MS) {
                setRestoredNote(parsed.note.slice(0, CLIENT_NOTE_MAX));
            }

            if (parsed.day) {
                try {
                    setDay(dateAtTz(parsed.day, '00:00', businessTz));
                } catch {
                    // ignore invalid stored date
                }
            }

            window.localStorage.removeItem(key);
        } catch (error) {
            logError('Booking', 'restore booking state failed', error);
        } finally {
            setRestoredFromStorage(true);
        }
    }, [bizId, restoredFromStorage, branchIds, serviceIdSet, staffIdSet, businessTz]);

    return {
        branchId,
        businessTz,
        day,
        dayStr,
        maxStr,
        restoredFromStorage,
        restoredNote,
        restoredSlot,
        serviceId,
        serviceIds,
        servicesByBranch,
        setBranchId: selectBranch,
        setDay,
        setServiceIds,
        setStaffId,
        staffByBranch,
        staffId,
        todayStr,
    };
}
