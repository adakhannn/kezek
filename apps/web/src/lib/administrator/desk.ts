import type { BookingHistoryDto } from '@shared-client/types';

import type { AdministratorBranch } from './access';
import { maskClientPhone } from './phoneMask';

import { readBookingHistory } from '@/lib/bookingHistoryService';
import type { DbClient } from '@/lib/supabaseTypes';
import { dayBoundsInTz } from '@/lib/time';

/**
 * What the administrator's cabinet reads. The columns are listed one by one: no price, promotion, package or e-mail is
 * selected, and a number leaves only masked. The caller has already checked the branch (access.ts).
 */
export type DeskService = { name_ru: string; name_ky: string | null; name_en: string | null };
export type DeskBooking = {
    id: string; status: string; start_at: string; end_at: string; staff_id: string | null; staff_name: string | null;
    client_name: string | null; client_phone_masked: string | null; services: DeskService[];
    /** What the client asked for with this visit. */
    client_note: string | null;
    /** A ticket of the live queue: the queue's own buttons serve it, not «Пришёл». */
    walk_in: boolean;
};
export type DeskBookingCard = DeskBooking & {
    branch_id: string; branch_name: string; business_name: string; time_zone: string; duration_min: number;
    can_confirm: boolean; can_attend: boolean;
    /** Not for the administrator's own visit as a master: «Не пришёл» is said by somebody else (mark_booking_attendance_command). */
    can_no_show: boolean; history: BookingHistoryDto;
};
export type DeskOptions = { services: Array<DeskService & { id: string; duration_min: number }>; staff: Array<{ id: string; name: string; service_ids: string[] }> };

const DAY_LIMIT = 500;
const SERVICE = 'name_ru, name_ky, name_en';
const COLUMNS = `id, status, start_at, end_at, staff_id, client_id, client_name, client_phone, client_note, source,
    services:services!bookings_service_id_fkey(${SERVICE}), staff:staff!bookings_staff_id_fkey(full_name, user_id),
    booking_services(order_index, service:services(${SERVICE}))`;

type Named = { name_ru: string | null; name_ky: string | null; name_en: string | null };
type Master = { full_name: string | null; user_id: string | null };
type Row = {
    id: string; status: string; start_at: string; end_at: string; staff_id: string | null; client_id: string | null;
    client_name: string | null; client_phone: string | null; client_note: string | null; source: string | null;
    services: Named | Named[] | null; staff: Master | Master[] | null;
    booking_services: Array<{ order_index: number | null; service: Named | Named[] | null }> | null;
};
type Profile = { id: string; full_name: string | null; phone: string | null };

const one = <T>(value: T | T[] | null | undefined): T | null => Array.isArray(value) ? value[0] ?? null : value ?? null;
const service = (row: Named | null): DeskService[] => row ? [{ name_ru: row.name_ru ?? '', name_ky: row.name_ky, name_en: row.name_en }] : [];

/** Account clients may book without a name and a phone of their own in the booking: those are in the profile. */
async function profilesOf(admin: DbClient, rows: Row[]): Promise<Map<string, Profile>> {
    const ids = [...new Set(rows.filter((row) => row.client_id && (!row.client_name?.trim() || !row.client_phone?.trim())).map((row) => row.client_id as string))];
    if (ids.length === 0) return new Map();
    const { data, error } = await admin.from('profiles').select('id, full_name, phone').in('id', ids);
    if (error) throw error;
    return new Map(((data ?? []) as Profile[]).map((profile) => [profile.id, profile]));
}

function toDeskBooking(row: Row, profiles: Map<string, Profile>): DeskBooking {
    const profile = row.client_id ? profiles.get(row.client_id) : undefined;
    const several = [...(row.booking_services ?? [])].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0)).flatMap((item) => service(one(item.service)));
    return {
        id: row.id, status: row.status, start_at: row.start_at, end_at: row.end_at,
        staff_id: row.staff_id, staff_name: one(row.staff)?.full_name ?? null,
        client_name: row.client_name?.trim() || profile?.full_name?.trim() || null,
        client_phone_masked: maskClientPhone(row.client_phone?.trim() || profile?.phone),
        services: several.length ? several : service(one(row.services)),
        client_note: row.client_note?.trim() || null,
        walk_in: row.source === 'walk_in',
    };
}

