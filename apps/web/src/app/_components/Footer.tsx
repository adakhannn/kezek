'use client';

import { usePathname } from 'next/navigation';

import { BUSINESS_PAGE_HREF, STAFF_APPLY_HREF } from './businessLinks';
import { useLanguage } from './i18n/LanguageProvider';

import Link from '@/components/ui/IntentLink';
import { SUPPORT_WHATSAPP_URL } from '@/lib/support';

const LINK_CLASS =
    'kz-select inline-flex min-h-11 items-center text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] rounded-[var(--radius-sm)]';

/** `topOpen`: some city has a public master ranking (audit P2, lib/rankings/rankingsOpen.ts); else no «Лучшие мастера». */
export function Footer({ topOpen = false }: { topOpen?: boolean }) {
    const { t } = useLanguage();
    const pathname = usePathname();
    const year = new Date().getFullYear();
    if (pathname === '/reception') return null;

    return (
        <footer className="mt-auto border-t border-[var(--border-subtle)] bg-[var(--surface-page)] print:hidden">
            <div className="mx-auto flex w-full max-w-7xl flex-col gap-3 px-4 py-6 sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:px-8">
                <p className="text-sm text-[var(--text-secondary)] lg:shrink-0 lg:whitespace-nowrap" suppressHydrationWarning>
                    © {year} Kelchi. {t('footer.rights', 'Все права защищены.')}
                </p>
                {/* Client links first, then the business entries, then the legal pages. */}
                <nav className="flex flex-wrap items-center gap-x-5 gap-y-0 lg:justify-end">
                    <Link href="/map" className={LINK_CLASS}>
                        {t('footer.map', 'Заведения на карте')}
                    </Link>
                    {topOpen ? (
                        <Link href="/top" className={LINK_CLASS}>
                            {t('ratings.nav.top', 'Лучшие мастера')}
                        </Link>
                    ) : null}
                    <Link href="/help" className={LINK_CLASS}>
                        {t('footer.help', 'Помощь')}
                    </Link>
                    <Link href={BUSINESS_PAGE_HREF} className={LINK_CLASS}>
                        {t('footer.connectBusiness')}
                    </Link>
                    <Link href="/pricing" className={LINK_CLASS}>
                        {t('footer.pricing', 'Тарифы для бизнеса')}
                    </Link>
                    <Link href={STAFF_APPLY_HREF} className={LINK_CLASS}>
                        {t('footer.joinBusiness')}
                    </Link>
                    <Link href="/privacy" className={LINK_CLASS}>
                        {t('footer.privacy', 'Политика конфиденциальности')}
                    </Link>
                    <Link href="/terms" className={LINK_CLASS}>
                        {t('footer.terms', 'Пользовательское соглашение')}
                    </Link>
                    <a href={SUPPORT_WHATSAPP_URL} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
                        {t('footer.support')}
                    </a>
                    <Link href="/data-deletion" className={LINK_CLASS}>
                        {t('footer.dataDeletion', 'Удаление данных')}
                    </Link>
                </nav>
            </div>
        </footer>
    );
}
