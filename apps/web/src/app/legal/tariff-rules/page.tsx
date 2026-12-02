import type { Metadata } from 'next';

import { BILLING_LEGAL_IS_DRAFT, LegalDraftPage } from '../LegalDraftPage';

import { getLegalT } from '@/app/_components/i18n/legal';
import { TARIFF_RULES_DRAFT_MD } from '@/generated/legalDrafts';
import { TARIFF_RULES_PATH } from '@/lib/billing/billingLinks';
import { getPublicSiteOrigin } from '@/lib/siteOrigin';

export async function generateMetadata(): Promise<Metadata> {
    const { t } = await getLegalT();
    return {
        title: t('legal.tariffRules.metaTitle'),
        description: t('legal.tariffRules.metaDescription'),
        alternates: { canonical: `${getPublicSiteOrigin()}${TARIFF_RULES_PATH}` },
        robots: BILLING_LEGAL_IS_DRAFT ? { index: false, follow: true } : undefined,
    };
}

/** The tariff and payment rules (docs/legal/TARIFF_RULES_DRAFT.md), the default rules link of billing settings. */
export default function TariffRulesPage() {
    return <LegalDraftPage titleKey="legal.tariffRules.title" markdown={TARIFF_RULES_DRAFT_MD} other="offer" />;
}
