'use client';

import { ApplicationHeading } from './ApplicationHeading';
import type { BusinessApplicationInitialValues, BusinessCategoryOption } from './BusinessApplicationForm';
import { BusinessApplicationFlow, type MyBusinessApplication } from './BusinessApplicationStatus';

import { BUSINESS_PAGE_HREF } from '@/app/_components/businessLinks';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';

type Props = { isAuthenticated: false } | {
    isAuthenticated: true;
    categories: BusinessCategoryOption[];
    initialValues: BusinessApplicationInitialValues;
    application: MyBusinessApplication | null | undefined;
    telegramReady: boolean;
};

const LINK = 'inline-flex min-h-11 items-center text-[var(--accent-text)] underline-offset-4 hover:underline';

export function BusinessApplicationPageContent(props: Props) {
    const { t } = useLanguage();
    const links = (
        <p className="flex flex-wrap justify-center gap-x-5 text-center text-sm">
            <Link href={BUSINESS_PAGE_HREF} className={LINK}>{t('business.apply.page.about')}</Link>
            <Link href="/pricing" className={LINK}>
                {t('pricing.applyLink', 'Тарифы и цены: онлайн-запись бесплатна на любом тарифе')}
            </Link>
        </p>
    );

    return (
        <div className="mx-auto w-full max-w-[40rem] px-4 py-8 sm:px-6 sm:py-10">
            {props.isAuthenticated ? (
                <BusinessApplicationFlow
                    categories={props.categories}
                    initialValues={props.initialValues}
                    initialApplication={props.application}
                    telegramReady={props.telegramReady}
                    formFooter={links}
                />
            ) : (
                <div className="space-y-6">
                    <ApplicationHeading title={t('business.apply.page.title')} text={t('business.apply.page.guestDescription')} />
                    <Link href="/auth/sign-in?redirect=/business/apply" className={buttonStyles({ size: 'lg', fullWidth: true })}>
                        {t('business.apply.gate.signIn')}
                    </Link>
                    {links}
                </div>
            )}
        </div>
    );
}
