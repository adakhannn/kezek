import * as SecureStore from 'expo-secure-store';

import { logWarn } from './log';

/** The roles that decide the tabs, as `GET /api/me/roles` answers them (audit M8). */
export type UserRoles = {
    /** Owns a business or is its co-owner: the Business tab (the rule of the website's cabinet). */
    isBusinessManager: boolean;
    isStaff: boolean;
    /** Informational: the platform admin works on the website, the app shows the tabs of their own roles. */
    isSuperAdmin: boolean;
};

/**
 * The last roles the server named for an account on this device: a start without a connection (or a
 * failed read) keeps the tabs. One value per account, so nobody gets another person's roles;
 * the sign-out deletes it. The server still checks every request: a stale role opens no data.
 */
export function lastKnownRolesKey(userId: string): string {
    return `kezek_roles_${userId}`;
}

export async function getLastKnownRoles(userId: string): Promise<UserRoles | null> {
    try {
        const value = await SecureStore.getItemAsync(lastKnownRolesKey(userId));
        if (typeof value !== 'string' || !value) return null;
        const parsed = JSON.parse(value) as Partial<UserRoles> | null;
        if (!parsed || typeof parsed !== 'object') return null;
        return {
            isBusinessManager: parsed.isBusinessManager === true,
            isStaff: parsed.isStaff === true,
            isSuperAdmin: parsed.isSuperAdmin === true,
        };
    } catch (error) {
        logWarn('lastKnownRoles', 'Failed to read the last known roles', error);
        return null;
    }
}

export async function saveLastKnownRoles(userId: string, roles: UserRoles): Promise<void> {
    try {
        await SecureStore.setItemAsync(lastKnownRolesKey(userId), JSON.stringify(roles));
    } catch (error) {
        logWarn('lastKnownRoles', 'Failed to save the last known roles', error);
    }
}

export async function clearLastKnownRoles(userId: string): Promise<void> {
    await SecureStore.deleteItemAsync(lastKnownRolesKey(userId));
}
