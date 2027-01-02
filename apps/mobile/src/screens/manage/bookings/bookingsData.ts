import { parseElsewhereTimes, type ElsewhereTime } from '@shared-client/dayCalendar';
import { loadMasterDaySlots, type FreeSlot } from '@shared-client/slots';

import { apiRequest } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import { dayBoundsInTz } from '../opsKit/dates';
import { parseDashboardBookingsPage, type BookingsRpcArgs, type DashboardBookingRow } from './bookingsQuery';

/*
 * The reads of the website's /dashboard/bookings, from the same sources: the option lists of the
 * page (RLS-scoped tables), the calendar day and the list page (the browser's own Supabase reads
 * on the website), the masters' work places (GET /api/staff/work-locations) and free times
 * (shared-client/slots).
 */

export type ServiceOption = {
    id: string;
    name_ru: string;
    name_ky: string | null;
    name_en: string | null;
    duration_min: number;
    price_from: number | null;
    price_to: number | null;
    branch_id: string;
};
export type StaffOption = { id: string; full_name: string; branch_id: string };
export type BranchOption = { id: string; name: string };
export type BookingOptions = { services: ServiceOption[]; staff: StaffOption[]; branches: BranchOption[] };

/** The active services, masters and branches of the business (the website page's server read). */
export async function fetchBookingOptions(bizId: string): Promise<BookingOptions> {
    const [services, staff, branches] = await Promise.all([
        supabase
            .from('services')
            .select('id,name_ru,name_ky,name_en,duration_min,price_from,price_to,active,branch_id')
            .eq('biz_id', bizId)
            .eq('active', true)
            .order('name_ru'),
        supabase
            .from('staff')
            .select('id,full_name,is_active,branch_id')
            .eq('biz_id', bizId)
            .eq('is_active', true)
            .order('full_name'),
        supabase
            .from('branches')
            .select('id,name,is_active')
            .eq('biz_id', bizId)
            .eq('is_active', true)
            .order('name'),
    ]);
    // FE-08: a failed list is an error, not "no masters" / "no services".
    if (services.error) throw services.error;
    if (staff.error) throw staff.error;
    if (branches.error) throw branches.error;
    return {
        services: (services.data ?? []) as ServiceOption[],
        staff: (staff.data ?? []) as StaffOption[],
        branches: (branches.data ?? []) as BranchOption[],
    };
}

/**
 * A booking of the day calendar: the list row of the website (service, client with the profile
 * name, master), so the calendar names the visit instead of showing its id.
 */
export type CalendarBooking = DashboardBookingRow;

const CALENDAR_PAGE_SIZE = 100;
/** A business day is far below this; the cap only stops a runaway loop. */
const CALENDAR_MAX_PAGES = 10;

/**
 * The day's bookings of the business, cancelled ones left out, in time order: the rows of
 * public.dashboard_bookings_page for the business day (the list's read and access check). The
 * former direct read had no main service (single-service bookings showed their id) and no client.
 */
export async function fetchCalendarDay(bizId: string, date: string, timeZone: string | null | undefined): Promise<CalendarBooking[]> {
    const { start, end } = dayBoundsInTz(date, timeZone);
    const rows: CalendarBooking[] = [];
    for (let page = 0; page < CALENDAR_MAX_PAGES; page += 1) {
        const result = await fetchBookingsPage({
            p_biz_id: bizId,
            p_status: 'notCancelled',
            p_start_from: start.toISOString(),
            p_start_before: end.toISOString(),
            p_limit: CALENDAR_PAGE_SIZE,
            p_offset: page * CALENDAR_PAGE_SIZE,
        });
        rows.push(...result.rows);
        if (result.rows.length < CALENDAR_PAGE_SIZE || rows.length >= result.total) break;
    }
    return rows.sort((a, b) => a.start_at.localeCompare(b.start_at) || a.id.localeCompare(b.id));
}

/** When the masters are taken in their other business that day, as the website's useStaffElsewhere. */
export async function fetchElsewhereTimes(bizId: string, date: string, timeZone: string | null | undefined): Promise<ElsewhereTime[]> {
    const { start, end } = dayBoundsInTz(date, timeZone);
    const { data, error } = await supabase.rpc('staff_elsewhere_times', { p_biz_id: bizId, p_from: start.toISOString(), p_to: end.toISOString() });
    if (error) throw error;
    return parseElsewhereTimes(data);
}

/**
 * One booking of the business as the list shows it (client, phone, master, services) for its
 * business details screen: the list read searched by the full id, which matches that booking only.
 * Null when the business has no such booking.
 */
export async function fetchDashboardBooking(bizId: string, bookingId: string): Promise<DashboardBookingRow | null> {
    const result = await fetchBookingsPage({ p_biz_id: bizId, p_status: 'any', p_search: bookingId, p_limit: 5, p_offset: 0 });
    return result.rows.find((row) => row.id === bookingId) ?? null;
}

/** One page of the bookings list (public.dashboard_bookings_page). */
export async function fetchBookingsPage(args: BookingsRpcArgs) {
    const { data, error } = await supabase.rpc('dashboard_bookings_page', args);
    if (error) throw error;
    return parseDashboardBookingsPage(data);
}

/**
 * The signed-in user's staff row in this business only, for the "My master" preset: a manager who
 * is staff elsewhere must not get that business's staff id.
 */
export async function fetchCurrentStaffId(bizId: string): Promise<string | null> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    const { data, error } = await supabase
        .from('staff')
        .select('id')
        .eq('biz_id', bizId)
        .eq('user_id', user.id)
        .eq('is_active', true)
        .maybeSingle();
    if (error) throw error;
    return (data as { id?: string } | null)?.id ?? null;
}

/** Which master performs which service (active service_staff rows of these masters). */
export async function fetchServiceStaffMap(staffIds: string[]): Promise<Map<string, Set<string>> | null> {
    if (staffIds.length === 0) return null;
    const { data, error } = await supabase
        .from('service_staff')
        .select('service_id,staff_id,is_active')
        .eq('is_active', true)
        .in('staff_id', staffIds);
    if (error) throw error;
    const rows = (data ?? []) as { service_id: string; staff_id: string; is_active: boolean }[];
    if (rows.length === 0) return null;
    const map = new Map<string, Set<string>>();
    for (const row of rows) {
        if (!row.is_active) continue;
        if (!map.has(row.service_id)) map.set(row.service_id, new Set());
        map.get(row.service_id)!.add(row.staff_id);
    }
    return map;
}

export type WorkLocation = { staff_id: string; branch_id: string; date_on: string };

/** Where the masters of the current business work on `date` (the manager's view of the website). */
export async function fetchWorkLocations(bizId: string, date: string): Promise<WorkLocation[]> {
    const query = `bizId=${encodeURIComponent(bizId)}&from=${date}&to=${date}`;
    const response = await apiRequest<{ ok?: boolean; data?: unknown }>(`/api/staff/work-locations?${query}`);
    if (!response?.ok || !Array.isArray(response.data)) throw new Error('Invalid work-location response');
    return (response.data as WorkLocation[]).filter(
        (row) => !!row && typeof row.staff_id === 'string' && typeof row.branch_id === 'string' && typeof row.date_on === 'string',
    );
}

export type DashboardSlot = FreeSlot;

/** Free starts of one service with one master on `day` (the website's getFreeSlotsForServiceDay). */
export async function fetchFreeSlots(params: { bizId: string; serviceId: string; staffId: string; day: string }): Promise<DashboardSlot[]> {
    return loadMasterDaySlots(supabase, { bizId: params.bizId, staffId: params.staffId, day: params.day, serviceIds: [params.serviceId] });
}
