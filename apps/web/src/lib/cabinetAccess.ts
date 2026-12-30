/** Значение cookie выбранного кабинета. */
export type PreferredCabinet = 'admin' | 'dashboard' | 'administrator' | 'staff' | 'cabinet';

const PREFERRED_TO_PATH: Record<PreferredCabinet, string> = {
    admin: '/admin',
    dashboard: '/dashboard',
    administrator: '/administrator',
    staff: '/staff',
    cabinet: '/cabinet',
};

export const PREFERRED_CABINET_COOKIE_NAME = 'kezek_preferred_cabinet';

export function hasBusinessDashboardAccess(isSuperAdmin: boolean, hasBusinessAssociation: boolean): boolean {
    return !isSuperAdmin && hasBusinessAssociation;
}

export function pathToPreferredCabinet(path: string): PreferredCabinet | null {
    const entry = Object.entries(PREFERRED_TO_PATH).find(([, p]) => p === path);
    return entry ? (entry[0] as PreferredCabinet) : null;
}
