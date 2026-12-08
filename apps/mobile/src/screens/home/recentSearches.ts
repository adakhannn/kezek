import * as SecureStore from 'expo-secure-store';

import { logWarn } from '../../lib/log';

/** The last searches of home's search sheet (direction §3.4), on this device only. */
export const RECENT_SEARCHES_KEY = 'kezek_recent_searches';
export const RECENT_SEARCHES_LIMIT = 5;

/** The query added in front; a repeat (any letter case) moves to the front; at most five. */
export function pushRecentSearch(list: readonly string[], query: string): string[] {
    const value = query.trim();
    if (!value) return [...list];
    const lower = value.toLocaleLowerCase();
    return [value, ...list.filter((item) => item.toLocaleLowerCase() !== lower)].slice(0, RECENT_SEARCHES_LIMIT);
}

export async function readRecentSearches(): Promise<string[]> {
    try {
        const raw = await SecureStore.getItemAsync(RECENT_SEARCHES_KEY);
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed)
            ? parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).slice(0, RECENT_SEARCHES_LIMIT)
            : [];
    } catch (error) {
        logWarn('HomeSearch', 'Failed to read recent searches', error);
        return [];
    }
}

export async function saveRecentSearches(list: readonly string[]): Promise<void> {
    try {
        await SecureStore.setItemAsync(RECENT_SEARCHES_KEY, JSON.stringify(list.slice(0, RECENT_SEARCHES_LIMIT)));
    } catch (error) {
        logWarn('HomeSearch', 'Failed to store recent searches', error);
    }
}
