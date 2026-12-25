import { bookingSearchTerm } from '@shared-client/phoneInput';

import type { Translate } from '../../../i18n';
import { localizedClientName } from '../../../utils/clientName';
import { getServiceName } from '../../../utils/i18n';

/*
 * The website's bookings list (/dashboard/bookings, tab "List"; lib/dashboardBookingsPage.ts):
 * one read of public.dashboard_bookings_page gives the filtered page, the search over the whole
 * history and the total of matches. The same arguments are built here.
 */

export const DASHBOARD_BOOKINGS_PAGE_SIZE = 30;
export const SEARCH_DEBOUNCE_MS = 300;

export type BookingStatus = 'hold' | 'confirmed' | 'paid' | 'cancelled' | 'no_show';
export type BookingsPreset = 'today' | 'myStaff' | 'holdConfirmed' | null;
/** 'all' (every status except cancelled) or one booking status. */
export type BookingsStatusFilter = 'all' | BookingStatus;

export const STATUS_FILTERS: BookingsStatusFilter[] = ['all', 'hold', 'confirmed', 'paid', 'cancelled', 'no_show'];

export type BookingsSelection = {
    bizId: string;
    statusFilter: string;
    /** 'all' or a branch id. */
    branchFilter: string;
    preset: BookingsPreset;
    search: string;
    page: number;
    /** The business day for the 'today' preset, as instants [start, end). */
    todayBounds: { start: Date; end: Date } | null;
    /** The staff row of the signed-in user in this business, for the 'myStaff' preset. */
    currentStaffId: string | null;
};

export type BookingsRpcArgs = {
    p_biz_id: string;
    p_status: string;
    p_branch_id?: string;
    p_staff_id?: string;
    p_start_from?: string;
    p_start_before?: string;
    p_search?: string;
    p_limit: number;
    p_offset: number;
};

type ServiceNames = { name_ru: string; name_ky: string | null; name_en: string | null };

export type DashboardBookingRow = {
    id: string;
    status: BookingStatus;
    start_at: string;
    end_at: string;
    branch_id: string | null;
    staff_id: string | null;
    client_id: string | null;
    client_name: string | null;
    client_phone: string | null;
    service: ServiceNames | null;
    staff_name: string | null;
    booking_services: { duration_min: number | null; service: ServiceNames | null }[];
    /** Until when «Выполнено» or «Не пришёл» may be corrected; null: it may not. */
    correctable_until: string | null;
    /** A visit from the live queue: only the queue moves it. */
    walk_in: boolean;
    /** What the client asked for with this visit. */
    client_note: string | null;
    /** The visit by the price list as it is now, all its services together; null without a price. */
    price_from: number | null;
    price_to: number | null;
};

/** The arguments of public.dashboard_bookings_page for what the manager selected (web dashboardBookingsRpcArgs). */
export function dashboardBookingsRpcArgs(selection: BookingsSelection): BookingsRpcArgs {
    const page = Math.max(1, Math.floor(selection.page) || 1);
    const args: BookingsRpcArgs = {
        p_biz_id: selection.bizId,
        p_status: 'notCancelled',
        p_limit: DASHBOARD_BOOKINGS_PAGE_SIZE,
        p_offset: (page - 1) * DASHBOARD_BOOKINGS_PAGE_SIZE,
    };
    const search = selection.search.trim().slice(0, 100);
    if (search) args.p_search = bookingSearchTerm(search);
    if (selection.branchFilter !== 'all') args.p_branch_id = selection.branchFilter;

    if (selection.preset) {
        // A preset replaces the status filter: 'today' and 'myStaff' include cancelled bookings.
        args.p_status = selection.preset === 'holdConfirmed' ? 'holdConfirmed' : 'any';
        if (selection.preset === 'today' && selection.todayBounds) {
            args.p_start_from = selection.todayBounds.start.toISOString();
            args.p_start_before = selection.todayBounds.end.toISOString();
        }
        if (selection.preset === 'myStaff' && selection.currentStaffId) args.p_staff_id = selection.currentStaffId;
    } else if (selection.statusFilter === 'active') {
        args.p_status = 'confirmed';
    } else if (selection.statusFilter !== 'all') {
        args.p_status = selection.statusFilter;
    }
    return args;
}

