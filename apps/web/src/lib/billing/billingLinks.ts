import { getPublicSiteOrigin } from '@/lib/siteOrigin';

/**
 * Public pages of tariffs (client-safe): the plan catalog, the business offer and the tariff rules
 * (docs/legal/*_DRAFT.md rendered on the site). While billing_settings.offer_url or tariff_rules_url
 * is empty, the API and the pages point to these site pages.
 */
export const PRICING_PATH = '/pricing';
export const BUSINESS_OFFER_PATH = '/legal/business-offer';
export const TARIFF_RULES_PATH = '/legal/tariff-rules';

/** The offer URL of the settings, else the site's offer page (absolute: the app opens it too). */
export function offerUrlOrDefault(url: string | null | undefined): string {
    return url?.trim() || `${getPublicSiteOrigin()}${BUSINESS_OFFER_PATH}`;
}

/** The tariff rules URL of the settings, else the site's rules page. */
export function tariffRulesUrlOrDefault(url: string | null | undefined): string {
    return url?.trim() || `${getPublicSiteOrigin()}${TARIFF_RULES_PATH}`;
}
