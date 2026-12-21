import { BOOKING_MIN_LEAD_MIN, filterSlotsByContext, resolveScheduleContext, type Slot as ScheduleSlot } from '@core-domain/schedule';
import { loadAnyMasterSlotsPage, loadMasterDaySlots, type SlotsCursor } from '@shared-client/slots';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { logDebug, logWarn } from '@/lib/log';
import { supabase } from '@/lib/supabaseClient';

type TemporaryTransfer = { staff_id: string; branch_id: string; date: string };
type Staff = { id: string; branch_id: string };
type Params = {
    serviceIds: string[]; staffId: string; dayStr: string; branchId: string; bizId: string;
    servicesFiltered: Array<{ id: string; duration_min: number }>;
    serviceStaff: Array<{ service_id: string; staff_id: string }> | null;
    temporaryTransfers: TemporaryTransfer[]; staff: Staff[];
    t: (key: string, fallback?: string) => string;
    slotsRefreshKey?: number;
};
type RpcError = { message: string; code?: string };
type RequestIdentity = { key: string };
type Cursor = SlotsCursor;
type Page = { slots: ScheduleSlot[]; nextCursor: Cursor | null };
type Snapshot = Page & { request: RequestIdentity; error: RpcError | null; loadingMore?: boolean; moreError?: RpcError | null };
type CacheEntry = Page & { timestamp: number; refreshKey: number };
type Request = {
    bizId: string; branchId: string; staffId: string; dayStr: string; serviceId: string;
    isComplex: boolean; duration: number; targetBranchId: string; isTemporaryTransfer: boolean;
    /** Sorted, comma-joined selected service ids (a stable dependency). */
    serviceIdsKey: string;
    cacheKey: string; refreshKey: number;
};
const EMPTY_SLOTS: ScheduleSlot[] = [];
const SLOTS_CACHE_TTL = 10_000;
const SLOTS_CACHE_MAX_SIZE = 100;
const DEBOUNCE_DELAY = 300;

function debounceRequest(signal: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(new Error('Slots request cancelled')); };
        const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, DEBOUNCE_DELAY);
        signal.addEventListener('abort', abort, { once: true });
    });
}

