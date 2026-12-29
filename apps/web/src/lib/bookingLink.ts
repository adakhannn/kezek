import { getPublicSiteOrigin } from '@/lib/siteOrigin';

/**
 * The link an owner gives to the clients in Instagram, WhatsApp and on a poster: the page of the business, where the services are chosen.
 * Not /booking: without a service that page only waited and led here (next.config.ts sends the links given before straight here).
 * The site origin is NEXT_PUBLIC_SITE_ORIGIN (https://kelchi.kg by default), never a hard-coded domain.
 */
export function publicBookingUrl(slug: string): string {
    return `${getPublicSiteOrigin()}/b/${encodeURIComponent(slug)}`;
}
