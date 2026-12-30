import type { Metadata } from 'next';
import localFont from 'next/font/local';

import './globals.css';
import './fonts/fallbacks.css';
import { AppShellHeader } from './_components/AppShellHeader';
import { AuthStatusUpdater } from './_components/AuthStatusWrapper';
import { Footer } from './_components/Footer';
import { PhoneBarServer } from './_components/PhoneBarServer';
import { ReminderBanners } from './_components/ReminderBanners';
import { SessionRenewal } from './_components/SessionRenewal';
import { ViewerMemory } from './_components/ViewerMemory';
import { LanguageProvider } from './_components/i18n/LanguageProvider';
import { clientEn } from './_components/i18n/dictionaries/en.client';
import { clientKy } from './_components/i18n/dictionaries/ky.client';
import { EARLY_LANGUAGE_TAP_SCRIPT } from './_components/i18n/earlyLanguageTap';
import { getServerLocale } from './_components/i18n/server';
import { rootMetadata } from './rootMetadata';

import { ErrorBoundary } from '@/components/ErrorBoundary';
import { FreshPages } from '@/components/FreshPages';
import { OpeningLine } from '@/components/OpeningLine';
import { PerformanceTracking } from '@/components/PerformanceTracking';
import { favoritesEnabled } from '@/lib/favorites/favoritesConfig';
import { readOpenRankingCities } from '@/lib/rankings/rankingsOpen';
import { ReactQueryProvider } from '@/lib/react-query';

// Russian is in every client bundle; a page in English or Kyrgyz gets its dictionary from here (FE-06). Only the
// client part: it travels inside every HTML page. The work cabinets add theirs (WorkTexts).
function pageDictionary(locale: string) {
    return locale === 'en' ? clientEn : locale === 'ky' ? clientKy : undefined;
}

const geistSans = localFont({
    src: './fonts/Geist.ttf',
    variable: '--font-geist-sans',
    weight: '100 900',
    style: 'normal',
    display: 'swap',
    adjustFontFallback: false,
    fallback: ['Geist Fallback'],
});

const geistMono = localFont({
    src: './fonts/GeistMono.ttf',
    variable: '--font-geist-mono',
    weight: '100 900',
    style: 'normal',
    display: 'swap',
    adjustFontFallback: false,
    fallback: ['Geist Mono Fallback'],
    // Codes and ids of the work pages only: a page that shows none of them does not download it.
    preload: false,
});

export async function generateMetadata(): Promise<Metadata> {
    return rootMetadata(await getServerLocale());
}

export default async function RootLayout({
    children,
}: Readonly<{
    children: React.ReactNode;
}>) {
    const [locale, openRankingCities] = await Promise.all([getServerLocale(), readOpenRankingCities()]);

    return (
        <html lang={locale} data-favorites={favoritesEnabled() ? 'on' : undefined}>
            <body className={`${geistSans.variable} ${geistMono.variable} bg-[var(--surface-canvas)] text-[var(--text-primary)] antialiased`}>
                <script dangerouslySetInnerHTML={{ __html: EARLY_LANGUAGE_TAP_SCRIPT }} />
                <SessionRenewal />
                <ErrorBoundary>
                    <PerformanceTracking />
                    <FreshPages />
                    <ReactQueryProvider>
                        <LanguageProvider initialLocale={locale} initialDictionary={pageDictionary(locale)}>
                            <OpeningLine />
                            <div className="relative flex min-h-screen flex-col bg-[var(--surface-canvas)]">
                                <AppShellHeader />
                                <AuthStatusUpdater />
                                <ViewerMemory />

                                <ReminderBanners />

                                <main className="relative flex-1">
                                    {children}
                                </main>

                                <Footer topOpen={openRankingCities.length > 0} />
                                <PhoneBarServer />
                            </div>
                        </LanguageProvider>
                    </ReactQueryProvider>
                </ErrorBoundary>
            </body>
        </html>
    );
}
