'use client';

import type { SectionObligations, SwitchableSection } from '@shared-client/sections';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

/**
 * What switching a section off does, for the confirmation of the owner's screen and of the admin card
 * (docs/BUSINESS_SECTIONS.md). Numbers that could not be read are left out; the sentences without them stay true.
 */
export function SectionOffDetails({ section, obligations, suppliesPending = null }: {
    section: SwitchableSection; obligations: SectionObligations | null; suppliesPending?: number | null;
}) {
    const { t } = useLanguage();
    return (
        <>
            <p>{t(`sections.off.${section}`)}</p>
            {section === 'supplies' && suppliesPending ? (
                <p data-testid="sections-supplies-pending">{t('sections.off.suppliesPending').replace('{count}', String(suppliesPending))}</p>
            ) : null}
            {section === 'visit_packages' ? (
                <>
                    <p>{t('sections.off.packagesKept')}</p>
                    {obligations?.packages ? (
                        <p data-testid="sections-packages-left">{t('sections.off.packagesLeft')
                            .replace('{clients}', String(obligations.package_clients)).replace('{visits}', String(obligations.package_visits))}</p>
                    ) : null}
                </>
            ) : null}
            {section === 'promotions' && obligations?.promotions ? (
                <p data-testid="sections-promotions-active">
                    {t('sections.off.promotionsActive').replace('{promotions}', String(obligations.promotions))}
                    {obligations.promotion_bookings ? ` ${t('sections.off.promotionBookings').replace('{count}', String(obligations.promotion_bookings))}` : ''}
                </p>
            ) : null}
        </>
    );
}
