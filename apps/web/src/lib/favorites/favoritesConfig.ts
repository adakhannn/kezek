/**
 * The deployment gate of favorites («Избранное», favorites CONTRACT §1, §3A): FAVORITES_ENABLED === 'true', set only
 * after the reviewed migration (20261226090000) is on the database. Off: every favorites route answers 503
 * service_unavailable before auth, and the dashboard home carries favoritesTotal: null.
 */
export function favoritesEnabled(): boolean {
    return process.env.FAVORITES_ENABLED === 'true';
}
