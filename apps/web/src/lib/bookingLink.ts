import { getPublicSiteOrigin } from '@/lib/siteOrigin';

/**
 * The public booking link an owner shares in Instagram or WhatsApp (package 3): the site origin from
 * NEXT_PUBLIC_SITE_ORIGIN (https://kezek.vercel.app by default), never a hard-coded domain.
 */
export function publicBookingUrl(slug: string): string {
    return `${getPublicSiteOrigin()}/b/${encodeURIComponent(slug)}/booking`;
}
