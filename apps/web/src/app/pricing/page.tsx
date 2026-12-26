import type { Metadata } from 'next';

import { PricingPlans } from './PricingPlans';

import { getT } from '@/app/_components/i18n/server';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { taxWording } from '@/lib/billing/billingFormat';
import { BUSINESS_OFFER_PATH, PRICING_PATH, TARIFF_RULES_PATH } from '@/lib/billing/billingLinks';
import { BILLING_PAGE_HREF } from '@/lib/billing/planUpgrade';
import { readPublicPlanCatalog } from '@/lib/billing/publicCatalog';
import { getPublicSiteOrigin } from '@/lib/siteOrigin';
import { socialPreview } from '@/lib/socialPreview';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    const title = t('pricing.meta.title', 'Тарифы Kelchi для бизнеса и мастеров');
    const description = t('pricing.meta.description', 'Сейчас Kelchi бесплатен для всех бизнесов — период запуска.');
    const url = `${getPublicSiteOrigin()}${PRICING_PATH}`;
    return {
        title,
        description,
        alternates: { canonical: url },
        openGraph: socialPreview({ title, description, url }),
    };
}

/**
 * Public plan catalog (billing_plans, is_public) with the terms and the way to start. Until the launch
 * (billing_settings.launched_at, after the legal entity) Kelchi is free for everyone and the prices are shown as
 * «после периода запуска». Only what works now is named: no e-mail, WhatsApp, AI quotas or reception desk
 * (docs/AUDIT_2026-12-21.md U12, U13, P1, P23).
 */
export default async function PricingPage() {
    const t = await getT();
    const catalog = await readPublicPlanCatalog();
    const launched = catalog?.launched ?? false;
    const faq: Array<[string, string]> = catalog ? [
        ...(launched ? [] : [
            [t('pricing.faq.nowQ', 'Сколько стоит Kelchi сейчас?'), t('pricing.faq.nowA', 'Ничего. Пока идёт период запуска, все разделы работают бесплатно для всех бизнесов.')] as [string, string],
            [t('pricing.faq.launchQ', 'Что будет после периода запуска?'), t('pricing.faq.launchA').replace('{days}', String(catalog.launchTrialDays))] as [string, string],
        ]),
        ...(launched ? [[t('pricing.faq.trialQ', 'Можно попробовать бесплатно?'), t('pricing.faq.trialA').replace('{days}', String(catalog.trialDays))] as [string, string]] : []),
        [t('pricing.faq.payQ', 'Как платить?'), t('pricing.faq.payA').replace('{tax}', taxWording(catalog.tax, t))],
        [t('pricing.faq.unpaidQ', 'Что, если не продлить тариф?'), t('pricing.faq.unpaidA').replace('{days}', String(catalog.graceDays))],
        [t('pricing.faq.adminQ', 'Администратор занимает место мастера?'), t('pricing.faq.adminA')],
        [t('pricing.faq.sectionsQ', 'Можно убрать разделы, которые не нужны?'), t('pricing.faq.sectionsA')],
    ] : [];

    return (
        <div className="px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
            <div className="mx-auto max-w-6xl space-y-10">
                <header className="mx-auto max-w-3xl text-center">
                    <h1 className="type-page-title text-[var(--text-primary)]">{t('pricing.title', 'Тарифы для бизнеса и мастеров')}</h1>
                    <p className="type-body mt-3 text-[var(--text-secondary)]">
                        {t('pricing.subtitle', 'Онлайн-запись и календарь есть на любом тарифе, в том числе бесплатном.')}
                    </p>
                </header>

                {catalog && !launched ? (
                    <div role="status" className="mx-auto max-w-3xl rounded-[var(--radius-card)] border border-[color:color-mix(in_srgb,var(--status-success)_30%,transparent)] bg-[var(--status-success-soft)] p-4 text-center">
                        <p className="font-semibold text-[var(--text-primary)]">{t('pricing.launch.title', 'Сейчас Kelchi бесплатен для всех бизнесов — период запуска')}</p>
                        <p className="type-caption mt-1 text-[var(--text-secondary)]">{t('pricing.launch.body').replace('{days}', String(catalog.launchTrialDays))}</p>
                    </div>
                ) : null}

                {catalog && catalog.plans.length ? (
                    <PricingPlans plans={catalog.plans} launched={launched} />
                ) : (
                    <p role="alert" className="text-center text-[var(--text-secondary)]">{t('pricing.unavailable', 'Не удалось загрузить тарифы. Обновите страницу чуть позже.')}</p>
                )}

                {faq.length ? (
                    <section className="mx-auto max-w-3xl rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-6" data-testid="pricing-faq">
                        <h2 className="type-section-title text-[var(--text-primary)]">{t('pricing.faq.title', 'Вопросы и ответы')}</h2>
                        <dl className="mt-3 space-y-4">
                            {faq.map(([question, answer]) => (
                                <div key={question}>
                                    <dt className="font-medium text-[var(--text-primary)]">{question}</dt>
                                    <dd className="type-body mt-1 text-[var(--text-secondary)]">{answer}</dd>
                                </div>
                            ))}
                        </dl>
                    </section>
                ) : null}

                <section className="flex flex-col items-center gap-3 text-center">
                    <div className="flex flex-col gap-3 sm:flex-row">
                        <Link href="/business/apply" className={buttonStyles({ variant: 'primary', size: 'lg' })}>{t('pricing.cta.apply', 'Подключить бизнес')}</Link>
                        <Link href={BILLING_PAGE_HREF} className={buttonStyles({ variant: 'secondary', size: 'lg' })}>{t('pricing.cta.dashboard', 'Уже с Kelchi: тариф и оплата')}</Link>
                    </div>
                    <p className="type-caption text-[var(--text-secondary)]">
                        <Link href={BUSINESS_OFFER_PATH} className="underline hover:text-[var(--accent-text)]">{t('pricing.links.offer', 'Публичная оферта для бизнесов')}</Link>
                        {' · '}
                        <Link href={TARIFF_RULES_PATH} className="underline hover:text-[var(--accent-text)]">{t('pricing.links.rules', 'Правила тарифов и оплаты')}</Link>
                    </p>
                </section>
            </div>
        </div>
    );
}
