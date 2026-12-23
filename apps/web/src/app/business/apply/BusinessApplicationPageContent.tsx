'use client';


import type { BusinessApplicationInitialValues, BusinessCategoryOption } from './BusinessApplicationForm';
import { BusinessApplicationFlow } from './BusinessApplicationStatus';

import { BUSINESS_PAGE_HREF } from '@/app/_components/businessLinks';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';

export function BusinessApplicationPageContent({
    categories,
    initialValues,
    isAuthenticated,
}: {
    categories: BusinessCategoryOption[];
    initialValues: BusinessApplicationInitialValues;
    isAuthenticated: boolean;
}) {
    const { t } = useLanguage();

    return (
        <div className="mx-auto w-full max-w-[48rem] px-4 py-10 sm:px-6">
            <div className="mb-6 text-center">
                <h1 className="type-page-title text-balance text-[var(--text-primary)]">
                    {t('business.apply.page.title')}
                </h1>
                <p className="mt-2 text-[var(--text-secondary)]">
                    {isAuthenticated
                        ? t('business.apply.page.authenticatedDescription')
                        : t('business.apply.page.guestDescription')}
                </p>
                <p className="mt-2 flex flex-wrap justify-center gap-x-5 text-sm">
                    <Link href={BUSINESS_PAGE_HREF} className="inline-flex min-h-11 items-center text-[var(--accent-text)] underline-offset-4 hover:underline">
                        {t('business.apply.page.about')}
                    </Link>
                    <Link href="/pricing" className="inline-flex min-h-11 items-center text-[var(--accent-text)] underline-offset-4 hover:underline">
                        {t('pricing.applyLink', 'Тарифы и цены: онлайн-запись бесплатна на любом тарифе')}
                    </Link>
                </p>
            </div>

            {isAuthenticated ? (
                <BusinessApplicationFlow categories={categories} initialValues={initialValues} />
            ) : (
                <AuthenticationGate />
            )}
        </div>
    );
}

function AuthenticationGate() {
    const { t } = useLanguage();

    // One title, one sentence, one action (client design: no trust-checkmark lists or icon tiles).
    return (
        <section className="mx-auto w-full max-w-[32rem] text-center sm:rounded-[var(--radius-card)] sm:border sm:border-[var(--border-subtle)] sm:bg-[var(--surface-card)] sm:p-8">
            <h2 className="type-section-title text-[var(--text-primary)]">
                {t('business.apply.gate.title')}
            </h2>
            <p className="type-body mt-2 text-[var(--text-secondary)]">
                {t('business.apply.gate.description')}
            </p>
            <Link
                href="/auth/sign-in?redirect=/business/apply"
                className={buttonStyles({ size: 'lg', fullWidth: true, className: 'mt-6' })}
            >
                {t('business.apply.gate.signIn')}
            </Link>
            <p className="mt-3 text-xs text-[var(--text-muted)]">
                {t('business.apply.gate.returnHint')}
            </p>
        </section>
    );
}
