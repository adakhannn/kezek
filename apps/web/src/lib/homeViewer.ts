import 'server-only';

import { cookies } from 'next/headers';
import { unstable_rethrow } from 'next/navigation';

import type { HomeVisit } from '@/app/_components/home/homeModel';
import { receiptSalon } from '@/lib/bookingReceipt';
import { getUserAndReadAhead } from '@/lib/callerAhead';
import { directionsUrl } from '@/lib/directions';
import { favoritesEnabled } from '@/lib/favorites/favoritesConfig';
import { mapFavoriteIds } from '@/lib/favorites/favoritesMappers';
import { GUEST_VISITS_COOKIE, parseGuestVisits } from '@/lib/guestVisits';
import { logError, logWarn } from '@/lib/log';
import { canWaitForDecision, readBookingDayClosed } from '@/lib/scheduling/bookingDayClosed';
import { getShellViewer } from '@/lib/shellViewer';
import { isSignedOutAnswer } from '@/lib/supabaseAuthRecovery';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';
import type { DbRpcClient } from '@/lib/supabaseTypes';
import { getViewerAtHand } from '@/lib/viewerAtHand';
import { VISIT_AHEAD_COOKIE, visitAheadUntil } from '@/lib/viewerMemory';
import { isActiveEntry, parseMyQueue } from '@/lib/walkInQueue/clientQueueModel';

/**
 * What the home page knows about the person who opened it: their nearest visit, which hangs first («Вы записаны, сегодня в 16:30»), and the
 * places they have saved, which come first in the list. Both are extras: who cannot be answered in time sees the page without them. After a quiet
 * while the database needs a second or two to say who the person is (B-105), so the time is counted from the moment that is known.
 */
const LIMIT_MS = 2_000;
class TooLate extends Error {}

/** What has been read; undefined when it could not be read in time. */
async function known<T>(what: string, read: () => Promise<T>): Promise<T | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over = false;
    const late = getShellViewer().then(() => new Promise<never>((_resolve, reject) => {
        if (!over) timer = setTimeout(() => reject(new TooLate(`no answer in ${LIMIT_MS} ms after the header`)), LIMIT_MS);
    }));
    try {
        return await Promise.race([read(), late]);
    } catch (error) {
        unstable_rethrow(error);
        // Nobody would tell us that visits and favorites are gone from the page, so a fault raises an alarm. A slow database is no fault, and neither
        // is a refusal to somebody whose session has not been confirmed.
        const fault = !(error instanceof TooLate) && (await getShellViewer()).status === 'signed-in';
        (fault ? logError : logWarn)('Home', `${what} is unavailable`, error);
        return undefined;
    } finally {
        over = true;
        clearTimeout(timer);
    }
}

type BookingVisit = Extract<HomeVisit, { kind: 'booking' }>;
type OwnHome = { visit: HomeVisit | null; favorites: string[] };

/** The answer of viewer_home(). */
type OwnHomeRow = {
    user_id: string;
    favorites: unknown;
    /** Their places in live queues, as walk_in_client_entries gives them. */
    queue: unknown;
    /** The nearest booking. A place in the live queue has a booking too, but its time is only an estimate: it is not among these. */
    visit: {
        id: string;
        status: 'hold' | 'confirmed';
        start_at: string;
        place: string | null;
        tz: string | null;
        master: string | null;
        address: string | null;
        lat: number | null;
        lon: number | null;
        /** The day has been closed and the salon is deciding what to do with the booking. */
        day_closed: boolean;
    } | null;
};

/** All that the page has to know about its signed-in person, in one question to the database (W-006). */
async function readOwnHome(supabase: DbRpcClient, userId: string): Promise<OwnHome> {
    const { data, error } = await supabase.rpc('viewer_home');
    if (error) throw error;
    const row = data as OwnHomeRow | null;
    if (row?.user_id !== userId) throw new Error('viewer_home: the answer is not about who asked');
    const favorites = mapFavoriteIds(row.favorites).branchIds;
    const entry = parseMyQueue({ items: row.queue }).find(isActiveEntry);
    if (entry) return { visit: { kind: 'queue', entry, directions: directionsUrl({ address: entry.branch?.address }) }, favorites };
    const { visit } = row;
    if (!visit) return { visit: null, favorites };
    return {
        visit: {
            kind: 'booking',
            id: visit.id,
            status: visit.day_closed ? 'dayClosed' : visit.status,
            startAt: visit.start_at,
            tz: visit.tz,
            place: visit.place,
            master: visit.master,
            address: visit.address,
            directions: directionsUrl(visit),
            guest: false,
        },
        favorites,
    };
}

/** Null for a guest, undefined when nobody could say who this is or what they have here. */
async function loadOwnHome(): Promise<OwnHome | null | undefined> {
    try {
        const supabase = await createSupabaseServerClient();
        // Read together with the check of who this is, so the page waits for the database once and not twice. In a wrapping: a reading that has
        // failed is an answer too and is not asked for again.
        const read = async (userId: string) => ({ home: await known('What the person has here', () => readOwnHome(supabase, userId)) });
        const { data: { user }, error, ahead } = await getUserAndReadAhead(supabase, read);
        if (user) return (ahead ?? await read(user.id)).home;
        return error && !isSignedOutAnswer(error) ? undefined : null;
    } catch (error) {
        unstable_rethrow(error);
        logWarn('Home', 'Who opened the page is unknown', error);
        return undefined;
    }
}

/** «Закрыть и решить позже»: a client is not told «Вы записаны» for a day the master or the branch does not work. */
async function withClosedDay(visit: BookingVisit | null): Promise<BookingVisit | null> {
    if (!visit || !canWaitForDecision(visit.status, visit.startAt)) return visit;
    return await readBookingDayClosed(getServiceClient(), visit.id) ? { ...visit, status: 'dayClosed' } : visit;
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

export async function loadGuestVisit(): Promise<BookingVisit | null> {
    return await known('The booking of this browser', readGuestVisit) ?? null;
}

/** Whether this browser expects a visit on the page (lib/viewerMemory); null when it knows nothing about the person, or when nobody has to wait. */
async function expectsVisit(): Promise<boolean | null> {
    const store = await cookies();
    if (parseGuestVisits(store.get(GUEST_VISITS_COOKIE)?.value).some(({ endsAt }) => endsAt > Date.now())) return true;
    const { memory } = await getViewerAtHand();
    return memory && visitAheadUntil(store.get(VISIT_AHEAD_COOKIE)?.value, memory.userId) > Date.now();
}

/**
 * The visit that hangs first on the home page: the place in a queue, else the nearest booking, else the one made here without an account (undefined
 * when it could not be read). Whether to expect one. And the branches that a signed-in client has saved («Избранное»).
 */
export function loadHomeViewer(): { visit: Promise<HomeVisit | null | undefined>; expected: Promise<boolean | null>; favorites: Promise<string[]> } {
    const own = loadOwnHome();
    const guest = loadGuestVisit();
    return {
        // The one this browser remembers may be of somebody else: it is shown to who has no visit, not to whose visit could not be read.
        visit: own.then((home) => (home === undefined ? undefined : home?.visit ?? guest)),
        expected: expectsVisit(),
        favorites: favoritesEnabled() ? own.then((home) => home?.favorites ?? []) : Promise.resolve([]),
    };
}
