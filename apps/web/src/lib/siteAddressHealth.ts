import { serverAdminRu } from '@/app/_components/i18n/dictionaries/serverAdmin.ru';
import { DEFAULT_SITE_ORIGIN } from '@/lib/siteOrigin';

/**
 * The day the registration of the address ends (cctld.kg). Move it on after every renewal.
 * kezek.kg was lost because nobody looked at this day: thirty days after it anyone can take the address.
 */
export const SITE_ADDRESS_PAID_UNTIL = '2027-12-27';
/** Two months to put money on the account of the registrar: it renews only from there, not from a card. */
const WARN_DAYS = 60;
const ALARM_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export type SiteAddressHealth = { ok: boolean; host: string; paidUntil: string; daysLeft: number };

export function siteAddressHealth(now: Date): SiteAddressHealth {
    // Counted in days of Bishkek (UTC+6), where the registrar is.
    const today = Math.floor((now.getTime() + 6 * 60 * 60 * 1000) / DAY_MS);
    const daysLeft = Math.round(Date.parse(`${SITE_ADDRESS_PAID_UNTIL}T00:00:00Z`) / DAY_MS) - today;
    return { ok: daysLeft > WARN_DAYS, host: new URL(DEFAULT_SITE_ORIGIN).host, paidUntil: SITE_ADDRESS_PAID_UNTIL, daysLeft };
}

/** The alert of the daily check, null while the end is far. */
export function siteAddressAlert(address: SiteAddressHealth) {
    if (address.ok) return null;
    return {
        type: address.daysLeft <= ALARM_DAYS ? ('error' as const) : ('warning' as const),
        message: serverAdminRu['server.admin.siteAddressEnds'].replace('{host}', address.host).replace('{date}', address.paidUntil).replace('{days}', String(address.daysLeft)),
        details: { host: address.host, paidUntil: address.paidUntil, daysLeft: address.daysLeft },
    };
}
