// apps/web/src/app/terms/page.tsx
import type { Metadata } from 'next';

import { aroundSlot, formatLegalUpdatedAt, getLegalT, type LegalKey } from '@/app/_components/i18n/legal';
import Link from '@/components/ui/IntentLink';
import { getPublicSiteOrigin } from '@/lib/siteOrigin';

export async function generateMetadata(): Promise<Metadata> {
    const { t } = await getLegalT();
    return {
        title: t('legal.terms.metaTitle'),
        description: t('legal.terms.metaDescription'),
    };
}

const ACCOUNT_RULES: readonly LegalKey[] = ['legal.terms.s3.i1', 'legal.terms.s3.i2', 'legal.terms.s3.i3'];
const BOOKING_RULES: readonly LegalKey[] = ['legal.terms.s4.i1', 'legal.terms.s4.i5', 'legal.terms.s4.i2', 'legal.terms.s4.i3', 'legal.terms.s4.i4'];
const OBLIGATIONS: readonly LegalKey[] = ['legal.terms.s5.i1', 'legal.terms.s5.i2', 'legal.terms.s5.i3'];
const LIABILITY_EXCLUSIONS: readonly LegalKey[] = ['legal.terms.s6.i1', 'legal.terms.s6.i2', 'legal.terms.s6.i3'];

export default async function TermsPage() {
    const { locale, t } = await getLegalT();
    const updated = formatLegalUpdatedAt(locale);
    const [beforePrivacyLink, afterPrivacyLink] = aroundSlot(t('legal.terms.s7.p'), 'link');
    const [beforeTermsUrl, afterTermsUrl] = aroundSlot(t('legal.terms.s8.p'), 'url');
    return (
        <div>
            <div className="mx-auto max-w-[48rem] px-4 py-6 sm:px-6 sm:py-10">
                <div className="min-w-0 sm:rounded-[var(--radius-card)] sm:border sm:border-[var(--border-subtle)] sm:bg-[var(--surface-card)] sm:p-10">
                    <div className="mb-8">
                        <Link
                            href="/"
                            className="inline-flex items-center gap-2 min-h-11 text-[var(--accent-text)] hover:underline mb-4"
                        >
                            <svg aria-hidden="true" className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                            </svg>
                            {t('legal.common.backHome')}
                        </Link>
                        <h1 className="break-words text-[28px] sm:text-4xl font-semibold leading-tight tracking-[-0.01em] text-[var(--text-primary)] mb-3">
                            {t('legal.terms.title')}
                        </h1>
                        <p className="text-[var(--text-secondary)]">
                            {t('legal.common.lastUpdated').replace('{date}', updated)}
                        </p>
                    </div>

                    <div className="min-w-0 space-y-8 [&_h2]:break-words">
                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.terms.s1.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed">
                                {t('legal.terms.s1.p1')}
                            </p>
                            <p className="text-[var(--text-primary)] leading-relaxed mt-3">
                                {t('legal.terms.s1.p2')}
                            </p>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.terms.s2.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed">
                                {t('legal.terms.s2.p')}
                            </p>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.terms.s3.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed mb-4">
                                {t('legal.terms.s3.p')}
                            </p>
                            <ul className="space-y-3 text-[var(--text-primary)]">
                                {ACCOUNT_RULES.map((key) => <li key={key}>{t(key)}</li>)}
                            </ul>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.terms.s4.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed mb-4">
                                {t('legal.terms.s4.p')}
                            </p>
                            <ul className="space-y-3 text-[var(--text-primary)]">
                                {BOOKING_RULES.map((key) => <li key={key}>{t(key)}</li>)}
                            </ul>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.terms.s5.title')}
                            </h2>
                            <ul className="space-y-3 text-[var(--text-primary)]">
                                {OBLIGATIONS.map((key) => <li key={key}>{t(key)}</li>)}
                            </ul>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.terms.s6.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed">
                                {t('legal.terms.s6.p')}
                            </p>
                            <ul className="mt-3 space-y-2 text-[var(--text-primary)]">
                                {LIABILITY_EXCLUSIONS.map((key) => <li key={key}>{t(key)}</li>)}
                            </ul>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.terms.s7.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed">
                                {beforePrivacyLink}
                                <Link href="/privacy" className="text-[var(--accent-text)] hover:underline">
                                    {t('legal.terms.s7.link')}
                                </Link>
                                {afterPrivacyLink}
                            </p>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.terms.s8.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed">
                                {beforeTermsUrl}
                                <span className="font-mono text-sm text-[var(--accent-text)]">{getPublicSiteOrigin()}/terms</span>
                                {afterTermsUrl}
                            </p>
                        </section>
                    </div>

                    <div className="mt-12 pt-8 border-t border-[var(--border-subtle)]">
                        <Link
                            href="/"
                            className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-control)] bg-[var(--accent-fill)] px-5 py-3 font-semibold text-[var(--accent-on-fill)] hover:bg-[var(--accent-fill-pressed)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        >
                            {t('legal.common.backHome')}
                        </Link>
                    </div>
                </div>
            </div>
        </div>
    );
}


