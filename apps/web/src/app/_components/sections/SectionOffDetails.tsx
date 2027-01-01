'use client';

import type { FinanceObligations, SectionObligations, SwitchableSection } from '@shared-client/sections';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { formatMoney } from '@/lib/finance/financeFormat';

/**
 * What switching a section off does, for the confirmation of the owner's screen and of the admin card
 * (docs/BUSINESS_SECTIONS.md). Numbers that could not be read are left out; the sentences without them stay true.
 */
export function SectionOffDetails({ section, obligations, suppliesPending = null, finance = null }: {
    section: SwitchableSection; obligations: SectionObligations | null; suppliesPending?: number | null; finance?: FinanceObligations | null;
}) {
    const { t, locale } = useLanguage();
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
            {section === 'gift_certificates' ? (
                <>
                    <p>{t('sections.off.certificatesKept')}</p>
                    {obligations?.certificates ? (
                        <p data-testid="sections-certificates-left">{t('sections.off.certificatesLeft').replace('{count}', String(obligations.certificates))
                            .replace('{amount}', () => formatMoney(obligations.certificates_left, locale, (key, fallback) => t(key, fallback)))}</p>
                    ) : null}
                </>
            ) : null}
            {section === 'finance' ? (
                <>
                    <p data-testid="sections-finance-lost">{t('sections.off.financeLost')}</p>
                    <p>{t('sections.off.financeMasters')}</p>
                    <p>{t('sections.off.financePackages')}</p>
                    <p>{t('sections.off.financeCertificates')}</p>
                    {finance?.unfinished_visits ? (
                        <p data-testid="sections-finance-unfinished">{t('sections.off.financeUnfinished').replace('{count}', String(finance.unfinished_visits))}</p>
                    ) : null}
                    {finance?.advances.length ? (
                        <p data-testid="sections-finance-advances">{t('sections.off.financeAdvances').replace('{list}', finance.advances
                            .map((row) => `${row.name}: ${formatMoney(row.amount, locale, (key, fallback) => t(key, fallback))}`).join(', '))}</p>
                    ) : null}
                    <p>{t('sections.off.financeOffline')}</p>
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
