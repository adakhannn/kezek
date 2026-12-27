'use client';

import { BrandLogo } from './BrandMark';
import { useLanguage } from './i18n/LanguageProvider';

import Link from '@/components/ui/IntentLink';

/**
 * The logo in the header, a link to the home page. The picture `/logo.png` is for e-mails, where a page's own drawing
 * does not work.
 */
export function Logo() {
    const { t } = useLanguage();

    return (
        <Link
            href="/"
            className="kz-on-facade kz-sign-link inline-flex min-h-11 shrink-0 items-center rounded-[var(--radius-control)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] text-[var(--text-primary)]"
            aria-label={t('header.logo.home', 'Kelchi — на главную')}
        >
            <BrandLogo className="h-[30px] sm:h-8" testId="header-wordmark" />
        </Link>
    );
}
