// apps/web/src/app/privacy/page.tsx
import type { Metadata } from 'next';

import { formatLegalUpdatedAt, getLegalT, PRIVACY_UPDATED_AT, type LegalKey } from '@/app/_components/i18n/legal';
import Link from '@/components/ui/IntentLink';
import { getPublicSiteHost, getPublicSiteOrigin } from '@/lib/siteOrigin';

export async function generateMetadata(): Promise<Metadata> {
    const { t } = await getLegalT();
    return {
        title: t('legal.privacy.metaTitle'),
        description: t('legal.privacy.metaDescription'),
    };
}

function CheckIcon() {
    return (
        <svg className="w-5 h-5 text-[var(--accent-text)] flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
    );
}

const COLLECTED: ReadonlyArray<[LegalKey, LegalKey]> = [
    ['legal.privacy.s2.contacts.label', 'legal.privacy.s2.contacts.text'],
    ['legal.privacy.s2.bookings.label', 'legal.privacy.s2.bookings.text'],
    ['legal.privacy.s2.auth.label', 'legal.privacy.s2.auth.text'],
    ['legal.privacy.s2.notifications.label', 'legal.privacy.s2.notifications.text'],
    ['legal.privacy.s2.choices.label', 'legal.privacy.s2.choices.text'],
    ['legal.privacy.s2.chats.label', 'legal.privacy.s2.chats.text'],
    ['legal.privacy.s2.location.label', 'legal.privacy.s2.location.text'],
    ['legal.privacy.s2.tech.label', 'legal.privacy.s2.tech.text'],
];
const PURPOSES: readonly LegalKey[] = [
    'legal.privacy.s3.i1',
    'legal.privacy.s3.i2',
    'legal.privacy.s3.i3',
    'legal.privacy.s3.i4',
    'legal.privacy.s3.i5',
    'legal.privacy.s3.i6',
];
const RECIPIENTS: readonly LegalKey[] = ['legal.privacy.s5.i1', 'legal.privacy.s5.known', 'legal.privacy.s5.i2', 'legal.privacy.s5.i3'];
/** Processors acting on Kelchi's behalf (docs/legal/PRIVACY_DRAFT.md §6): who, what data, why, where, how long. */
const PROCESSORS: ReadonlyArray<[LegalKey, LegalKey]> = [
    ['legal.privacy.processors.supabase.label', 'legal.privacy.processors.supabase.text'],
    ['legal.privacy.processors.vercel.label', 'legal.privacy.processors.vercel.text'],
    ['legal.privacy.processors.github.label', 'legal.privacy.processors.github.text'],
    ['legal.privacy.processors.anthropic.label', 'legal.privacy.processors.anthropic.text'],
    ['legal.privacy.processors.elevenlabs.label', 'legal.privacy.processors.elevenlabs.text'],
    ['legal.privacy.processors.meta.label', 'legal.privacy.processors.meta.text'],
    ['legal.privacy.processors.telegram.label', 'legal.privacy.processors.telegram.text'],
    ['legal.privacy.processors.resend.label', 'legal.privacy.processors.resend.text'],
    ['legal.privacy.processors.expo.label', 'legal.privacy.processors.expo.text'],
    ['legal.privacy.processors.sentry.label', 'legal.privacy.processors.sentry.text'],
    ['legal.privacy.processors.cloudflare.label', 'legal.privacy.processors.cloudflare.text'],
    ['legal.privacy.processors.other.label', 'legal.privacy.processors.other.text'],
];
/** How long each kind of data is kept: the numbers are those of the daily job (dataRetentionCronService.ts, DATA_RETENTION.md). */
const PERIODS: ReadonlyArray<[LegalKey, LegalKey]> = [
    ['legal.privacy.periods.account.label', 'legal.privacy.periods.account.text'],
    ['legal.privacy.periods.visits.label', 'legal.privacy.periods.visits.text'],
    ['legal.privacy.periods.guest.label', 'legal.privacy.periods.guest.text'],
    ['legal.privacy.periods.notes.label', 'legal.privacy.periods.notes.text'],
    ['legal.privacy.periods.messages.label', 'legal.privacy.periods.messages.text'],
    ['legal.privacy.periods.application.label', 'legal.privacy.periods.application.text'],
    ['legal.privacy.periods.logs.label', 'legal.privacy.periods.logs.text'],
    ['legal.privacy.periods.backups.label', 'legal.privacy.periods.backups.text'],
];
const RIGHTS: readonly LegalKey[] = ['legal.privacy.s6.i1', 'legal.privacy.s6.i2', 'legal.privacy.s6.i3', 'legal.privacy.s6.i4'];
const COOKIE_TYPES: readonly LegalKey[] = ['legal.privacy.s7.i1', 'legal.privacy.s7.i2', 'legal.privacy.s7.guest', 'legal.privacy.s7.viewer', 'legal.privacy.s7.kept', 'legal.privacy.s7.i3', 'legal.privacy.s7.desk', 'legal.privacy.s7.i4'];

