// apps/web/src/app/data-deletion/page.tsx
import type { Metadata } from 'next';

import { DATA_DELETION_UPDATED_AT, formatLegalUpdatedAt, getLegalT, type LegalKey } from '@/app/_components/i18n/legal';
import Link from '@/components/ui/IntentLink';
import { getPublicSiteHost, getPublicSiteOrigin } from '@/lib/siteOrigin';

export async function generateMetadata(): Promise<Metadata> {
    const { t } = await getLegalT();
    return {
        title: t('legal.dataDeletion.metaTitle'),
        description: t('legal.dataDeletion.metaDescription'),
    };
}

const DELETED_DATA: ReadonlyArray<[LegalKey, LegalKey]> = [
    ['legal.dataDeletion.s2.profile.label', 'legal.dataDeletion.s2.profile.text'],
    ['legal.dataDeletion.s2.auth.label', 'legal.dataDeletion.s2.auth.text'],
    ['legal.dataDeletion.s2.reviews.label', 'legal.dataDeletion.s2.reviews.text'],
    ['legal.dataDeletion.s2.packages.label', 'legal.dataDeletion.s2.packages.text'],
    ['legal.dataDeletion.s2.bookings.label', 'legal.dataDeletion.s2.bookings.text'],
];
const STEPS: ReadonlyArray<[LegalKey, LegalKey]> = [
    ['legal.dataDeletion.s3.step1.title', 'legal.dataDeletion.s3.step1.text'],
    ['legal.dataDeletion.s3.step2.title', 'legal.dataDeletion.s3.step2.text'],
    ['legal.dataDeletion.s3.step3.title', 'legal.dataDeletion.s3.step3.text'],
    ['legal.dataDeletion.s3.step4.title', 'legal.dataDeletion.s3.step4.text'],
];
const TIMELINE: readonly LegalKey[] = ['legal.dataDeletion.s4.i1', 'legal.dataDeletion.s4.i2', 'legal.dataDeletion.s4.i3'];
const PARTIAL_OPTIONS: readonly LegalKey[] = ['legal.dataDeletion.s5.i1', 'legal.dataDeletion.s5.i2', 'legal.dataDeletion.s5.i3'];

export default async function DataDeletionPage() {
    const { locale, t } = await getLegalT();
    const updated = formatLegalUpdatedAt(locale, DATA_DELETION_UPDATED_AT);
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
                        <h1 className="text-4xl font-bold text-[var(--text-primary)] mb-4">
                            {t('legal.dataDeletion.title')}
                        </h1>
                        <p className="text-[var(--text-secondary)]">
                            {t('legal.common.lastUpdated').replace('{date}', updated)}
                        </p>
                    </div>

                    <div className="space-y-8">
                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.dataDeletion.s1.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed">
                                {t('legal.dataDeletion.s1.p')}
                            </p>
                            <div className="mt-4 rounded-[var(--radius-control)] bg-[var(--surface-raised)] p-4">
                                <p className="text-sm text-[var(--text-primary)]">
                                    <strong>{t('legal.dataDeletion.s1.important.label')}</strong> {t('legal.dataDeletion.s1.important.text')}
                                </p>
                            </div>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.dataDeletion.s2.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed mb-4">
                                {t('legal.dataDeletion.s2.intro')}
                            </p>
                            <ul className="space-y-3 text-[var(--text-primary)]">
                                {DELETED_DATA.map(([label, text]) => (
                                    <li key={label} className="flex items-start gap-3">
                                        <svg className="w-5 h-5 text-[var(--accent-text)] flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                                        </svg>
                                        <span><strong>{t(label)}</strong> {t(text)}</span>
                                    </li>
                                ))}
                            </ul>
                            <div className="mt-4 rounded-[var(--radius-control)] bg-[var(--status-warning-soft)] p-4">
                                <p className="text-sm text-[var(--text-primary)]">
                                    <strong>{t('legal.dataDeletion.s2.exceptions.label')}</strong> {t('legal.dataDeletion.s2.exceptions.text')}
                                </p>
                            </div>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.dataDeletion.s3.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed mb-4">
                                {t('legal.dataDeletion.s3.intro')}
                            </p>
                            <ol className="space-y-4 text-[var(--text-primary)] ml-4">
                                {STEPS.map(([title, text], index) => (
                                    <li key={title} className="flex items-start gap-3">
                                        <span className="flex-shrink-0 w-8 h-8 bg-[var(--surface-raised)] text-[var(--text-primary)] kz-tabular rounded-full flex items-center justify-center font-semibold">{index + 1}</span>
                                        <div>
                                            <p className="font-medium mb-1">{t(title)}</p>
                                            <p className="text-sm text-[var(--text-secondary)]">
                                                {t(text)}
                                            </p>
                                        </div>
                                    </li>
                                ))}
                            </ol>
                            <div className="mt-6 rounded-[var(--radius-control)] bg-[var(--surface-raised)] p-4">
                                <p className="text-sm text-[var(--text-primary)]">
                                    <strong>{t('legal.dataDeletion.s3.alt.label')}</strong> {t('legal.dataDeletion.s3.alt.text')}
                                </p>
                            </div>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.dataDeletion.s4.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed">
                                {t('legal.dataDeletion.s4.intro')}
                            </p>
                            <ul className="space-y-2 text-[var(--text-primary)] mt-3 ml-4">
                                {TIMELINE.map((key) => <li key={key}>• {t(key)}</li>)}
                            </ul>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.dataDeletion.s5.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed">
                                {t('legal.dataDeletion.s5.p')}
                            </p>
                            <div className="mt-4 p-4 bg-[var(--surface-raised)] rounded-lg">
                                <p className="text-sm text-[var(--text-primary)]">
                                    <strong>{t('legal.dataDeletion.s5.options')}</strong>
                                </p>
                                <ul className="mt-2 space-y-1 text-sm text-[var(--text-secondary)] ml-4">
                                    {PARTIAL_OPTIONS.map((key) => <li key={key}>• {t(key)}</li>)}
                                </ul>
                            </div>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.dataDeletion.s6.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed">
                                {t('legal.dataDeletion.s6.p')}
                            </p>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.dataDeletion.s7.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed">
                                {t('legal.dataDeletion.s7.intro')}
                            </p>
                            <div className="mt-4 rounded-[var(--radius-control)] bg-[var(--surface-raised)] p-4">
                                <p className="text-sm text-[var(--text-primary)]">
                                    <strong>{t('legal.common.serviceLabel')}</strong> Kelchi<br/>
                                    <strong>{t('legal.common.websiteLabel')}</strong> <a href={getPublicSiteOrigin()} className="text-[var(--accent-text)] hover:underline">{getPublicSiteHost()}</a><br/>
                                    <strong>{t('legal.common.supportLabel')}</strong> {t('legal.common.supportText')}<br/>
                                    <strong>{t('legal.dataDeletion.s7.relatedLabel')}</strong> <Link href="/privacy" className="text-[var(--accent-text)] hover:underline">{t('legal.dataDeletion.s7.privacyLink')}</Link>
                                </p>
                            </div>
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

