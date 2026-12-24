import { getChunkedItem, removeChunkedItem, setChunkedItem } from './chunkedSecureStore';
import { logDebug, logWarn } from './log';

// SecureStore keys may contain only [A-Za-z0-9._-] (KEZEK-MOBILE-3). The previous prefix
// 'offline:bookings:' was rejected natively, so nothing was ever stored under it: no migration.
const BOOKINGS_KEY_PREFIX = 'kezek.offline.bookings.';

export type OfflineBookingStatus = 'hold' | 'confirmed' | 'paid' | 'cancelled' | 'no_show';

export type OfflineBooking = {
    id: string;
    status: OfflineBookingStatus;
    start_at: string;
    end_at: string;
    branch_name?: string | null;
    service_name?: string | null;
    /** services.name_ky/name_en; absent in caches written before C6. */
    service_name_ky?: string | null;
    service_name_en?: string | null;
    staff_name?: string | null;
    business_name?: string | null;
    /** businesses.tz of the booking; absent in caches written before ARCH-11. */
    business_tz?: string | null;
    /** A visit from the live queue: the time is an estimate. */
    walk_in?: boolean;
    created_at: string;
};

export type OfflineBookingsPayload = {
    userId: string;
    updatedAt: string;
    items: OfflineBooking[];
};

function getBookingsKey(userId: string): string {
    return `${BOOKINGS_KEY_PREFIX}${userId}`;
}

export async function saveOfflineBookings(payload: OfflineBookingsPayload): Promise<void> {
    try {
        const key = getBookingsKey(payload.userId);
        const serialized = JSON.stringify(payload);

        await setChunkedItem(key, serialized);

        logDebug('offlineBookingsStorage', 'Saved offline bookings', {
            userId: payload.userId,
            count: payload.items.length,
        });
    } catch (error) {
        // Offline cache is best-effort; network data is already loaded, so do not surface a dev ErrorBox.
        logDebug('offlineBookingsStorage', 'Failed to save offline bookings', error);
    }
}

export async function loadOfflineBookings(userId: string): Promise<OfflineBookingsPayload | null> {
    const key = getBookingsKey(userId);

    try {
        const raw = await getChunkedItem(key);
        if (!raw) {
            return null;
        }

        const parsed = JSON.parse(raw) as OfflineBookingsPayload;
        if (!parsed || parsed.userId !== userId || !Array.isArray(parsed.items)) {
            logWarn('offlineBookingsStorage', 'Invalid offline bookings payload shape, clearing cache', {
                userId,
            });
            await removeChunkedItem(key);
            return null;
        }

        logDebug('offlineBookingsStorage', 'Loaded offline bookings', {
            userId,
            count: parsed.items?.length ?? 0,
        });
        return parsed;
    } catch (error) {
        // Corrupted secure-store cache should not surface as a fatal dev RedBox.
        logWarn('offlineBookingsStorage', 'Failed to load offline bookings, clearing cache', error);
        try {
            await clearOfflineBookings(userId);
        } catch (clearError) {
            // The cache is best-effort: callers (the cabinet after a failed request) get "no cache",
            // never an unhandled rejection.
            logWarn('offlineBookingsStorage', 'Failed to clear unreadable offline bookings', clearError);
        }
        return null;
    }
}

export async function clearOfflineBookings(userId: string): Promise<void> {
    await removeChunkedItem(getBookingsKey(userId));
}