/** The bookings of one branch that start on one day of the business's time zone. */
export async function readDeskDay(admin: DbClient, branch: AdministratorBranch, day: string): Promise<DeskBooking[]> {
    const { start, end } = dayBoundsInTz(day, branch.timeZone);
    const { data, error } = await admin.from('bookings').select(COLUMNS).eq('branch_id', branch.id)
        .gte('start_at', start.toISOString()).lt('start_at', end.toISOString()).order('start_at').limit(DAY_LIMIT);
    if (error) throw error;
    const rows = (data ?? []) as unknown as Row[];
    const profiles = await profilesOf(admin, rows);
    return rows.map((row) => toDeskBooking(row, profiles));
}

/** One booking of these branches with its history; null when there is none. `actorId` is asked again by booking_history in SQL. */
export async function readDeskBooking(admin: DbClient, branches: AdministratorBranch[], bookingId: string, actorId: string, now = Date.now()): Promise<DeskBookingCard | null> {
    const { data, error } = await admin.from('bookings').select(`${COLUMNS}, branch_id`).eq('id', bookingId).in('branch_id', branches.map(({ id }) => id)).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const row = data as unknown as Row & { branch_id: string };
    const branch = branches.find(({ id }) => id === row.branch_id);
    if (!branch) return null;
    const [profiles, history] = await Promise.all([profilesOf(admin, [row]), readBookingHistory(admin, bookingId, actorId)]);
    if (!history) return null;
    const booking = toDeskBooking(row, profiles);
    const open = (row.status === 'hold' || row.status === 'confirmed') && !booking.walk_in;
    const attend = open && Date.parse(row.start_at) < now;
    return {
        ...booking, branch_id: branch.id, branch_name: branch.name, business_name: branch.bizName, time_zone: branch.timeZone,
        duration_min: Math.round((Date.parse(row.end_at) - Date.parse(row.start_at)) / 60_000),
        can_confirm: open && row.status === 'hold', can_attend: attend,
        can_no_show: attend && one(row.staff)?.user_id !== actorId,
        history,
    };
}

type StaffRow = { id: string; full_name: string | null };

/** What «Новая запись» needs: the branch's services without prices, and who performs them. */
export async function readDeskOptions(admin: DbClient, branch: AdministratorBranch): Promise<DeskOptions> {
    const [services, staff] = await Promise.all([
        admin.from('services').select(`id, duration_min, ${SERVICE}`).eq('biz_id', branch.bizId).eq('branch_id', branch.id).eq('active', true).order('name_ru'),
        admin.from('staff').select('id, full_name').eq('biz_id', branch.bizId).eq('is_active', true).order('full_name'),
    ]);
    if (services.error) throw services.error;
    if (staff.error) throw staff.error;
    const serviceRows = (services.data ?? []) as unknown as Array<Named & { id: string; duration_min: number | null }>;
    const links = serviceRows.length === 0 ? { data: [], error: null }
        : await admin.from('service_staff').select('service_id, staff_id').in('service_id', serviceRows.map(({ id }) => id)).eq('is_active', true);
    if (links.error) throw links.error;
    const byStaff = new Map<string, string[]>();
    for (const link of links.data ?? []) byStaff.set(link.staff_id, [...(byStaff.get(link.staff_id) ?? []), link.service_id]);
    return {
        services: serviceRows.map((row) => ({ id: row.id, duration_min: row.duration_min ?? 0, ...service(row)[0] })),
        // Also a master sent here from another branch for some days: the free times say when they are in this one.
        staff: ((staff.data ?? []) as StaffRow[]).filter(({ id }) => byStaff.has(id)).map((row) => ({ id: row.id, name: row.full_name ?? '', service_ids: byStaff.get(row.id) ?? [] })),
    };
}