export default async function PrivacyPage() {
    const { locale, t } = await getLegalT();
    const updated = formatLegalUpdatedAt(locale, PRIVACY_UPDATED_AT);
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
                            {t('legal.privacy.title')}
                        </h1>
                        <p className="text-[var(--text-secondary)]">
                            {t('legal.common.lastUpdated').replace('{date}', updated)}
                        </p>
                    </div>

                    <div className="min-w-0 space-y-8 [&_h2]:break-words">
                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.privacy.s1.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed">
                                {t('legal.privacy.s1.p1')}
                            </p>
                            <p className="text-[var(--text-primary)] leading-relaxed mt-3">
                                {t('legal.privacy.s1.p2')}
                            </p>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.privacy.s2.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed mb-4">
                                {t('legal.privacy.s2.intro')}
                            </p>
                            <ul className="space-y-3 text-[var(--text-primary)]">
                                {COLLECTED.map(([label, text]) => (
                                    <li key={label} className="flex items-start gap-3">
                                        <CheckIcon />
                                        <span><strong>{t(label)}</strong> {t(text)}</span>
                                    </li>
                                ))}
                            </ul>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.privacy.s3.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed mb-4">
                                {t('legal.privacy.s3.intro')}
                            </p>
                            <ul className="space-y-3 text-[var(--text-primary)]">
                                {PURPOSES.map((key) => (
                                    <li key={key} className="flex items-start gap-3">
                                        <CheckIcon />
                                        <span>{t(key)}</span>
                                    </li>
                                ))}
                            </ul>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.privacy.s4.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed">
                                {t('legal.privacy.s4.p')}
                            </p>
                            <div className="mt-4 rounded-[var(--radius-control)] bg-[var(--surface-raised)] p-4">
                                <p className="text-sm text-[var(--text-primary)]">
                                    <strong>{t('legal.privacy.s4.measures.label')}</strong> {t('legal.privacy.s4.measures.text')}
                                </p>
                            </div>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.privacy.s5.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed">
                                {t('legal.privacy.s5.p1')}
                            </p>
                            <p className="text-[var(--text-primary)] leading-relaxed mt-3">
                                {t('legal.privacy.s5.p2')}
                            </p>
                            <ul className="space-y-2 text-[var(--text-primary)] mt-3 ml-4">
                                {RECIPIENTS.map((key) => <li key={key}>• {t(key)}</li>)}
                            </ul>
                        </section>

                        <section id="processors" className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.privacy.processors.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed mb-4">
                                {t('legal.privacy.processors.intro')}
                            </p>
                            <ul className="space-y-3 text-[var(--text-primary)]">
                                {PROCESSORS.map(([label, text]) => (
                                    <li key={label} className="flex items-start gap-3">
                                        <CheckIcon />
                                        <span><strong>{t(label)}</strong> {t(text)}</span>
                                    </li>
                                ))}
                            </ul>
                            <div className="mt-4 rounded-[var(--radius-control)] bg-[var(--surface-raised)] p-4">
                                <p className="text-sm text-[var(--text-primary)]">
                                    <strong>{t('legal.privacy.processors.transfer.label')}</strong> {t('legal.privacy.processors.transfer.text')}
                                </p>
                            </div>
                        </section>

                        <section id="periods" className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.privacy.periods.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed mb-4">
                                {t('legal.privacy.periods.intro')}
                            </p>
                            <ul className="space-y-3 text-[var(--text-primary)]">
                                {PERIODS.map(([label, text]) => (
                                    <li key={label} className="flex items-start gap-3">
                                        <CheckIcon />
                                        <span><strong>{t(label)}</strong> {t(text)}</span>
                                    </li>
                                ))}
                            </ul>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.privacy.s6.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed mb-4">
                                {t('legal.privacy.s6.intro')}
                            </p>
                            <ul className="space-y-3 text-[var(--text-primary)]">
                                {RIGHTS.map((key) => (
                                    <li key={key} className="flex items-start gap-3">
                                        <CheckIcon />
                                        <span>{t(key)}</span>
                                    </li>
                                ))}
                            </ul>
                            <p className="text-[var(--text-primary)] leading-relaxed mt-4 text-sm">
                                {t('legal.privacy.s6.note')}
                            </p>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.privacy.s7.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed">
                                {t('legal.privacy.s7.p')}
                            </p>
                            <div className="mt-4 p-4 bg-[var(--surface-raised)] rounded-lg">
                                <p className="text-sm text-[var(--text-primary)]">
                                    <strong>{t('legal.privacy.s7.types')}</strong>
                                </p>
                                <ul className="mt-2 space-y-1 text-sm text-[var(--text-secondary)] ml-4">
                                    {COOKIE_TYPES.map((key) => <li key={key}>• {t(key)}</li>)}
                                </ul>
                            </div>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.privacy.s8.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed">
                                {t('legal.privacy.s8.p1')}
                            </p>
                            <p className="text-[var(--text-primary)] leading-relaxed mt-3 text-sm">
                                {t('legal.privacy.s8.p2')}
                            </p>
                        </section>

                        <section className="space-y-3">
                            <h2 className="text-2xl font-semibold text-[var(--text-primary)] mb-4">
                                {t('legal.privacy.s9.title')}
                            </h2>
                            <p className="text-[var(--text-primary)] leading-relaxed">
                                {t('legal.privacy.s9.intro')}
                            </p>
                            <div className="mt-4 rounded-[var(--radius-control)] bg-[var(--surface-raised)] p-4">
                                <p className="text-sm text-[var(--text-primary)]">
                                    <strong>{t('legal.common.serviceLabel')}</strong> Kelchi<br/>
                                    <strong>{t('legal.common.websiteLabel')}</strong> <a href={getPublicSiteOrigin()} className="text-[var(--accent-text)] hover:underline">{getPublicSiteHost()}</a><br/>
                                    <strong>{t('legal.common.supportLabel')}</strong> {t('legal.common.supportText')}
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

