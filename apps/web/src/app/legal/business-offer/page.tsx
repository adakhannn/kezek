import type { Metadata } from 'next';

import { BILLING_LEGAL_IS_DRAFT, LegalDraftPage } from '../LegalDraftPage';

import { getLegalT } from '@/app/_components/i18n/legal';
import { BUSINESS_OFFER_DRAFT_MD } from '@/generated/legalDrafts';
import { BUSINESS_OFFER_PATH } from '@/lib/billing/billingLinks';
import { getPublicSiteOrigin } from '@/lib/siteOrigin';

export async function generateMetadata(): Promise<Metadata> {
    const { t } = await getLegalT();
    return {
        title: t('legal.businessOffer.metaTitle'),
        description: t('legal.businessOffer.metaDescription'),
        alternates: { canonical: `${getPublicSiteOrigin()}${BUSINESS_OFFER_PATH}` },
        robots: BILLING_LEGAL_IS_DRAFT ? { index: false, follow: true } : undefined,
    };
}

/** The public offer for businesses (docs/legal/BUSINESS_OFFER_DRAFT.md), the default offer link of billing settings. */
export default function BusinessOfferPage() {
    return <LegalDraftPage titleKey="legal.businessOffer.title" markdown={BUSINESS_OFFER_DRAFT_MD} other="rules" />;
}