/** One async availability source for both cache hits and debounced network requests. */
async function loadSlots(request: Request, cache: Map<string, CacheEntry>, signal: AbortSignal, cursor: Cursor | null = null): Promise<Page> {
    const { cacheKey, refreshKey, bizId, branchId, staffId, dayStr, serviceId, isComplex, duration, targetBranchId, isTemporaryTransfer, serviceIdsKey } = request;
    const cached = cache.get(cacheKey);
    if (!cursor && cached && cached.refreshKey === refreshKey && Date.now() - cached.timestamp < SLOTS_CACHE_TTL) {
        const minStart = Date.now() + BOOKING_MIN_LEAD_MIN * 60_000;
        return { slots: cached.slots.filter(slot => new Date(slot.start_at).getTime() >= minStart), nextCursor: cached.nextCursor };
    }
    if (!cursor) cache.delete(cacheKey);
    // Existing 300 ms network debounce: changing parameters cancels it and its eventual result.
    if (!cursor) await debounceRequest(signal);
    if (signal.aborted) return { slots: [], nextCursor: null };
    if (!cursor && isTemporaryTransfer && targetBranchId) {
        const { data: scheduleRule, error } = await supabase.from('staff_schedule_rules')
            .select('id, intervals, branch_id, is_active').eq('biz_id', bizId).eq('staff_id', staffId)
            .eq('kind', 'date').eq('date_on', dayStr).eq('branch_id', targetBranchId).eq('is_active', true).maybeSingle();
        if (signal.aborted) return { slots: [], nextCursor: null };
        if (error) logWarn('Booking', 'Error checking schedule', error);
        if (!scheduleRule || !Array.isArray(scheduleRule.intervals) || scheduleRule.intervals.length === 0) {
            logWarn('Booking', 'No schedule found for temporary transfer');
        }
    }
    const { measurePerformance } = await import('@/lib/performance');
    if (signal.aborted) return { slots: [], nextCursor: null };
    const complex = isComplex && duration > 0;
    const paged = staffId === 'any';
    const selected = complex ? serviceIdsKey.split(',').filter(Boolean) : [serviceId];
    const page = await measurePerformance(
        paged ? 'get_free_slots_page_v1' : complex ? 'get_free_slots_complex_day_v1' : 'get_free_slots_service_day_v2',
        async (): Promise<Page> => paged
            ? await loadAnyMasterSlotsPage(supabase, { bizId, branchId: targetBranchId || branchId, day: dayStr, serviceIds: selected, durationMin: duration, cursor })
            : { slots: await loadMasterDaySlots(supabase, { bizId, staffId, day: dayStr, serviceIds: selected, durationMin: duration }), nextCursor: null },
        { bizId, dayStr, staffId, serviceId },
    );
    if (signal.aborted) return { slots: [], nextCursor: null };
    const slots = filterSlotsByContext(page.slots, {
        staffId, branchId, targetBranchId, isTemporaryTransfer, minStart: new Date(Date.now() + BOOKING_MIN_LEAD_MIN * 60_000),
    }).sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime());
    if (!cursor && cache.size >= SLOTS_CACHE_MAX_SIZE) {
        const oldest = [...cache.entries()].sort((a, b) => a[1].timestamp - b[1].timestamp);
        for (const [key] of oldest.slice(0, cache.size - SLOTS_CACHE_MAX_SIZE + 1)) cache.delete(key);
    }
    if (!cursor) cache.set(cacheKey, { slots, nextCursor: page.nextCursor, timestamp: Date.now(), refreshKey });
    logDebug('Booking', 'Slots loaded', { total: page.slots.length, filtered: slots.length, isTemporaryTransfer });
    return { slots, nextCursor: page.nextCursor };
}

function describeError(error: RpcError, t: Params['t']) {
    if (error.message.includes('not assigned') || error.message.includes('не прикреплён')) return t('booking.error.masterNotAssigned', 'В этот день мастер работает в другом филиале. Выберите другой день или мастера.');
    if (error.message.includes('conflict') || error.message.includes('конфликт')) return t('booking.error.scheduleConflict', 'В этот день к мастеру нельзя записаться. Выберите другой день или мастера.');
    if (error.message.includes('schedule') || error.message.includes('расписание')) return t('booking.error.noSchedule', 'У выбранного мастера нет расписания на выбранный день. Выберите другой день.');
    if (error.code === 'PGRST301' || error.code === 'PGRST116' || error.code === 'UNEXPECTED') return t('booking.error.technical', 'Произошла техническая ошибка. Пожалуйста, обновите страницу или попробуйте позже.');
    return t('booking.error.loadSlots', 'Не удалось загрузить свободное время. Выберите другой день или мастера.');
}

