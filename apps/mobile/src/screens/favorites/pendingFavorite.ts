import * as SecureStore from 'expo-secure-store';

import { logWarn } from '../../lib/log';

/**
 * A heart tapped while signed out (favorites CONTRACT §5A): the branch is kept in one SecureStore slot,
 * `kezek.favorites.pending = { branchId, at }`, and added once the sign-in completes. A newer tap replaces
 * it; after 30 minutes it is dropped (the person changed their mind or signed in much later).
 */

export const PENDING_FAVORITE_KEY = 'kezek.favorites.pending';
export const PENDING_FAVORITE_TTL_MS = 30 * 60 * 1000;

export type PendingFavorite = { branchId: string; at: number };

export async function savePendingFavorite(branchId: string, now: number = Date.now()): Promise<void> {
    try {
        await SecureStore.setItemAsync(PENDING_FAVORITE_KEY, JSON.stringify({ branchId, at: now }));
    } catch (error) {
        logWarn('pendingFavorite', 'Could not keep the favorite intent', { message: error instanceof Error ? error.message : String(error) });
    }
}

/** Reads and removes the intent: it is used once. Null when there is none, it is malformed or older than 30 min. */
export async function takePendingFavorite(now: number = Date.now()): Promise<PendingFavorite | null> {
    let raw: string | null = null;
    try {
        raw = await SecureStore.getItemAsync(PENDING_FAVORITE_KEY);
        if (raw !== null) await SecureStore.deleteItemAsync(PENDING_FAVORITE_KEY);
    } catch (error) {
        logWarn('pendingFavorite', 'Could not read the favorite intent', { message: error instanceof Error ? error.message : String(error) });
        return null;
    }
    if (!raw) return null;
    try {
        const value = JSON.parse(raw) as Partial<PendingFavorite>;
        if (typeof value.branchId !== 'string' || !value.branchId || typeof value.at !== 'number') return null;
        if (now - value.at > PENDING_FAVORITE_TTL_MS || value.at > now + 60_000) return null;
        return { branchId: value.branchId, at: value.at };
    } catch {
        return null;
    }
}
