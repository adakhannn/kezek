import 'server-only';

import { cookies } from 'next/headers';
import { unstable_rethrow } from 'next/navigation';

import type { HomeVisit } from '@/app/_components/home/homeModel';
import { receiptSalon } from '@/lib/bookingReceipt';
import { directionsUrl } from '@/lib/directions';
import { favoritesEnabled } from '@/lib/favorites/favoritesConfig';
import { mapFavoriteIds } from '@/lib/favorites/favoritesMappers';
import { callFavorite, type FavoriteDb } from '@/lib/favorites/favoritesService';
import { GUEST_VISITS_COOKIE, parseGuestVisits } from '@/lib/guestVisits';
import { logWarn } from '@/lib/log';
import { canWaitForDecision, readBookingDayClosed } from '@/lib/scheduling/bookingDayClosed';
import type { ShellViewer } from '@/lib/shellViewer';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';
import { isActiveEntry, parseMyQueue } from '@/lib/walkInQueue/clientQueueModel';
import { readClientEntries, type QueueRpcPort } from '@/lib/walkInQueue/walkInQueueService';

/**
 * What the home page knows about the person who opened it: their nearest visit, which hangs first («Вы записаны, сегодня в 16:30»), and the
 * places they have saved, which come first in the list. Both are extras: who cannot be answered in time sees the page without them.
 */
const LIMIT_MS = 2_000;

async function orNull<T>(what: string, read: () => Promise<T | null>): Promise<T | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer in ${LIMIT_MS} ms`)), LIMIT_MS);
    });
    try {
        return await Promise.race([read(), late]);
    } catch (error) {
        unstable_rethrow(error);
        logWarn('Home', `${what} is unavailable`, error);
        return null;
    } finally {
        clearTimeout(timer);
    }
}

type BookingVisit = Extract<HomeVisit, { kind: 'booking' }>;
type Place = { address: string | null; lat: number | null; lon: number | null };

function one<T>(value: T | T[] | null | undefined): T | null {
    return (Array.isArray(value) ? value[0] : value) ?? null;
}

/** «Закрыть и решить позже»: a client is not told «Вы записаны» for a day the master or the branch does not work. */
async function withClosedDay(visit: BookingVisit | null): Promise<BookingVisit | null> {
    if (!visit || !canWaitForDecision(visit.status, visit.startAt)) return visit;
    return await readBookingDayClosed(getServiceClient(), visit.id) ? { ...visit, status: 'dayClosed' } : visit;
}

/** The nearest booking of a signed-in client. A place in the live queue has a booking too, but its time is only an estimate. */
async function readOwnBooking(userId: string): Promise<BookingVisit | null> {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
        .from('bookings')
        .select(`
      id, status, source, start_at,
      staff:staff!bookings_staff_id_fkey ( full_name ),
      branch:branches!bookings_branch_id_fkey ( address, lat, lon ),
      business:businesses!bookings_biz_id_fkey ( name, tz )
    `)
        .eq('client_id', userId)
        .in('status', ['hold', 'confirmed'])
        .gte('end_at', new Date().toISOString())
        .order('start_at', { ascending: true })
        .limit(10);
    if (error) throw error;
    const row = (data ?? []).find(({ source }) => source !== 'walk_in');
    if (!row) return null;
    const branch = one(row.branch as Place | Place[] | null);
    const business = one(row.business as { name: string | null; tz: string | null } | Array<{ name: string | null; tz: string | null }> | null);
    return withClosedDay({
        kind: 'booking',
        id: row.id,
        status: row.status === 'confirmed' ? 'confirmed' : 'hold',
        startAt: row.start_at,
        tz: business?.tz ?? null,
        place: business?.name ?? null,
        master: one(row.staff as { full_name: string | null } | Array<{ full_name: string | null }> | null)?.full_name ?? null,
        address: branch?.address ?? null,
        directions: directionsUrl(branch ?? {}),
        guest: false,
    });
}

/** Their place in a live queue, waiting or already at the master. */
async function readOwnQueue(userId: string): Promise<HomeVisit | null> {
    const result = await readClientEntries(getServiceClient() as unknown as QueueRpcPort, userId, 'Home');
    if (!result.ok) return null;
    const entry = parseMyQueue({ items: result.data }).find(isActiveEntry);
    return entry ? { kind: 'queue', entry, directions: directionsUrl({ address: entry.branch?.address }) } : null;
}

/** The nearest booking made in this browser without an account, by the same narrow receipt as its page (booking_receipt_public). */
async function readGuestVisit(): Promise<BookingVisit | null> {
    const visits = parseGuestVisits((await cookies()).get(GUEST_VISITS_COOKIE)?.value);
    if (visits.length === 0) return null;
    const supabase = await createSupabaseServerClient();
    const rows = await Promise.all(visits.map(async ({ id }) => {
        const { data, error } = await supabase.rpc('booking_receipt_public', { p_id: id });
        if (error) throw error;
        return data?.[0] ?? null;
    }));
    const [row] = rows
        .filter((item) => item !== null)
        .filter((item) => (item.status === 'hold' || item.status === 'confirmed') && Date.parse(item.end_at) > Date.now())
        .sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
    if (!row) return null;
    const salon = receiptSalon(row);
    return withClosedDay({
        kind: 'booking',
        id: row.id,
        status: row.status === 'confirmed' ? 'confirmed' : 'hold',
        startAt: row.start_at,
        tz: row.tz ?? null,
        place: salon?.name ?? null,
        master: row.staff_name ?? null,
        address: salon?.branch?.address ?? null,
        directions: directionsUrl(salon?.branch ?? {}),
        guest: true,
    });
}

/** The visit that hangs first on the home page: the place in a queue, else the nearest booking, else the one made here without an account. */
export async function loadHomeVisit(viewer: ShellViewer): Promise<HomeVisit | null> {
    if (viewer.status === 'signed-in') {
        const [queue, booking] = await Promise.all([
            orNull('The place in a queue', () => readOwnQueue(viewer.userId)),
            orNull('The nearest booking', () => readOwnBooking(viewer.userId)),
        ]);
        if (queue || booking) return queue ?? booking;
    }
    return loadGuestVisit();
}

export function loadGuestVisit(): Promise<BookingVisit | null> {
    return orNull('The booking of this browser', readGuestVisit);
}

/** The branches a signed-in client has saved («Избранное»). */
export async function loadHomeFavorites(viewer: ShellViewer): Promise<string[]> {
    if (viewer.status !== 'signed-in' || !favoritesEnabled()) return [];
    const answer = await orNull('The list of favorites', () =>
        callFavorite(getServiceClient() as unknown as FavoriteDb, 'favorite_branch_ids', { p_client: viewer.userId }, 'HomeFavorites', mapFavoriteIds));
    return answer?.ok ? answer.data.branchIds : [];
}