export function useSlotsLoader({ serviceIds, staffId, dayStr, branchId, bizId, servicesFiltered, serviceStaff, temporaryTransfers, staff, t, slotsRefreshKey = 0 }: Params) {
    const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
    const cacheRef = useRef(new Map<string, CacheEntry>());
    const nextPageRef = useRef<AbortController | null>(null);
    const { targetBranchId, isTemporaryTransfer, homeBranchId } = resolveScheduleContext({ staffId, dayStr, selectedBranchId: branchId, temporaryTransfers, staff });
    const isComplex = serviceIds.length > 1;
    const serviceId = serviceIds[0] ?? '';
    const duration = isComplex ? serviceIds.reduce((sum, id) => sum + (servicesFiltered.find(service => service.id === id)?.duration_min ?? 0), 0) : 0;
    const invalidServices = staffId !== 'any' && serviceStaff !== null && serviceIds.some(id => !servicesFiltered.some(service => service.id === id));
    const hasInputs = Boolean(bizId && branchId && dayStr && staffId && serviceIds.length);
    const enabled = hasInputs && !invalidServices;
    const serviceIdsKey = [...serviceIds].sort().join(',');
    const cacheKey = JSON.stringify([bizId, branchId, staffId, dayStr, serviceId, [...serviceIds].sort(), duration, targetBranchId, isTemporaryTransfer, homeBranchId]);
    const requestKey = JSON.stringify([cacheKey, slotsRefreshKey, enabled]);
    const request = useMemo(() => ({ key: requestKey }), [requestKey]);

    useEffect(() => {
        if (!enabled) return;
        const controller = new AbortController();
        void loadSlots({ bizId, branchId, staffId, dayStr, serviceId, isComplex, duration, targetBranchId, isTemporaryTransfer, serviceIdsKey, cacheKey, refreshKey: slotsRefreshKey }, cacheRef.current, controller.signal)
            .then(page => {
                if (!controller.signal.aborted) setSnapshot({ request, ...page, error: null });
            })
            .catch(value => {
                if (controller.signal.aborted) return;
                const error: RpcError = value && typeof value.message === 'string'
                    ? { message: value.message, code: value instanceof Error ? 'UNEXPECTED' : value.code }
                    : { message: String(value), code: 'UNEXPECTED' };
                logWarn('Booking', 'Error loading slots', error);
                setSnapshot({ request, slots: [], nextCursor: null, error });
            });
        return () => { controller.abort(); nextPageRef.current?.abort(); nextPageRef.current = null; };
    }, [bizId, branchId, staffId, dayStr, serviceId, isComplex, duration, targetBranchId, isTemporaryTransfer, serviceIdsKey, cacheKey, slotsRefreshKey, request, enabled]);

    const current = enabled && snapshot?.request === request ? snapshot : null;
    const loadMore = useCallback(() => {
        if (!current?.nextCursor || current.loadingMore || nextPageRef.current) return;
        const controller = new AbortController();
        const cursor = current.nextCursor;
        nextPageRef.current = controller;
        setSnapshot(previous => previous?.request === request ? { ...previous, loadingMore: true, moreError: null } : previous);
        void loadSlots({ bizId, branchId, staffId, dayStr, serviceId, isComplex, duration, targetBranchId, isTemporaryTransfer, serviceIdsKey, cacheKey, refreshKey: slotsRefreshKey }, cacheRef.current, controller.signal, cursor)
            .then(page => {
                if (controller.signal.aborted) return;
                const slots = [...new Map([...current.slots, ...page.slots].map(slot => [`${slot.staff_id}:${slot.start_at}`, slot])).values()]
                    .sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
                const cached = cacheRef.current.get(cacheKey);
                if (cached) cacheRef.current.set(cacheKey, { ...cached, slots, nextCursor: page.nextCursor });
                setSnapshot(previous => previous?.request === request && previous.nextCursor === cursor
                    ? { ...previous, slots, nextCursor: page.nextCursor, loadingMore: false, moreError: null } : previous);
            }).catch(value => {
                if (controller.signal.aborted) return;
                const error = { message: value instanceof Error ? value.message : 'SLOTS_PAGE_FAILED', code: 'UNEXPECTED' };
                setSnapshot(previous => previous?.request === request ? { ...previous, loadingMore: false, moreError: error } : previous);
            }).finally(() => { if (nextPageRef.current === controller) nextPageRef.current = null; });
    }, [current, request, bizId, branchId, staffId, dayStr, serviceId, isComplex, duration, targetBranchId, isTemporaryTransfer, serviceIdsKey, cacheKey, slotsRefreshKey]);
    return {
        requestKey,
        slots: current?.slots ?? EMPTY_SLOTS,
        loading: enabled && !current,
        hasMore: Boolean(current?.nextCursor), loadingMore: current?.loadingMore ?? false, loadMore,
        moreError: current?.moreError ? describeError(current.moreError, t) : null,
        error: hasInputs && invalidServices ? t('booking.step4.masterNoService', 'Выбранный мастер не выполняет эту услугу') : current?.error ? describeError(current.error, t) : null,
    };
}
