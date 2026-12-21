import { useQuery } from '@tanstack/react-query';

import { apiRequest } from '../lib/api';
import { fetchCurrentUser } from '../lib/currentUser';
import { getLastKnownRoles, saveLastKnownRoles, type UserRoles } from '../lib/lastKnownRoles';
import { supabase } from '../lib/supabase';

const NO_ROLE: UserRoles = { isBusinessManager: false, isStaff: false, isSuperAdmin: false };

export class RolesUnavailableError extends Error {
    constructor() {
        super('The roles of the account could not be read');
        this.name = 'RolesUnavailableError';
    }
}

/**
 * The roles from the server, one rule for the site and the app (audit M8). The request carries the
 * token of the session of that moment: when the session is another account's by now, the answer is
 * not `userId`'s and is dropped rather than kept under the wrong person.
 */
async function fetchUserRoles(userId: string): Promise<UserRoles> {
    const answer = await apiRequest<{ data?: Partial<UserRoles> }>('/me/roles');
    const { data } = await supabase.auth.getSession();
    if (data?.session?.user?.id !== userId) throw new RolesUnavailableError();
    const { isBusinessManager, isStaff, isSuperAdmin } = answer?.data ?? {};
    // A 200 that is not our JSON (a captive portal) is a failed read, not "no roles".
    if (typeof isBusinessManager !== 'boolean' || typeof isStaff !== 'boolean') throw new RolesUnavailableError();
    const known: UserRoles = { isBusinessManager, isStaff, isSuperAdmin: isSuperAdmin === true };
    void saveLastKnownRoles(userId, known);
    return known;
}

/**
 * The roles that decide the tabs. A failed read never takes a tab away: the last roles this account
 * had stay (in memory, or saved on the device for a start without a connection). Only when there are
 * none is `loadError` set, and the caller shows it with `refetch` — "no roles" is said by the server only.
 */
export function useUserRole() {
    const userQuery = useQuery({
        queryKey: ['user'],
        queryFn: fetchCurrentUser,
    });
    const userId = userQuery.data?.id;

    const roleQuery = useQuery({
        queryKey: ['user-role', userId],
        queryFn: () => fetchUserRoles(userId as string),
        enabled: !!userId,
    });
    const savedQuery = useQuery({
        queryKey: ['user-role-saved', userId],
        queryFn: () => getLastKnownRoles(userId as string),
        enabled: !!userId,
        // The device's own storage: read without a connection too, and once.
        networkMode: 'always',
        staleTime: Infinity,
    });

    const roles = userId ? roleQuery.data ?? savedQuery.data ?? null : null;
    // Without a connection the read is paused: it neither fails nor ends.
    const roleReadStopped = roleQuery.isError || (roleQuery.isPending && roleQuery.fetchStatus === 'paused');
    const rolesUnknown = !!userId && !roles && roleReadStopped && savedQuery.isFetched;
    const waitingForServer = !!userId && !roleQuery.data && !roleReadStopped;

    return {
        ...(roles ?? NO_ROLE),
        /** The server has not answered yet; saved roles may already be shown. */
        isLoading: userQuery.isLoading || waitingForServer || (!!userId && !roles && !rolesUnknown),
        /** Set only when nothing is known about the account's roles. */
        loadError: roles ? null : userQuery.error ?? (rolesUnknown ? roleQuery.error ?? new RolesUnavailableError() : null),
        isRefetching: userQuery.isRefetching || roleQuery.isRefetching,
        refetch: () => (userQuery.error ? userQuery.refetch() : roleQuery.refetch()),
    };
}
