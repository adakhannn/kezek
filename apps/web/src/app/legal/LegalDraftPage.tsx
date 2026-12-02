import Link from 'next/link';

import { getLegalT, type LegalKey } from '@/app/_components/i18n/legal';
import { LegalMarkdown } from '@/components/legal/LegalMarkdown';
import { BUSINESS_OFFER_PATH, PRICING_PATH, TARIFF_RULES_PATH } from '@/lib/billing/billingLinks';
import { legalDraftBody, parseMarkdown } from '@/lib/legal/legalMarkdown';

/**
 * Until the owner publishes the business offer and the tariff rules (docs/billing/TARIFFS.md §10),
 * the pages show the drafts of docs/legal marked «Проект» and are not indexed.
 */
export const BILLING_LEGAL_IS_DRAFT = true;

/** A link of the drafts to a site page: the two documents point to each other, the rest is text. */
export function resolveLegalLink(href: string): string | null {
    if (/BUSINESS_OFFER_DRAFT\.md$/i.test(href)) return BUSINESS_OFFER_PATH;
    if (/TARIFF_RULES_DRAFT\.md$/i.test(href)) return TARIFF_RULES_PATH;
    if (/^https?:\/\//i.test(href)) return href;
    return null;
}

/** A tariff legal document in the style of /terms: title, draft notice, the Russian text. */
export async function LegalDraftPage({ titleKey, markdown, other }: { titleKey: LegalKey; markdown: string; other: 'offer' | 'rules' }) {
    const { locale, t } = await getLegalT();
    const blocks = parseMarkdown(legalDraftBody(markdown), resolveLegalLink);
    return (
        <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
            <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 lg:px-8">
                <div className="min-w-0 rounded-2xl bg-white p-5 shadow-lg dark:bg-gray-800 sm:p-12">
                    <div className="mb-8">
                        <Link href={PRICING_PATH} className="mb-6 inline-flex items-center gap-2 text-indigo-600 transition-colors hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300">
                            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                            </svg>
                            {t('legal.billingDraft.pricing')}
                        </Link>
                        <div className="flex flex-wrap items-center gap-3">
                            <h1 className="break-words text-3xl font-bold text-gray-900 dark:text-gray-100 sm:text-4xl">{t(titleKey)}</h1>
                            {BILLING_LEGAL_IS_DRAFT ? (
                                <span className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-sm font-semibold text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
                                    {t('legal.billingDraft.badge')}
                                </span>
                            ) : null}
                        </div>
                        {BILLING_LEGAL_IS_DRAFT ? (
                            <p role="note" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
                                {t('legal.billingDraft.notice')}
                            </p>
                        ) : null}
                        {locale !== 'ru' ? <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">{t('legal.billingDraft.russianOnly')}</p> : null}
                    </div>
                    <div lang="ru">
                        <LegalMarkdown blocks={blocks} />
                    </div>
                    <div className="mt-12 flex flex-wrap gap-3 border-t border-gray-200 pt-8 dark:border-gray-700">
                        <Link
                            href={other === 'offer' ? BUSINESS_OFFER_PATH : TARIFF_RULES_PATH}
                            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-5 py-3 font-semibold text-gray-800 transition hover:border-indigo-400 dark:border-gray-600 dark:text-gray-100"
                        >
                            {other === 'offer' ? t('legal.billingDraft.otherOffer') : t('legal.billingDraft.otherRules')}
                        </Link>
                        <Link
                            href={PRICING_PATH}
                            className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-indigo-600 to-pink-600 px-5 py-3 font-semibold text-white shadow-md transition-all duration-200 hover:from-indigo-700 hover:to-pink-700 hover:shadow-lg"
                        >
                            {t('legal.billingDraft.pricing')}
                        </Link>
                    </div>
                </div>
            </div>
        </div>
    );
}
