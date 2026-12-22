
import { getLegalT, type LegalKey } from '@/app/_components/i18n/legal';
import { LegalMarkdown } from '@/components/legal/LegalMarkdown';
import Link from '@/components/ui/IntentLink';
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
        <div>
            <div className="mx-auto max-w-[48rem] px-4 py-6 sm:px-6 sm:py-10">
                <div className="min-w-0 sm:rounded-[var(--radius-card)] sm:border sm:border-[var(--border-subtle)] sm:bg-[var(--surface-card)] sm:p-10">
                    <div className="mb-8">
                        <Link href={PRICING_PATH} className="mb-4 inline-flex min-h-11 items-center gap-2 text-[var(--accent-text)] hover:underline">
                            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                            </svg>
                            {t('legal.billingDraft.pricing')}
                        </Link>
                        <div className="flex flex-wrap items-center gap-3">
                            <h1 className="break-words text-[28px] font-semibold leading-tight tracking-[-0.01em] text-[var(--text-primary)] sm:text-4xl">{t(titleKey)}</h1>
                            {BILLING_LEGAL_IS_DRAFT ? (
                                <span className="rounded-full bg-[var(--status-warning-soft)] px-3 py-1 text-sm font-semibold text-[var(--text-primary)]">
                                    {t('legal.billingDraft.badge')}
                                </span>
                            ) : null}
                        </div>
                        {BILLING_LEGAL_IS_DRAFT ? (
                            <p role="note" className="mt-4 rounded-[var(--radius-control)] border border-[color:color-mix(in_srgb,var(--status-warning)_35%,transparent)] bg-[var(--status-warning-soft)] p-3 text-sm text-[var(--text-primary)]">
                                {t('legal.billingDraft.notice')}
                            </p>
                        ) : null}
                        {locale !== 'ru' ? <p className="mt-3 text-sm text-[var(--text-secondary)]">{t('legal.billingDraft.russianOnly')}</p> : null}
                    </div>
                    <div lang="ru">
                        <LegalMarkdown blocks={blocks} />
                    </div>
                    <div className="mt-12 flex flex-wrap gap-3 border-t border-[var(--border-subtle)] pt-8">
                        <Link
                            href={other === 'offer' ? BUSINESS_OFFER_PATH : TARIFF_RULES_PATH}
                            className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-default)] px-5 py-3 font-semibold text-[var(--text-primary)] hover:border-[var(--border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        >
                            {other === 'offer' ? t('legal.billingDraft.otherOffer') : t('legal.billingDraft.otherRules')}
                        </Link>
                        <Link
                            href={PRICING_PATH}
                            className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-control)] bg-[var(--accent-fill)] px-5 py-3 font-semibold text-[var(--accent-on-fill)] hover:bg-[var(--accent-fill-pressed)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        >
                            {t('legal.billingDraft.pricing')}
                        </Link>
                    </div>
                </div>
            </div>
        </div>
    );
}
