'use client';

import Image from 'next/image';

import { useLanguage } from './i18n/LanguageProvider';

import Link from '@/components/ui/IntentLink';

/**
 * The Kezek wordmark without the «CRM система» tagline (client design §4.7). The tagline asset
 * (`/logo.png`) stays for e-mails and metadata only.
 */
export function Logo() {
    const { t } = useLanguage();

    return (
        <Link
            href="/"
            className="inline-flex min-h-11 shrink-0 items-center rounded-[var(--radius-control)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            aria-label={t('header.logo.home', 'Kezek — на главную')}
        >
            <Image
                src="/logo-wordmark.png"
                alt=""
                width={125}
                height={32}
                priority
                className="h-7 w-auto sm:h-8"
                data-testid="header-wordmark"
            />
        </Link>
    );
}