const isTextOrNull = (value: unknown) => value === null || value === undefined || typeof value === 'string';
const numberOrNull = (value: unknown) => (typeof value === 'number' ? value : null);

/** Checks the JSON of dashboard_bookings_page (web parseDashboardBookingsPage). */
export function parseDashboardBookingsPage(data: unknown): { total: number; rows: DashboardBookingRow[] } {
    const value = (data ?? {}) as { total?: unknown; rows?: unknown };
    if (typeof value.total !== 'number' || !Number.isInteger(value.total) || value.total < 0 || !Array.isArray(value.rows)) {
        throw new Error('Unexpected dashboard_bookings_page payload');
    }
    const rows = value.rows.map((raw) => {
        const row = (raw ?? {}) as Record<string, unknown>;
        if (typeof row.id !== 'string' || typeof row.status !== 'string' || typeof row.start_at !== 'string'
            || typeof row.end_at !== 'string' || !isTextOrNull(row.client_name) || !isTextOrNull(row.client_phone)
            || !isTextOrNull(row.staff_name) || (row.booking_services !== undefined && !Array.isArray(row.booking_services))) {
            throw new Error('Unexpected dashboard_bookings_page row');
        }
        return {
            ...row,
            branch_id: (row.branch_id as string | null | undefined) ?? null,
            staff_id: (row.staff_id as string | null | undefined) ?? null,
            client_id: (row.client_id as string | null | undefined) ?? null,
            client_name: (row.client_name as string | null | undefined) ?? null,
            client_phone: (row.client_phone as string | null | undefined) ?? null,
            service: (row.service as ServiceNames | null | undefined) ?? null,
            staff_name: (row.staff_name as string | null | undefined) ?? null,
            booking_services: (row.booking_services as DashboardBookingRow['booking_services'] | undefined) ?? [],
            correctable_until: typeof row.correctable_until === 'string' ? row.correctable_until : null,
            walk_in: row.walk_in === true,
            client_note: typeof row.client_note === 'string' ? row.client_note : null,
            price_from: numberOrNull(row.price_from),
            price_to: numberOrNull(row.price_to),
        } as DashboardBookingRow;
    });
    return { total: value.total, rows };
}

/** The last page number for `total` matches (at least 1). */
export function lastPage(total: number): number {
    return Math.max(1, Math.ceil(total / DASHBOARD_BOOKINGS_PAGE_SIZE));
}

/**
 * "Haircut (30 min); Beard (15 min) — Total: 45 min", as the website summarises the services of
 * a booking; undefined without booking_services.
 */
export function servicesSummary(
    bookingServices: { duration_min: number | null; service: Partial<ServiceNames> | null | undefined }[],
    t: Translate,
): string | undefined {
    if (bookingServices.length === 0) return undefined;
    const minutes = t('ops.bookings.min');
    let totalDuration = 0;
    const parts = bookingServices.map((item) => {
        const name = item.service?.name_ru ? getServiceName(item.service as ServiceNames, t.locale) : '';
        const duration = typeof item.duration_min === 'number' ? item.duration_min : 0;
        totalDuration += duration;
        return name ? `${name} (${duration} ${minutes})` : `${duration} ${minutes}`;
    });
    const total = totalDuration > 0 ? ` — ${t('ops.bookings.totalDuration')} ${totalDuration} ${minutes}` : '';
    return `${parts.join('; ')}${total}`;
}

/**
 * Who the booking is for, the same words on every business screen (list, calendar, details): the
 * name (stored or the account's profile name), "Клиент" for an account without a name, and
 * "Клиент у стойки" for a booking made at the desk without a client.
 */
export function bookingClientLabel(row: { client_name: string | null; client_id: string | null }, t: Translate): string {
    const name = localizedClientName(row.client_name, t);
    if (name) return name;
    return row.client_id ? t('ops.bookings.client') : t('ops.bookings.walkIn');
}

/** The service names of a booking: its booking_services in order, else its main service. */
export function bookingServiceNames(
    row: Pick<DashboardBookingRow, 'booking_services' | 'service'>,
    locale: Translate['locale'],
): string {
    const names = row.booking_services
        .map((item) => (item.service?.name_ru ? getServiceName(item.service, locale) : ''))
        .filter(Boolean);
    if (names.length > 0) return names.join(' + ');
    return row.service ? getServiceName(row.service, locale) : '';
}

