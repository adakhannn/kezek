'use client';

import { usePathname } from 'next/navigation';

import { BUSINESS_PAGE_HREF, STAFF_APPLY_HREF } from './businessLinks';
import { useLanguage } from './i18n/LanguageProvider';

import Link from '@/components/ui/IntentLink';
import { SUPPORT_WHATSAPP_URL } from '@/lib/support';

const LINK_CLASS =
    'kz-select inline-flex min-h-11 items-center text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] rounded-[var(--radius-sm)]';
const TITLE_CLASS = 'mb-1 text-[13px] font-semibold leading-[18px] text-[var(--text-primary)]';

/**
 * Three columns: for clients, for businesses, the documents (on a phone these are a row under the other two).
 * `topOpen`: some city has a public master ranking (audit P2, lib/rankings/rankingsOpen.ts); else no «Лучшие мастера».
 */
export function Footer({ topOpen = false }: { topOpen?: boolean }) {
    const { t } = useLanguage();
    const pathname = usePathname();
    const year = new Date().getFullYear();
    if (pathname === '/reception') return null;

    const link = (href: string, label: string) => <li><Link href={href} className={LINK_CLASS}>{label}</Link></li>;
    return (
        <footer className="mt-auto border-t border-[var(--border-subtle)] bg-[var(--surface-page)] print:hidden">
            <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
                <div className="grid grid-cols-2 gap-x-4 gap-y-5 md:grid-cols-3">
                    <nav aria-labelledby="footer-clients">
                        <h2 id="footer-clients" className={TITLE_CLASS}>{t('footer.clients')}</h2>
                        <ul>
                            {link('/cabinet/bookings', t('header.myBookings', 'Мои записи'))}
                            {link('/map', t('footer.map', 'Заведения на карте'))}
                            {topOpen ? link('/top', t('ratings.nav.top', 'Лучшие мастера')) : null}
                            {link('/help', t('footer.help', 'Помощь'))}
                            <li>
                                <a href={SUPPORT_WHATSAPP_URL} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
                                    {t('footer.support')}
                                </a>
                            </li>
                        </ul>
                    </nav>
                    <nav aria-labelledby="footer-business">
                        <h2 id="footer-business" className={TITLE_CLASS}>{t('footer.business')}</h2>
                        <ul>
                            {link(BUSINESS_PAGE_HREF, t('footer.connectBusiness'))}
                            {link('/pricing', t('footer.pricing', 'Тарифы'))}
                            {link(STAFF_APPLY_HREF, t('footer.joinBusiness'))}
                        </ul>
                    </nav>
                    <nav aria-labelledby="footer-documents" className="col-span-2 md:col-span-1">
                        <h2 id="footer-documents" className={`${TITLE_CLASS} max-md:sr-only`}>{t('footer.documents')}</h2>
                        <ul className="flex flex-wrap gap-x-5 md:block">
                            {link('/terms', t('footer.terms', 'Пользовательское соглашение'))}
                            {link('/privacy', t('footer.privacy', 'Политика конфиденциальности'))}
                            {link('/data-deletion', t('footer.dataDeletion', 'Удаление данных'))}
                        </ul>
                    </nav>
                </div>
                <p className="mt-5 text-[13px] leading-[18px] text-[var(--text-secondary)]" suppressHydrationWarning>
                    © {year} Kelchi. {t('footer.rights', 'Все права защищены.')}
                </p>
            </div>
        </footer>
    );
}
